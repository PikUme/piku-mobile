import { logout as requestLogout } from '@/lib/api/auth';
import { showAlert } from '@/lib/ui/feedback';
import { getAuthSessionRevision, useAuthStore } from '@/store/authStore';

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
  const pending = useAuthStore.getState().logout();
  const revision = getAuthSessionRevision();
  const { refreshToken, deviceId, retryCleanup } = await pending;
  const isCurrent = () => getAuthSessionRevision() === revision && !useAuthStore.getState().isLoggedIn;
  if (refreshToken) {
    try {
      await requestLogout(refreshToken, deviceId);
    } catch {
      if (isCurrent()) showAlert('서버 로그아웃 오류', '서버 세션 종료를 확인할 수 없습니다.');
    }
  } else {
    if (isCurrent()) showAlert('서버 로그아웃 오류', '서버 로그아웃에 필요한 세션을 확인할 수 없습니다.');
  }
  if (retryCleanup && isCurrent()) offerCleanupRetry(retryCleanup);
}
