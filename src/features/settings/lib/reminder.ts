import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';

import {
  addCalendarMonths,
  createCalendarDate,
  formatDateKey,
  formatFullMonthLabel,
  getDaysInMonth,
  isFutureCalendarDay,
  isSameCalendarDay,
  parseDateKey,
  startOfCalendarMonth,
} from '@/features/home/lib/calendar';

const REMINDER_STORAGE_KEY = 'pikume.settings.diaryReminder';

const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'] as const;

export type ReminderMode = 'weekly' | 'one_time';
export type ReminderWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface DiaryReminderConfig {
  enabled: boolean;
  hour: number;
  minute: number;
  mode: ReminderMode;
  weekdays: ReminderWeekday[];
  date: string | null;
  skipHolidays: boolean;
  scheduleIds: string[];
}

export type ReminderConfig = DiaryReminderConfig;

export const DEFAULT_REMINDER_CONFIG: DiaryReminderConfig = {
  enabled: false,
  hour: 9,
  minute: 0,
  mode: 'one_time',
  weekdays: [2, 5],
  date: null,
  skipHolidays: false,
  scheduleIds: [],
};

export function sortWeekdays(weekdays: ReminderWeekday[]) {
  return Array.from(new Set(weekdays)).sort((left, right) => left - right) as ReminderWeekday[];
}

function toWeeklyTriggerWeekday(weekday: ReminderWeekday) {
  return weekday + 1;
}

function getDateLabel(date: Date) {
  return `${date.getMonth() + 1}월 ${date.getDate()}일 (${WEEKDAY_LABELS[date.getDay()]})`;
}

function getRelativePrefix(date: Date, now: Date) {
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const diffDays = Math.round((target - today) / (24 * 60 * 60 * 1000));

  if (diffDays === 0) {
    return '오늘';
  }

  if (diffDays === 1) {
    return '내일';
  }

  return null;
}

function normalizeReminderConfig(input: Partial<DiaryReminderConfig>): DiaryReminderConfig {
  const nextWeekdays = sortWeekdays(
    (Array.isArray(input.weekdays) ? input.weekdays : DEFAULT_REMINDER_CONFIG.weekdays).filter(
      (weekday): weekday is ReminderWeekday => Number.isInteger(weekday) && weekday >= 0 && weekday <= 6,
    ),
  );

  return {
    enabled: input.enabled ?? DEFAULT_REMINDER_CONFIG.enabled,
    hour:
      typeof input.hour === 'number' && input.hour >= 0 && input.hour <= 23
        ? input.hour
        : DEFAULT_REMINDER_CONFIG.hour,
    minute:
      typeof input.minute === 'number' && input.minute >= 0 && input.minute <= 59
        ? input.minute
        : DEFAULT_REMINDER_CONFIG.minute,
    mode: input.mode === 'one_time' ? 'one_time' : 'weekly',
    weekdays: nextWeekdays.length > 0 ? nextWeekdays : DEFAULT_REMINDER_CONFIG.weekdays,
    date: typeof input.date === 'string' && input.date ? input.date : null,
    skipHolidays: Boolean(input.skipHolidays),
    scheduleIds: Array.isArray(input.scheduleIds)
      ? input.scheduleIds.filter((value): value is string => typeof value === 'string' && value.length > 0)
      : [],
  };
}

function isExpiredOneTimeReminder(config: DiaryReminderConfig, now: Date) {
  if (config.mode !== 'one_time' || !config.date) {
    return false;
  }

  const parsedDate = parseDateKey(config.date);
  if (!parsedDate) {
    return true;
  }

  const targetTime = new Date(
    parsedDate.getFullYear(),
    parsedDate.getMonth(),
    parsedDate.getDate(),
    config.hour,
    config.minute,
    0,
    0,
  ).getTime();

  return targetTime <= now.getTime();
}

export function formatReminderTime(hour: number, minute: number) {
  const period = hour < 12 ? '오전' : '오후';
  const normalizedHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${period} ${normalizedHour}:${String(minute).padStart(2, '0')}`;
}

export function formatReminderSummary(config: DiaryReminderConfig, now = new Date()) {
  if (config.mode === 'one_time') {
    const parsedDate = config.date ? parseDateKey(config.date) : null;
    const fallbackDate = parsedDate ?? parseDateKey(getDefaultOneTimeDateKey(now));
    if (!fallbackDate) {
      return '날짜 선택';
    }

    const prefix = getRelativePrefix(fallbackDate, now);
    const label = getDateLabel(fallbackDate);
    return prefix ? `${prefix}-${label}` : label;
  }

  const sorted = sortWeekdays(config.weekdays);
  if (sorted.length === 7) {
    return '매일';
  }

  return `매주 ${sorted.map((weekday) => WEEKDAY_LABELS[weekday]).join(', ')}`;
}

export function getReminderTimeParts(hour: number, minute: number) {
  const period = hour < 12 ? '오전' : '오후';
  const activeHour = hour % 12 === 0 ? 12 : hour % 12;
  const previousHour = activeHour === 1 ? 12 : activeHour - 1;
  const nextHour = activeHour === 12 ? 1 : activeHour + 1;
  const previousMinute = (minute + 59) % 60;
  const nextMinute = (minute + 1) % 60;

  return {
    period,
    previousPeriod: period === '오전' ? '오후' : '오전',
    nextPeriod: period === '오전' ? '오후' : '오전',
    hour: String(activeHour),
    previousHour: String(previousHour),
    nextHour: String(nextHour),
    minute: String(minute).padStart(2, '0'),
    previousMinute: String(previousMinute).padStart(2, '0'),
    nextMinute: String(nextMinute).padStart(2, '0'),
  };
}

export function createReminderScheduleRequests(config: DiaryReminderConfig) {
  const content = {
    title: '일기 작성 리마인더',
    body: '오늘 하루를 기록해보세요.',
    sound: false,
    data: {
      type: 'LOCAL_DIARY_REMINDER',
      mode: config.mode,
    },
  } satisfies Notifications.NotificationContentInput;

  if (config.mode === 'one_time' && config.date) {
    const parsedDate = parseDateKey(config.date);
    if (!parsedDate) {
      return [];
    }

    return [
      {
        content,
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(
            parsedDate.getFullYear(),
            parsedDate.getMonth(),
            parsedDate.getDate(),
            config.hour,
            config.minute,
            0,
            0,
          ),
        },
      } satisfies Notifications.NotificationRequestInput,
    ];
  }

  const sortedWeekdays = sortWeekdays(config.weekdays);
  if (sortedWeekdays.length === 7) {
    return [
      {
        content,
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DAILY,
          hour: config.hour,
          minute: config.minute,
        },
      } satisfies Notifications.NotificationRequestInput,
    ];
  }

  return sortedWeekdays.map((weekday) => ({
    content,
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
      weekday: toWeeklyTriggerWeekday(weekday),
      hour: config.hour,
      minute: config.minute,
    },
  })) satisfies Notifications.NotificationRequestInput[];
}

export function getOneTimeReminderDateTime(
  config: Pick<DiaryReminderConfig, 'mode' | 'date' | 'hour' | 'minute'>,
) {
  if (config.mode !== 'one_time' || !config.date) {
    return null;
  }

  const parsedDate = parseDateKey(config.date);
  if (!parsedDate) {
    return null;
  }

  return new Date(
    parsedDate.getFullYear(),
    parsedDate.getMonth(),
    parsedDate.getDate(),
    config.hour,
    config.minute,
    0,
    0,
  );
}

export async function cancelReminderSchedules(scheduleIds: string[]) {
  await Promise.allSettled(
    scheduleIds.map(async (scheduleId) => {
      await Notifications.cancelScheduledNotificationAsync(scheduleId);
    }),
  );
}

async function persistReminderConfig(config: DiaryReminderConfig) {
  await SecureStore.setItemAsync(REMINDER_STORAGE_KEY, JSON.stringify(config));
}

export async function getReminderConfig(now = new Date()): Promise<DiaryReminderConfig> {
  const rawValue = await SecureStore.getItemAsync(REMINDER_STORAGE_KEY);
  if (!rawValue) {
    return {
      ...DEFAULT_REMINDER_CONFIG,
      date: getDefaultOneTimeDateKey(now),
    };
  }

  try {
    const parsedValue = normalizeReminderConfig(JSON.parse(rawValue) as Partial<DiaryReminderConfig>);
    if (parsedValue.enabled && isExpiredOneTimeReminder(parsedValue, now)) {
      await cancelReminderSchedules(parsedValue.scheduleIds);
      const disabledConfig = {
        ...parsedValue,
        enabled: false,
        date: getDefaultOneTimeDateKey(now),
        scheduleIds: [],
      } satisfies DiaryReminderConfig;
      await persistReminderConfig(disabledConfig);
      return disabledConfig;
    }

    return parsedValue;
  } catch {
    await SecureStore.deleteItemAsync(REMINDER_STORAGE_KEY);
    return DEFAULT_REMINDER_CONFIG;
  }
}

export async function saveReminderConfig(config: DiaryReminderConfig) {
  const normalizedConfig = normalizeReminderConfig(config);
  const resolvedConfig =
    normalizedConfig.mode === 'one_time' && !normalizedConfig.date
      ? {
          ...normalizedConfig,
          date: getDefaultOneTimeDateKey(),
        }
      : normalizedConfig;

  const oneTimeDateTime = getOneTimeReminderDateTime(resolvedConfig);
  if (oneTimeDateTime && oneTimeDateTime.getTime() <= Date.now()) {
    throw new Error('지나간 시간은 설정할 수 없습니다. 미래 시점을 선택해주세요.');
  }

  const currentConfig = await getReminderConfig();
  await cancelReminderSchedules(currentConfig.scheduleIds);

  if (!resolvedConfig.enabled) {
    const disabledConfig = {
      ...resolvedConfig,
      scheduleIds: [],
    } satisfies DiaryReminderConfig;
    await persistReminderConfig(disabledConfig);
    return disabledConfig;
  }

  const requests = createReminderScheduleRequests(resolvedConfig);
  const scheduleIds = await Promise.all(
    requests.map(async (request) => Notifications.scheduleNotificationAsync(request)),
  );

  const persistedConfig = {
    ...resolvedConfig,
    scheduleIds,
  } satisfies DiaryReminderConfig;

  await persistReminderConfig(persistedConfig);
  return persistedConfig;
}

export function createNextTimeState(
  config: DiaryReminderConfig,
  field: 'period' | 'hour' | 'minute',
  direction: 'previous' | 'next',
) {
  if (field === 'period') {
    return {
      ...config,
      hour: config.hour < 12 ? config.hour + 12 : config.hour - 12,
    };
  }

  if (field === 'hour') {
    return {
      ...config,
      hour:
        direction === 'next'
          ? (config.hour + 1) % 24
          : (config.hour + 23) % 24,
    };
  }

  return {
    ...config,
    minute:
      direction === 'next'
        ? (config.minute + 1) % 60
        : (config.minute + 59) % 60,
  };
}

export function createReminderCalendarView(dateKey: string | null) {
  const selectedDate = dateKey ? parseDateKey(dateKey) : new Date();
  const baseDate = selectedDate ?? new Date();
  return {
    selectedDate: dateKey,
    monthLabel: formatFullMonthLabel(baseDate),
    days: createReminderCalendarMonthDays(baseDate, new Date()),
  };
}

export function createReminderCalendarMonthWeeks(date: Date, today = new Date()) {
  const days = createReminderCalendarMonthDays(date, today);
  return Array.from({ length: Math.ceil(days.length / 7) }, (_, index) =>
    days.slice(index * 7, index * 7 + 7),
  );
}

export function createReminderCalendarMonthDays(date: Date, today = new Date()) {
  const currentMonthStart = startOfCalendarMonth(date);
  const firstWeekday = currentMonthStart.getDay();
  const monthEndDay = getDaysInMonth(date.getFullYear(), date.getMonth());
  const currentMonthEnd = createCalendarDate(
    date.getFullYear(),
    date.getMonth(),
    monthEndDay,
  );
  const lastWeekday = currentMonthEnd.getDay();
  const leadingDays = firstWeekday;
  const trailingDays = 6 - lastWeekday;
  const totalDays = leadingDays + monthEndDay + trailingDays;
  const startDate = createCalendarDate(
    date.getFullYear(),
    date.getMonth(),
    1 - leadingDays,
  );

  return Array.from({ length: totalDays }, (_, index) => {
    const cellDate = createCalendarDate(
      startDate.getFullYear(),
      startDate.getMonth(),
      startDate.getDate() + index,
    );

    return {
      date: cellDate,
      dateKey: formatDateKey(cellDate),
      isCurrentMonth: cellDate.getMonth() === date.getMonth(),
      isToday: isSameCalendarDay(cellDate, today),
      isFuture: isFutureCalendarDay(cellDate, today),
    };
  });
}

export function getDefaultOneTimeDateKey(now = new Date()) {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12, 0, 0, 0);
  return formatDateKey(tomorrow);
}

export function getReminderCalendarMonth(dateKey: string | null, fallback = new Date()) {
  return dateKey ? parseDateKey(dateKey) ?? fallback : fallback;
}

export function shiftReminderCalendarMonth(date: Date, amount: number) {
  return addCalendarMonths(date, amount);
}
