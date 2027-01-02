import React from "react";
import { act, waitFor } from "@testing-library/react-native";
import * as ExpoNotifications from "expo-notifications";

import * as diariesApi from "@/lib/api/diaries";
import * as pushApi from "@/lib/api/push";
import * as sessionStorage from "@/lib/auth/sessionStorage";
import { PushInitializer } from "@/features/push/PushInitializer";
import { useAuthStore } from "@/store/authStore";
import { useNotificationStore } from "@/store/notificationStore";
import { routerMock } from "../../mocks/expo-router";
import { renderWithProviders } from "../../test-utils/renderWithProviders";

const mockReceivedRemove = jest.fn();
const mockResponseRemove = jest.fn();
let mockReceivedListener: ((event: unknown) => void) | null = null;
let mockResponseListener:
  | ((event: {
      notification: { request: { content: { data: Record<string, unknown> } } };
    }) => void)
  | null = null;

jest.mock("expo-constants", () => ({
  expoConfig: { extra: { eas: { projectId: "project-123" } } },
  easConfig: { projectId: "project-123" },
}));

jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  requestPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  getExpoPushTokenAsync: jest.fn(async () => ({
    data: "ExponentPushToken[test-token]",
  })),
  getLastNotificationResponseAsync: jest.fn(async () => null),
  addNotificationReceivedListener: jest.fn(
    (listener: (event: unknown) => void) => {
      mockReceivedListener = listener;
      return { remove: mockReceivedRemove };
    },
  ),
  addNotificationResponseReceivedListener: jest.fn(
    (
      listener: (event: {
        notification: {
          request: { content: { data: Record<string, unknown> } };
        };
      }) => void,
    ) => {
      mockResponseListener = listener;
      return { remove: mockResponseRemove };
    },
  ),
}));

describe("PushInitializer", () => {
  beforeEach(() => {
    routerMock.push.mockClear();
    mockReceivedRemove.mockClear();
    mockResponseRemove.mockClear();
    mockReceivedListener = null;
    mockResponseListener = null;
    useNotificationStore.setState({ unreadCount: 0 });
    useAuthStore.setState({
      ...useAuthStore.getState(),
      isHydrated: true,
      isLoggedIn: true,
      user: {
        id: "user-1",
        email: "test@gmail.com",
        nickname: "test",
        avatar: "",
      },
    });
    jest.spyOn(sessionStorage, "getAuthSession").mockResolvedValue({
      user: { id: "user-1", email: "test@gmail.com", nickname: "test" },
      tokens: {
        tokenType: "Bearer", accessToken: "access", refreshToken: "refresh",
        accessTokenExpiresAt: Date.now() + 60_000, refreshTokenExpiresAt: Date.now() + 600_000,
      },
      deviceId: "device-123",
    });
    jest.spyOn(sessionStorage, "getOrCreateDeviceId").mockResolvedValue("unrelated-device");
    jest.spyOn(sessionStorage, "getStoredDeviceId").mockResolvedValue(null);
    jest.spyOn(pushApi, "registerPushToken").mockResolvedValue();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("registers the Expo push token for the logged-in user", async () => {
    renderWithProviders(<PushInitializer forceEnable />);

    await waitFor(() =>
      expect(pushApi.registerPushToken).toHaveBeenCalledWith(
        "user-1",
        "ExponentPushToken[test-token]",
        "device-123",
      ),
    );
  });

  it("skips push registration when the restored session has no known device", async () => {
    const getSession = jest.mocked(sessionStorage.getAuthSession);
    const session = await getSession();
    getSession.mockResolvedValue({ ...session!, deviceId: undefined });
    getSession.mockClear();
    renderWithProviders(<PushInitializer forceEnable />);

    await waitFor(() => expect(getSession).toHaveBeenCalled());
    expect(sessionStorage.getOrCreateDeviceId).not.toHaveBeenCalled();
    expect(pushApi.registerPushToken).not.toHaveBeenCalled();
  });

  it("uses the existing legacy device key when the session has no device ID", async () => {
    const getSession = jest.mocked(sessionStorage.getAuthSession);
    const session = await getSession();
    getSession.mockResolvedValue({ ...session!, deviceId: undefined });
    jest.mocked(sessionStorage.getStoredDeviceId).mockResolvedValue("legacy-device");
    renderWithProviders(<PushInitializer forceEnable />);

    await waitFor(() => expect(pushApi.registerPushToken).toHaveBeenCalledWith(
      "user-1", "ExponentPushToken[test-token]", "legacy-device",
    ));
    expect(sessionStorage.getOrCreateDeviceId).not.toHaveBeenCalled();
  });

  it("increments the unread count when a foreground notification is received", async () => {
    renderWithProviders(<PushInitializer forceEnable />);

    await waitFor(() => expect(mockReceivedListener).toBeTruthy());

    act(() => {
      mockReceivedListener?.({});
    });

    expect(useNotificationStore.getState().unreadCount).toBe(1);
  });

  it("navigates to the diary story when a comment notification response is tapped", async () => {
    renderWithProviders(<PushInitializer forceEnable />);

    await waitFor(() => expect(mockResponseListener).toBeTruthy());

    act(() => {
      mockResponseListener?.({
        notification: {
          request: {
            content: {
              data: {
                type: "COMMENT",
                diaryUserId: "user-2",
                diaryDate: "2026-03-08",
                relatedDiaryId: 202603080,
              },
            },
          },
        },
      });
    });

    await waitFor(() =>
      expect(routerMock.push).toHaveBeenCalledWith({
        pathname: "/diary/story",
        params: {
          id: "202603080",
        },
      }),
    );
  });

  it("routes local reminder taps to compose when no diary exists for today", async () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 3, 7, 9, 0, 0, 0));
    jest.spyOn(diariesApi, "getMonthlyDiaries").mockResolvedValue([]);

    renderWithProviders(<PushInitializer forceEnable />);

    await waitFor(() => expect(mockResponseListener).toBeTruthy());

    act(() => {
      mockResponseListener?.({
        notification: {
          request: {
            content: {
              data: {
                type: "LOCAL_DIARY_REMINDER",
              },
            },
          },
        },
      });
    });

    await waitFor(() =>
      expect(routerMock.push).toHaveBeenCalledWith({
        pathname: "/compose",
        params: {
          date: "2026-04-07",
        },
      }),
    );
  });

  it("routes local reminder taps to the story screen when a diary exists for today", async () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 3, 7, 9, 0, 0, 0));
    jest.spyOn(diariesApi, "getMonthlyDiaries").mockResolvedValue([
      {
        diaryId: 88,
        date: "2026-04-07",
        coverPhotoUrl: null,
      },
    ]);

    renderWithProviders(<PushInitializer forceEnable />);

    await waitFor(() => expect(mockResponseListener).toBeTruthy());

    act(() => {
      mockResponseListener?.({
        notification: {
          request: {
            content: {
              data: {
                type: "LOCAL_DIARY_REMINDER",
              },
            },
          },
        },
      });
    });

    await waitFor(() =>
      expect(routerMock.push).toHaveBeenCalledWith({
        pathname: "/diary/story",
        params: {
          id: "88",
        },
      }),
    );
  });

  it("handles the last tapped reminder response on startup", async () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 3, 7, 9, 0, 0, 0));
    jest.spyOn(diariesApi, "getMonthlyDiaries").mockResolvedValue([]);
    (
      ExpoNotifications.getLastNotificationResponseAsync as jest.Mock
    ).mockResolvedValueOnce({
      notification: {
        request: {
          content: {
            data: {
              type: "LOCAL_DIARY_REMINDER",
            },
          },
        },
      },
    });

    renderWithProviders(<PushInitializer forceEnable />);

    await waitFor(() =>
      expect(routerMock.push).toHaveBeenCalledWith({
        pathname: "/compose",
        params: {
          date: "2026-04-07",
        },
      }),
    );
  });

  it("skips token registration when push permission is denied", async () => {
    (ExpoNotifications.getPermissionsAsync as jest.Mock).mockResolvedValueOnce({
      status: "denied",
    });
    (
      ExpoNotifications.requestPermissionsAsync as jest.Mock
    ).mockResolvedValueOnce({
      status: "denied",
    });

    renderWithProviders(<PushInitializer forceEnable />);

    await waitFor(() =>
      expect(ExpoNotifications.requestPermissionsAsync).toHaveBeenCalled(),
    );
    expect(pushApi.registerPushToken).not.toHaveBeenCalled();
  });

  it("does not register a token after an account switch during permission request", async () => {
    let finish!: (value: { status: string }) => void;
    (ExpoNotifications.getPermissionsAsync as jest.Mock).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderWithProviders(<PushInitializer forceEnable />);
    await waitFor(() =>
      expect(ExpoNotifications.getPermissionsAsync).toHaveBeenCalled(),
    );
    await act(async () => {
      useAuthStore.setState({ isLoggedIn: false, user: null });
      finish({ status: "granted" });
    });
    expect(pushApi.registerPushToken).not.toHaveBeenCalled();
  });
});
