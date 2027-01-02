import * as SecureStore from 'expo-secure-store';
import { apiClient } from '@/lib/api/client';
import { mobileAuthClient } from '@/lib/api/mobileAuth';
import {
  login,
  logout,
  reissue,
  reserveSignUpNickname,
  sendSignUpVerificationEmail,
  signup,
  verifyEmailCode,
} from '@/lib/api/auth';

jest.mock('@/lib/auth/sessionStorage', () => ({
  ...jest.requireActual('@/lib/auth/sessionStorage'),
  getOrCreateDeviceId: jest.fn().mockResolvedValue('device-1'),
}));

describe('auth api', () => {
  const sessionStorage = jest.requireActual('@/lib/auth/sessionStorage') as typeof import('@/lib/auth/sessionStorage');

  beforeEach(() => {
    (SecureStore as typeof SecureStore & { __reset: () => void }).__reset();
  });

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
    jest.spyOn(mobileAuthClient, 'post').mockResolvedValue({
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

    await SecureStore.setItemAsync('pikume.device.id', 'device-1');
    const result = await reissue('refresh-token');

    expect(mobileAuthClient.post).toHaveBeenCalledWith('/mobile/auth/reissue', {
      refreshToken: 'refresh-token',
    }, { headers: { 'Device-Id': expect.any(String) } });
    expect(result.tokens.accessToken).toBe('reissued-access-token');
  });

  it('posts refresh token to the mobile logout endpoint when a session exists', async () => {
    await sessionStorage.persistAuthSession({
      deviceId: 'device-1',
      user: {
        id: 'user-1',
        email: 'test@gmail.com',
        nickname: 'test',
      },
      tokens: {
        tokenType: 'Bearer',
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        accessTokenExpiresAt: 1_800_000_000_000,
        refreshTokenExpiresAt: 1_800_604_800_000,
      },
    });
    jest.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        message: '로그아웃 완료',
      },
    });

    const result = await logout();

    expect(apiClient.post).toHaveBeenCalledWith('/mobile/auth/logout', {
      refreshToken: 'refresh-token',
    }, { headers: { 'Device-Id': expect.any(String) } });
    expect(result).toEqual({ message: '로그아웃 완료' });
  });

  it('preserves legacy message-only signup verification responses', async () => {
    jest.spyOn(apiClient, 'post').mockResolvedValue({ data: { message: 'sent' } });
    await expect(sendSignUpVerificationEmail(' TEST@example.com ')).resolves.toEqual({
      message: 'sent',
    });
    expect(apiClient.post).toHaveBeenCalledWith('/auth/send-verification/sign-up', {
      email: 'test@example.com',
    });

    await expect(
      verifyEmailCode({ email: 'TEST@example.com', code: '123456', type: 'SIGN_UP' }),
    ).resolves.toEqual({ message: 'sent' });
    expect(apiClient.post).toHaveBeenLastCalledWith('/auth/verify-code', {
      email: 'test@example.com',
      code: '123456',
      type: 'SIGN_UP',
    });
  });

  it('prefers the server resend deadline and uses Retry-After only as a fallback', async () => {
    const deadline = '2099-01-01T00:01:00';
    const postSpy = jest.spyOn(apiClient, 'post');
    postSpy.mockResolvedValueOnce({
      data: {
        message: 'sent',
        expiresAt: '2099-01-01T00:05:00',
        resendAvailableAt: deadline,
      },
      headers: { 'retry-after': '2' },
    } as any);
    await expect(sendSignUpVerificationEmail('test@example.com')).resolves.toMatchObject({
      resendAvailableAt: Date.parse(`${deadline}+09:00`),
    });

    const before = Date.now();
    postSpy.mockResolvedValueOnce({
      data: { message: 'sent', expiresAt: '2099-01-01T00:05:00' },
      headers: { 'retry-after': '1.2' },
    } as any);
    const fallback = await sendSignUpVerificationEmail('test@example.com');
    expect(fallback.resendAvailableAt).toBeGreaterThanOrEqual(before + 2000);
    expect(fallback.resendAvailableAt).toBeLessThanOrEqual(Date.now() + 2000);
  });

  it('returns tokenized verification payloads and adds the proof only to legacy signup body', async () => {
    jest.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        message: 'verified',
        emailVerificationToken: 'short-lived-token',
        expiresAt: '2099-01-01T00:00:00',
      },
    });
    const result = await verifyEmailCode({
      email: 'test@example.com',
      code: '123456',
      type: 'SIGN_UP',
    });
    expect(result).toMatchObject({
      message: 'verified',
      emailVerificationToken: 'short-lived-token',
      expiresAt: expect.any(Number),
    });

    jest.spyOn(apiClient, 'post').mockResolvedValue({ data: { message: 'created' } });
    await signup({
      email: 'test@example.com',
      password: 'password123!',
      nickname: 'tester',
      character: '1',
      agreements: { terms: true, privacy: true },
      emailVerificationToken: result.emailVerificationToken,
    });
    expect(apiClient.post).toHaveBeenLastCalledWith('/auth/signup', {
      email: 'test@example.com',
      password: 'password123!',
      nickname: 'tester',
      fixedCharacterId: 1,
      agreements: { terms: true, privacy: true },
      emailVerificationToken: 'short-lived-token',
    });
  });

  it('does not send a token field for legacy signup requests or alter password-reset verification', async () => {
    const postSpy = jest.spyOn(apiClient, 'post').mockResolvedValue({
      data: { message: 'verified' },
    });
    await verifyEmailCode({
      email: 'test@example.com',
      code: '123456',
      type: 'PASSWORD_RESET',
    });
    expect(postSpy).toHaveBeenCalledWith('/auth/verify-code', {
      email: 'test@example.com',
      code: '123456',
      type: 'PASSWORD_RESET',
    });
    await signup({
      email: 'test@example.com',
      password: 'password123!',
      nickname: 'tester',
      character: '1',
      agreements: { terms: true, privacy: true },
    });
    expect(postSpy).toHaveBeenLastCalledWith('/auth/signup', {
      email: 'test@example.com',
      password: 'password123!',
      nickname: 'tester',
      fixedCharacterId: 1,
      agreements: { terms: true, privacy: true },
    });
  });

  it('propagates signup network failures without a mock fallback or retry', async () => {
    const failure = Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
    const postSpy = jest.spyOn(apiClient, 'post').mockRejectedValue(failure);
    await expect(signup({
      email: 'test@example.com', password: 'password123!', nickname: 'tester',
      character: '1', agreements: { terms: true, privacy: true },
    })).rejects.toBe(failure);
    expect(postSpy).toHaveBeenCalledTimes(1);
  });

  it('reserves a signup nickname with the email verification proof and parses expiry', async () => {
    const postSpy = jest.spyOn(apiClient, 'post').mockResolvedValue({
      data: { nickname: 'tester', expiresAt: '2099-01-01T00:03:00' },
    });

    const reservation = await reserveSignUpNickname({
      emailVerificationToken: 'short-lived-token',
      nickname: ' tester ',
    });

    expect(postSpy).toHaveBeenCalledWith('/auth/signup/nickname-reservations', {
      emailVerificationToken: 'short-lived-token',
      nickname: 'tester',
    });
    expect(reservation.expiresAt).toBe(Date.parse('2099-01-01T00:03:00+09:00'));
  });
});
