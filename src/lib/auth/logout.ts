import { logout as requestLogout } from '@/lib/api/auth';
import { showAlert } from '@/lib/ui/feedback';
import { useAuthStore } from '@/store/authStore';

function offerCleanupRetry(retryCleanup: () => Promise<boolean>) {
  showAlert('로그아웃 오류', '기기에 저장된 세션을 정리하지 못했습니다. 다시 시도해 주세요.', [
    { text: '닫기', style: 'cancel' },
    {
      text: '다시 시도',
      onPress: () => {
        void retryCleanup().then((cleared) => {
          if (!cleared) offerCleanupRetry(retryCleanup);
        });
      },
    },
  ]);
}

export async function logoutCurrentSession() {
  const { refreshToken, deviceId, retryCleanup } = await useAuthStore.getState().logout();
  try {
    await requestLogout(refreshToken, deviceId);
  } catch {
    // Server revocation is attempted even when local storage is unavailable.
  }
  if (retryCleanup) offerCleanupRetry(retryCleanup);
}
