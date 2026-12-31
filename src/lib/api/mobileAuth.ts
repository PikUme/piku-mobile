import axios from 'axios';

import { getStoredDeviceId } from '@/lib/auth/sessionStorage';
import { env } from '@/lib/env';
import type { AuthTokens } from '@/types/auth';

export interface MobileAuthTokensResponse {
  tokenType: string;
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresIn: number;
  refreshTokenExpiresIn: number;
}

export interface MobileReissueResponse {
  message: string;
  tokens: MobileAuthTokensResponse;
}

export class InvalidMobileTokensError extends Error {
  constructor() {
    super('인증 응답을 확인할 수 없습니다. 다시 로그인해 주세요.');
  }
}

export const mobileAuthClient = axios.create({
  baseURL: env.apiBaseUrl,
  timeout: 10_000,
  headers: { Accept: 'application/json' },
});

export function mapMobileTokens(tokens: unknown, now = Date.now()): AuthTokens {
  if (!tokens || typeof tokens !== 'object') throw new InvalidMobileTokensError();
  const value = tokens as Partial<MobileAuthTokensResponse>;
  const validString = (item: unknown): item is string =>
    typeof item === 'string' && item.trim().length > 0;
  const validSeconds = (item: unknown): item is number =>
    typeof item === 'number' && Number.isSafeInteger(item) && item > 0 &&
    Number.isSafeInteger(now + item * 1000);
  if (
    !validString(value.tokenType) || value.tokenType.toLowerCase() !== 'bearer' ||
    !validString(value.accessToken) || !validString(value.refreshToken) ||
    !validSeconds(value.accessTokenExpiresIn) || !validSeconds(value.refreshTokenExpiresIn)
  ) throw new InvalidMobileTokensError();
  return {
    tokenType: value.tokenType,
    accessToken: value.accessToken,
    refreshToken: value.refreshToken,
    accessTokenExpiresAt: now + value.accessTokenExpiresIn * 1000,
    refreshTokenExpiresAt: now + value.refreshTokenExpiresIn * 1000,
  };
}

export async function reissueMobileTokens(refreshToken: string, sessionDeviceId?: string): Promise<MobileReissueResponse> {
  const deviceId = sessionDeviceId ?? await getStoredDeviceId();
  const response = await mobileAuthClient.post<MobileReissueResponse>(
    '/mobile/auth/reissue',
    { refreshToken },
    { headers: deviceId ? { 'Device-Id': deviceId } : {} },
  );
  return response.data;
}
