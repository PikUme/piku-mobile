import { useEffect, useRef } from "react";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";

import { getAuthSession, getStoredDeviceId } from "@/lib/auth/sessionStorage";
import { getMonthlyDiaries } from "@/lib/api/diaries";
import { registerPushToken } from "@/lib/api/push";
import {
  getExpoPushToken,
  requestPushPermission,
  resolveNotificationResponseRoute,
  resolvePushNotificationRoute,
} from "@/lib/push/notifications";
import { getAuthSessionRevision, useAuthStore } from "@/store/authStore";
import { useNotificationStore } from "@/store/notificationStore";

interface PushInitializerProps {
  forceEnable?: boolean;
}
type PendingResponse = {
  response: Notifications.NotificationResponse;
  owner: string | null;
  key: string;
};

export function PushInitializer({ forceEnable = false }: PushInitializerProps) {
  const router = useRouter();
  const ready = useAuthStore((state) => state.isLoggedIn);
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const initializedUserId = useRef<string | null>(null);
  const pending = useRef<PendingResponse | null>(null);
  const handled = useRef(new Set<string>());
  const previousUserId = useRef(userId);

  useEffect(() => {
    if (process.env.NODE_ENV === "test" && !forceEnable) return;
    if (previousUserId.current && previousUserId.current !== userId) {
      if (pending.current) handled.current.add(pending.current.key);
      pending.current = null;
    }
    previousUserId.current = userId;
    let active = true;
    const handleResponse = async (
      response: Notifications.NotificationResponse,
    ) => {
      const request = response.notification.request;
      const data = request.content.data as Record<string, unknown>;
      const key = request.identifier ?? JSON.stringify(data ?? {});
      if (handled.current.has(key)) return;
      const auth = useAuthStore.getState();
      const owner = auth.user?.id ?? null;
      const route = resolvePushNotificationRoute(data);
      const requiresMember =
        data.type === "LOCAL_DIARY_REMINDER" ||
        route?.pathname === "/profile/[userId]/calendar";
      if (requiresMember && !auth.isLoggedIn) {
        pending.current = { response, owner, key };
        return;
      }
      const resolved = await resolveNotificationResponseRoute(data, {
        isLoggedIn: auth.isLoggedIn,
        userId: owner,
        loadMonthlyDiaries: getMonthlyDiaries,
      });
      if (
        !active ||
        useAuthStore.getState().user?.id !== auth.user?.id ||
        (requiresMember && !useAuthStore.getState().isLoggedIn)
      )
        return;
      if (resolved) {
        handled.current.add(key);
        if (pending.current?.key === key) pending.current = null;
        router.push(resolved);
      }
    };
    const receiveSubscription = Notifications.addNotificationReceivedListener(
      () => {
        if (useAuthStore.getState().isLoggedIn)
          useNotificationStore.getState().increment();
      },
    );
    const responseSubscription =
      Notifications.addNotificationResponseReceivedListener((response) => {
        void handleResponse(response).catch(() => undefined);
      });
    if (pending.current && ready) {
      const item = pending.current;
      if (item.owner === null || item.owner === userId)
        void handleResponse(item.response).catch(() => undefined);
    }
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (active && response) return handleResponse(response);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      receiveSubscription.remove();
      responseSubscription.remove();
    };
  }, [forceEnable, ready, router, userId]);

  useEffect(() => {
    if (process.env.NODE_ENV === "test" && !forceEnable) return;
    if (!ready || !userId) {
      initializedUserId.current = null;
      return;
    }
    if (initializedUserId.current === userId) return;
    let active = true;
    const revision = getAuthSessionRevision();
    const isCurrent = () =>
      active &&
      getAuthSessionRevision() === revision &&
      useAuthStore.getState().isLoggedIn &&
      useAuthStore.getState().user?.id === userId;
    void (async () => {
      // Reuse the session's device, or the existing legacy device key.
      const session = await getAuthSession();
      if (!isCurrent() || session?.user.id !== userId) return;
      const deviceId = session.deviceId ?? await getStoredDeviceId();
      if (!isCurrent() || !deviceId) return;
      const status = await requestPushPermission();
      if (!isCurrent()) return;
      if (status !== "granted") {
        initializedUserId.current = userId;
        return;
      }
      const token = await getExpoPushToken();
      if (!isCurrent()) return;
      if (!token) {
        initializedUserId.current = userId;
        return;
      }
      await registerPushToken(userId, token, deviceId);
      if (isCurrent()) initializedUserId.current = userId;
    })().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [forceEnable, ready, userId]);
  return null;
}
