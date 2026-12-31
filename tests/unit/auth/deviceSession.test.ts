import * as SecureStore from 'expo-secure-store';

import { login, logout } from '@/lib/api/auth';
import { apiClient } from '@/lib/api/client';
import { mobileAuthClient } from '@/lib/api/mobileAuth';
import { logoutCurrentSession } from '@/lib/auth/logout';
import { refreshAuthSession } from '@/lib/auth/refreshSession';
import { getAuthSession } from '@/lib/auth/sessionStorage';
import { getAuthSessionRevision, getAuthTokenVersion, useAuthStore } from '@/store/authStore';

beforeEach(() => {
  (SecureStore as typeof SecureStore & { __reset: () => void }).__reset();
});
afterEach(() => jest.restoreAllMocks());

const tokens = {
  tokenType: 'Bearer', accessToken: 'access', refreshToken: 'refresh',
  accessTokenExpiresIn: 60, refreshTokenExpiresIn: 600,
};

it('uses the device ID from login for refresh and logout when the device key cannot be read', async () => {
  await SecureStore.setItemAsync('pikume.device.id', 'original-device');
  const post = jest.spyOn(apiClient, 'post').mockImplementation(async (url) => {
    if (url === '/mobile/auth/login') return {
      data: { user: { id: 'u1', email: 'u1@example.com', nickname: 'u1' }, tokens },
    };
    return { data: { message: 'ok' } };
  });
  const refreshPost = jest.spyOn(mobileAuthClient, 'post').mockResolvedValue({
    data: { tokens: { ...tokens, accessToken: 'next-access', refreshToken: 'next-refresh' } },
  });
  const initial = await login({ email: 'u1@example.com', password: 'test' });
  expect(initial.deviceId).toBe('original-device');
  await useAuthStore.getState().login(initial);
  const get = jest.mocked(SecureStore.getItemAsync);
  const originalGet = get.getMockImplementation()!;
  get.mockImplementation(async (key, options) => {
    if (key === 'pikume.device.id') throw new Error('device read failed');
    return originalGet(key, options);
  });
  try {
    await refreshAuthSession((await getAuthSession())!, getAuthSessionRevision(), getAuthTokenVersion());
    expect(refreshPost).toHaveBeenCalledWith('/mobile/auth/reissue', { refreshToken: 'refresh' },
      { headers: { 'Device-Id': 'original-device' } });
    await logoutCurrentSession();
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith('/mobile/auth/logout', { refreshToken: 'next-refresh' },
      { headers: { 'Device-Id': 'original-device' } });
  } finally {
    get.mockImplementation(originalGet);
  }
});

it('retries a legacy device read and omits the header when the key is missing', async () => {
  await SecureStore.setItemAsync('pikume.device.id', 'legacy-device');
  const get = jest.mocked(SecureStore.getItemAsync);
  const originalGet = get.getMockImplementation()!;
  let first = true;
  get.mockImplementation(async (key, options) => {
    if (key === 'pikume.device.id' && first) {
      first = false;
      throw new Error('temporary read failure');
    }
    return originalGet(key, options);
  });
  const post = jest.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });
  try {
    await logout('legacy-refresh');
    expect(post).toHaveBeenLastCalledWith('/mobile/auth/logout', { refreshToken: 'legacy-refresh' },
      { headers: { 'Device-Id': 'legacy-device' } });
    await SecureStore.deleteItemAsync('pikume.device.id');
    await logout('legacy-refresh');
    expect(post).toHaveBeenLastCalledWith('/mobile/auth/logout', { refreshToken: 'legacy-refresh' },
      { headers: {} });
    expect(await originalGet('pikume.device.id')).toBeNull();
  } finally {
    get.mockImplementation(originalGet);
  }
});
