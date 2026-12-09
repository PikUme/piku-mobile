import axios, { AxiosHeaders, type AxiosRequestConfig } from 'axios';

import { getAuthSession } from '@/lib/auth/sessionStorage';
import { mapMobileTokens, reissueMobileTokens } from '@/lib/api/mobileAuth';
import { env } from '@/lib/env';
import {
  normalizeApiError,
} from '@/lib/api/errors';
import { getAuthSessionRevision, useAuthStore } from '@/store/authStore';
import type { AuthTokens } from '@/types/auth';

const PUBLIC_AUTH_PATHS = new Set([
  '/auth/login',
  '/mobile/auth/login',
  '/mobile/auth/reissue',
  '/mobile/auth/logout',
  '/auth/signup',
  '/auth/signup/nickname-reservations',
  '/auth/email-domains',
  '/auth/send-verification/sign-up',
  '/auth/verify-code',
  '/auth/send-verification/password-reset',
  '/auth/password-reset',
]);

export const apiClient = axios.create({
  baseURL: env.apiBaseUrl,
  timeout: 10_000,
  headers: {
    Accept: 'application/json',
  },
});

declare module 'axios' {
  interface AxiosRequestConfig {
    _retry?: boolean;
    _sessionRevision?: number;
    _sessionRefreshToken?: string;
    _sessionUserId?: string;
  }
}
const isAnonymous = (config?: AxiosRequestConfig) =>
  PUBLIC_AUTH_PATHS.has(config?.url ?? '');

apiClient.interceptors.request.use(async (config) => {
  if (!config.url || isAnonymous(config)) {
    config.headers.delete('Authorization');
    return config;
  }
  const revision = config._sessionRevision ?? getAuthSessionRevision();
  const session = await getAuthSession();
  if (
    revision !== getAuthSessionRevision() ||
    (config._retry && config._sessionUserId !== session?.user.id)
  ) {
    throw new Error('회원 세션이 변경되었습니다.');
  }
  const token = session?.tokens.accessToken;
  config.headers.delete('Authorization');
  if (token) config.headers.set('Authorization', `Bearer ${token}`);
  config._sessionRevision = revision;
  config._sessionRefreshToken = session?.tokens.refreshToken;
  config._sessionUserId = session?.user.id;
  return config;
});
async function invalidateSession() {
  await useAuthStore.getState().logout();
}
let refreshInFlight: {
  token: string;
  revision: number;
  promise: Promise<AuthTokens>;
} | null = null;
function refreshOnce(
  token: string,
  userId: string,
  revision: number,
): Promise<AuthTokens> {
  if (refreshInFlight?.token === token && refreshInFlight.revision === revision)
    return refreshInFlight.promise;
  // Keep refresh and its serialized persistence in the same flight. Otherwise a
  // second response could try the consumed refresh token while storage is pending.
  const promise = (async () => {
    const reissued = await reissueMobileTokens(token);
    const latest = await getAuthSession();
    if (getAuthSessionRevision() !== revision || latest?.user.id !== userId)
      throw Object.assign(new Error('회원 세션이 변경되었습니다.'), {
        code: 'SESSION_CHANGED',
      });
    const tokens = mapMobileTokens(reissued.tokens);
    if (!(await useAuthStore.getState().updateTokens(tokens, token, userId)))
      throw Object.assign(new Error('회원 세션이 변경되었습니다.'), {
        code: 'SESSION_CHANGED',
      });
    return tokens;
  })();
  refreshInFlight = { token, revision, promise };
  void promise
    .finally(() => {
      if (refreshInFlight?.promise === promise) refreshInFlight = null;
    })
    .catch(() => {});
  return promise;
}
function retryWithTokens(
  config: AxiosRequestConfig,
  tokens: AuthTokens,
  userId: string,
  revision: number,
) {
  config._retry = true;
  config._sessionRevision = revision;
  config._sessionRefreshToken = tokens.refreshToken;
  config._sessionUserId = userId;
  config.headers = new AxiosHeaders(
    config.headers as ConstructorParameters<typeof AxiosHeaders>[0],
  );
  config.headers.set(
    'Authorization',
    `${tokens.tokenType} ${tokens.accessToken}`,
  );
  return apiClient.request(config);
}
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const normalized = normalizeApiError(error);
    const config = error?.config as AxiosRequestConfig | undefined;
    if (isAnonymous(config)) throw normalized;
    const revision = config?._sessionRevision ?? getAuthSessionRevision();
    const session = await getAuthSession();
    if (
      revision !== getAuthSessionRevision() ||
      (config?._sessionUserId && session?.user.id !== config._sessionUserId) ||
      (config?._sessionRevision === undefined &&
        config?._sessionRefreshToken &&
        session?.tokens.refreshToken !== config._sessionRefreshToken)
    )
      throw normalized;
    const businessFailure =
      normalized.serverCode === 'INVALID_CREDENTIALS' ||
      normalized.serverCode === 'GOOGLE_INVALID_IDENTITY';
    if (normalized.status !== 401 || businessFailure || !config)
      throw normalized;
    if (
      session &&
      config._sessionRevision !== undefined &&
      config._sessionRefreshToken !== session.tokens.refreshToken
    ) {
      // A retried request may itself become stale after another rotation. Do not
      // invalidate the newer valid session or exceed the single-retry limit.
      if (config._retry) throw normalized;
      return retryWithTokens(config, session.tokens, session.user.id, revision);
    }
    if (config._retry || !session?.tokens.refreshToken) {
      await invalidateSession();
      throw normalized;
    }
    const token = session.tokens.refreshToken;
    let tokens: AuthTokens;
    try {
      tokens = await refreshOnce(token, session.user.id, revision);
    } catch (refreshError) {
      const refreshFailure = normalizeApiError(refreshError);
      if (refreshFailure.code === 'SESSION_CHANGED') throw normalized;
      const latest = await getAuthSession();
      if (
        revision === getAuthSessionRevision() &&
        refreshFailure.status === 401 &&
        latest?.tokens.refreshToken === token &&
        latest.user.id === session.user.id
      ) {
        await invalidateSession();
        throw normalized;
      }
      throw refreshFailure;
    }
    if (getAuthSessionRevision() !== revision) throw normalized;
    return retryWithTokens(config, tokens, session.user.id, revision);
  },
);
