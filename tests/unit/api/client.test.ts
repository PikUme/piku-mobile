import { AxiosHeaders } from 'axios';
import * as SecureStore from 'expo-secure-store';

import { apiClient } from '@/lib/api/client';
import * as mobileAuthApi from '@/lib/api/mobileAuth';
import * as sessionStorage from '@/lib/auth/sessionStorage';
import { useAuthStore } from '@/store/authStore';

const requestHandler = (
  apiClient.interceptors.request as unknown as {
    handlers: { fulfilled: (value: unknown) => Promise<unknown> }[];
  }
).handlers[0].fulfilled;
const responseErrorHandler = (
  apiClient.interceptors.response as unknown as {
    handlers: { rejected: (error: unknown) => Promise<unknown> }[];
  }
).handlers[0].rejected;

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
    jest.spyOn(sessionStorage, 'getAuthSession').mockResolvedValue({
      user: { id: 'u1' },
      tokens: { accessToken: 'token-123' },
    } as any);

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
    const clearSpy = jest
      .spyOn(sessionStorage, 'clearAuthSession')
      .mockResolvedValue();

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
    const clearSpy = jest
      .spyOn(sessionStorage, 'clearAuthSession')
      .mockResolvedValue();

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
    const clearSpy = jest
      .spyOn(sessionStorage, 'clearAuthSession')
      .mockResolvedValue();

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
        accessTokenExpiresAt: Date.now() + 60_000,
        refreshTokenExpiresAt: Date.now() + 600_000,
      },
    });
    const updateTokensSpy = jest
      .spyOn(useAuthStore.getState(), 'updateTokens')
      .mockResolvedValue(true);
    const reissueSpy = jest
      .spyOn(mobileAuthApi, 'reissueMobileTokens')
      .mockResolvedValue({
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
        accessTokenExpiresAt: Date.now() + 60_000,
        refreshTokenExpiresAt: Date.now() + 600_000,
      },
    });
    const clearSpy = jest
      .spyOn(sessionStorage, 'clearAuthSession')
      .mockResolvedValue();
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

  it.each([undefined, 503])(
    'preserves the session if token refresh fails transiently with status %s',
    async (status) => {
      jest.spyOn(sessionStorage, 'getAuthSession').mockResolvedValue({
        user: { id: 'user-1', email: 'test@gmail.com', nickname: 'test' },
        tokens: { accessToken: 'expired', refreshToken: 'refresh' },
      } as any);
      jest.spyOn(mobileAuthApi, 'reissueMobileTokens').mockRejectedValue(
        Object.assign(new Error('temporarily unavailable'), { status }),
      );
      const clear = jest.spyOn(sessionStorage, 'clearAuthSession');

      await expect(
        responseErrorHandler({
          isAxiosError: true,
          config: {
            url: '/diary',
            headers: new AxiosHeaders({ Authorization: 'Bearer expired' }),
          },
          response: { status: 401 },
        }),
      ).rejects.toThrow('temporarily unavailable');

      expect(clear).not.toHaveBeenCalled();
      expect(useAuthStore.getState()).toMatchObject({
        isLoggedIn: true,
        user: { id: 'user-1' },
      });
    },
  );
});

async function loginClientFixture() {
  jest.restoreAllMocks();
  (SecureStore as typeof SecureStore & { __reset: () => void }).__reset();
  await useAuthStore.getState().login({
    user: { id: 'fixture-user', email: 'fixture@example.com', nickname: 'fixture' },
    tokens: {
      tokenType: 'Bearer', accessToken: 'fixture-access', refreshToken: 'fixture-refresh',
      accessTokenExpiresAt: Date.now() + 60_000, refreshTokenExpiresAt: Date.now() + 600_000,
    },
  });
}

it('derives bearer and its session identity from one storage snapshot', async () => {
  await loginClientFixture();
  jest.spyOn(sessionStorage, 'getAuthSession').mockResolvedValue({
    user: { id: 'u1' },
    tokens: {
      accessToken: 'snapshot-token',
      refreshToken: 'snapshot-refresh',
    },
  } as any);
  jest
    .spyOn(sessionStorage, 'getAccessToken')
    .mockResolvedValue('other-account-token');
  const result = (await requestHandler({
    url: '/diary',
    headers: new AxiosHeaders(),
  })) as { headers: AxiosHeaders; _sessionUserId?: string };
  expect(result.headers.get('Authorization')).toBe('Bearer snapshot-token');
  expect(result._sessionUserId).toBe('u1');
});

it('does not retry or overwrite tokens after the refresh belongs to an obsolete account', async () => {
  jest.restoreAllMocks();
  jest
    .spyOn(sessionStorage, 'getAuthSession')
    .mockResolvedValueOnce({
      user: { id: 'old' },
      tokens: { refreshToken: 'old-refresh' },
    } as any)
    .mockResolvedValue({
      user: { id: 'new' },
      tokens: { refreshToken: 'new-refresh' },
    } as any);
  jest
    .spyOn(mobileAuthApi, 'reissueMobileTokens')
    .mockResolvedValue({ tokens: { accessToken: 'old-access' } } as any);
  const update = jest.spyOn(useAuthStore.getState(), 'updateTokens');
  const request = jest.spyOn(apiClient, 'request');
  await expect(
    responseErrorHandler({
      isAxiosError: true,
      config: { url: '/diary' },
      response: { status: 401 },
    }),
  ).rejects.toMatchObject({ status: 401 });
  expect(update).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

describe('concurrent member token rotation', () => {
  const tokens = {
    tokenType: 'Bearer',
    accessToken: 'expired',
    refreshToken: 'refresh-old',
    accessTokenExpiresAt: Date.now() + 60_000,
    refreshTokenExpiresAt: Date.now() + 600_000,
  };
  const renewed = {
    tokenType: 'Bearer',
    accessToken: 'fresh',
    refreshToken: 'refresh-new',
    accessTokenExpiresIn: 3600,
    refreshTokenExpiresIn: 604800,
  };
  const unauthorized = (config: unknown) => ({
    isAxiosError: true,
    config,
    response: { status: 401 },
  });
  beforeEach(async () => {
    jest.restoreAllMocks();
    await useAuthStore.getState().login({
      user: { id: 'same-user', email: 'same@example.com', nickname: 'n' },
      tokens,
    });
  });
  afterEach(() => jest.restoreAllMocks());
  it('retries a late original 401 with the tokens already rotated by its sibling', async () => {
    const first = await requestHandler({
      url: '/diary',
      headers: new AxiosHeaders(),
    });
    const late = await requestHandler({
      url: '/friends',
      headers: new AxiosHeaders(),
    });
    const refresh = jest
      .spyOn(mobileAuthApi, 'reissueMobileTokens')
      .mockResolvedValue({ message: 'ok', tokens: renewed });
    const request = jest
      .spyOn(apiClient, 'request')
      .mockResolvedValue({ data: { ok: true } });
    await responseErrorHandler(unauthorized(first));
    await expect(
      responseErrorHandler(unauthorized(late)),
    ).resolves.toMatchObject({ data: { ok: true } });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(2);
    expect(
      (request.mock.calls[1][0] as { headers: AxiosHeaders }).headers.get(
        'Authorization',
      ),
    ).toBe('Bearer fresh');
  });
  it('shares a refresh and lets both simultaneous requests retry', async () => {
    const first = await requestHandler({
      url: '/diary',
      headers: new AxiosHeaders(),
    });
    const second = await requestHandler({
      url: '/friends',
      headers: new AxiosHeaders(),
    });
    let finishRefresh!: (value: any) => void;
    let signalStarted!: () => void;
    const started = new Promise<void>((resolve) => { signalStarted = resolve; });
    const refresh = jest
      .spyOn(mobileAuthApi, 'reissueMobileTokens')
      .mockImplementation(
        () =>
          new Promise((resolve) => {
            finishRefresh = resolve;
            signalStarted();
          }),
      );
    jest.spyOn(apiClient, 'request').mockResolvedValue({ data: { ok: true } });
    const results = Promise.all([
      responseErrorHandler(unauthorized(first)),
      responseErrorHandler(unauthorized(second)),
    ]);
    await Promise.race([
      started,
      results.then(() => { throw new Error('Requests completed before refresh started'); }),
    ]);
    finishRefresh({ message: 'ok', tokens: renewed });
    await expect(results).resolves.toHaveLength(2);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it('does not replay a stale request after logging into the same user again', async () => {
    const stale = await requestHandler({
      url: '/diary',
      headers: new AxiosHeaders(),
    });
    await useAuthStore
      .getState()
      .login({
        user: { id: 'same-user', email: 'same@example.com', nickname: 'n' },
        tokens: {
          ...tokens,
          accessToken: 'another-login',
          refreshToken: 'another-refresh',
        },
      });
    const refresh = jest.spyOn(mobileAuthApi, 'reissueMobileTokens');
    const request = jest.spyOn(apiClient, 'request');
    await expect(
      responseErrorHandler(unauthorized(stale)),
    ).rejects.toMatchObject({ status: 401 });
    expect(refresh).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });
});

it('reuses a rotated access token even when a legacy server keeps the refresh token', async () => {
  jest.restoreAllMocks();
  const session = {
    user: { id: 'legacy', email: 'legacy@example.com', nickname: 'legacy' },
    tokens: {
      tokenType: 'Bearer', accessToken: 'old-access', refreshToken: 'same-refresh',
      accessTokenExpiresAt: Date.now() + 60_000, refreshTokenExpiresAt: Date.now() + 600_000,
    },
  };
  await useAuthStore.getState().login(session);
  const first = await requestHandler({ url: '/diary', headers: new AxiosHeaders() });
  const late = await requestHandler({ url: '/friends', headers: new AxiosHeaders() });
  const refresh = jest.spyOn(mobileAuthApi, 'reissueMobileTokens').mockResolvedValue({
    message: 'ok',
    tokens: {
      tokenType: 'Bearer', accessToken: 'new-access', refreshToken: 'same-refresh',
      accessTokenExpiresIn: 60, refreshTokenExpiresIn: 600,
    },
  });
  const request = jest.spyOn(apiClient, 'request').mockResolvedValue({ data: {} });
  const failure = (config: unknown) => ({ isAxiosError: true, config, response: { status: 401 } });
  await responseErrorHandler(failure(first));
  await responseErrorHandler(failure(late));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledTimes(2);
  jest.restoreAllMocks();
});

it('rejects a successful response belonging to a previous login', async () => {
  await loginClientFixture();
  const responseHandler = (
    apiClient.interceptors.response as unknown as {
      handlers: { fulfilled: (value: unknown) => unknown }[];
    }
  ).handlers[0].fulfilled;
  const config = await requestHandler({ url: '/diary', headers: new AxiosHeaders() }) as {
    headers: AxiosHeaders; _sessionUserId?: string;
  };
  expect(config.headers.get('Authorization')).toBe('Bearer fixture-access');
  expect(config._sessionUserId).toBe('fixture-user');
  await useAuthStore.getState().logout();
  expect(() => responseHandler({ config, data: {} })).toThrow('회원 세션이 변경되었습니다.');
});

it('does not send the previous bearer while logout storage deletion is pending', async () => {
  const session = {
    user: { id: 'old', email: 'old@example.com', nickname: 'old' },
    tokens: {
      tokenType: 'Bearer', accessToken: 'old-access', refreshToken: 'old-refresh',
      accessTokenExpiresAt: Date.now() + 60_000, refreshTokenExpiresAt: Date.now() + 600_000,
    },
  };
  await useAuthStore.getState().login(session);
  const clear = sessionStorage.clearAuthSession;
  let finish!: () => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => { started = resolve; });
  jest.spyOn(sessionStorage, 'clearAuthSession').mockImplementation(async () => {
    started();
    await new Promise<void>((resolve) => { finish = resolve; });
    await clear();
  });
  const pending = useAuthStore.getState().logout();
  await ready;
  try {
    const config = await requestHandler({
      url: '/feed', headers: new AxiosHeaders({ Authorization: 'Bearer old-access' }),
    }) as { headers: AxiosHeaders; _sessionUserId?: string };
    expect(config.headers.get('Authorization')).toBeUndefined();
    expect(config._sessionUserId).toBeUndefined();
    await expect(responseErrorHandler({
      isAxiosError: true, config, response: { status: 401 },
    })).rejects.toMatchObject({ status: 401 });
    expect(useAuthStore.getState().needsLogin).toBe(false);
  } finally {
    finish();
    await pending;
    jest.restoreAllMocks();
  }
});

it('does not attach an old account while a new login is being persisted', async () => {
  const session = {
    user: { id: 'old', email: 'old@example.com', nickname: 'old' },
    tokens: {
      tokenType: 'Bearer', accessToken: 'old-access', refreshToken: 'old-refresh',
      accessTokenExpiresAt: Date.now() + 60_000, refreshTokenExpiresAt: Date.now() + 600_000,
    },
  };
  await useAuthStore.getState().login(session);
  const persist = sessionStorage.persistAuthSession;
  let finish!: () => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => { started = resolve; });
  jest.spyOn(sessionStorage, 'persistAuthSession').mockImplementation(async (next) => {
    started();
    await new Promise<void>((resolve) => { finish = resolve; });
    await persist(next);
  });
  const pending = useAuthStore.getState().login({
    ...session, user: { id: 'new', email: 'new@example.com', nickname: 'new' },
    tokens: { ...session.tokens, accessToken: 'new-access', refreshToken: 'new-refresh' },
  });
  await ready;
  try {
    const config = await requestHandler({ url: '/feed', headers: new AxiosHeaders() }) as {
      headers: AxiosHeaders;
    };
    expect(config.headers.get('Authorization')).toBeUndefined();
  } finally {
    finish();
    await pending;
    jest.restoreAllMocks();
  }
  const config = await requestHandler({ url: '/feed', headers: new AxiosHeaders() }) as {
    headers: AxiosHeaders;
  };
  expect(config.headers.get('Authorization')).toBe('Bearer new-access');
});

it.each(['before', 'during'])('ignores a late 401 from a request sent %s a failed refresh', async (timing) => {
  const session = {
    user: { id: 'race', email: 'race@example.com', nickname: 'race' },
    tokens: {
      tokenType: 'Bearer', accessToken: 'access', refreshToken: 'refresh',
      accessTokenExpiresAt: Date.now() + 60_000, refreshTokenExpiresAt: Date.now() + 600_000,
    },
  };
  await useAuthStore.getState().login(session);
  const makeConfig = () => requestHandler({ url: '/diary', headers: new AxiosHeaders() });
  const first = await makeConfig();
  let late: unknown;
  if (timing === 'before') late = await makeConfig();
  let started!: () => void;
  let fail!: (error: Error) => void;
  const ready = new Promise<void>((resolve) => { started = resolve; });
  const refresh = jest.spyOn(mobileAuthApi, 'reissueMobileTokens').mockImplementation(() =>
    new Promise((_, reject) => { fail = reject; started(); }),
  );
  const unauthorized = (config: unknown) => ({ isAxiosError: true, config, response: { status: 401 } });
  const firstResult = expect(responseErrorHandler(unauthorized(first))).rejects.toBeDefined();
  await ready;
  if (timing === 'during') late = await makeConfig();
  fail(Object.assign(new Error('unavailable'), { status: 503 }));
  await firstResult;
  await expect(responseErrorHandler(unauthorized(late))).rejects.toMatchObject({ status: 401 });
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
  expect(refresh).toHaveBeenCalledTimes(1);
  const fresh = await makeConfig();
  await expect(responseErrorHandler(unauthorized(fresh))).rejects.toMatchObject({ status: 401 });
  expect(useAuthStore.getState().isLoggedIn).toBe(false);
  expect(refresh).toHaveBeenCalledTimes(1);
  refresh.mockRestore();
});
