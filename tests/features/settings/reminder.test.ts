jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  scheduleNotificationAsync: jest.fn(async () => 'schedule-1'),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  SchedulableTriggerInputTypes: {
    WEEKLY: 'weekly',
    DAILY: 'daily',
    DATE: 'date',
  },
}));

import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';

import {
  DEFAULT_REMINDER_CONFIG,
  createReminderCalendarMonthWeeks,
  createReminderCalendarView,
  createReminderScheduleRequests,
  formatReminderSummary,
  formatReminderTime,
  getReminderConfig,
  saveReminderConfig,
  type ReminderConfig,
} from '@/features/settings/lib/reminder';

describe('reminder domain', () => {
  beforeEach(() => {
    (SecureStore as typeof SecureStore & { __reset: () => void }).__reset();
    (Notifications.cancelScheduledNotificationAsync as jest.Mock).mockClear();
  });

  it('formats the default reminder summary as tomorrow one-time reminder', () => {
    expect(DEFAULT_REMINDER_CONFIG.mode).toBe('one_time');
    expect(formatReminderSummary(DEFAULT_REMINDER_CONFIG, new Date(2026, 3, 6, 12, 0, 0))).toBe(
      '내일-4월 7일 (화)',
    );
    expect(formatReminderTime(DEFAULT_REMINDER_CONFIG.hour, DEFAULT_REMINDER_CONFIG.minute)).toBe(
      '오전 9:00',
    );
  });

  it('formats all weekdays as 매일', () => {
    const config: ReminderConfig = {
      ...DEFAULT_REMINDER_CONFIG,
      mode: 'weekly',
      weekdays: [0, 1, 2, 3, 4, 5, 6],
    };

    expect(formatReminderSummary(config)).toBe('매일');
  });

  it('formats a one-time reminder as a relative date summary', () => {
    const config: ReminderConfig = {
      ...DEFAULT_REMINDER_CONFIG,
      mode: 'one_time',
      date: '2026-04-07',
      weekdays: [],
    };

    expect(formatReminderSummary(config, new Date(2026, 3, 6, 12, 0, 0))).toBe(
      '내일-4월 7일 (화)',
    );
  });

  it('builds weekly Expo requests for selected weekdays only', () => {
    const requests = createReminderScheduleRequests({
      ...DEFAULT_REMINDER_CONFIG,
      mode: 'weekly',
      weekdays: [2, 5],
    });

    expect(requests).toHaveLength(2);
    expect(requests[0]?.trigger).toMatchObject({
      type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
      weekday: 3,
      hour: 9,
      minute: 0,
    });
    expect(requests[1]?.trigger).toMatchObject({
      type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
      weekday: 6,
      hour: 9,
      minute: 0,
    });
  });

  it('disables expired one-time reminders and resets the date to tomorrow', async () => {
    await SecureStore.setItemAsync(
      'pikume.settings.diaryReminder',
      JSON.stringify({
        ...DEFAULT_REMINDER_CONFIG,
        enabled: true,
        mode: 'one_time',
        date: '2026-04-05',
        scheduleIds: ['schedule-1'],
      }),
    );

    const config = await getReminderConfig(new Date(2026, 3, 6, 12, 0, 0));

    expect(config.enabled).toBe(false);
    expect(config.date).toBe('2026-04-07');
    expect(config.scheduleIds).toEqual([]);
    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('schedule-1');
  });

  it('returns a tomorrow one-time reminder when no saved config exists', async () => {
    const config = await getReminderConfig(new Date(2026, 3, 6, 12, 0, 0));

    expect(config.mode).toBe('one_time');
    expect(config.date).toBe('2026-04-07');
    expect(config.enabled).toBe(false);
  });

  it('rejects one-time reminders scheduled in the past', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 3, 7, 13, 0, 0));
    try {
      await expect(
        saveReminderConfig({
          ...DEFAULT_REMINDER_CONFIG,
          enabled: true,
          mode: 'one_time',
          date: '2026-04-07',
          hour: 9,
          minute: 0,
        }),
      ).rejects.toThrow('지나간 시간은 설정할 수 없습니다. 미래 시점을 선택해주세요.');
    } finally {
      jest.useRealTimers();
    }
  });

  it('positions one-time reminder dates on a sunday-first grid', () => {
    const view = createReminderCalendarView('2026-04-17');
    const selectedIndex = view.days.findIndex((day) => day.dateKey === '2026-04-17');

    expect(selectedIndex).toBeGreaterThanOrEqual(0);
    expect(selectedIndex % 7).toBe(5);
  });

  it('builds reminder calendar as fixed 7-day week rows', () => {
    const weeks = createReminderCalendarMonthWeeks(new Date(2026, 3, 17), new Date(2026, 3, 6));

    expect(weeks).toHaveLength(5);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks[0]?.map((day) => day.dateKey)).toEqual([
      '2026-03-29',
      '2026-03-30',
      '2026-03-31',
      '2026-04-01',
      '2026-04-02',
      '2026-04-03',
      '2026-04-04',
    ]);
    expect(weeks[2]?.[5]?.dateKey).toBe('2026-04-17');
  });
});
