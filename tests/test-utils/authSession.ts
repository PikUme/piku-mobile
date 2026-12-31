import { useAuthStore } from '@/store/authStore';

export async function loginTestUser() {
  await useAuthStore.getState().login({
    user: { id: 'user-1', email: 'test@gmail.com', nickname: 'test', avatar: '' },
    tokens: {
      tokenType: 'Bearer', accessToken: 'test-access', refreshToken: 'test-refresh',
      accessTokenExpiresAt: Date.now() + 3_600_000,
      refreshTokenExpiresAt: Date.now() + 604_800_000,
    },
  });
}
