// Optional local integration test. Supply a disposable fixture through
// PIKUME_LIVE_AUTH_FIXTURE and an explicit loopback API URL.
import { readFileSync } from 'node:fs';
import * as SecureStore from 'expo-secure-store';
import { server } from '../../mocks/server';

import { login, logout } from '@/lib/api/auth';
import { apiClient } from '@/lib/api/client';
import { mobileAuthClient, reissueMobileTokens } from '@/lib/api/mobileAuth';
import { getAuthSession } from '@/lib/auth/sessionStorage';
import { refreshAuthSession } from '@/lib/auth/refreshSession';
import { env } from '@/lib/env';
import { getAuthSessionRevision, getAuthTokenVersion, useAuthStore } from '@/store/authStore';

const fixturePath = process.env.PIKUME_LIVE_AUTH_FIXTURE;
const liveTest = fixturePath ? it : it.skip;

liveTest('logs in, rotates twice and logs out through the mobile API', async () => {
  const url = new URL(env.apiBaseUrl);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.pathname !== '/api' || env.appEnv !== 'development') {
    throw new Error('Live auth verification requires a local development API.');
  }
  // Jest uses a secure-store mock and the Node HTTP transport. All auth
  // functions, interceptors, state transitions and server endpoints are real.
  server.close();
  const nodeAxios = require('axios/dist/node/axios.cjs') as typeof import('axios').default;
  const adapter = nodeAxios.getAdapter('http');
  apiClient.defaults.adapter = adapter;
  mobileAuthClient.defaults.adapter = adapter;
  const fixture = JSON.parse(readFileSync(fixturePath!, 'utf8')) as {
    email: string; password: string;
  };
  let stage = 'login';
  try {
    const initial = await login(fixture);
    await useAuthStore.getState().login(initial);
    if (!initial.deviceId) throw new Error('Missing login device ID.');
    await SecureStore.deleteItemAsync('pikume.device.id');
    let previous = initial.tokens.refreshToken;
    for (let i = 0; i < 2; i++) {
      const current = await getAuthSession();
      if (!current) throw new Error('Missing local session.');
      stage = 'refresh ' + (i + 1);
      const tokens = await refreshAuthSession(
        current, getAuthSessionRevision(), getAuthTokenVersion(),
      );
      if (tokens.refreshToken === previous) throw new Error('Token did not rotate.');
      previous = tokens.refreshToken;
    }
    stage = 'logout';
    const { refreshToken: captured, deviceId } = await useAuthStore.getState().logout();
    if (deviceId !== initial.deviceId) throw new Error('Session device ID changed.');
    await logout(captured, deviceId);
    if (await getAuthSession()) throw new Error('Local session was not cleared.');
    // Confirm the server revoked the last token.
    try {
      await reissueMobileTokens(previous, deviceId);
      throw new Error('Server accepted a logged-out token.');
    } catch (error) {
      const status = (error as { response?: { status?: number } }).response?.status;
      if (status !== 401) throw new Error('Logout revocation was not verified.');
    }
  } catch (error) {
    // Do not expose fixture contents, tokens or Axios request configuration.
    const status = (error as { status?: number; response?: { status?: number } }).status ??
      (error as { response?: { status?: number } }).response?.status;
    throw new Error('Live mobile authentication verification failed at ' + stage +
      ' (HTTP ' + (status ?? 'unavailable') + ').');
  } finally {
    if (await getAuthSession()) await useAuthStore.getState().logout();
    server.listen({ onUnhandledRequest: 'warn' });
  }
}, 30_000);
