import axios, { AxiosHeaders } from 'axios';

import {
  clearAuthSession,
  getAccessToken,
  getAuthSession,
  updateStoredTokens,
} from '@/lib/auth/sessionStorage';
import { mapMobileTokens, reissueMobileTokens } from '@/lib/api/mobileAuth';
import { env } from '@/lib/env';
import { normalizeApiError } from '@/lib/api/errors';
import { useAuthStore } from '@/store/authStore';

const PUBLIC_AUTH_PATHS = new Set([
  '/auth/login',
  '/mobile/auth/login',
  '/mobile/auth/reissue',
  '/mobile/auth/logout',
  '/auth/signup',
  '/auth/email-domains',
  '/auth/send-verification/sign-up',
  '/auth/verify-code',
  '/auth/send-verification/password-reset',
  '/auth/password-reset',
]);

export const apiClient = axios.create({
  baseURL: env.apiBaseUrl,
  timeout: 10_000,
  headers: {
    Accept: 'application/json',
  },
});

type RetryableRequestConfig = {
  url?: string;
  headers?: AxiosHeaders;
  _retry?: boolean;
};

apiClient.interceptors.request.use(async (config) => {
  if (!config.url || PUBLIC_AUTH_PATHS.has(config.url)) {
    return config;
  }

  const accessToken = await getAccessToken();
  if (!accessToken) {
    return config;
  }

  config.headers.set('Authorization', `Bearer ${accessToken}`);
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const normalizedError = normalizeApiError(error);
    const isAuthFailure = normalizedError.status === 401;
    const originalConfig = error?.config as RetryableRequestConfig | undefined;
    const isPublicAuthRequest =
      typeof originalConfig?.url === 'string' && PUBLIC_AUTH_PATHS.has(originalConfig.url);

    if (isAuthFailure && !isPublicAuthRequest && originalConfig && !originalConfig._retry) {
      originalConfig._retry = true;

      const currentSession = await getAuthSession();
      const refreshToken = currentSession?.tokens.refreshToken;

      if (!refreshToken) {
        await clearAuthSession();
        useAuthStore.setState({
          isHydrated: true,
          isLoggedIn: false,
          user: null,
        });

        return Promise.reject(normalizedError);
      }

      try {
        const reissued = await reissueMobileTokens(refreshToken);
        const nextTokens = mapMobileTokens(reissued.tokens);
        await updateStoredTokens(nextTokens);

        const nextHeaders = AxiosHeaders.from(originalConfig.headers ?? {});
        nextHeaders.set(
          'Authorization',
          `${nextTokens.tokenType} ${nextTokens.accessToken}`,
        );
        originalConfig.headers = nextHeaders;

        return apiClient.request(originalConfig);
      } catch {
        await clearAuthSession();
        useAuthStore.setState({
          isHydrated: true,
          isLoggedIn: false,
          user: null,
        });

        return Promise.reject(normalizedError);
      }
    }

    if (isAuthFailure && !isPublicAuthRequest) {
      await clearAuthSession();
      useAuthStore.setState({
        isHydrated: true,
        isLoggedIn: false,
        user: null,
      });
    }

    return Promise.reject(normalizedError);
  },
);
