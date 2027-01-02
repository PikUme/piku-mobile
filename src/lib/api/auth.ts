import { apiClient } from '@/lib/api/client';
import { getAuthSession, getOrCreateDeviceId, getStoredDeviceId } from '@/lib/auth/sessionStorage';
import {
  mapMobileTokens,
  reissueMobileTokens,
  type MobileAuthTokensResponse,
  type MobileReissueResponse,
} from '@/lib/api/mobileAuth';
import { normalizeAuthUser } from '@/lib/auth/normalizeAuthUser';
import {
  parseSendSignUpVerificationResponse,
  parseVerifySignUpEmailResponse,
  parseRetryAfterSeconds,
  requireFutureEmailVerificationDeadline,
  EmailVerificationProtocolError,
  type SendSignUpVerificationResponse,
  type VerifySignUpEmailResponse,
} from '@/lib/auth/emailVerification';
import { env } from '@/lib/env';
import type { ApiError } from '@/lib/api/errors';
import type {
  AuthSession,
  EmailVerificationPayload,
  LoginPayload,
  PasswordResetPayload,
  SignupPayload,
} from '@/types/auth';

interface MobileAuthResponse {
  message: string;
  user: {
    id: string;
    email?: string;
    nickname: string;
    avatar?: string;
    avatarUrl?: string;
    avatarPath?: string;
  };
  tokens: MobileAuthTokensResponse;
}

const LOCAL_MOCK_LOGIN = {
  email: 'test@gmail.com',
  password: '1',
  session: {
    user: {
      id: 'user-1',
      email: 'test@gmail.com',
      nickname: 'test',
      avatar: '',
    },
    tokens: {
      tokenType: 'Bearer',
      accessToken: 'local-mock-access-token',
      refreshToken: 'local-mock-refresh-token',
      accessTokenExpiresAt: Date.now() + 3_600_000,
      refreshTokenExpiresAt: Date.now() + 604_800_000,
    },
  },
} satisfies {
  email: string;
  password: string;
  session: AuthSession;
};

const LOCAL_ALLOWED_EMAIL_DOMAINS = [
  'example.com',
  'gmail.com',
  'naver.com',
  'kakao.com',
];

const LOCAL_SIGNUP_VERIFICATION_CODE = '123456';
const localVerifiedEmails = new Set<string>();
const localPasswordResetVerifiedEmails = new Set<string>();
const shouldUseLocalMock =
  process.env.NODE_ENV !== 'test' &&
  env.appEnv === 'local' &&
  (env.apiBaseUrl.includes('localhost') ||
    env.apiBaseUrl.includes('api.example.com'));

const isRecoverableLocalNetworkError = (error: unknown) => {
  if (env.appEnv !== 'local') {
    return false;
  }

  const apiError = error as ApiError;
  if (typeof apiError?.status === 'number') {
    return false;
  }

  return (
    apiError?.code === 'ERR_NETWORK' ||
    apiError?.code === 'ECONNABORTED' ||
    apiError?.message === 'Network Error' ||
    apiError?.message?.toLowerCase().includes('timeout') === true
  );
};

const normalizeEmail = (email: string) => email.trim().toLowerCase();

const getEmailDomain = (email: string) => normalizeEmail(email).split('@')[1] ?? '';

const loginWithLocalMock = async ({
  email,
  password,
}: LoginPayload): Promise<AuthSession> => {
  await Promise.resolve();

  if (
    email.trim().toLowerCase() !== LOCAL_MOCK_LOGIN.email ||
    password !== LOCAL_MOCK_LOGIN.password
  ) {
    throw new Error('이메일 또는 비밀번호를 확인해 주세요.');
  }

  return LOCAL_MOCK_LOGIN.session;
};

export async function login(payload: LoginPayload): Promise<AuthSession> {
  if (shouldUseLocalMock) {
    return loginWithLocalMock(payload);
  }

  try {
    const deviceId = await getOrCreateDeviceId();
    const response = await apiClient.post<MobileAuthResponse>('/mobile/auth/login', payload, {
      headers: {
        'Device-Id': deviceId,
      },
    });

    const user = response.data?.user;
    const tokens = response.data?.tokens;

    if (!user || typeof user.id !== 'string' || !user.id.trim() ||
        typeof user.nickname !== 'string' || !user.nickname.trim() || !tokens) {
      throw new Error('Login payload is incomplete.');
    }

    return {
      user: normalizeAuthUser(user),
      tokens: mapMobileTokens(tokens),
      deviceId,
    };
  } catch (error) {
    if (isRecoverableLocalNetworkError(error)) {
      return loginWithLocalMock(payload);
    }

    throw error;
  }
}

export async function reissue(refreshToken: string): Promise<MobileReissueResponse> {
  return reissueMobileTokens(refreshToken);
}

async function localSendSignUpVerificationEmail(email: string) {
  await Promise.resolve();

  const normalizedEmail = normalizeEmail(email);
  const domain = getEmailDomain(normalizedEmail);

  if (!LOCAL_ALLOWED_EMAIL_DOMAINS.includes(domain)) {
    throw new Error('허용되지 않은 이메일 도메인입니다.');
  }

  return { message: '회원가입 인증 이메일이 발송되었습니다.' };
}

async function localVerifyCode({
  email,
  code,
}: EmailVerificationPayload) {
  await Promise.resolve();

  if (code.trim() !== LOCAL_SIGNUP_VERIFICATION_CODE) {
    throw new Error('인증코드가 올바르지 않습니다.');
  }

  localVerifiedEmails.add(normalizeEmail(email));
  return { message: '이메일 인증이 완료되었습니다.' };
}

async function localSignup(payload: SignupPayload) {
  await Promise.resolve();

  const normalizedEmail = normalizeEmail(payload.email);
  if (payload.agreements?.terms !== true || payload.agreements?.privacy !== true) {
    throw new Error('이용약관과 개인정보 처리방침에 동의해주세요.');
  }
  if (!localVerifiedEmails.has(normalizedEmail)) {
    throw new Error('이메일 인증을 완료해주세요.');
  }

  return { message: '회원가입 성공' };
}

async function localSendPasswordResetVerificationEmail(email: string) {
  await Promise.resolve();

  const normalizedEmail = normalizeEmail(email);
  const domain = getEmailDomain(normalizedEmail);

  if (!LOCAL_ALLOWED_EMAIL_DOMAINS.includes(domain)) {
    throw new Error('허용되지 않은 이메일 도메인입니다.');
  }
  if (normalizedEmail !== LOCAL_MOCK_LOGIN.email) {
    throw new Error('등록되지 않은 이메일입니다.');
  }

  return { message: '비밀번호 재설정 인증 이메일이 발송되었습니다.' };
}

async function localVerifyPasswordResetCode({
  email,
  code,
}: EmailVerificationPayload) {
  await Promise.resolve();

  if (code.trim() !== LOCAL_SIGNUP_VERIFICATION_CODE) {
    throw new Error('인증코드가 올바르지 않습니다.');
  }
  if (normalizeEmail(email) !== LOCAL_MOCK_LOGIN.email) {
    throw new Error('등록되지 않은 이메일입니다.');
  }

  localPasswordResetVerifiedEmails.add(normalizeEmail(email));
  return { message: '비밀번호 재설정 인증이 완료되었습니다.' };
}

async function localResetPassword(payload: PasswordResetPayload) {
  await Promise.resolve();

  const normalizedEmail = normalizeEmail(payload.email);
  if (!localPasswordResetVerifiedEmails.has(normalizedEmail)) {
    throw new Error('이메일 인증을 완료해주세요.');
  }

  return { message: '비밀번호가 재설정되었습니다.' };
}

export async function getAllowedEmailDomains(): Promise<string[]> {
  if (shouldUseLocalMock) {
    return LOCAL_ALLOWED_EMAIL_DOMAINS;
  }

  try {
    const response = await apiClient.get<string[]>('/auth/email-domains');
    return response.data;
  } catch (error) {
    if (isRecoverableLocalNetworkError(error)) {
      return LOCAL_ALLOWED_EMAIL_DOMAINS;
    }

    throw error;
  }
}

export async function sendSignUpVerificationEmail(
  email: string,
): Promise<SendSignUpVerificationResponse> {
  if (shouldUseLocalMock) {
    return parseSendSignUpVerificationResponse(
      await localSendSignUpVerificationEmail(email),
    );
  }

  try {
    const response = await apiClient.post<unknown>('/auth/send-verification/sign-up', {
      email: normalizeEmail(email),
    });
    const parsed = parseSendSignUpVerificationResponse(response.data);
    if (parsed.resendAvailableAt !== undefined) return parsed;
    const responseHeaders = (response.headers ?? {}) as unknown as {
      get?: (name: string) => unknown;
      [name: string]: unknown;
    };
    const retryAfter = parseRetryAfterSeconds(
      responseHeaders.get?.('Retry-After') ??
        responseHeaders['retry-after'] ??
        responseHeaders['Retry-After'],
    );
    return retryAfter
      ? { ...parsed, resendAvailableAt: Date.now() + retryAfter * 1000 }
      : parsed;
  } catch (error) {
    if (isRecoverableLocalNetworkError(error)) {
      return parseSendSignUpVerificationResponse(
        await localSendSignUpVerificationEmail(email),
      );
    }

    throw error;
  }
}

export async function verifyEmailCode(
  payload: EmailVerificationPayload,
): Promise<VerifySignUpEmailResponse> {
  if (shouldUseLocalMock) {
    if (payload.type === 'PASSWORD_RESET') {
      return localVerifyPasswordResetCode(payload);
    }

    return parseVerifySignUpEmailResponse(await localVerifyCode(payload));
  }

  try {
    const response = await apiClient.post<unknown>('/auth/verify-code', {
      ...payload,
      email: normalizeEmail(payload.email),
    });
    return payload.type === 'SIGN_UP'
      ? parseVerifySignUpEmailResponse(response.data)
      : response.data as { message: string };
  } catch (error) {
    if (isRecoverableLocalNetworkError(error)) {
      if (payload.type === 'PASSWORD_RESET') {
        return localVerifyPasswordResetCode(payload);
      }

      return parseVerifySignUpEmailResponse(await localVerifyCode(payload));
    }

    throw error;
  }
}

export async function signup(payload: SignupPayload) {
  if (shouldUseLocalMock) {
    return localSignup(payload);
  }

  const response = await apiClient.post('/auth/signup', {
    email: normalizeEmail(payload.email),
    password: payload.password,
    nickname: payload.nickname.trim(),
    fixedCharacterId: Number(payload.character),
    agreements: payload.agreements,
    ...(payload.emailVerificationToken
      ? { emailVerificationToken: payload.emailVerificationToken }
      : {}),
  });
  return response.data;
}

export async function reserveSignUpNickname(payload: {
  emailVerificationToken: string;
  nickname: string;
}): Promise<{ nickname: string; expiresAt: number }> {
  const response = await apiClient.post<unknown>(
    '/auth/signup/nickname-reservations',
    {
      emailVerificationToken: payload.emailVerificationToken,
      nickname: payload.nickname.trim(),
    },
  );
  const data = response.data;
  if (
    typeof data !== 'object' ||
    data === null ||
    typeof (data as Record<string, unknown>).nickname !== 'string'
  ) {
    throw new EmailVerificationProtocolError('닉네임 예약 응답을 확인할 수 없습니다.');
  }
  const reservation = data as { nickname: string; expiresAt?: unknown };
  return {
    nickname: reservation.nickname,
    expiresAt: requireFutureEmailVerificationDeadline(reservation.expiresAt),
  };
}

export async function sendPasswordResetVerificationEmail(email: string) {
  if (shouldUseLocalMock) {
    return localSendPasswordResetVerificationEmail(email);
  }

  try {
    const response = await apiClient.post('/auth/send-verification/password-reset', {
      email: normalizeEmail(email),
    });
    return response.data;
  } catch (error) {
    if (isRecoverableLocalNetworkError(error)) {
      return localSendPasswordResetVerificationEmail(email);
    }

    throw error;
  }
}

export async function resetPassword(payload: PasswordResetPayload) {
  if (shouldUseLocalMock) {
    return localResetPassword(payload);
  }

  try {
    const response = await apiClient.post('/auth/password-reset', {
      email: normalizeEmail(payload.email),
      password: payload.password,
    });
    return response.data;
  } catch (error) {
    if (isRecoverableLocalNetworkError(error)) {
      return localResetPassword(payload);
    }

    throw error;
  }
}

export async function logout(capturedRefreshToken?: string | null, capturedDeviceId?: string) {
  const session = capturedRefreshToken === undefined ? await getAuthSession() : null;
  const refreshToken = capturedRefreshToken === undefined ? session?.tokens.refreshToken : capturedRefreshToken;

  if (!refreshToken) {
    throw new Error('서버 로그아웃에 필요한 세션을 확인할 수 없습니다.');
  }

  const deviceId = capturedDeviceId ?? session?.deviceId ?? await getStoredDeviceId();
  const response = await apiClient.post('/mobile/auth/logout', {
    refreshToken,
  }, { headers: deviceId ? { 'Device-Id': deviceId } : {} });

  return response.data;
}
