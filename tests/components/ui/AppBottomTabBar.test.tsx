import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { AppBottomTabBar } from '@/components/shell/AppBottomTabBar';
import { useAuthStore } from '@/store/authStore';
import { routerMock, usePathname } from '../../mocks/expo-router';

const mockedUsePathname = usePathname as jest.Mock;

describe('AppBottomTabBar', () => {
  beforeEach(() => {
    routerMock.push.mockClear();
    routerMock.replace.mockClear();
    mockedUsePathname.mockReturnValue('/');
    useAuthStore.setState({
      ...useAuthStore.getState(),
      isHydrated: true,
      isLoggedIn: false,
      user: null,
    });
  });

  it('renders guest tabs without a duplicated feed tab', () => {
    const screen = render(<AppBottomTabBar />);

    expect(screen.getByText('홈')).toBeTruthy();
    expect(screen.getByText('검색')).toBeTruthy();
    expect(screen.getByText('로그인')).toBeTruthy();
    expect(screen.queryByText('피드')).toBeNull();
    expect(screen.queryByTestId('bottom-tab-feed')).toBeNull();
    expect(screen.queryByText('더보기')).toBeNull();

    fireEvent.press(screen.getByTestId('bottom-tab-login'));
    expect(routerMock.push).toHaveBeenCalledWith('/login');
  });

  it('renders authenticated tabs including more sheet', () => {
    useAuthStore.setState({
      ...useAuthStore.getState(),
      isHydrated: true,
      isLoggedIn: true,
      user: {
        id: 'user-1',
        email: 'tester@example.com',
        nickname: 'tester',
      },
    });

    const screen = render(<AppBottomTabBar />);

    expect(screen.getByText('더보기')).toBeTruthy();
    expect(screen.getByText('친구')).toBeTruthy();

    fireEvent.press(screen.getByTestId('bottom-tab-more'));
    expect(screen.getByText('프로필')).toBeTruthy();
    expect(screen.getByText('설정')).toBeTruthy();
    expect(screen.getByText('로그아웃')).toBeTruthy();
    expect(
      screen.queryByText('프로필, 설정, 문의로 이동하거나 로그아웃할 수 있습니다.'),
    ).toBeNull();
    expect(screen.queryByText('내 프로필과 월별 기록을 확인합니다.')).toBeNull();
    expect(screen.queryByText('앱 버전과 권한 상태를 확인합니다.')).toBeNull();
    expect(screen.queryByText('문의나 개선 의견을 남깁니다.')).toBeNull();
    expect(screen.queryByText('현재 계정 세션을 종료합니다.')).toBeNull();
    expect(screen.queryByText('문의')).toBeNull();
  });
});
