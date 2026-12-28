import * as SecureStore from 'expo-secure-store';

import * as mobileAuth from '@/lib/api/mobileAuth';
import { refreshAuthSession } from '@/lib/auth/refreshSession';
import { getAuthSession } from '@/lib/auth/sessionStorage';
import { getAuthSessionRevision, getAuthTokenVersion, useAuthStore } from '@/store/authStore';
import type { AuthSession } from '@/types/auth';

const session = (): AuthSession => ({
  user: { id: 'u1', email: 'test@example.com', nickname: 'test' },
  tokens: {
    tokenType: 'Bearer', accessToken: 'access-1', refreshToken: 'refresh-1',
    accessTokenExpiresAt: Date.now() + 60_000,
    refreshTokenExpiresAt: Date.now() + 600_000,
  },
});
const response = (refreshToken = 'refresh-2') => ({
  message: 'ok',
  tokens: {
    tokenType: 'Bearer', accessToken: 'access-2', refreshToken,
    accessTokenExpiresIn: 30, refreshTokenExpiresIn: 90,
  },
});
const refresh = (current: AuthSession) =>
  refreshAuthSession(current, getAuthSessionRevision(), getAuthTokenVersion());

beforeEach(async () => {
  jest.restoreAllMocks();
  (SecureStore as typeof SecureStore & { __reset: () => void }).__reset();
  await useAuthStore.getState().login(session());
});
afterEach(() => jest.restoreAllMocks());

it('persists the rotated bundle with remaining lifetimes and restores it', async () => {
  const now = Date.now();
  jest.spyOn(mobileAuth, 'reissueMobileTokens').mockResolvedValue(response());
  const current = (await getAuthSession())!;
  const [a, b] = await Promise.all([refresh(current), refresh(current)]);
  expect(a).toEqual(b);
  expect(mobileAuth.reissueMobileTokens).toHaveBeenCalledTimes(1);
  const stored = (await getAuthSession())!;
  expect(stored.refreshPending).toBeUndefined();
  expect(stored.tokens.refreshToken).toBe('refresh-2');
  expect(stored.tokens.accessTokenExpiresAt).toBeGreaterThanOrEqual(now + 30_000);
  expect(stored.tokens.refreshTokenExpiresAt).toBeGreaterThanOrEqual(now + 90_000);
  useAuthStore.setState({ isHydrated: false, isLoggedIn: false, user: null });
  await useAuthStore.getState().hydrateSession();
  expect(useAuthStore.getState().user?.id).toBe('u1');
});

it('handles a legacy server returning the same refresh token', async () => {
  const call = jest.spyOn(mobileAuth, 'reissueMobileTokens').mockResolvedValue(response('refresh-1'));
  const old = (await getAuthSession())!;
  const revision = getAuthSessionRevision();
  const version = getAuthTokenVersion();
  await refreshAuthSession(old, revision, version);
  await refreshAuthSession(old, revision, version);
  expect(call).toHaveBeenCalledTimes(1);
  expect((await getAuthSession())?.tokens.accessToken).toBe('access-2');
});

it('preserves the session after a server error and allows a later attempt', async () => {
  const call = jest.spyOn(mobileAuth, 'reissueMobileTokens')
    .mockRejectedValueOnce(Object.assign(new Error('unavailable'), { status: 503 }))
    .mockResolvedValueOnce(response());
  const current = (await getAuthSession())!;
  await expect(refresh(current)).rejects.toThrow('unavailable');
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
  expect((await getAuthSession())?.refreshPending).toBeUndefined();
  await refresh(current);
  expect(call).toHaveBeenCalledTimes(2);
});

it.each([500, 502, 504])('does not resend after an uncertain HTTP %s response', async (status) => {
  const call = jest.spyOn(mobileAuth, 'reissueMobileTokens')
    .mockRejectedValue(Object.assign(new Error('gateway failure'), { status }));
  const current = (await getAuthSession())!;
  await expect(refresh(current)).rejects.toThrow('gateway failure');
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
  expect((await getAuthSession())?.refreshPending).toBe(true);
  await expect(refresh((await getAuthSession())!)).rejects.toMatchObject({ status: 401 });
  expect(call).toHaveBeenCalledTimes(1);
  expect(await getAuthSession()).toBeNull();
});

it('does not resend a possibly consumed token after a lost response or restart', async () => {
  const call = jest.spyOn(mobileAuth, 'reissueMobileTokens').mockRejectedValue(new Error('Network Error'));
  const current = (await getAuthSession())!;
  await expect(refresh(current)).rejects.toThrow('Network Error');
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
  expect((await getAuthSession())?.refreshPending).toBe(true);
  useAuthStore.setState({ isHydrated: false, isLoggedIn: false, user: null });
  await useAuthStore.getState().hydrateSession();
  await expect(refresh((await getAuthSession())!)).rejects.toMatchObject({ status: 401 });
  expect(call).toHaveBeenCalledTimes(1);
  expect(await getAuthSession()).toBeNull();
});

it('clears only the current session on refresh rejection', async () => {
  jest.spyOn(mobileAuth, 'reissueMobileTokens').mockRejectedValue(
    Object.assign(new Error('rejected'), { status: 401 }),
  );
  await expect(refresh((await getAuthSession())!)).rejects.toThrow('rejected');
  expect(await getAuthSession()).toBeNull();
  expect(useAuthStore.getState()).toMatchObject({ isLoggedIn: false, needsLogin: true });
});

it.each(['invalid', 'storage'])('clears a consumed token after %s failure', async (failure) => {
  jest.spyOn(mobileAuth, 'reissueMobileTokens').mockImplementation(async () => {
    if (failure === 'invalid') return { ...response(), tokens: { ...response().tokens, refreshToken: '' } };
    jest.spyOn(SecureStore, 'setItemAsync').mockRejectedValueOnce(new Error('storage failed'));
    return response();
  });
  await expect(refresh((await getAuthSession())!)).rejects.toThrow();
  expect(await getAuthSession()).toBeNull();
  expect(useAuthStore.getState().isLoggedIn).toBe(false);
});

it('restores an expired access token through the same refresh flight', async () => {
  const expired = session();
  expired.tokens.accessTokenExpiresAt = Date.now() - 1;
  await useAuthStore.getState().login(expired);
  const call = jest.spyOn(mobileAuth, 'reissueMobileTokens').mockResolvedValue(response());
  await Promise.all([useAuthStore.getState().hydrateSession(), refresh(expired)]);
  expect(call).toHaveBeenCalledTimes(1);
  expect((await getAuthSession())?.tokens.refreshToken).toBe('refresh-2');
});

it('clears an expired refresh token without sending it', async () => {
  const expired = session();
  expired.tokens.refreshTokenExpiresAt = Date.now() - 1;
  await useAuthStore.getState().login(expired);
  const call = jest.spyOn(mobileAuth, 'reissueMobileTokens');
  await useAuthStore.getState().hydrateSession();
  expect(call).not.toHaveBeenCalled();
  expect(await getAuthSession()).toBeNull();
});

it('does not overwrite or clear a newer login when the old refresh completes', async () => {
  let finish!: (value: ReturnType<typeof response>) => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => { started = resolve; });
  jest.spyOn(mobileAuth, 'reissueMobileTokens').mockImplementation(() =>
    new Promise((resolve) => { finish = resolve; started(); }),
  );
  const pending = refresh((await getAuthSession())!);
  const rejected = expect(pending).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  await ready;
  await useAuthStore.getState().logout();
  const next = session();
  next.user.id = 'u2';
  next.tokens.refreshToken = 'new-login';
  await useAuthStore.getState().login(next);
  finish(response());
  await rejected;
  expect((await getAuthSession())?.user.id).toBe('u2');
  expect((await getAuthSession())?.tokens.refreshToken).toBe('new-login');
});

it('restores a corrupted stored session as a guest', async () => {
  await SecureStore.setItemAsync('pikume.auth.session', JSON.stringify({ user: {}, tokens: {} }));
  await useAuthStore.getState().hydrateSession();
  expect(useAuthStore.getState().isLoggedIn).toBe(false);
  expect(await getAuthSession()).toBeNull();
});
