import { mapMobileTokens, reissueMobileTokens } from '@/lib/api/mobileAuth';
import { normalizeApiError } from '@/lib/api/errors';
import { getAuthSession } from '@/lib/auth/sessionStorage';
import { getAuthSessionRevision, getAuthTokenVersion, useAuthStore } from '@/store/authStore';
import type { AuthSession, AuthTokens } from '@/types/auth';

type Flight = { revision: number; version: number; promise: Promise<AuthTokens> };
let flight: Flight | null = null;

const sessionChanged = () => Object.assign(new Error('회원 세션이 변경되었습니다.'), {
  code: 'SESSION_CHANGED',
});

async function clearIfCurrent(revision: number) {
  if (getAuthSessionRevision() === revision) await useAuthStore.getState().logout('expired');
}

export function refreshAuthSession(
  session: AuthSession,
  revision: number,
  version: number,
): Promise<AuthTokens> {
  if (flight?.revision === revision && flight.version === version) return flight.promise;
  const promise = (async () => {
    if (getAuthSessionRevision() !== revision) throw sessionChanged();
    const latest = await getAuthSession();
    if (getAuthSessionRevision() !== revision || latest?.user.id !== session.user.id)
      throw sessionChanged();
    if (getAuthTokenVersion() !== version || latest.tokens.refreshToken !== session.tokens.refreshToken)
      return latest.tokens;
    if (latest.refreshPending || latest.tokens.refreshTokenExpiresAt <= Date.now()) {
      await clearIfCurrent(revision);
      throw Object.assign(new Error('다시 로그인해 주세요.'), { status: 401 });
    }
    const token = latest.tokens.refreshToken;
    try {
      // Persist the marker before sending a one-use token. A lost response or
      // process termination must never cause the same token to be sent again.
      if (!(await useAuthStore.getState().markRefreshPending(token, latest.user.id, revision)))
        throw sessionChanged();
    } catch (error) {
      if (getAuthSessionRevision() === revision) await clearIfCurrent(revision);
      throw error;
    }
    if (getAuthSessionRevision() !== revision) throw sessionChanged();
    let response;
    try {
      response = await reissueMobileTokens(token);
    } catch (error) {
      const status = normalizeApiError(error).status;
      if (status === 401) {
        await clearIfCurrent(revision);
      } else if (status !== undefined && status >= 500 && status < 600) {
        // An explicit server error permits a later attempt. A missing response
        // remains pending because the server may have consumed the token.
        try {
          await useAuthStore.getState().clearRefreshPending(token, latest.user.id, revision);
        } catch {
          // Keep the pending marker if storage is unavailable.
        }
      }
      throw error;
    }
    if (getAuthSessionRevision() !== revision) throw sessionChanged();
    try {
      const tokens = mapMobileTokens(response?.tokens);
      if (!(await useAuthStore.getState().updateTokens(tokens, token, latest.user.id)))
        throw sessionChanged();
      return tokens;
    } catch (error) {
      // The server may already have consumed the old token.
      await clearIfCurrent(revision);
      throw error;
    }
  })();
  flight = { revision, version, promise };
  void promise.finally(() => {
    if (flight?.promise === promise) flight = null;
  }).catch(() => {});
  return promise;
}
