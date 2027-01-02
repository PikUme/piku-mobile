import { create } from "zustand";

import { normalizeAuthUser } from "@/lib/auth/normalizeAuthUser";
import {
  allowAuthSessionRestore,
  clearAuthSession,
  getAuthSession,
  persistAuthSession,
} from "@/lib/auth/sessionStorage";
import type { AuthSession, AuthTokens, AuthUser } from "@/types/auth";
import { queryClient } from "@/lib/queryClient";
import { useNotificationStore } from "@/store/notificationStore";

interface LogoutResult {
  refreshToken: string | null;
  deviceId?: string;
  retryCleanup?: () => Promise<boolean>;
}

interface AuthState {
  isHydrated: boolean;
  isLoggedIn: boolean;
  needsLogin: boolean;
  needsLogoutHome: boolean;
  consumeLoginRedirect: () => void;
  consumeLogoutHome: () => void;
  user: AuthUser | null;
  hydrateSession: () => Promise<void>;
  login: (session: AuthSession, isCurrent?: () => boolean) => Promise<void>;
  logout: (reason?: 'expired') => Promise<LogoutResult>;
  markRefreshPending: (token: string, userId: string, revision: number) => Promise<boolean>;
  dropSession: (isCurrent: () => boolean) => Promise<boolean>;
  updateTokens: (
    tokens: AuthTokens,
    expectedRefreshToken: string,
    expectedUserId: string,
  ) => Promise<boolean>;
  setUser: (user: AuthUser, isCurrent?: () => boolean) => Promise<void>;
}

let sessionRevision = 0;
let tokenVersion = 0;
// Block restoration in this process even if all secure storage writes fail.
let restoreBlocked = false;
// Kept only for the active login so a transient SecureStore read failure
// cannot prevent server revocation during explicit logout.
type LogoutCredentials = { revision: number; userId: string; refreshToken: string; deviceId?: string };
let activeLogoutCredentials: LogoutCredentials | null = null;
function rememberLogoutCredentials(session: AuthSession, revision: number) {
  activeLogoutCredentials = {
    revision, userId: session.user.id, refreshToken: session.tokens.refreshToken,
    ...(session.deviceId ? { deviceId: session.deviceId } : {}),
  };
}

export const getAuthTokenVersion = () => tokenVersion;
export const getAuthSessionRevision = () => sessionRevision;
let writes: Promise<unknown> = Promise.resolve();
const queueSessionWrite = <T>(write: () => Promise<T>) => {
  const next = writes.catch(() => undefined).then(write);
  writes = next;
  return next;
};

export const useAuthStore = create<AuthState>((set) => ({
  isHydrated: false,
  isLoggedIn: false,
  needsLogin: false,
  needsLogoutHome: false,
  consumeLogoutHome: () => set({ needsLogoutHome: false }),
  consumeLoginRedirect: () => set({ needsLogin: false }),
  user: null,
  hydrateSession: async () => {
    const revision = sessionRevision;
    await writes.catch(() => undefined);
    let session: AuthSession | null = null;
    if (!restoreBlocked) {
      try {
        session = await getAuthSession();
      } catch {
        if (revision !== sessionRevision) return;
        restoreBlocked = true;
      }
    }
    if (revision !== sessionRevision) return;

    if (session) {
      rememberLogoutCredentials(session, revision);
      const normalizedUser = normalizeAuthUser(session.user);
      set({
        isHydrated: true,
        isLoggedIn: true,
        needsLogin: false,
        user: normalizedUser,
      });
      if (session.tokens.refreshTokenExpiresAt <= Date.now()) {
        if (revision === sessionRevision) await useAuthStore.getState().logout('expired');
      } else if (!session.refreshPending && session.tokens.accessTokenExpiresAt <= Date.now()) {
        try {
          const { refreshAuthSession } = await import('@/lib/auth/refreshSession');
          await refreshAuthSession(session, revision, tokenVersion);
        } catch {
          // 인증 거절은 갱신 경로에서 정리하고 일시 오류는 세션을 유지한다.
        }
      }
      return;
    }

    activeLogoutCredentials = null;
    if (!restoreBlocked) {
      try {
        await queueSessionWrite(async () => {
          if (revision === sessionRevision) await clearAuthSession();
        });
      } catch {
        // An unreadable session must not block the guest screen.
      }
    }
    if (revision !== sessionRevision) return;
    set({
      isHydrated: true,
      isLoggedIn: false,
      user: null,
    });
  },
  login: async (session, isCurrent = () => true) => {
    if (!isCurrent()) return;
    const revision = ++sessionRevision;
    activeLogoutCredentials = null;
    restoreBlocked = true;
    // The old account must stop authorizing requests before storage is written.
    set({ isLoggedIn: false, needsLogin: false, needsLogoutHome: false, user: null });
    const normalizedUser = normalizeAuthUser(session.user);
    await queueSessionWrite(async () => {
      if (revision !== sessionRevision || !isCurrent()) return;
      try {
        const previous = await getAuthSession();
        if (revision !== sessionRevision || !isCurrent()) return;
        await persistAuthSession({ ...session, user: normalizedUser });
        if (revision === sessionRevision && isCurrent()) await allowAuthSessionRestore();
        if (revision === sessionRevision && !isCurrent()) {
          if (previous) await persistAuthSession(previous);
          else await clearAuthSession();
        }
      } catch (error) {
        // A failed replacement must not restore the previous account on restart.
        if (revision === sessionRevision) {
          try {
            await clearAuthSession();
          } catch {
            // Keep restoration blocked in this process if storage is unavailable.
          }
        }
        throw error;
      }
    });
    if (revision !== sessionRevision || !isCurrent()) return;
    await queryClient.cancelQueries();
    if (revision !== sessionRevision || !isCurrent()) return;
    queryClient.clear();
    useNotificationStore.setState({ unreadCount: 0 });
    restoreBlocked = false;
    rememberLogoutCredentials({ ...session, user: normalizedUser }, revision);
    set({
      isHydrated: true,
      isLoggedIn: true,
      needsLogin: false,
      needsLogoutHome: false,
      user: normalizedUser,
    });
  },
  logout: async (reason) => {
    const captured = activeLogoutCredentials?.revision === sessionRevision
      ? activeLogoutCredentials : null;
    activeLogoutCredentials = null;
    const revision = ++sessionRevision;
    restoreBlocked = true;
    set({ isHydrated: true, isLoggedIn: false, needsLogin: reason === 'expired',
      needsLogoutHome: reason !== 'expired', user: null });
    let storageFailed = false;
    const clearSession = queueSessionWrite(async () => {
      let token: string | null = captured?.refreshToken ?? null;
      let deviceId: string | undefined = captured?.deviceId;
      for (let attempt = 0; captured && attempt < 2; attempt++) {
        try {
          const session = await getAuthSession();
          if (session?.user.id === captured.userId) {
            token = session.tokens.refreshToken;
            deviceId = session.deviceId;
          }
          break;
        } catch {
          // Retry a transient read failure before clearing the session.
        }
      }
      try {
        await clearAuthSession();
      } catch {
        storageFailed = true;
      }
      return { refreshToken: token, ...(deviceId ? { deviceId } : {}) };
    });
    const cancelQueries = queryClient.cancelQueries();
    queryClient.clear();
    useNotificationStore.setState({ unreadCount: 0 });
    const [credentials] = await Promise.all([clearSession, cancelQueries]);
    if (!storageFailed) return credentials;
    return {
      ...credentials,
      retryCleanup: () => queueSessionWrite(async () => {
        if (revision !== sessionRevision) return true;
        try {
          await clearAuthSession();
          return true;
        } catch {
          return false;
        }
      }),
    };
  },
  markRefreshPending: async (token, userId, revision) => {
    return queueSessionWrite(async () => {
      if (revision !== sessionRevision) return false;
      const session = await getAuthSession();
      if (revision !== sessionRevision || !session || session.user.id !== userId ||
          session.tokens.refreshToken !== token || session.refreshPending) return false;
      await persistAuthSession({ ...session, refreshPending: true });
      return revision === sessionRevision;
    });
  },
  dropSession: async (isCurrent) => {
    if (!isCurrent()) return false;
    const revision = ++sessionRevision;
    activeLogoutCredentials = null;
    await queueSessionWrite(async () => {
      if (revision === sessionRevision && isCurrent()) await clearAuthSession();
    });
    if (revision !== sessionRevision || !isCurrent()) return false;
    set({
      isHydrated: true,
      isLoggedIn: false,
      user: null,
    });
    useNotificationStore.setState({ unreadCount: 0 });
    return true;
  },
  updateTokens: async (tokens, expectedRefreshToken, expectedUserId) => {
    const revision = sessionRevision;
    return queueSessionWrite(async () => {
      if (revision !== sessionRevision) return false;
      const session = await getAuthSession();
      if (revision !== sessionRevision || session?.user.id !== expectedUserId)
        return false;
      if (session.tokens.refreshToken !== expectedRefreshToken) {
        return (
          session.tokens.accessToken === tokens.accessToken &&
          session.tokens.refreshToken === tokens.refreshToken
        );
      }
      const { refreshPending: _pending, ...current } = session;
      await persistAuthSession({ ...current, tokens });
      if (revision !== sessionRevision) return false;
      ++tokenVersion;
      rememberLogoutCredentials({ ...current, tokens }, revision);
      return true;
    });
  },
  setUser: async (user, isCurrent = () => true) => {
    const revision = sessionRevision;
    const ownsSession = () => revision === sessionRevision && isCurrent() &&
      useAuthStore.getState().isLoggedIn && useAuthStore.getState().user?.id === user.id;
    if (!ownsSession()) return;
    const normalizedUser = normalizeAuthUser(user);
    await queueSessionWrite(async () => {
      if (!ownsSession()) return;
      const previous = await getAuthSession();
      if (!ownsSession() || previous?.user.id !== user.id) return;
      await persistAuthSession({ ...previous, user: normalizedUser });
      if (revision === sessionRevision && !isCurrent())
        await persistAuthSession(previous);
      else if (ownsSession()) set({ user: normalizedUser });
    });
  },
}));
