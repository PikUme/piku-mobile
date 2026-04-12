import { apiClient } from '@/lib/api/client';
import { login, reissue } from '@/lib/api/auth';

jest.mock('@/lib/auth/sessionStorage', () => ({
  getOrCreateDeviceId: jest.fn().mockResolvedValue('device-1'),
}));

describe('auth api', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('maps the mobile login response body into an auth session', async () => {
    jest.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        message: '로그인 성공',
        user: {
          id: 'user-1',
          email: 'test@gmail.com',
          nickname: 'test',
          avatarPath: '/images/avatar.png',
        },
        tokens: {
          tokenType: 'Bearer',
          accessToken: 'server-access-token',
          refreshToken: 'server-refresh-token',
          accessTokenExpiresIn: 3600,
          refreshTokenExpiresIn: 604800,
        },
      },
      headers: {},
    });

    const session = await login({
      email: 'test@gmail.com',
      password: '1',
    });

    expect(apiClient.post).toHaveBeenCalledWith(
      '/mobile/auth/login',
      {
        email: 'test@gmail.com',
        password: '1',
      },
      {
        headers: {
          'Device-Id': expect.any(String),
        },
      },
    );
    expect(session.tokens.tokenType).toBe('Bearer');
    expect(session.tokens.accessToken).toBe('server-access-token');
    expect(session.tokens.refreshToken).toBe('server-refresh-token');
    expect(session.user.avatar).toBe('http://localhost:8080/api/images/avatar.png');
  });

  it('posts refresh token to the mobile reissue endpoint', async () => {
    jest.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        message: '토큰 재발급 성공',
        tokens: {
          tokenType: 'Bearer',
          accessToken: 'reissued-access-token',
          refreshToken: 'reissued-refresh-token',
          accessTokenExpiresIn: 3600,
          refreshTokenExpiresIn: 604800,
        },
      },
    });

    const result = await reissue('refresh-token');

    expect(apiClient.post).toHaveBeenCalledWith('/mobile/auth/reissue', {
      refreshToken: 'refresh-token',
    });
    expect(result.tokens.accessToken).toBe('reissued-access-token');
  });
});
