import React from 'react';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import * as ExpoNotifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Linking } from 'react-native';

import { SettingsScreen } from '@/features/settings/screens/SettingsScreen';
import * as reminder from '@/features/settings/lib/reminder';
import * as authApi from '@/lib/api/auth';
import * as feedback from '@/lib/ui/feedback';
import * as push from '@/lib/push/notifications';
import { useAuthStore } from '@/store/authStore';
import { useNotificationStore } from '@/store/notificationStore';
import { colors } from '@/theme';
import { routerMock } from '../../mocks/expo-router';
import { renderWithProviders } from '../../test-utils/renderWithProviders';
import { loginTestUser } from '../../test-utils/authSession';

jest.mock('expo-constants', () => ({
  expoConfig: { version: '0.1.0' },
  nativeAppVersion: '0.1.0',
}));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void | (() => void)) => {
    const React = require('react');
    React.useEffect(() => callback(), [callback]);
  },
}));

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  scheduleNotificationAsync: jest.fn(async () => 'schedule-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  SchedulableTriggerInputTypes: {
    WEEKLY: 'weekly',
    DAILY: 'daily',
    DATE: 'date',
  },
}));

describe('SettingsScreen', () => {
  async function renderSettingsScreen() {
    const screen = renderWithProviders(<SettingsScreen />);

    await waitFor(() =>
      expect(screen.queryByText('설정 정보를 불러오는 중입니다.')).toBeNull(),
    );

    return screen;
  }

  beforeEach(async () => {
    (SecureStore as typeof SecureStore & { __reset: () => void }).__reset();
    routerMock.replace.mockClear();
    routerMock.push.mockClear();
    routerMock.back.mockClear();
    routerMock.canGoBack.mockReturnValue(true);
    await loginTestUser();
    useNotificationStore.setState({ unreadCount: 4 });
    (ExpoNotifications.getPermissionsAsync as jest.Mock).mockResolvedValue({
      status: 'granted',
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders app version and push permission status', async () => {
    const screen = await renderSettingsScreen();

    await waitFor(() => expect(screen.getByTestId('settings-app-version')).toBeTruthy());
    expect(screen.getByText('0.1.0')).toBeTruthy();
    expect(screen.getByText('허용됨')).toBeTruthy();
  });

  it('opens the feedback screen from the support section', async () => {
    const screen = await renderSettingsScreen();

    await waitFor(() => expect(screen.getByTestId('settings-feedback-row')).toBeTruthy());
    fireEvent.press(screen.getByTestId('settings-feedback-row'));

    expect(routerMock.push).toHaveBeenCalledWith('/feedback');
  });

  it('renders the diary reminder card and opens the reminder settings screen', async () => {
    const screen = await renderSettingsScreen();

    await waitFor(() => expect(screen.getByTestId('settings-reminder-card')).toBeTruthy());
    expect(screen.getByText('오전')).toBeTruthy();
    expect(screen.getByText('9:00')).toBeTruthy();
    expect(screen.getByTestId('settings-reminder-summary').props.children).toMatch(/^내일-/);
    expect(screen.getByTestId('settings-reminder-time-value')).toHaveStyle({ color: '#8b9098' });
    expect(screen.getByTestId('settings-reminder-summary')).toHaveStyle({ color: '#8b9098' });

    fireEvent.press(screen.getByTestId('settings-reminder-card'));

    expect(routerMock.push).toHaveBeenCalledWith('/settings/reminder');
  });

  it('opens reminder settings when pressing the reminder summary area', async () => {
    const screen = await renderSettingsScreen();

    await waitFor(() =>
      expect(screen.getByTestId('settings-reminder-summary').props.children).toMatch(/^내일-/),
    );
    fireEvent.press(screen.getByTestId('settings-reminder-summary'));

    expect(routerMock.push).toHaveBeenCalledWith('/settings/reminder');
  });

  it('toggles the reminder switch without navigating', async () => {
    jest
      .spyOn(push, 'requestPushPermission')
      .mockImplementation(async () => 'granted' as ExpoNotifications.PermissionStatus);

    const screen = await renderSettingsScreen();

    await waitFor(() => expect(screen.getByTestId('settings-reminder-toggle')).toBeTruthy());
    fireEvent.press(screen.getByTestId('settings-reminder-toggle'));

    await waitFor(() =>
      expect(screen.getByTestId('settings-reminder-toggle').props.accessibilityState).toEqual({
        checked: true,
      }),
    );
    expect(screen.getByTestId('settings-reminder-time-value')).toHaveStyle({ color: colors.text });
    expect(screen.getByTestId('settings-reminder-summary')).toHaveStyle({ color: colors.text });
    expect(routerMock.push).not.toHaveBeenCalledWith('/settings/reminder');
  });

  it('offers app settings when enabling the reminder without notification permission', async () => {
    jest
      .spyOn(push, 'requestPushPermission')
      .mockImplementation(async () => 'denied' as ExpoNotifications.PermissionStatus);
    const openSettingsSpy = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    jest.spyOn(feedback, 'showConfirm').mockImplementation(
      (_title, _message, onConfirm) => {
        onConfirm();
      },
    );

    const screen = await renderSettingsScreen();

    await waitFor(() => expect(screen.getByTestId('settings-reminder-toggle')).toBeTruthy());
    fireEvent.press(screen.getByTestId('settings-reminder-toggle'));

    await waitFor(() =>
      expect(feedback.showConfirm).toHaveBeenCalledWith(
        '알림 권한 필요',
        '리마인더를 사용하려면 설정 앱에서 알림 권한을 허용해주세요.',
        expect.any(Function),
      ),
    );
    expect(openSettingsSpy).toHaveBeenCalled();
    expect(screen.getByTestId('settings-reminder-toggle').props.accessibilityState).toEqual({
      checked: false,
    });
    expect(routerMock.push).not.toHaveBeenCalledWith('/settings/reminder');
  });

  it('shows an alert instead of crashing when the reminder time is already in the past', async () => {
    jest
      .spyOn(push, 'requestPushPermission')
      .mockImplementation(async () => 'granted' as ExpoNotifications.PermissionStatus);
    jest
      .spyOn(reminder, 'saveReminderConfig')
      .mockRejectedValue(new Error('지나간 시간은 설정할 수 없습니다. 미래 시점을 선택해주세요.'));
    const alertSpy = jest.spyOn(feedback, 'showAlert').mockImplementation(() => undefined);

    const screen = await renderSettingsScreen();

    await waitFor(() => expect(screen.getByTestId('settings-reminder-toggle')).toBeTruthy());
    fireEvent.press(screen.getByTestId('settings-reminder-toggle'));

    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith(
        '리마인더 설정 실패',
        '지나간 시간은 설정할 수 없습니다. 미래 시점을 선택해주세요.',
      ),
    );
    expect(screen.getByTestId('settings-reminder-toggle').props.accessibilityState).toEqual({
      checked: false,
    });
  });

  it('logs out, clears unread count, and returns to home', async () => {
    expect(useNotificationStore.getState().unreadCount).toBe(4);
    jest.spyOn(authApi, 'logout').mockResolvedValue({ message: '로그아웃 완료' });
    jest.spyOn(feedback, 'showConfirm').mockImplementation(
      (_title, _message, onConfirm) => {
        onConfirm();
      },
    );

    const screen = await renderSettingsScreen();

    await waitFor(() => expect(screen.getByTestId('settings-logout-button')).toBeTruthy());
    fireEvent.press(screen.getByTestId('settings-logout-button'));

    await waitFor(() => expect(authApi.logout).toHaveBeenCalledWith('test-refresh', undefined));
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/'));
    expect(useAuthStore.getState().isLoggedIn).toBe(false);
    expect(useNotificationStore.getState().unreadCount).toBe(0);
  });

  it('still clears local state and returns home when server logout fails', async () => {
    jest.spyOn(authApi, 'logout').mockRejectedValue(new Error('server logout failed'));
    jest.spyOn(feedback, 'showConfirm').mockImplementation(
      (_title, _message, onConfirm) => {
        onConfirm();
      },
    );

    const screen = await renderSettingsScreen();

    await waitFor(() => expect(screen.getByTestId('settings-logout-button')).toBeTruthy());
    fireEvent.press(screen.getByTestId('settings-logout-button'));

    await waitFor(() => expect(authApi.logout).toHaveBeenCalledWith('test-refresh', undefined));
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/'));
    expect(useAuthStore.getState().isLoggedIn).toBe(false);
    expect(useNotificationStore.getState().unreadCount).toBe(0);
  });
it('preserves a newer login when the previous logout finishes', async () => {
  let finish!: () => void;
  const remote = jest.spyOn(authApi, 'logout').mockImplementation(() =>
    new Promise((resolve) => { finish = () => resolve({ message: 'ok' }); }),
  );
  jest.spyOn(feedback, 'showConfirm').mockImplementation((_title, _message, confirm) => confirm());
  const screen = renderWithProviders(<SettingsScreen />);
  await waitFor(() => expect(screen.getByTestId('settings-logout-button')).toBeTruthy());
  fireEvent.press(screen.getByTestId('settings-logout-button'));
  await waitFor(() => expect(remote).toHaveBeenCalledWith('test-refresh', undefined));
  const redirectsBeforeNewLogin = routerMock.replace.mock.calls.length;
  await act(async () => {
    await useAuthStore.getState().login({
      user: { id: 'new', email: 'new@example.com', nickname: 'new' },
      tokens: {
        tokenType: 'Bearer', accessToken: 'new-access', refreshToken: 'new-refresh',
        accessTokenExpiresAt: Date.now() + 60_000, refreshTokenExpiresAt: Date.now() + 600_000,
      },
    });
    useNotificationStore.setState({ unreadCount: 7 });
    finish();
  });
  expect(routerMock.replace).toHaveBeenCalledTimes(redirectsBeforeNewLogin);
  expect(useAuthStore.getState().user?.id).toBe('new');
  expect(useNotificationStore.getState().unreadCount).toBe(7);
  jest.restoreAllMocks();
});

});
