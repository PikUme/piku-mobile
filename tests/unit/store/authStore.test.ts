import * as SecureStore from 'expo-secure-store';

import { useAuthStore } from '@/store/authStore';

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
