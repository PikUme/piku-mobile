import * as SecureStore from 'expo-secure-store';

import { apiClient } from '@/lib/api/client';
import { logout as requestLogout } from '@/lib/api/auth';
import { getOrCreateDeviceId, getAuthSession } from '@/lib/auth/sessionStorage';

import { useAuthStore } from '@/store/authStore';
import { logoutCurrentSession } from '@/lib/auth/logout';
import * as feedback from '@/lib/ui/feedback';

describe('authStore', () => {
  beforeEach(() => {
    (SecureStore as typeof SecureStore & { __reset: () => void }).__reset();
    useAuthStore.setState({
      isHydrated: false,
      isLoggedIn: false,
      user: null,
    });
  });

  it('hydrates an empty session as guest', async () => {
    await useAuthStore.getState().hydrateSession();

    expect(useAuthStore.getState()).toMatchObject({
      isHydrated: true,
      isLoggedIn: false,
      user: null,
    });
  });

  it('logs in and restores the stored session', async () => {
    await useAuthStore.getState().login({
      user: {
        id: 'user-1',
        email: 'tester@example.com',
        nickname: 'tester',
      },
      tokens: {
        tokenType: 'Bearer',
        accessToken: 'token-1',
        refreshToken: 'refresh-1',
        accessTokenExpiresAt: Date.now() + 60_000,
        refreshTokenExpiresAt: Date.now() + 600_000,
      },
    });

    useAuthStore.setState({
      isHydrated: false,
      isLoggedIn: false,
      user: null,
    });

    await useAuthStore.getState().hydrateSession();

    expect(useAuthStore.getState()).toMatchObject({
      isHydrated: true,
      isLoggedIn: true,
      user: {
        id: 'user-1',
        email: 'tester@example.com',
        nickname: 'tester',
      },
    });
  });

  it('prefers avatarUrl when restoring a stored session', async () => {
    await SecureStore.setItemAsync(
      'pikume.auth.session',
      JSON.stringify({
        user: {
          id: 'user-1',
          email: 'tester@example.com',
          nickname: 'tester',
          avatar: 'http://localhost:8080/characters/fixed/base_image_1.png',
          avatarUrl: 'characters/fixed/base_image_1.png',
        },
        tokens: {
          tokenType: 'Bearer',
          accessToken: 'token-1',
          refreshToken: 'refresh-1',
          accessTokenExpiresAt: Date.now() + 60_000,
          refreshTokenExpiresAt: Date.now() + 600_000,
        },
      }),
    );

    await useAuthStore.getState().hydrateSession();

    expect(useAuthStore.getState().user?.avatar).toBe(
      'http://localhost:8080/api/characters/fixed/base_image_1.png',
    );
  });

  it('clears the session on logout', async () => {
    await useAuthStore.getState().login({
      user: {
        id: 'user-1',
        email: 'tester@example.com',
        nickname: 'tester',
      },
      tokens: {
        tokenType: 'Bearer',
        accessToken: 'token-1',
        refreshToken: 'refresh-1',
        accessTokenExpiresAt: Date.now() + 60_000,
        refreshTokenExpiresAt: Date.now() + 600_000,
      },
    });

    await useAuthStore.getState().logout();

    expect(useAuthStore.getState()).toMatchObject({
      isHydrated: true,
      isLoggedIn: false,
      user: null,
    });
  });
});

const loginForStorageFailure = () => useAuthStore.getState().login({
  user: { id: 'u1', email: 'u1@example.com', nickname: 'u1' },
  tokens: {
    tokenType: 'Bearer', accessToken: 'access', refreshToken: 'refresh',
    accessTokenExpiresAt: Date.now() + 60_000, refreshTokenExpiresAt: Date.now() + 600_000,
  },
});

function failSessionMutations() {
  const set = jest.mocked(SecureStore.setItemAsync);
  const originalSet = set.getMockImplementation()!;
  const remove = jest.mocked(SecureStore.deleteItemAsync);
  const originalRemove = remove.getMockImplementation()!;
  set.mockImplementation(async (key, value, options) => {
    if (key === 'pikume.auth.session') throw new Error('write failed');
    return originalSet(key, value, options);
  });
  remove.mockRejectedValue(new Error('delete failed'));
  return () => {
    set.mockImplementation(originalSet);
    remove.mockImplementation(originalRemove);
  };
}

it('does not restore a surviving session after a fresh module starts', async () => {
  await loginForStorageFailure();
  const restore = failSessionMutations();
  await expect(useAuthStore.getState().logout()).resolves.toEqual({ refreshToken: 'refresh' });
  expect(await SecureStore.getItemAsync('pikume.auth.session')).not.toBeNull();
  expect(await SecureStore.getItemAsync('pikume.auth.invalidated')).toBe('1');

  jest.doMock('expo-secure-store', () => SecureStore);
  await jest.isolateModulesAsync(async () => {
    const fresh = require('@/store/authStore') as typeof import('@/store/authStore');
    await fresh.useAuthStore.getState().hydrateSession();
    expect(fresh.useAuthStore.getState().isLoggedIn).toBe(false);
  });
  restore();
});

it('reports an unpersistable logout and still attempts server revocation', async () => {
  await loginForStorageFailure();
  await getOrCreateDeviceId();
  const restore = failSessionMutations();
  jest.mocked(SecureStore.setItemAsync).mockRejectedValue(new Error('storage unavailable'));
  const post = jest.spyOn(apiClient, 'post').mockResolvedValue({ data: { message: 'ok' } });
  const alert = jest.spyOn(feedback, 'showAlert').mockImplementation(() => {});
  await logoutCurrentSession();
  expect(alert).toHaveBeenCalledWith('로그아웃 오류', expect.any(String), expect.any(Array));
  expect(post).toHaveBeenCalledWith('/mobile/auth/logout', { refreshToken: 'refresh' },
    { headers: { 'Device-Id': expect.any(String) } });
  expect(useAuthStore.getState().isLoggedIn).toBe(false);
  restore();
  post.mockRestore();
  alert.mockRestore();
});

it('continues logout when reading storage fails once', async () => {
  await loginForStorageFailure();
  const deviceId = await getOrCreateDeviceId();
  jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('read failed'));
  const post = jest.spyOn(apiClient, 'post').mockResolvedValue({ data: { message: 'ok' } });
  const { refreshToken } = await useAuthStore.getState().logout();
  await requestLogout(refreshToken);
  expect(post).toHaveBeenCalledWith('/mobile/auth/logout', { refreshToken: 'refresh' },
    { headers: { 'Device-Id': deviceId } });
  expect(await SecureStore.getItemAsync('pikume.auth.session')).toBeNull();
  post.mockRestore();
});

it('re-enables restoration only after a new login is persisted', async () => {
  await loginForStorageFailure();
  await useAuthStore.getState().logout();
  await loginForStorageFailure();
  expect(await SecureStore.getItemAsync('pikume.auth.invalidated')).toBeNull();
  useAuthStore.setState({ isHydrated: false, isLoggedIn: false, user: null });
  await useAuthStore.getState().hydrateSession();
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
});

it('does not restore the previous account if a replacement login cannot be saved', async () => {
  await loginForStorageFailure();
  const next = {
    user: { id: 'u2', email: 'u2@example.com', nickname: 'u2' },
    tokens: {
      tokenType: 'Bearer', accessToken: 'new-access', refreshToken: 'new-refresh',
      accessTokenExpiresAt: Date.now() + 60_000, refreshTokenExpiresAt: Date.now() + 600_000,
    },
  };
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('write failed'));
  await expect(useAuthStore.getState().login(next)).rejects.toThrow('write failed');
  expect(useAuthStore.getState().isLoggedIn).toBe(false);
  expect(await getAuthSession()).toBeNull();
});

it('clears the previous account when reading storage during a replacement fails', async () => {
  await loginForStorageFailure();
  jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('read failed'));
  await expect(loginForStorageFailure()).rejects.toThrow('read failed');
  expect(await getAuthSession()).toBeNull();
});

it('revokes the active session even when both logout reads fail', async () => {
  await loginForStorageFailure();
  const get = jest.mocked(SecureStore.getItemAsync);
  get.mockRejectedValueOnce(new Error('read failed'))
    .mockRejectedValueOnce(new Error('read retry failed'));
  const post = jest.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });
  const alert = jest.spyOn(feedback, 'showAlert').mockImplementation(() => {});
  try {
    await logoutCurrentSession();
    expect(post).toHaveBeenCalledWith('/mobile/auth/logout', { refreshToken: 'refresh' },
      { headers: expect.any(Object) });
    expect(alert).not.toHaveBeenCalled();
    expect(await getAuthSession()).toBeNull();
  } finally {
    post.mockRestore();
    alert.mockRestore();
  }
});

it('revokes only the latest login after rotation and account switching', async () => {
  await loginForStorageFailure();
  const old = (await getAuthSession())!;
  const next = {
    ...old, user: { id: 'u2', email: 'u2@example.com', nickname: 'u2' },
    tokens: { ...old.tokens, accessToken: 'access-2', refreshToken: 'refresh-2' },
    deviceId: 'device-2',
  };
  await useAuthStore.getState().login(next);
  expect(await useAuthStore.getState().updateTokens(
    { ...old.tokens, refreshToken: 'late-refresh' }, old.tokens.refreshToken, old.user.id,
  )).toBe(false);
  expect(await useAuthStore.getState().updateTokens(
    { ...next.tokens, refreshToken: 'refresh-3' }, 'refresh-2', 'u2',
  )).toBe(true);
  jest.mocked(SecureStore.getItemAsync)
    .mockRejectedValueOnce(new Error('read failed'))
    .mockRejectedValueOnce(new Error('read retry failed'));
  const post = jest.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });
  try {
    await logoutCurrentSession();
    expect(post).toHaveBeenCalledWith('/mobile/auth/logout', { refreshToken: 'refresh-3' },
      { headers: { 'Device-Id': 'device-2' } });
    expect(await getAuthSession()).toBeNull();
  } finally {
    post.mockRestore();
  }
});

it('uses restored credentials when logout storage reads fail', async () => {
  await loginForStorageFailure();
  useAuthStore.setState({ isHydrated: false, isLoggedIn: false, user: null });
  await useAuthStore.getState().hydrateSession();
  jest.mocked(SecureStore.getItemAsync)
    .mockRejectedValueOnce(new Error('read failed'))
    .mockRejectedValueOnce(new Error('read retry failed'));
  const post = jest.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });
  try {
    await logoutCurrentSession();
    expect(post).toHaveBeenCalledWith('/mobile/auth/logout', { refreshToken: 'refresh' },
      { headers: expect.any(Object) });
  } finally {
    post.mockRestore();
  }
});

it('does not show an old logout failure after another account signs in', async () => {
  await loginForStorageFailure();
  let started!: () => void;
  let reject!: (error: Error) => void;
  const ready = new Promise<void>((resolve) => { started = resolve; });
  const post = jest.spyOn(apiClient, 'post').mockImplementation(() =>
    new Promise((_resolve, rejectRequest) => { reject = rejectRequest; started(); }),
  );
  const alert = jest.spyOn(feedback, 'showAlert').mockImplementation(() => {});
  try {
    const pending = logoutCurrentSession();
    await ready;
    const current = {
      user: { id: 'u2', email: 'u2@example.com', nickname: 'u2' },
      tokens: {
        tokenType: 'Bearer', accessToken: 'new-access', refreshToken: 'new-refresh',
        accessTokenExpiresAt: Date.now() + 60_000, refreshTokenExpiresAt: Date.now() + 600_000,
      },
      deviceId: 'device-2',
    };
    await useAuthStore.getState().login(current);
    reject(new Error('network failed'));
    await pending;
    expect(alert).not.toHaveBeenCalled();
    expect((await getAuthSession())?.user.id).toBe('u2');
    expect(useAuthStore.getState().user?.id).toBe('u2');
  } finally {
    post.mockRestore();
    alert.mockRestore();
  }
});

it('removes a session when deletion reports success but leaves the value', async () => {
  await loginForStorageFailure();
  jest.mocked(SecureStore.deleteItemAsync).mockResolvedValueOnce(undefined);
  await useAuthStore.getState().logout();
  expect(await getAuthSession()).toBeNull();
  expect(await SecureStore.getItemAsync('pikume.auth.session')).toBeNull();
});

it('never clears a new login when retrying an older failed cleanup', async () => {
  await loginForStorageFailure();
  const restore = failSessionMutations();
  jest.mocked(SecureStore.setItemAsync).mockRejectedValue(new Error('storage unavailable'));
  const result = await useAuthStore.getState().logout();
  expect(result.retryCleanup).toBeDefined();
  restore();
  await useAuthStore.getState().login({
    user: { id: 'u2', email: 'u2@example.com', nickname: 'u2' },
    tokens: {
      tokenType: 'Bearer', accessToken: 'new-access', refreshToken: 'new-refresh',
      accessTokenExpiresAt: Date.now() + 60_000, refreshTokenExpiresAt: Date.now() + 600_000,
    },
  });
  await expect(result.retryCleanup!()).resolves.toBe(true);
  expect((await getAuthSession())?.user.id).toBe('u2');
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
});

it('does not save a delayed profile from the previous account into a new session', async () => {
  await loginForStorageFailure();
  const previousUser = useAuthStore.getState().user!;
  await useAuthStore.getState().login({
    user: { id: 'u2', email: 'u2@example.com', nickname: 'u2' },
    tokens: {
      tokenType: 'Bearer', accessToken: 'new-access', refreshToken: 'new-refresh',
      accessTokenExpiresAt: Date.now() + 60_000, refreshTokenExpiresAt: Date.now() + 600_000,
    },
  });
  await useAuthStore.getState().setUser({ ...previousUser, nickname: 'old-edit' });
  expect(useAuthStore.getState().user?.id).toBe('u2');
  expect(await getAuthSession()).toMatchObject({
    user: { id: 'u2', nickname: 'u2' }, tokens: { accessToken: 'new-access' },
  });
});

it('does not update a stored session owned by a different account', async () => {
  await loginForStorageFailure();
  const current = useAuthStore.getState().user!;
  const raw = JSON.parse((await SecureStore.getItemAsync('pikume.auth.session'))!);
  await SecureStore.setItemAsync('pikume.auth.session', JSON.stringify({
    ...raw, user: { id: 'u2', email: 'u2@example.com', nickname: 'u2' },
  }));
  await useAuthStore.getState().setUser({ ...current, nickname: 'edited' });
  expect(useAuthStore.getState().user).toEqual(current);
  expect((await getAuthSession())?.user.id).toBe('u2');
});

it('requires a committed write after native memory changes on failed commits', async () => {
  await loginForStorageFailure();
  const key = 'pikume.auth.session';
  const marker = 'pikume.auth.invalidated';
  const disk = new Map<string, string>([[key, (await SecureStore.getItemAsync(key))!]]);
  let memory = new Map(disk);
  let writable = false;
  const get = jest.mocked(SecureStore.getItemAsync);
  const set = jest.mocked(SecureStore.setItemAsync);
  const remove = jest.mocked(SecureStore.deleteItemAsync);
  const originalGet = get.getMockImplementation()!;
  const originalSet = set.getMockImplementation()!;
  const originalRemove = remove.getMockImplementation()!;
  get.mockImplementation(async (name) => memory.get(name) ?? null);
  set.mockImplementation(async (name, value) => {
    memory.set(name, value);
    if (!writable) throw new Error('commit failed');
    disk.set(name, value);
  });
  remove.mockImplementation(async (name) => {
    memory.delete(name);
    if (!writable) throw new Error('commit failed');
    disk.delete(name);
  });
  try {
    const result = await useAuthStore.getState().logout();
    expect(result.retryCleanup).toBeDefined();
    expect(disk.has(key)).toBe(true);
    expect(disk.has(marker)).toBe(false);
    await expect(result.retryCleanup!()).resolves.toBe(false);
    expect(disk.has(key)).toBe(true);
    writable = true;
    await expect(result.retryCleanup!()).resolves.toBe(true);
    expect(disk.get(marker)).toBe('1');
    memory = new Map(disk);
    expect(await getAuthSession()).toBeNull();
  } finally {
    get.mockImplementation(originalGet);
    set.mockImplementation(originalSet);
    remove.mockImplementation(originalRemove);
  }
});
