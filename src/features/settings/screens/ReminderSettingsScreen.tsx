import { useAuthStore } from '@/store/authStore';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Animated, Easing, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppHeader } from '@/components/ui/AppHeader';
import { ScreenContainer } from '@/components/ui/ScreenContainer';
import { formatFullMonthLabel } from '@/features/home/lib/calendar';
import {
  DEFAULT_REMINDER_CONFIG,
  createReminderCalendarMonthWeeks,
  createNextTimeState,
  formatReminderSummary,
  getDefaultOneTimeDateKey,
  getReminderConfig,
  getReminderCalendarMonth,
  getReminderTimeParts,
  saveReminderConfig,
  shiftReminderCalendarMonth,
  type DiaryReminderConfig,
  type ReminderWeekday,
} from '@/features/settings/lib/reminder';
import { requestPushPermission } from '@/lib/push/notifications';
import { showAlert } from '@/lib/ui/feedback';
import { colors, radius, spacing, typography } from '@/theme';

const WEEKDAY_KEYS = [0, 1, 2, 3, 4, 5, 6] as const satisfies readonly ReminderWeekday[];
const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'] as const;

function PeriodPicker({
  value,
  onSelect,
  animationValue,
}: {
  value: '오전' | '오후';
  onSelect: (nextValue: '오전' | '오후') => void;
  animationValue: Animated.Value;
}) {
  const slots =
    value === '오전'
      ? [
          { position: 'top', period: null, isActive: false },
          { position: 'center', period: '오전' as const, isActive: true },
          { position: 'bottom', period: '오후' as const, isActive: false },
        ]
      : [
          { position: 'top', period: '오전' as const, isActive: false },
          { position: 'center', period: '오후' as const, isActive: true },
          { position: 'bottom', period: null, isActive: false },
        ];

  return (
    <View style={styles.periodPicker}>
      {slots.map((slot) => (
        <View
          key={slot.position}
          style={styles.periodSlot}
          testID={`reminder-period-${slot.position}-slot`}>
          {slot.period ? (
            <Pressable
              onPress={() => onSelect(slot.period)}
              style={styles.periodButton}
              testID={`reminder-period-${slot.period === '오전' ? 'am' : 'pm'}-button`}>
              <Animated.View
                style={slot.isActive ? getSelectionAnimationStyle(animationValue) : undefined}>
                <Text
                  style={[
                    slot.isActive ? styles.periodActiveText : styles.periodInactiveText,
                    styles.periodOptionText,
                    !slot.isActive && styles.periodOptionTextMuted,
                  ]}
                  testID={`reminder-period-${slot.position}-label`}>
                  {slot.period}
                </Text>
              </Animated.View>
            </Pressable>
          ) : (
            <View style={styles.periodSpacer} />
          )}
        </View>
      ))}
    </View>
  );
}

function TimeColumn({
  previousValue,
  activeValue,
  nextValue,
  onPreviousPress,
  onActivePress,
  onNextPress,
  testIDPrefix,
  activeStyle,
  animationValue,
}: {
  previousValue: string;
  activeValue: string;
  nextValue: string;
  onPreviousPress: () => void;
  onActivePress: () => void;
  onNextPress: () => void;
  testIDPrefix: string;
  activeStyle?: object;
  animationValue: Animated.Value;
}) {
  return (
    <View style={styles.timeColumn} testID={`${testIDPrefix}-column`}>
      <Pressable onPress={onPreviousPress} testID={`${testIDPrefix}-previous`}>
        <Text style={styles.timeMuted}>{previousValue}</Text>
      </Pressable>
      <Pressable onPress={onActivePress} testID={`${testIDPrefix}-active`}>
        <Animated.View style={getSelectionAnimationStyle(animationValue)}>
          <Text style={[styles.timeActive, activeStyle]} testID={`${testIDPrefix}-active-label`}>
            {activeValue}
          </Text>
        </Animated.View>
      </Pressable>
      <Pressable onPress={onNextPress} testID={`${testIDPrefix}-next`}>
        <Text style={styles.timeMuted}>{nextValue}</Text>
      </Pressable>
    </View>
  );
}

function runSelectionAnimation(value: Animated.Value) {
  value.setValue(0);
  Animated.timing(value, {
    toValue: 1,
    duration: 280,
    easing: Easing.out(Easing.cubic),
    useNativeDriver: true,
  }).start();
}

function getSelectionAnimationStyle(value: Animated.Value) {
  return {
    opacity: value.interpolate({
      inputRange: [0, 1],
      outputRange: [0.96, 1],
    }),
    transform: [
      {
        translateY: value.interpolate({
          inputRange: [0, 1],
          outputRange: [2, 0],
        }),
      },
      {
        scale: value.interpolate({
          inputRange: [0, 1],
          outputRange: [0.996, 1],
        }),
      },
    ],
  };
}

export function ReminderSettingsScreen() {
  return <ReminderSettingsScreenContent />;
}

function ReminderSettingsScreenContent() {
  const router = useRouter();
  const [reminder, setReminder] = useState<DiaryReminderConfig>(DEFAULT_REMINDER_CONFIG);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isCalendarVisible, setIsCalendarVisible] = useState(false);
  const [calendarDateKey, setCalendarDateKey] = useState<string | null>(null);
  const [calendarMonth, setCalendarMonth] = useState(new Date());
  const periodAnimation = useRef(new Animated.Value(1)).current;
  const hourAnimation = useRef(new Animated.Value(1)).current;
  const minuteAnimation = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    let isMounted = true;

    void (async () => {
      const config = await getReminderConfig();
      if (!isMounted) {
        return;
      }

      const nextCalendarDateKey = config.date ?? getDefaultOneTimeDateKey();
      setReminder(config);
      setCalendarDateKey(nextCalendarDateKey);
      setCalendarMonth(getReminderCalendarMonth(nextCalendarDateKey));
      setIsLoading(false);
    })();

    return () => {
      isMounted = false;
    };
  }, []);

  const actualTimeParts = useMemo(
    () => getReminderTimeParts(reminder.hour, reminder.minute),
    [reminder.hour, reminder.minute],
  );

  const calendarView = useMemo(
    () => ({
      monthLabel: formatFullMonthLabel(calendarMonth),
      weeks: createReminderCalendarMonthWeeks(calendarMonth),
    }),
    [calendarMonth],
  );

  const currentSummary = useMemo(() => formatReminderSummary(reminder), [reminder]);

  useEffect(() => {
    runSelectionAnimation(periodAnimation);
  }, [actualTimeParts.period, periodAnimation]);

  useEffect(() => {
    runSelectionAnimation(hourAnimation);
  }, [actualTimeParts.hour, hourAnimation]);

  useEffect(() => {
    runSelectionAnimation(minuteAnimation);
  }, [actualTimeParts.minute, minuteAnimation]);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace('/settings');
  };

  const toggleWeekday = (weekday: ReminderWeekday) => {
    setReminder((prev) => {
      if (prev.mode !== 'weekly') {
        return {
          ...prev,
          mode: 'weekly',
          weekdays: [weekday],
        };
      }

      const isSelected = prev.weekdays.includes(weekday);
      const nextWeekdays = isSelected
        ? prev.weekdays.filter((item) => item !== weekday)
        : [...prev.weekdays, weekday];

      return {
        ...prev,
        mode: 'weekly',
        weekdays: nextWeekdays.length > 0 ? (nextWeekdays as ReminderWeekday[]) : prev.weekdays,
      };
    });
  };

  const handlePickDate = (dateKey: string) => {
    setCalendarDateKey(dateKey);
  };

  const handleOpenCalendar = () => {
    const nextDateKey =
      reminder.mode === 'one_time' && calendarDateKey
        ? calendarDateKey
        : calendarDateKey ?? getDefaultOneTimeDateKey();

    setCalendarDateKey(nextDateKey);
    setCalendarMonth(getReminderCalendarMonth(nextDateKey));
    setIsCalendarVisible(true);
  };

  const handleSave = async () => {
    if (!useAuthStore.getState().isLoggedIn) return;
    const permissionStatus = await requestPushPermission();
    if (permissionStatus !== 'granted') {
      showAlert('알림 권한 필요', '리마인더를 사용하려면 알림 권한을 허용해주세요.');
      return;
    }

    setIsSaving(true);
    try {
      const nextConfig =
        reminder.mode === 'one_time'
          ? {
              ...reminder,
              enabled: true,
              date: calendarDateKey ?? getDefaultOneTimeDateKey(),
            }
          : {
              ...reminder,
              enabled: true,
            };

      const savedConfig = await saveReminderConfig(nextConfig);
      setReminder(savedConfig);
      router.replace('/settings');
    } catch (error) {
      showAlert(
        '리마인더 저장 실패',
        error instanceof Error ? error.message : '리마인더를 저장하지 못했습니다.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return (
      <ScreenContainer>
        <View />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer contentStyle={styles.screen}>
      <AppHeader
        leftSlot={
          <Pressable
            accessibilityLabel="뒤로가기"
            onPress={handleBack}
            style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
            testID="reminder-back-button">
            <Ionicons color={colors.text} name="chevron-back" size={20} />
          </Pressable>
        }
        title="일기 작성 리마인더"
      />

      <View style={styles.heroSection}>
        <View style={styles.timePickerRow}>
          <PeriodPicker
            animationValue={periodAnimation}
            onSelect={(nextPeriod) =>
              setReminder((prev) => {
                const isMorning = prev.hour < 12;
                const wantsMorning = nextPeriod === '오전';

                if (isMorning === wantsMorning) {
                  return prev;
                }

                return createNextTimeState(prev, 'period', 'next');
              })
            }
            value={actualTimeParts.period as '오전' | '오후'}
          />
          <TimeColumn
            activeValue={actualTimeParts.hour}
            animationValue={hourAnimation}
            nextValue={actualTimeParts.nextHour}
            onActivePress={() => setReminder((prev) => createNextTimeState(prev, 'hour', 'next'))}
            onNextPress={() => setReminder((prev) => createNextTimeState(prev, 'hour', 'next'))}
            onPreviousPress={() => setReminder((prev) => createNextTimeState(prev, 'hour', 'previous'))}
            previousValue={actualTimeParts.previousHour}
            testIDPrefix="reminder-hour"
          />
          <Text style={styles.timeSeparator}>:</Text>
          <TimeColumn
            activeValue={actualTimeParts.minute}
            animationValue={minuteAnimation}
            nextValue={actualTimeParts.nextMinute}
            onActivePress={() => setReminder((prev) => createNextTimeState(prev, 'minute', 'next'))}
            onNextPress={() => setReminder((prev) => createNextTimeState(prev, 'minute', 'next'))}
            onPreviousPress={() => setReminder((prev) => createNextTimeState(prev, 'minute', 'previous'))}
            previousValue={actualTimeParts.previousMinute}
            testIDPrefix="reminder-minute"
          />
        </View>
      </View>

      <View style={styles.detailPanel}>
        <View style={styles.summaryRow}>
          <View>
            <Text style={styles.summaryLabel}>알림 요약</Text>
            <Text style={styles.summaryValue}>{currentSummary}</Text>
          </View>
          <Pressable
            onPress={handleOpenCalendar}
            style={({ pressed }) => [styles.calendarButton, pressed && styles.pressed]}
            testID="reminder-calendar-button">
            <Ionicons color={colors.mutedText} name="calendar-outline" size={18} />
          </Pressable>
        </View>

        <View style={styles.weekdayRow}>
          {WEEKDAY_KEYS.map((weekday) => {
            const isSelected = reminder.mode === 'weekly' && reminder.weekdays.includes(weekday);
            const isSunday = weekday === 0;
            const isSaturday = weekday === 6;

            return (
              <Pressable
                key={weekday}
                onPress={() => toggleWeekday(weekday)}
                style={[
                  styles.weekdayChip,
                  isSelected && styles.weekdayChipSelected,
                ]}
                testID={`reminder-weekday-${weekday}`}>
                <Text
                  style={[
                    styles.weekdayLabel,
                    isSunday && styles.weekdaySunday,
                    isSaturday && styles.weekdaySaturday,
                    isSelected && styles.weekdayLabelSelected,
                  ]}>
                  {WEEKDAY_LABELS[weekday]}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.holidayRow}>
          <View style={styles.holidayCopy}>
            <Text style={styles.holidayTitle}>공휴일에는 끄기</Text>
            <Text style={styles.holidaySubtitle}>대체 공휴일 및 임시 공휴일 제외</Text>
          </View>
          <Pressable
            onPress={() =>
              setReminder((prev) => ({
                ...prev,
                skipHolidays: !prev.skipHolidays,
              }))
            }
            style={[
              styles.toggle,
              reminder.skipHolidays && styles.toggleOn,
            ]}
            testID="reminder-holiday-toggle">
            <View
              style={[
                styles.toggleThumb,
                reminder.skipHolidays && styles.toggleThumbOn,
              ]}
            />
          </Pressable>
        </View>
      </View>

      <View style={styles.footer}>
        <Pressable
          onPress={handleSave}
          style={({ pressed }) => [
            styles.saveButton,
            pressed && styles.pressed,
            isSaving && styles.saveButtonDisabled,
          ]}
          testID="reminder-save-button">
          <Text style={styles.saveButtonLabel}>{isSaving ? '저장 중...' : '저장'}</Text>
        </Pressable>
      </View>

      <Modal
        animationType="fade"
        onRequestClose={() => setIsCalendarVisible(false)}
        transparent
        visible={isCalendarVisible}>
        <View style={styles.modalOverlay}>
          <Pressable
            onPress={() => setIsCalendarVisible(false)}
            style={StyleSheet.absoluteFill}
            testID="reminder-calendar-modal"
          />
          <View style={styles.calendarCard}>
            <View style={styles.calendarHeader}>
              <Pressable
                onPress={() => setCalendarMonth((prev) => shiftReminderCalendarMonth(prev, -1))}
                testID="reminder-calendar-previous-month">
                <Text style={styles.calendarArrow}>‹</Text>
              </Pressable>
              <Text style={styles.calendarMonthLabel}>{calendarView.monthLabel}</Text>
              <Pressable
                onPress={() => setCalendarMonth((prev) => shiftReminderCalendarMonth(prev, 1))}
                testID="reminder-calendar-next-month">
                <Text style={styles.calendarArrow}>›</Text>
              </Pressable>
            </View>
            <View style={styles.calendarGrid}>
              <View style={styles.calendarWeekdayRow} testID="reminder-calendar-weekday-row">
                {['일', '월', '화', '수', '목', '금', '토'].map((day) => (
                  <View key={day} style={styles.calendarCell}>
                    <Text style={styles.calendarDow}>{day}</Text>
                  </View>
                ))}
              </View>
              <View style={styles.calendarWeeks}>
                {calendarView.weeks.map((week, weekIndex) => (
                  <View
                    key={week[0]?.dateKey ?? `week-${weekIndex}`}
                    style={styles.calendarWeekRow}
                    testID={`reminder-calendar-week-${weekIndex}`}>
                    {week.map((day) => {
                      const isSelectable = day.isToday || day.isFuture;
                      const isSelected = day.dateKey === calendarDateKey;
                      return (
                        <Pressable
                          key={day.dateKey}
                          disabled={!isSelectable}
                          onPress={() => handlePickDate(day.dateKey)}
                          style={[
                            styles.calendarCell,
                            styles.calendarDay,
                            !isSelectable && styles.calendarDayDisabled,
                            isSelected && styles.calendarDaySelected,
                          ]}
                          testID={`reminder-calendar-day-${day.dateKey}`}>
                          <Text
                            style={[
                              styles.calendarDayLabel,
                              !isSelectable && styles.calendarDayDisabledLabel,
                              !day.isCurrentMonth && styles.calendarDayMuted,
                              isSelected && styles.calendarDayLabelSelected,
                            ]}>
                            {day.date.getDate()}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ))}
              </View>
            </View>
            <View style={styles.calendarFooter}>
              <Pressable
                onPress={() => setIsCalendarVisible(false)}
                style={styles.calendarFooterButton}>
                <Text style={styles.calendarFooterLabel}>취소</Text>
              </Pressable>
              <View style={styles.calendarFooterDivider} />
              <Pressable
                onPress={() => {
                  setReminder((prev) => ({
                    ...prev,
                    mode: 'one_time',
                    date: calendarDateKey,
                  }));
                  setIsCalendarVisible(false);
                }}
                style={styles.calendarFooterButton}>
                <Text style={[styles.calendarFooterLabel, styles.calendarFooterLabelStrong]}>완료</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  screen: {
    paddingTop: spacing.lg,
    gap: spacing.lg,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  heroSection: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.md,
    paddingBottom: spacing['3xl'],
  },
  timePickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
  },
  timeColumn: {
    alignItems: 'center',
    gap: spacing.sm,
    minWidth: 84,
  },
  timeMuted: {
    fontSize: 40,
    lineHeight: 46,
    fontWeight: '300',
    color: 'rgba(17, 24, 39, 0.12)',
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  timeActive: {
    fontSize: 72,
    lineHeight: 78,
    fontWeight: '400',
    color: colors.text,
    letterSpacing: -3,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  periodPicker: {
    alignItems: 'stretch',
    justifyContent: 'center',
    gap: spacing.sm,
    minWidth: 96,
  },
  periodSlot: {
    minHeight: 38,
    justifyContent: 'center',
  },
  periodButton: {
    minHeight: 38,
    justifyContent: 'center',
  },
  periodActiveText: {
    fontSize: 34,
    lineHeight: 40,
    fontWeight: '400',
    color: colors.text,
  },
  periodInactiveText: {
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '300',
    color: 'rgba(17, 24, 39, 0.12)',
  },
  periodOptionText: {
    letterSpacing: -1,
    textAlign: 'left',
  },
  periodOptionTextMuted: {
    color: 'rgba(17, 24, 39, 0.12)',
  },
  periodSpacer: {
    minHeight: 38,
  },
  timeSeparator: {
    fontSize: 72,
    lineHeight: 78,
    fontWeight: '400',
    color: colors.text,
    letterSpacing: -2,
    marginTop: -spacing.xs,
  },
  detailPanel: {
    marginTop: 'auto',
    marginHorizontal: -spacing['2xl'],
    marginBottom: -spacing['2xl'],
    paddingTop: spacing.xl,
    paddingHorizontal: spacing['2xl'],
    paddingBottom: spacing['3xl'],
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    backgroundColor: colors.surface,
    gap: spacing.lg,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  summaryLabel: {
    ...typography.caption,
    color: '#9ca3af',
  },
  summaryValue: {
    ...typography.bodyStrong,
    color: '#525963',
  },
  calendarButton: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  weekdayRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  weekdayChip: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.md,
    borderRadius: radius.md,
  },
  weekdayChipSelected: {
    backgroundColor: '#e8f1fd',
    borderWidth: 1,
    borderColor: '#bfd7f6',
  },
  weekdayLabel: {
    ...typography.bodyStrong,
    color: '#8b9098',
  },
  weekdaySunday: {
    color: '#d26b62',
  },
  weekdaySaturday: {
    color: '#5b85bc',
  },
  weekdayLabelSelected: {
    color: '#2563eb',
  },
  holidayRow: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.lg,
  },
  holidayCopy: {
    flex: 1,
  },
  holidayTitle: {
    ...typography.bodyStrong,
    color: '#6b7280',
  },
  holidaySubtitle: {
    ...typography.caption,
    color: '#94a3b8',
  },
  toggle: {
    width: 46,
    height: 24,
    borderRadius: radius.pill,
    backgroundColor: '#d1d5db',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  toggleOn: {
    backgroundColor: '#8ab7ea',
  },
  toggleThumb: {
    width: 18,
    height: 18,
    borderRadius: radius.pill,
    backgroundColor: colors.white,
  },
  toggleThumbOn: {
    alignSelf: 'flex-end',
  },
  noteText: {
    ...typography.caption,
    color: colors.mutedText,
  },
  footer: {
    paddingTop: spacing.sm,
  },
  saveButton: {
    borderRadius: radius.xl,
    backgroundColor: colors.text,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.lg,
  },
  saveButtonDisabled: {
    opacity: 0.7,
  },
  saveButtonLabel: {
    ...typography.button,
    color: colors.white,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    padding: spacing.lg,
    backgroundColor: colors.overlay,
  },
  calendarCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.lg,
    gap: spacing.md,
  },
  calendarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  calendarArrow: {
    ...typography.heading,
    color: '#9ca3af',
    width: 28,
    textAlign: 'center',
  },
  calendarMonthLabel: {
    ...typography.bodyStrong,
    color: '#525963',
  },
  calendarGrid: {
    gap: spacing.sm,
  },
  calendarWeekdayRow: {
    flexDirection: 'row',
  },
  calendarWeeks: {
    gap: spacing.sm,
  },
  calendarWeekRow: {
    flexDirection: 'row',
  },
  calendarCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calendarDow: {
    textAlign: 'center',
    ...typography.caption,
    color: '#c8c9cc',
    fontWeight: '700',
  },
  calendarDay: {
    borderRadius: radius.md,
    paddingVertical: spacing.md,
  },
  calendarDayDisabled: {
    opacity: 0.32,
  },
  calendarDaySelected: {
    backgroundColor: '#8ab7ea',
  },
  calendarDayLabel: {
    ...typography.body,
    color: '#5b6169',
  },
  calendarDayDisabledLabel: {
    color: '#cbd5e1',
  },
  calendarDayMuted: {
    color: '#d1d5db',
  },
  calendarDayLabelSelected: {
    color: colors.white,
    fontWeight: '700',
  },
  calendarFooter: {
    flexDirection: 'row',
    alignItems: 'stretch',
    justifyContent: 'space-between',
    paddingTop: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  calendarFooterButton: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.sm,
  },
  calendarFooterDivider: {
    width: 1,
    backgroundColor: colors.border,
  },
  calendarFooterLabel: {
    ...typography.heading,
    color: colors.text,
  },
  calendarFooterLabelStrong: {
    color: colors.text,
    fontWeight: '800',
  },
  pressed: {
    opacity: 0.85,
  },
});
