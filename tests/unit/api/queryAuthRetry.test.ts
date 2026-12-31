import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import * as SecureStore from 'expo-secure-store';
import { QueryClient } from '@tanstack/react-query';

import { apiClient } from '@/lib/api/client';
import { mobileAuthClient } from '@/lib/api/mobileAuth';
import { queryClient } from '@/lib/queryClient';
import * as sessionStorage from '@/lib/auth/sessionStorage';
import { useAuthStore } from '@/store/authStore';

const failure = (config: InternalAxiosRequestConfig, status: number) =>
  new AxiosError('Request failed', 'ERR_BAD_RESPONSE', config, undefined, {
    status, statusText: 'Error', data: {}, headers: {}, config,
  });

const session = () => ({
  user: { id: 'u1', email: 'u1@example.com', nickname: 'u1' },
  tokens: {
    tokenType: 'Bearer', accessToken: 'access', refreshToken: 'refresh',
    accessTokenExpiresAt: Date.now() + 60_000, refreshTokenExpiresAt: Date.now() + 600_000,
  },
});

const originalApi = apiClient.defaults.adapter;
const originalAuth = mobileAuthClient.defaults.adapter;

beforeEach(async () => {
  (SecureStore as typeof SecureStore & { __reset: () => void }).__reset();
  queryClient.clear();
  await useAuthStore.getState().login(session());
});

afterEach(async () => {
  await new Promise<void>((resolve) => setImmediate(resolve));
  jest.restoreAllMocks();
  apiClient.defaults.adapter = originalApi;
  mobileAuthClient.defaults.adapter = originalAuth;
  queryClient.clear();
});

it('does not retry a query after an uncertain refresh failure', async () => {
  const requests = jest.fn((config: InternalAxiosRequestConfig) => { throw failure(config, 401); });
  const refresh = jest.fn((config: InternalAxiosRequestConfig) => { throw failure(config, 503); });
  apiClient.defaults.adapter = requests as AxiosAdapter;
  mobileAuthClient.defaults.adapter = refresh as AxiosAdapter;

  await expect(queryClient.fetchQuery({
    queryKey: ['auth-retry'], queryFn: () => apiClient.get('/private'), retryDelay: 0,
  })).rejects.toMatchObject({ status: 503, authRetryBlocked: true });
  expect(requests).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
});

it('keeps the default single retry for ordinary query failures', async () => {
  const requests = jest.fn((config: InternalAxiosRequestConfig) => { throw failure(config, 503); });
  apiClient.defaults.adapter = requests as AxiosAdapter;

  await expect(queryClient.fetchQuery({
    queryKey: ['ordinary-retry'], queryFn: () => apiClient.get('/private'), retryDelay: 0,
  })).rejects.toMatchObject({ status: 503 });
  expect(requests).toHaveBeenCalledTimes(2);
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
});

it('does not retry the query after its authenticated request has already retried', async () => {
  const requests = jest.fn((config: InternalAxiosRequestConfig) => {
    throw failure(config, requests.mock.calls.length === 1 ? 401 : 503);
  });
  const refresh = jest.fn(async (config: InternalAxiosRequestConfig) => ({
    status: 200, statusText: 'OK', headers: {}, config,
    data: { tokens: { tokenType: 'Bearer', accessToken: 'next', refreshToken: 'next-refresh',
      accessTokenExpiresIn: 60, refreshTokenExpiresIn: 600 } },
  }));
  apiClient.defaults.adapter = requests as AxiosAdapter;
  mobileAuthClient.defaults.adapter = refresh as AxiosAdapter;

  await expect(queryClient.fetchQuery({
    queryKey: ['retried-request'], queryFn: () => apiClient.get('/private'), retryDelay: 0,
  })).rejects.toMatchObject({ status: 503, authRetryBlocked: true });
  expect(requests).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
});

it.each([503, 401])('blocks query retries after a retried %s and a storage read failure', async (status) => {
  const read = jest.spyOn(sessionStorage, 'getAuthSession');
  const requests = jest.fn((config: InternalAxiosRequestConfig) => {
    const count = requests.mock.calls.length;
    if (count === 1) throw failure(config, 401);
    if (count === 2) {
      read.mockRejectedValueOnce(new Error('storage unavailable'));
      throw failure(config, status);
    }
    return Promise.resolve({ status: 200, statusText: 'OK', headers: {}, config, data: {} });
  });
  const refresh = jest.fn(async (config: InternalAxiosRequestConfig) => ({
    status: 200, statusText: 'OK', headers: {}, config,
    data: { tokens: { tokenType: 'Bearer', accessToken: 'next', refreshToken: 'next-refresh',
      accessTokenExpiresIn: 60, refreshTokenExpiresIn: 600 } },
  }));
  apiClient.defaults.adapter = requests as AxiosAdapter;
  mobileAuthClient.defaults.adapter = refresh as AxiosAdapter;

  await expect(queryClient.fetchQuery({
    queryKey: ['retried-storage-failure', status], queryFn: () => apiClient.get('/private'),
    retryDelay: 0,
  })).rejects.toMatchObject({ status, authRetryBlocked: true });
  expect(requests).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
});

it('expires the current login when its stored session disappears', async () => {
  const requests = jest.fn(async (config: InternalAxiosRequestConfig) => {
    await SecureStore.deleteItemAsync('pikume.auth.session');
    throw failure(config, 401);
  });
  apiClient.defaults.adapter = requests as AxiosAdapter;
  await expect(apiClient.get('/private')).rejects.toMatchObject({
    status: 401, authRetryBlocked: true,
  });
  expect(requests).toHaveBeenCalledTimes(1);
  expect(useAuthStore.getState()).toMatchObject({ isLoggedIn: false, needsLogin: true });
});

it('keeps the login when reading the current session temporarily throws', async () => {
  const read = jest.spyOn(sessionStorage, 'getAuthSession');
  const requests = jest.fn((config: InternalAxiosRequestConfig) => {
    read.mockRejectedValueOnce(new Error('storage unavailable'));
    throw failure(config, 401);
  });
  apiClient.defaults.adapter = requests as AxiosAdapter;
  await expect(queryClient.fetchQuery({
    queryKey: ['storage-read-failed'], queryFn: () => apiClient.get('/private'), retryDelay: 0,
  })).rejects.toMatchObject({ status: 401, authRetryBlocked: true });
  expect(requests).toHaveBeenCalledTimes(1);
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
});

it('does not send a guest request when the logged-in session is already missing', async () => {
  await SecureStore.deleteItemAsync('pikume.auth.session');
  const requests = jest.fn();
  apiClient.defaults.adapter = requests as AxiosAdapter;
  await expect(apiClient.get('/private')).rejects.toMatchObject({ authRetryBlocked: true });
  expect(requests).not.toHaveBeenCalled();
  expect(useAuthStore.getState()).toMatchObject({ isLoggedIn: false, needsLogin: true });
});

it('still sends a public request when genuinely logged out', async () => {
  await useAuthStore.getState().logout();
  const requests = jest.fn(async (config: InternalAxiosRequestConfig) => ({
    status: 200, statusText: 'OK', headers: {}, config, data: {},
  }));
  apiClient.defaults.adapter = requests as AxiosAdapter;
  await expect(apiClient.get('/public')).resolves.toBeDefined();
  expect(requests).toHaveBeenCalledTimes(1);
  expect(useAuthStore.getState().needsLogin).toBe(false);
});

it.each(['network', '503', 'success'])('never replays a stale %s response under a new login', async (outcome) => {
  const isolatedQueries = new QueryClient({ defaultOptions: queryClient.getDefaultOptions() });
  const requests = jest.fn(async (config: InternalAxiosRequestConfig) => {
    await useAuthStore.getState().login({
      ...session(), user: { id: 'u2', email: 'u2@example.com', nickname: 'u2' },
    });
    if (outcome === 'network') throw new AxiosError('Network Error', 'ERR_NETWORK', config);
    if (outcome === '503') throw failure(config, 503);
    return { status: 200, statusText: 'OK', headers: {}, config, data: {} };
  });
  apiClient.defaults.adapter = requests as AxiosAdapter;
  try {
    await expect(isolatedQueries.fetchQuery({
      queryKey: ['stale', outcome], queryFn: () => apiClient.get('/private'),
      retryDelay: 0, gcTime: 0,
    })).rejects.toMatchObject({ code: 'SESSION_CHANGED', authRetryBlocked: true });
    expect(requests).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().user?.id).toBe('u2');
  } finally {
    isolatedQueries.clear();
  }
});

it('preserves the session for a comment permission rejection', async () => {
  const type = 'https://api.pikume.com/problems/social/comment-unauthorized';
  const requests = jest.fn((config: InternalAxiosRequestConfig) => {
    throw new AxiosError('Forbidden', 'ERR_BAD_REQUEST', config, undefined, {
      status: 401, statusText: 'Unauthorized', headers: {}, config, data: { type },
    });
  });
  const refresh = jest.fn();
  apiClient.defaults.adapter = requests as AxiosAdapter;
  mobileAuthClient.defaults.adapter = refresh as AxiosAdapter;
  await expect(queryClient.fetchQuery({
    queryKey: ['comment-permission'], queryFn: () => apiClient.get('/private'), retryDelay: 0,
  })).rejects.toMatchObject({ status: 401, type });
  expect(requests).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
});

it('does not expose an old refresh network failure after the same user logs in again', async () => {
  let started!: () => void;
  let failRefresh!: () => void;
  const ready = new Promise<void>((resolve) => { started = resolve; });
  const requests = jest.fn((config: InternalAxiosRequestConfig) => { throw failure(config, 401); });
  const refresh = jest.fn(async (config: InternalAxiosRequestConfig) => {
    await new Promise<void>((resolve) => { failRefresh = resolve; started(); });
    throw new AxiosError('Network Error', 'ERR_NETWORK', config);
  });
  apiClient.defaults.adapter = requests as AxiosAdapter;
  mobileAuthClient.defaults.adapter = refresh as AxiosAdapter;
  const result = expect(apiClient.get('/private')).rejects.toMatchObject({
    code: 'SESSION_CHANGED', authRetryBlocked: true,
  });
  await ready;
  await useAuthStore.getState().login(session());
  failRefresh();
  await result;
  expect(requests).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(useAuthStore.getState().isLoggedIn).toBe(true);
});
