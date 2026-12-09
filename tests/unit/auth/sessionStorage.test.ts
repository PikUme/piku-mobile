import * as SecureStore from 'expo-secure-store';

import {
  clearAuthSession,
  getAccessToken,
  getAuthSession,
  getRefreshToken,
  getOrCreateDeviceId,
  persistAuthSession,
  updateStoredTokens,
  updateStoredUser,
} from '@/lib/auth/sessionStorage';

describe('sessionStorage', () => {
  beforeEach(async () => {
    (SecureStore as typeof SecureStore & { __reset: () => void }).__reset();
    await clearAuthSession();
  });

  it('persists and reads an auth session', async () => {
    await persistAuthSession({
      user: {
        id: 'user-1',
        email: 'tester@example.com',
        nickname: 'tester',
      },
      tokens: {
        tokenType: 'Bearer',
        accessToken: 'token-1',
        refreshToken: 'refresh-1',
        accessTokenExpiresAt: 1_800_000_000_000,
        refreshTokenExpiresAt: 1_800_604_800_000,
      },
    });

    await expect(getAccessToken()).resolves.toBe('token-1');
    await expect(getRefreshToken()).resolves.toBe('refresh-1');
    await expect(getAuthSession()).resolves.toEqual({
      user: {
        id: 'user-1',
        email: 'tester@example.com',
        nickname: 'tester',
      },
      tokens: {
        tokenType: 'Bearer',
        accessToken: 'token-1',
        refreshToken: 'refresh-1',
        accessTokenExpiresAt: 1_800_000_000_000,
        refreshTokenExpiresAt: 1_800_604_800_000,
      },
    });
  });

  it('updates only the stored user payload', async () => {
    await persistAuthSession({
      user: {
        id: 'user-1',
        email: 'tester@example.com',
        nickname: 'tester',
      },
      tokens: {
        tokenType: 'Bearer',
        accessToken: 'token-1',
        refreshToken: 'refresh-1',
        accessTokenExpiresAt: 1_800_000_000_000,
        refreshTokenExpiresAt: 1_800_604_800_000,
      },
    });

    await updateStoredUser({
      id: 'user-1',
      email: 'tester@example.com',
      nickname: 'tester-renamed',
      avatar: 'avatar.png',
    });

    await expect(getAuthSession()).resolves.toEqual({
      user: {
        id: 'user-1',
        email: 'tester@example.com',
        nickname: 'tester-renamed',
        avatar: 'avatar.png',
      },
      tokens: {
        tokenType: 'Bearer',
        accessToken: 'token-1',
        refreshToken: 'refresh-1',
        accessTokenExpiresAt: 1_800_000_000_000,
        refreshTokenExpiresAt: 1_800_604_800_000,
      },
    });
  });

  it('updates only the stored token payload', async () => {
    await persistAuthSession({
      user: {
        id: 'user-1',
        email: 'tester@example.com',
        nickname: 'tester',
      },
      tokens: {
        tokenType: 'Bearer',
        accessToken: 'token-1',
        refreshToken: 'refresh-1',
        accessTokenExpiresAt: 1_800_000_000_000,
        refreshTokenExpiresAt: 1_800_604_800_000,
      },
    });

    await updateStoredTokens({
      tokenType: 'Bearer',
      accessToken: 'token-2',
      refreshToken: 'refresh-2',
      accessTokenExpiresAt: 1_800_000_100_000,
      refreshTokenExpiresAt: 1_800_604_900_000,
    });

    await expect(getAuthSession()).resolves.toEqual({
      user: {
        id: 'user-1',
        email: 'tester@example.com',
        nickname: 'tester',
      },
      tokens: {
        tokenType: 'Bearer',
        accessToken: 'token-2',
        refreshToken: 'refresh-2',
        accessTokenExpiresAt: 1_800_000_100_000,
        refreshTokenExpiresAt: 1_800_604_900_000,
      },
    });
  });

  it('reuses a stored device id', async () => {
    const first = await getOrCreateDeviceId();
    const second = await getOrCreateDeviceId();

    expect(first).toBe(second);
  });
});
