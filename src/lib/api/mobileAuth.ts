import axios from 'axios';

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

export const mobileAuthClient = axios.create({
  baseURL: env.apiBaseUrl,
  timeout: 10_000,
  headers: {
    Accept: 'application/json',
  },
});

export function mapMobileTokens(
  tokens: MobileAuthTokensResponse,
  now = Date.now(),
): AuthTokens {
  return {
    tokenType: tokens.tokenType,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    accessTokenExpiresAt: now + tokens.accessTokenExpiresIn * 1000,
    refreshTokenExpiresAt: now + tokens.refreshTokenExpiresIn * 1000,
  };
}

export async function reissueMobileTokens(
  refreshToken: string,
): Promise<MobileReissueResponse> {
  const response = await mobileAuthClient.post<MobileReissueResponse>(
    '/mobile/auth/reissue',
    {
      refreshToken,
    },
  );

  return response.data;
}
