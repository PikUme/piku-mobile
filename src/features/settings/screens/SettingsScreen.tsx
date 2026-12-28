import { useCallback, useEffect, useMemo, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { type Href, useRouter } from 'expo-router';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppHeader } from '@/components/ui/AppHeader';
import { LoadingState } from '@/components/ui/LoadingState';
import { ScreenContainer } from '@/components/ui/ScreenContainer';
import {
  DEFAULT_REMINDER_CONFIG,
  formatReminderSummary,
  formatReminderTime,
  getReminderConfig,
  saveReminderConfig,
} from '@/features/settings/lib/reminder';
import { logout as requestLogout } from '@/lib/api/auth';
import { requestPushPermission } from '@/lib/push/notifications';
import { showAlert, showConfirm } from '@/lib/ui/feedback';
import { getAuthSessionRevision, useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme';

const REMINDER_SETTINGS_ROUTE = '/settings/reminder' as Href;

function getPermissionLabel(status: Notifications.PermissionStatus | 'unknown') {
  switch (status) {
    case 'granted':
      return '허용됨';
    case 'denied':
      return '거부됨';
    case 'undetermined':
      return '확인 필요';
    default:
      return '확인 중';
  }
}

function SettingsRow({
  label,
  value,
  onPress,
  testID,
}: {
  label: string;
  value?: string;
  onPress?: () => void;
  testID?: string;
}) {
  const content = (
    <View style={styles.rowContent}>
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={styles.rowValueBlock}>
        {value ? <Text style={styles.rowValue}>{value}</Text> : null}
        {onPress ? <Ionicons color={colors.mutedText} name="chevron-forward" size={18} /> : null}
      </View>
    </View>
  );

  if (!onPress) {
    return (
      <View style={styles.rowCard} testID={testID}>
        {content}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.rowCard, pressed && styles.pressed]}
      testID={testID}>
      {content}
    </Pressable>
  );
}

function ReminderCard({
  timeLabel,
  summaryLabel,
  enabled,
  onOpen,
  onToggle,
  testID,
}: {
  timeLabel: string;
  summaryLabel: string;
  enabled: boolean;
  onOpen: () => void;
  onToggle: () => void;
  testID?: string;
}) {
  return (
    <View style={styles.reminderCard}>
      <Pressable
        accessibilityRole="button"
        onPress={onOpen}
        style={({ pressed }) => [styles.reminderPressable, pressed && styles.pressed]}
        testID={testID}>
        <View style={styles.reminderContent}>
          <View style={styles.reminderTime}>
            <Text
              style={[styles.reminderTimePeriod, enabled ? styles.reminderTextEnabled : styles.reminderTextDisabled]}
              testID="settings-reminder-time-period">
              {timeLabel.split(' ')[0]}
            </Text>
            <Text
              style={[styles.reminderTimeValue, enabled ? styles.reminderTextEnabled : styles.reminderTextDisabled]}
              testID="settings-reminder-time-value">
              {timeLabel.split(' ')[1]}
            </Text>
          </View>
          <Text
            style={[styles.reminderSummary, enabled ? styles.reminderTextEnabled : styles.reminderTextDisabled]}
            testID="settings-reminder-summary">
            {summaryLabel}
          </Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: enabled }}
        hitSlop={12}
        onPress={onToggle}
        style={[styles.reminderToggle, enabled && styles.reminderToggleOn]}
        testID="settings-reminder-toggle">
        <View
          style={[
            styles.reminderToggleThumb,
            enabled && styles.reminderToggleThumbOn,
          ]}
        />
      </Pressable>
    </View>
  );
}

export function SettingsScreen() {
  return <SettingsScreenContent />;
}

function SettingsScreenContent() {
  const router = useRouter();
  const logout = useAuthStore((state) => state.logout);
  const [permissionStatus, setPermissionStatus] = useState<Notifications.PermissionStatus | 'unknown'>('unknown');
  const [isCheckingPermissions, setIsCheckingPermissions] = useState(true);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [reminderConfig, setReminderConfig] = useState(DEFAULT_REMINDER_CONFIG);
  const [isReminderUpdating, setIsReminderUpdating] = useState(false);

  const appVersion = useMemo(() => {
    return Constants.expoConfig?.version ?? Constants.nativeAppVersion ?? '0.1.0';
  }, []);

  const loadScreenState = useCallback(() => {
    let isMounted = true;

    void (async () => {
      try {
        const permission = await Notifications.getPermissionsAsync();
        const nextReminder = await getReminderConfig();
        if (isMounted) {
          setPermissionStatus(permission.status);
          setReminderConfig(nextReminder);
        }
      } finally {
        if (isMounted) {
          setIsCheckingPermissions(false);
        }
      }
    })();

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => loadScreenState(), [loadScreenState]);

  useFocusEffect(
    useCallback(() => {
      loadScreenState();
    }, [loadScreenState]),
  );

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }

    router.replace('/');
  };

  const handleLogout = () => {
    showConfirm('로그아웃', '로그아웃하시겠습니까?', () => {
      void (async () => {
        setIsLoggingOut(true);
        const pending = logout();
        const revision = getAuthSessionRevision();
        try {
          const refreshToken = await pending;
          await requestLogout(refreshToken);
        } catch {
          // 서버 로그아웃 실패와 무관하게 클라이언트 로그아웃은 진행합니다.
        } finally {
          setIsLoggingOut(false);
          if (revision === getAuthSessionRevision() && !useAuthStore.getState().isLoggedIn)
            router.replace('/');
        }
      })();
    });
  };

  const handleToggleReminder = () => {
    if (isReminderUpdating) {
      return;
    }

    void (async () => {
      setIsReminderUpdating(true);
      try {
        if (!reminderConfig.enabled) {
          const permission = await requestPushPermission();
          setPermissionStatus(permission);
          if (permission !== 'granted') {
            showConfirm(
              '알림 권한 필요',
              '리마인더를 사용하려면 설정 앱에서 알림 권한을 허용해주세요.',
              () => {
                void Linking.openSettings();
              },
            );
            return;
          }
        }

        const savedConfig = await saveReminderConfig({
          ...reminderConfig,
          enabled: !reminderConfig.enabled,
        });
        setReminderConfig(savedConfig);
      } catch (error) {
        showAlert(
          '리마인더 설정 실패',
          error instanceof Error ? error.message : '리마인더를 저장하지 못했습니다.',
        );
      } finally {
        setIsReminderUpdating(false);
      }
    })();
  };

  if (isCheckingPermissions) {
    return (
      <ScreenContainer>
        <LoadingState label="설정 정보를 불러오는 중입니다." />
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
            testID="settings-back-button">
            <Ionicons color={colors.text} name="chevron-back" size={20} />
          </Pressable>
        }
        title="설정"
      />

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>리마인더</Text>
        <ReminderCard
          enabled={reminderConfig.enabled}
          onOpen={() => router.push(REMINDER_SETTINGS_ROUTE)}
          onToggle={handleToggleReminder}
          summaryLabel={formatReminderSummary(reminderConfig)}
          testID="settings-reminder-card"
          timeLabel={formatReminderTime(reminderConfig.hour, reminderConfig.minute)}
        />
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>앱 정보</Text>
        <SettingsRow label="앱 버전" testID="settings-app-version" value={appVersion} />
        <SettingsRow
          label="푸시 권한"
          testID="settings-push-permission"
          value={getPermissionLabel(permissionStatus)}
        />
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>지원</Text>
        <SettingsRow
          label="문의하기"
          onPress={() => router.push('/feedback')}
          testID="settings-feedback-row"
        />
      </View>

      <View style={styles.footerAction}>
        <AppButton
          label="로그아웃"
          loading={isLoggingOut}
          onPress={handleLogout}
          testID="settings-logout-button"
          variant="destructive"
        />
      </View>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  screen: {
    gap: spacing['2xl'],
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  section: {
    gap: spacing.md,
  },
  sectionTitle: {
    ...typography.heading,
    color: colors.text,
  },
  rowCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.lg,
  },
  rowContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  rowLabel: {
    ...typography.bodyStrong,
    color: colors.text,
  },
  rowValueBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  rowValue: {
    ...typography.body,
    color: colors.mutedText,
  },
  footerAction: {
    marginTop: 'auto',
  },
  reminderCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.lg,
  },
  reminderPressable: {
    flex: 1,
  },
  reminderContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.lg,
  },
  reminderTime: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.sm,
  },
  reminderTimePeriod: {
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '400',
  },
  reminderTimeValue: {
    fontSize: 28,
    lineHeight: 32,
    fontWeight: '300',
    letterSpacing: -1,
  },
  reminderSummary: {
    ...typography.body,
    flexShrink: 0,
  },
  reminderTextEnabled: {
    color: colors.text,
  },
  reminderTextDisabled: {
    color: '#8b9098',
  },
  reminderToggle: {
    width: 46,
    height: 24,
    borderRadius: radius.pill,
    backgroundColor: '#d1d5db',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  reminderToggleOn: {
    backgroundColor: '#8ab7ea',
  },
  reminderToggleThumb: {
    width: 18,
    height: 18,
    borderRadius: radius.pill,
    backgroundColor: colors.white,
  },
  reminderToggleThumbOn: {
    alignSelf: 'flex-end',
  },
  pressed: {
    opacity: 0.85,
  },
});
