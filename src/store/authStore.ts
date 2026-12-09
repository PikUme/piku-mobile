import { create } from "zustand";

import { normalizeAuthUser } from "@/lib/auth/normalizeAuthUser";
import {
  clearAuthSession,
  getAuthSession,
  persistAuthSession,
  updateStoredUser,
  updateStoredTokens,
} from "@/lib/auth/sessionStorage";
import type { AuthSession, AuthTokens, AuthUser } from "@/types/auth";
import { queryClient } from "@/lib/queryClient";
import { useNotificationStore } from "@/store/notificationStore";

interface AuthState {
  isHydrated: boolean;
  isLoggedIn: boolean;
  user: AuthUser | null;
  hydrateSession: () => Promise<void>;
  login: (session: AuthSession, isCurrent?: () => boolean) => Promise<void>;
  logout: () => Promise<void>;
  dropSession: (isCurrent: () => boolean) => Promise<boolean>;
  updateTokens: (
    tokens: AuthTokens,
    expectedRefreshToken: string,
    expectedUserId: string,
  ) => Promise<boolean>;
  setUser: (user: AuthUser, isCurrent?: () => boolean) => Promise<void>;
}

let sessionRevision = 0;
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
  user: null,
  hydrateSession: async () => {
    const revision = sessionRevision;
    await writes.catch(() => undefined);
    const session = await getAuthSession();
    if (revision !== sessionRevision) return;

    if (session) {
      const normalizedUser = normalizeAuthUser(session.user);
      set({
        isHydrated: true,
        isLoggedIn: true,
        user: normalizedUser,
      });
      return;
    }

    set({
      isHydrated: true,
      isLoggedIn: false,
      user: null,
    });
  },
  login: async (session, isCurrent = () => true) => {
    if (!isCurrent()) return;
    const revision = ++sessionRevision;
    const normalizedUser = normalizeAuthUser(session.user);
    await queueSessionWrite(async () => {
      if (revision !== sessionRevision || !isCurrent()) return;
      const previous = await getAuthSession();
      if (revision !== sessionRevision || !isCurrent()) return;
      await persistAuthSession({ ...session, user: normalizedUser });
      if (revision === sessionRevision && !isCurrent()) {
        if (previous) await persistAuthSession(previous);
        else await clearAuthSession();
      }
    });
    if (revision !== sessionRevision || !isCurrent()) return;
    await queryClient.cancelQueries();
    if (revision !== sessionRevision || !isCurrent()) return;
    queryClient.clear();
    useNotificationStore.setState({ unreadCount: 0 });
    set({
      isHydrated: true,
      isLoggedIn: true,
      user: normalizedUser,
    });
  },
  logout: async () => {
    ++sessionRevision;
    set({
      isHydrated: true,
      isLoggedIn: false,
      user: null,
    });
    const clearSession = queueSessionWrite(clearAuthSession);
    const cancelQueries = queryClient.cancelQueries();
    queryClient.clear();
    useNotificationStore.setState({ unreadCount: 0 });
    await Promise.all([clearSession, cancelQueries]);
  },
  dropSession: async (isCurrent) => {
    if (!isCurrent()) return false;
    const revision = ++sessionRevision;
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
      await updateStoredTokens(tokens);
      return revision === sessionRevision;
    });
  },
  setUser: async (user, isCurrent = () => true) => {
    const revision = sessionRevision;
    const normalizedUser = normalizeAuthUser(user);
    await queueSessionWrite(async () => {
      if (revision !== sessionRevision || !isCurrent()) return;
      const previous = await getAuthSession();
      if (revision !== sessionRevision || !isCurrent()) return;
      await updateStoredUser(normalizedUser);
      if (revision === sessionRevision && !isCurrent() && previous)
        await persistAuthSession(previous);
    });
    if (revision !== sessionRevision || !isCurrent()) return;
    set({ user: normalizedUser });
  },
}));
