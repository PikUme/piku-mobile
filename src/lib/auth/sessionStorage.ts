import * as SecureStore from 'expo-secure-store';

import type { AuthSession, AuthUser } from '@/types/auth';

const AUTH_SESSION_KEY = 'pikume.auth.session';
const DEVICE_ID_KEY = 'pikume.device.id';
const SESSION_INVALIDATED_KEY = 'pikume.auth.invalidated';

const createDeviceId = () =>
  `pikume-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export async function persistAuthSession(session: AuthSession) {
  await SecureStore.setItemAsync(AUTH_SESSION_KEY, JSON.stringify(session));
}

export async function getAuthSession(): Promise<AuthSession | null> {
  // A durable marker takes precedence even if the session key could not be removed.
  if (await SecureStore.getItemAsync(SESSION_INVALIDATED_KEY)) return null;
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
        (session.deviceId !== undefined && (typeof session.deviceId !== 'string' || !session.deviceId)) ||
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

async function deleteStoredSessionIfPresent() {
  const previous = await SecureStore.getItemAsync(AUTH_SESSION_KEY);
  if (previous === null) return false;
  await SecureStore.deleteItemAsync(AUTH_SESSION_KEY);
  return (await SecureStore.getItemAsync(AUTH_SESSION_KEY)) === null;
}

// Only a successfully persisted new login may remove the invalidation marker.
export async function allowAuthSessionRestore() {
  if (!(await SecureStore.getItemAsync(SESSION_INVALIDATED_KEY))) return;
  await SecureStore.deleteItemAsync(SESSION_INVALIDATED_KEY);
  if (await SecureStore.getItemAsync(SESSION_INVALIDATED_KEY)) {
    throw new Error('세션 저장소를 활성화할 수 없습니다.');
  }
}

export async function clearAuthSession() {
  let invalidated = false;
  try {
    await SecureStore.setItemAsync(SESSION_INVALIDATED_KEY, '1');
    invalidated = (await SecureStore.getItemAsync(SESSION_INVALIDATED_KEY)) === '1';
  } catch {
    // A failed write can still change the native in-memory preferences.
  }
  try {
    if (await deleteStoredSessionIfPresent()) return;
  } catch {
    // A failed delete can leave the in-memory value absent.
  }
  try {
    await SecureStore.setItemAsync(AUTH_SESSION_KEY, 'null');
    if ((await SecureStore.getItemAsync(AUTH_SESSION_KEY)) === 'null') {
      try {
        await deleteStoredSessionIfPresent();
      } catch {
        // The committed null value already prevents restoration.
      }
      return;
    }
  } catch {
    // Do not infer a successful write from a subsequent read.
  }
  if (!invalidated) throw new Error('세션 저장소를 정리할 수 없습니다.');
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

// Legacy sessions may only have the separate device key. Never create a new ID
// for an existing token when this key is unavailable.
export async function getStoredDeviceId(): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return (await SecureStore.getItemAsync(DEVICE_ID_KEY)) || null;
    } catch {
      // Retry a transient read failure.
    }
  }
  return null;
}
