import { useAuthStore } from '@/store/authStore';
import React from 'react';
import { fireEvent, waitFor } from '@testing-library/react-native';
import * as ExpoNotifications from 'expo-notifications';
import { Animated } from 'react-native';

import { ReminderSettingsScreen } from '@/features/settings/screens/ReminderSettingsScreen';
import { routerMock } from '../../mocks/expo-router';
import { renderWithProviders } from '../../test-utils/renderWithProviders';

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  scheduleNotificationAsync: jest.fn(async () => 'schedule-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  SchedulableTriggerInputTypes: {
    WEEKLY: 'weekly',
    DAILY: 'daily',
    DATE: 'date',
  },
}));

describe('ReminderSettingsScreen', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 3, 6, 12, 0, 0));
    routerMock.back.mockClear();
    routerMock.replace.mockClear();
    (ExpoNotifications.scheduleNotificationAsync as jest.Mock).mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('renders the default one-time reminder summary and opens the calendar modal', async () => {
    const screen = renderWithProviders(<ReminderSettingsScreen />);

    await waitFor(() => expect(screen.getByText('내일-4월 7일 (화)')).toBeTruthy());
    fireEvent.press(screen.getByTestId('reminder-calendar-button'));

    await waitFor(() => expect(screen.getByTestId('reminder-calendar-modal')).toBeTruthy());
  });

  it('schedules the reminder and returns to settings when saved', async () => {
    const screen = renderWithProviders(<ReminderSettingsScreen />);

    await waitFor(() => expect(screen.getByTestId('reminder-save-button')).toBeTruthy());
    fireEvent.press(screen.getByTestId('reminder-save-button'));

    await waitFor(() => expect(ExpoNotifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/settings'));
  });

  it('switches to one-time summary when a calendar date is selected', async () => {
    const screen = renderWithProviders(<ReminderSettingsScreen />);

    await waitFor(() => expect(screen.getByTestId('reminder-calendar-button')).toBeTruthy());
    fireEvent.press(screen.getByTestId('reminder-calendar-button'));
    await waitFor(() => expect(screen.getByTestId('reminder-calendar-modal')).toBeTruthy());

    fireEvent.press(screen.getByTestId('reminder-calendar-day-2026-04-07'));
    fireEvent.press(screen.getByText('완료'));

    await waitFor(() => expect(screen.getByText('내일-4월 7일 (화)')).toBeTruthy());
  });

  it('does not allow selecting a past date from the reminder calendar', async () => {
    const screen = renderWithProviders(<ReminderSettingsScreen />);

    await waitFor(() => expect(screen.getByTestId('reminder-calendar-button')).toBeTruthy());
    fireEvent.press(screen.getByTestId('reminder-calendar-button'));
    await waitFor(() => expect(screen.getByTestId('reminder-calendar-modal')).toBeTruthy());

    fireEvent.press(screen.getByTestId('reminder-calendar-day-2026-04-05'));
    fireEvent.press(screen.getByText('완료'));

    await waitFor(() => expect(screen.getByText('내일-4월 7일 (화)')).toBeTruthy());
  });

  it('renders the reminder calendar in fixed 7-cell weekday and week rows', async () => {
    const screen = renderWithProviders(<ReminderSettingsScreen />);

    await waitFor(() => expect(screen.getByTestId('reminder-calendar-button')).toBeTruthy());
    fireEvent.press(screen.getByTestId('reminder-calendar-button'));

    await waitFor(() => expect(screen.getByTestId('reminder-calendar-modal')).toBeTruthy());

    expect(screen.getByTestId('reminder-calendar-weekday-row').props.children).toHaveLength(7);
    expect(screen.getByTestId('reminder-calendar-week-0').props.children).toHaveLength(7);
    expect(screen.getByTestId('reminder-calendar-week-2').props.children).toHaveLength(7);
    expect(screen.getByTestId('reminder-calendar-day-2026-04-17')).toBeTruthy();
  });

  it('starts weekly selection from the tapped weekday when switching from one-time mode', async () => {
    const screen = renderWithProviders(<ReminderSettingsScreen />);

    await waitFor(() => expect(screen.getByTestId('reminder-weekday-2')).toBeTruthy());
    fireEvent.press(screen.getByTestId('reminder-weekday-2'));

    await waitFor(() => expect(screen.getByText('매주 화')).toBeTruthy());
  });

  it('renders only 오전/오후 period options and lets the user switch them', async () => {
    const screen = renderWithProviders(<ReminderSettingsScreen />);

    await waitFor(() => expect(screen.getByTestId('reminder-period-am-button')).toBeTruthy());

    expect(screen.getByTestId('reminder-period-center-label').props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fontSize: 34,
        }),
      ]),
    );
    expect(screen.getByTestId('reminder-period-center-label').props.children).toBe('오전');
    expect(screen.getByTestId('reminder-period-bottom-label').props.children).toBe('오후');
    expect(screen.queryByTestId('reminder-period-top-label')).toBeNull();

    fireEvent.press(screen.getByTestId('reminder-period-pm-button'));

    await waitFor(() =>
      expect(screen.getByTestId('reminder-period-center-label').props.children).toBe('오후'),
    );
    expect(screen.getByTestId('reminder-period-top-label').props.children).toBe('오전');
    expect(screen.queryByTestId('reminder-period-bottom-label')).toBeNull();
  });

  it('animates when period or time selection changes', async () => {
    const timingSpy = jest.spyOn(Animated, 'timing');
    const screen = renderWithProviders(<ReminderSettingsScreen />);

    await waitFor(() => expect(screen.getByTestId('reminder-period-am-button')).toBeTruthy());
    timingSpy.mockClear();

    fireEvent.press(screen.getByTestId('reminder-period-pm-button'));
    fireEvent.press(screen.getByTestId('reminder-hour-next'));
    fireEvent.press(screen.getByTestId('reminder-minute-next'));

    expect(timingSpy).toHaveBeenCalled();
    timingSpy.mockRestore();
  });

  it('uses fixed-width numeric styles for hour and minute columns', async () => {
    const screen = renderWithProviders(<ReminderSettingsScreen />);

    await waitFor(() => expect(screen.getByTestId('reminder-hour-column')).toBeTruthy());

    expect(screen.getByTestId('reminder-hour-column').props.style).toEqual(
      expect.objectContaining({
        minWidth: 84,
      }),
    );
    expect(screen.getByTestId('reminder-minute-column').props.style).toEqual(
      expect.objectContaining({
        minWidth: 84,
      }),
    );
    expect(screen.getByTestId('reminder-hour-active-label').props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fontVariant: ['tabular-nums'],
        }),
      ]),
    );
    expect(screen.getByTestId('reminder-minute-active-label').props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fontVariant: ['tabular-nums'],
        }),
      ]),
    );
  });
});

beforeEach(() => useAuthStore.setState({ isHydrated: true, isLoggedIn: true, user: { id: 'user-1', email: 'test@example.com', nickname: 'test' } }));
