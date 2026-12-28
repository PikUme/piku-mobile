import * as SecureStore from 'expo-secure-store';

import type { AuthSession, AuthUser } from '@/types/auth';

const AUTH_SESSION_KEY = 'pikume.auth.session';
const DEVICE_ID_KEY = 'pikume.device.id';

const createDeviceId = () =>
  `pikume-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export async function persistAuthSession(session: AuthSession) {
  await SecureStore.setItemAsync(AUTH_SESSION_KEY, JSON.stringify(session));
}

export async function getAuthSession(): Promise<AuthSession | null> {
  const rawSession = await SecureStore.getItemAsync(AUTH_SESSION_KEY);

  if (!rawSession) {
    return null;
  }

  try {
    const session = JSON.parse(rawSession) as Partial<AuthSession> | null;
    const tokens = session?.tokens;
    if (!session?.user || typeof session.user.id !== 'string' || !session.user.id ||
        !tokens || typeof tokens.tokenType !== 'string' || !tokens.tokenType ||
        typeof tokens.accessToken !== 'string' || !tokens.accessToken ||
        typeof tokens.refreshToken !== 'string' || !tokens.refreshToken ||
        !Number.isFinite(tokens.accessTokenExpiresAt) ||
        !Number.isFinite(tokens.refreshTokenExpiresAt)) {
      throw new Error('Invalid stored session');
    }
    return session as AuthSession;
  } catch {
    // Reads must not delete a newer session written concurrently.
    return null;
  }
}

export async function getAccessToken() {
  const session = await getAuthSession();
  return session?.tokens.accessToken ?? null;
}

export async function getRefreshToken() {
  const session = await getAuthSession();
  return session?.tokens.refreshToken ?? null;
}

export async function updateStoredUser(user: AuthUser) {
  const session = await getAuthSession();
  if (!session) {
    return;
  }

  await persistAuthSession({
    ...session,
    user,
  });
}

export async function clearAuthSession() {
  try {
    await SecureStore.deleteItemAsync(AUTH_SESSION_KEY);
  } catch {
    // An invalid value prevents restoration if deletion is temporarily unavailable.
    await SecureStore.setItemAsync(AUTH_SESSION_KEY, 'null');
    try {
      await SecureStore.deleteItemAsync(AUTH_SESSION_KEY);
    } catch {
      // The invalid value is already persisted.
    }
  }
}

let deviceIdInFlight: Promise<string> | null = null;

async function loadOrCreateDeviceId() {
  const currentDeviceId = await SecureStore.getItemAsync(DEVICE_ID_KEY);
  if (currentDeviceId) {
    return currentDeviceId;
  }

  const nextDeviceId = createDeviceId();
  await SecureStore.setItemAsync(DEVICE_ID_KEY, nextDeviceId);
  return nextDeviceId;
}

export function getOrCreateDeviceId(): Promise<string> {
  if (!deviceIdInFlight) {
    const pending = loadOrCreateDeviceId();
    deviceIdInFlight = pending;
    void pending.finally(() => {
      if (deviceIdInFlight === pending) deviceIdInFlight = null;
    }).catch(() => {});
  }
  return deviceIdInFlight;
}
