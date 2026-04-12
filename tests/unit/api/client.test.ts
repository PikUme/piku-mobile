import { AxiosHeaders } from 'axios';

import { apiClient } from '@/lib/api/client';
import * as mobileAuthApi from '@/lib/api/mobileAuth';
import * as sessionStorage from '@/lib/auth/sessionStorage';
import { useAuthStore } from '@/store/authStore';

const requestHandler = (apiClient.interceptors.request as unknown as {
  handlers: Array<{ fulfilled: (value: unknown) => Promise<unknown> }>;
}).handlers[0].fulfilled;
const responseErrorHandler = (apiClient.interceptors.response as unknown as {
  handlers: Array<{ rejected: (error: unknown) => Promise<unknown> }>;
}).handlers[0].rejected;

describe('apiClient interceptors', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    useAuthStore.setState({
      isHydrated: true,
      isLoggedIn: true,
      user: {
        id: 'user-1',
        email: 'test@gmail.com',
        nickname: 'test',
        avatar: '',
      },
    });
  });

  it('adds the Authorization header to private requests', async () => {
    jest.spyOn(sessionStorage, 'getAccessToken').mockResolvedValue('token-123');

    const config = (await requestHandler({
      url: '/diary',
      headers: new AxiosHeaders(),
    })) as { headers: AxiosHeaders };

    expect(config.headers.get('Authorization')).toBe('Bearer token-123');
  });

  it('skips the Authorization header for public auth requests', async () => {
    jest.spyOn(sessionStorage, 'getAccessToken').mockResolvedValue('token-123');

    const config = (await requestHandler({
      url: '/auth/login',
      headers: new AxiosHeaders(),
    })) as { headers: AxiosHeaders };

    expect(config.headers.get('Authorization')).toBeUndefined();
  });

  it('clears the local session on private 401 responses', async () => {
    const clearSpy = jest.spyOn(sessionStorage, 'clearAuthSession').mockResolvedValue();

    await expect(
      responseErrorHandler({
        isAxiosError: true,
        message: 'Request failed with status code 401',
        code: 'ERR_BAD_REQUEST',
        config: { url: '/diary' },
        response: {
          status: 401,
          data: {
            message: '세션이 만료되었습니다.',
          },
        },
      }),
    ).rejects.toMatchObject({
      message: '세션이 만료되었습니다.',
      status: 401,
    });

    expect(clearSpy).toHaveBeenCalled();
    expect(useAuthStore.getState()).toMatchObject({
      isLoggedIn: false,
      user: null,
    });
  });

  it('does not clear the session for private 403 responses', async () => {
    const clearSpy = jest.spyOn(sessionStorage, 'clearAuthSession').mockResolvedValue();

    await expect(
      responseErrorHandler({
        isAxiosError: true,
        message: 'Forbidden',
        code: 'ERR_BAD_REQUEST',
        config: { url: '/users/user-2' },
        response: {
          status: 403,
          data: {
            type: 'https://api.pikume.com/problems/diary/forbidden',
            detail: '권한이 없습니다.',
          },
        },
      }),
    ).rejects.toMatchObject({
      message: '권한이 없습니다.',
      status: 403,
      type: 'https://api.pikume.com/problems/diary/forbidden',
    });

    expect(clearSpy).not.toHaveBeenCalled();
    expect(useAuthStore.getState()).toMatchObject({
      isLoggedIn: true,
      user: {
        id: 'user-1',
      },
    });
  });

  it('does not clear the session for public auth failures', async () => {
    const clearSpy = jest.spyOn(sessionStorage, 'clearAuthSession').mockResolvedValue();

    await expect(
      responseErrorHandler({
        isAxiosError: true,
        message: 'Unauthorized',
        code: 'ERR_BAD_REQUEST',
        config: { url: '/auth/login' },
        response: {
          status: 401,
          data: {
            message: '로그인에 실패했습니다.',
          },
        },
      }),
    ).rejects.toMatchObject({
      message: '로그인에 실패했습니다.',
      status: 401,
    });

    expect(clearSpy).not.toHaveBeenCalled();
    expect(useAuthStore.getState().isLoggedIn).toBe(true);
  });

  it('reissues tokens and retries the original request once on private 401 responses', async () => {
    jest.spyOn(sessionStorage, 'getAuthSession').mockResolvedValue({
      user: {
        id: 'user-1',
        email: 'test@gmail.com',
        nickname: 'test',
        avatar: '',
      },
      tokens: {
        tokenType: 'Bearer',
        accessToken: 'expired-token',
        refreshToken: 'refresh-token',
        accessTokenExpiresAt: 1_800_000_000_000,
        refreshTokenExpiresAt: 1_800_604_800_000,
      },
    });
    const updateTokensSpy = jest.spyOn(sessionStorage, 'updateStoredTokens').mockResolvedValue();
    const reissueSpy = jest.spyOn(mobileAuthApi, 'reissueMobileTokens').mockResolvedValue({
      message: '토큰 재발급 성공',
      tokens: {
        tokenType: 'Bearer',
        accessToken: 'new-access-token',
        refreshToken: 'new-refresh-token',
        accessTokenExpiresIn: 3600,
        refreshTokenExpiresIn: 604800,
      },
    });
    const requestSpy = jest.spyOn(apiClient, 'request').mockResolvedValue({
      data: { ok: true },
      status: 200,
      statusText: 'OK',
      headers: {},
      config: {},
    });

    const result = await responseErrorHandler({
      isAxiosError: true,
      message: 'Unauthorized',
      code: 'ERR_BAD_REQUEST',
      config: {
        url: '/diary',
        headers: new AxiosHeaders({ Authorization: 'Bearer expired-token' }),
      },
      response: {
        status: 401,
        data: {
          type: 'https://api.pikume.com/problems/security/invalid-access-token',
          detail: '액세스 토큰이 만료되었습니다.',
        },
      },
    });

    expect(reissueSpy).toHaveBeenCalledWith('refresh-token');
    expect(updateTokensSpy).toHaveBeenCalled();
    expect(requestSpy).toHaveBeenCalled();
    expect(result).toMatchObject({ data: { ok: true } });
  });

  it('clears the session if token reissue fails', async () => {
    jest.spyOn(sessionStorage, 'getAuthSession').mockResolvedValue({
      user: {
        id: 'user-1',
        email: 'test@gmail.com',
        nickname: 'test',
        avatar: '',
      },
      tokens: {
        tokenType: 'Bearer',
        accessToken: 'expired-token',
        refreshToken: 'refresh-token',
        accessTokenExpiresAt: 1_800_000_000_000,
        refreshTokenExpiresAt: 1_800_604_800_000,
      },
    });
    const clearSpy = jest.spyOn(sessionStorage, 'clearAuthSession').mockResolvedValue();
    jest.spyOn(mobileAuthApi, 'reissueMobileTokens').mockRejectedValue(
      Object.assign(new Error('리프레시 토큰이 유효하지 않습니다.'), {
        status: 401,
        type: 'https://api.pikume.com/problems/security/invalid-refresh-token',
      }),
    );

    await expect(
      responseErrorHandler({
        isAxiosError: true,
        message: 'Unauthorized',
        code: 'ERR_BAD_REQUEST',
        config: {
          url: '/diary',
          headers: new AxiosHeaders({ Authorization: 'Bearer expired-token' }),
        },
        response: {
          status: 401,
          data: {
            type: 'https://api.pikume.com/problems/security/invalid-access-token',
            detail: '액세스 토큰이 만료되었습니다.',
          },
        },
      }),
    ).rejects.toMatchObject({
      status: 401,
      message: '액세스 토큰이 만료되었습니다.',
    });

    expect(clearSpy).toHaveBeenCalled();
    expect(useAuthStore.getState().isLoggedIn).toBe(false);
  });
});
