import axios, { AxiosHeaders, type AxiosRequestConfig } from 'axios';

import { getAuthSession } from '@/lib/auth/sessionStorage';
import { getRefreshFailureVersion, refreshAuthSession } from '@/lib/auth/refreshSession';
import { env } from '@/lib/env';
import {
  normalizeApiError,
} from '@/lib/api/errors';
import { getAuthSessionRevision, getAuthTokenVersion, useAuthStore } from '@/store/authStore';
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
    _sessionUserId?: string;
    _tokenVersion?: number;
    _refreshFailureVersion?: number;
  }
}
const isAnonymous = (config?: AxiosRequestConfig) =>
  PUBLIC_AUTH_PATHS.has(config?.url ?? '');

function sessionChangedError(status?: number) {
  return Object.assign(new Error('회원 세션이 변경되었습니다.'), {
    code: 'SESSION_CHANGED', status, authRetryBlocked: true,
  });
}

async function expireMissingSession(revision: number) {
  if (revision !== getAuthSessionRevision() || !useAuthStore.getState().isLoggedIn) return;
  try {
    await useAuthStore.getState().logout('expired');
  } catch {
    // Preserve the authentication failure if cleanup also fails.
  }
}

apiClient.interceptors.request.use(async (config) => {
  if (!config.url || isAnonymous(config)) {
    config.headers.delete('Authorization');
    return config;
  }
  const revision = config._sessionRevision ?? getAuthSessionRevision();
  let version: number;
  let session: Awaited<ReturnType<typeof getAuthSession>>;
  do {
    version = getAuthTokenVersion();
    session = useAuthStore.getState().isLoggedIn ? await getAuthSession() : null;
  } while (revision === getAuthSessionRevision() && version !== getAuthTokenVersion());
  if (!session && revision === getAuthSessionRevision() && useAuthStore.getState().isLoggedIn) {
    await expireMissingSession(revision);
    throw Object.assign(new Error('다시 로그인해 주세요.'), { authRetryBlocked: true });
  }
  if (
    revision !== getAuthSessionRevision() ||
    (config._retry && config._sessionUserId !== session?.user.id)
  ) {
    throw sessionChangedError();
  }
  const token = useAuthStore.getState().isLoggedIn ? session?.tokens.accessToken : undefined;
  config.headers.delete('Authorization');
  if (token) config.headers.set('Authorization', (session?.tokens.tokenType ?? 'Bearer') + ' ' + token);
  config._sessionRevision = revision;
  config._tokenVersion = version;
  config._refreshFailureVersion = getRefreshFailureVersion();
  config._sessionUserId = session?.user.id;
  return config;
});
function retryWithTokens(
  config: AxiosRequestConfig,
  tokens: AuthTokens,
  userId: string,
  revision: number,
) {
  config._retry = true;
  config._tokenVersion = getAuthTokenVersion();
  config._sessionRevision = revision;
  config._sessionUserId = userId;
  config.headers = new AxiosHeaders(
    config.headers as ConstructorParameters<typeof AxiosHeaders>[0],
  );
  config.headers.set(
    'Authorization',
    `${tokens.tokenType} ${tokens.accessToken}`,
  );
  return apiClient.request(config).catch((error: unknown) => {
    // Request interceptors can fail before Axios attaches a request config.
    const failure = normalizeApiError(error);
    failure.authRetryBlocked = true;
    throw failure;
  });
}
apiClient.interceptors.response.use(
  (response) => {
    const revision = response.config._sessionRevision;
    if (revision !== undefined && revision !== getAuthSessionRevision())
      throw sessionChangedError();
    return response;
  },
  async (error) => {
    const normalized = normalizeApiError(error);
    const config = error?.config as AxiosRequestConfig | undefined;
    if (config?._sessionRevision !== undefined &&
        config._sessionRevision !== getAuthSessionRevision())
      throw sessionChangedError(normalized.status);
    if (config?._retry || normalized.status === 401) normalized.authRetryBlocked = true;
    if (isAnonymous(config) || normalized.status !== 401 ||
        normalized.serverCode === 'INVALID_CREDENTIALS' ||
        normalized.type === 'https://api.pikume.com/problems/social/comment-unauthorized' ||
        !config) throw normalized;
    // Guest requests must never consult a previous account's pending deletion.
    if (config?._sessionRevision !== undefined && !config._sessionUserId) throw normalized;
    const revision = config?._sessionRevision ?? getAuthSessionRevision();
    let session: Awaited<ReturnType<typeof getAuthSession>>;
    try {
      session = await getAuthSession();
    } catch {
      // Preserve the authentication failure and its retry restriction.
      throw normalized;
    }
    if (!session && config._sessionUserId &&
        revision === getAuthSessionRevision() && useAuthStore.getState().isLoggedIn) {
      await expireMissingSession(revision);
      throw normalized;
    }
    if (
      revision !== getAuthSessionRevision() ||
      (config?._sessionUserId && session?.user.id !== config._sessionUserId)
    )
      throw normalized;
    if (
      session &&
      config._sessionRevision !== undefined &&
      config._tokenVersion !== undefined && config._tokenVersion !== getAuthTokenVersion()
    ) {
      // A retried request may itself become stale after another rotation. Do not
      // invalidate the newer valid session or exceed the single-retry limit.
      if (config._retry) throw normalized;
      return retryWithTokens(config, session.tokens, session.user.id, revision);
    }
    if (session?.refreshPending && config._refreshFailureVersion !== undefined &&
        config._refreshFailureVersion !== getRefreshFailureVersion()) {
      throw normalized;
    }
    if (config._retry || !session?.tokens.refreshToken) {
      if (revision === getAuthSessionRevision()) {
        try {
          await useAuthStore.getState().logout('expired');
        } catch {
          // Keep the original authentication failure blocked from query retries.
        }
      }
      throw normalized;
    }
    let tokens: AuthTokens;
    try {
      tokens = await refreshAuthSession(
        session, revision, config._tokenVersion ?? getAuthTokenVersion(),
      );
    } catch (refreshError) {
      if (revision !== getAuthSessionRevision()) {
        // An expired session may have been cleared by this refresh itself.
        if (useAuthStore.getState().needsLogin) throw normalized;
        throw sessionChangedError();
      }
      const refreshFailure = normalizeApiError(refreshError);
      refreshFailure.authRetryBlocked = true;
      if (refreshFailure.code === 'SESSION_CHANGED' || refreshFailure.status === 401)
        throw normalized;
      throw refreshFailure;
    }
    if (getAuthSessionRevision() !== revision) throw sessionChangedError();
    return retryWithTokens(config, tokens, session.user.id, revision);
  },
);
