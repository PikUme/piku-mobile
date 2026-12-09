import React from 'react';
import * as SecureStore from 'expo-secure-store';
import { fireEvent, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { LoginScreen } from '@/features/auth/screens/LoginScreen';
import { useAuthStore } from '@/store/authStore';
import { renderWithProviders } from '../../test-utils/renderWithProviders';
import { server } from '../../mocks/server';
import { routerMock } from '../../mocks/expo-router';

const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8080/api';

describe('LoginScreen', () => {
  beforeEach(() => {
    routerMock.push.mockClear();
    routerMock.replace.mockClear();
    useAuthStore.setState({
      ...useAuthStore.getState(),
      isHydrated: true,
      isLoggedIn: false,
      user: null,
    });
  });

  it('renders login form and navigation links', () => {
    const screen = renderWithProviders(<LoginScreen />);

    expect(screen.getByTestId('login-email-input')).toBeTruthy();
    expect(screen.getByTestId('login-password-input')).toBeTruthy();
    expect(screen.getByTestId('login-submit-button')).toBeTruthy();

    fireEvent.press(screen.getByTestId('login-signup-link'));
    expect(routerMock.push).toHaveBeenCalledWith('/signup');

    fireEvent.press(screen.getByTestId('login-password-reset-link'));
    expect(routerMock.push).toHaveBeenCalledWith('/password-reset');
  });

  it('toggles password visibility', () => {
    const screen = renderWithProviders(<LoginScreen />);

    expect(screen.getByTestId('login-password-input').props.secureTextEntry).toBe(
      true,
    );

    fireEvent.press(screen.getByTestId('login-password-visibility-toggle'));

    expect(screen.getByTestId('login-password-input').props.secureTextEntry).toBe(
      false,
    );
  });

  it('logs in successfully and redirects home', async () => {
    const screen = renderWithProviders(<LoginScreen />);

    fireEvent.changeText(
      screen.getByTestId('login-email-input'),
      'test@gmail.com',
    );
    fireEvent.changeText(screen.getByTestId('login-password-input'), '1');
    fireEvent.press(screen.getByTestId('login-submit-button'));

    await waitFor(() =>
      expect(useAuthStore.getState().isLoggedIn).toBe(true),
    );
    expect(useAuthStore.getState().user?.nickname).toBe('test');
    expect(routerMock.replace).toHaveBeenCalledWith('/');
  });

  it('ignores a login response after navigating away from the screen', async () => {
    let finishLogin!: () => void;
    server.use(
      http.post(`${API_BASE_URL}/mobile/auth/login`, async () => {
        await new Promise<void>((resolve) => {
          finishLogin = resolve;
        });
        return HttpResponse.json({
          message: '로그인 성공',
          user: { id: 'user-1', email: 'test@gmail.com', nickname: 'test' },
          tokens: {
            tokenType: 'Bearer',
            accessToken: 'server-token',
            refreshToken: 'server-refresh-token',
            accessTokenExpiresIn: 3600,
            refreshTokenExpiresIn: 604800,
          },
        });
      }),
    );
    const screen = renderWithProviders(<LoginScreen />);
    fireEvent.changeText(screen.getByTestId('login-email-input'), 'test@gmail.com');
    fireEvent.changeText(screen.getByTestId('login-password-input'), '1');
    fireEvent.press(screen.getByTestId('login-submit-button'));

    await waitFor(() => expect(finishLogin).toBeDefined());
    screen.unmount();
    finishLogin();
    await waitFor(() => expect(useAuthStore.getState().isLoggedIn).toBe(false));
    expect(routerMock.replace).not.toHaveBeenCalled();
  });

  it('ignores a login response after opening password reset', async () => {
    let finishLogin!: () => void;
    server.use(
      http.post(`${API_BASE_URL}/mobile/auth/login`, async () => {
        await new Promise<void>((resolve) => {
          finishLogin = resolve;
        });
        return HttpResponse.json({
          message: '로그인 성공',
          user: { id: 'user-1', email: 'test@gmail.com', nickname: 'test' },
          tokens: {
            tokenType: 'Bearer',
            accessToken: 'server-token',
            refreshToken: 'server-refresh-token',
            accessTokenExpiresIn: 3600,
            refreshTokenExpiresIn: 604800,
          },
        });
      }),
    );
    const screen = renderWithProviders(<LoginScreen />);
    fireEvent.changeText(screen.getByTestId('login-email-input'), 'test@gmail.com');
    fireEvent.changeText(screen.getByTestId('login-password-input'), '1');
    fireEvent.press(screen.getByTestId('login-submit-button'));

    await waitFor(() => expect(finishLogin).toBeDefined());
    fireEvent.press(screen.getByTestId('login-password-reset-link'));
    finishLogin();

    await waitFor(() => expect(routerMock.push).toHaveBeenCalledWith('/password-reset'));
    await waitFor(() =>
      expect(
        screen.getByTestId('login-submit-button').props.accessibilityState.disabled,
      ).toBe(false),
    );
    expect(useAuthStore.getState().isLoggedIn).toBe(false);
    expect(routerMock.replace).not.toHaveBeenCalled();
  });

  it('cancels auth persistence if navigation happens while the session is saving', async () => {
    await SecureStore.deleteItemAsync('pikume.auth.session');
    let finishPersist!: () => void;
    const originalSetItem = SecureStore.setItemAsync.bind(SecureStore);
    const persistSpy = jest
      .spyOn(SecureStore, 'setItemAsync')
      .mockImplementationOnce(async (key, value) => {
        await new Promise<void>((resolve) => {
          finishPersist = resolve;
        });
        await originalSetItem(key, value);
      });
    const screen = renderWithProviders(<LoginScreen />);
    fireEvent.changeText(screen.getByTestId('login-email-input'), 'test@gmail.com');
    fireEvent.changeText(screen.getByTestId('login-password-input'), '1');
    fireEvent.press(screen.getByTestId('login-submit-button'));

    await waitFor(() => expect(finishPersist).toBeDefined());
    const clearSpy = jest.spyOn(SecureStore, 'deleteItemAsync');
    fireEvent.press(screen.getByTestId('login-password-reset-link'));
    finishPersist();

    await waitFor(() => expect(routerMock.push).toHaveBeenCalledWith('/password-reset'));
    await waitFor(() => expect(clearSpy).toHaveBeenCalledWith('pikume.auth.session'));
    expect(useAuthStore.getState().isLoggedIn).toBe(false);
    expect(routerMock.replace).not.toHaveBeenCalled();
    expect(await SecureStore.getItemAsync('pikume.auth.session')).toBeNull();
    clearSpy.mockRestore();
    persistSpy.mockRestore();
  });

  it('does not issue duplicate login requests for repeated submits', async () => {
    let finishLogin!: () => void;
    let requestCount = 0;
    server.use(
      http.post(`${API_BASE_URL}/mobile/auth/login`, async () => {
        requestCount += 1;
        await new Promise<void>((resolve) => {
          finishLogin = resolve;
        });
        return HttpResponse.json({
          message: '로그인 성공',
          user: { id: 'user-1', email: 'test@gmail.com', nickname: 'test' },
          tokens: {
            tokenType: 'Bearer',
            accessToken: 'server-token',
            refreshToken: 'server-refresh-token',
            accessTokenExpiresIn: 3600,
            refreshTokenExpiresIn: 604800,
          },
        });
      }),
    );
    const screen = renderWithProviders(<LoginScreen />);
    fireEvent.changeText(screen.getByTestId('login-email-input'), 'test@gmail.com');
    fireEvent.changeText(screen.getByTestId('login-password-input'), '1');
    fireEvent.press(screen.getByTestId('login-submit-button'));
    fireEvent.press(screen.getByTestId('login-submit-button'));

    await waitFor(() => expect(requestCount).toBe(1));
    finishLogin();
    await waitFor(() => expect(useAuthStore.getState().isLoggedIn).toBe(true));
    expect(requestCount).toBe(1);
  });

  it('normalizes avatarUrl from the login response', async () => {
    server.use(
      http.post(`${API_BASE_URL}/mobile/auth/login`, async () =>
        HttpResponse.json(
          {
            message: '로그인 성공',
            user: {
              id: 'user-1',
              email: 'test@gmail.com',
              nickname: 'test',
              avatar: '',
              avatarPath: '/characters/fixed/cat.png',
            },
            tokens: {
              tokenType: 'Bearer',
              accessToken: 'server-token',
              refreshToken: 'server-refresh-token',
              accessTokenExpiresIn: 3600,
              refreshTokenExpiresIn: 604800,
            },
          },
        ),
      ),
    );

    const screen = renderWithProviders(<LoginScreen />);

    fireEvent.changeText(screen.getByTestId('login-email-input'), 'test@gmail.com');
    fireEvent.changeText(screen.getByTestId('login-password-input'), '1');
    fireEvent.press(screen.getByTestId('login-submit-button'));

    await waitFor(() =>
      expect(useAuthStore.getState().user?.avatar).toBe(
        'http://localhost:8080/api/characters/fixed/cat.png',
      ),
    );
  });

  it('shows api error message when credentials are invalid', async () => {
    server.use(
      http.post(`${API_BASE_URL}/mobile/auth/login`, async () =>
        HttpResponse.json(
          {
            type: 'https://api.pikume.com/problems/security/invalid-credentials',
            title: 'Unauthorized',
            status: 401,
            detail: '이메일 또는 비밀번호를 확인해 주세요.',
            instance: '/api/mobile/auth/login',
          },
          { status: 401 },
        ),
      ),
    );

    const screen = renderWithProviders(<LoginScreen />);

    fireEvent.changeText(
      screen.getByTestId('login-email-input'),
      'test@gmail.com',
    );
    fireEvent.changeText(screen.getByTestId('login-password-input'), 'wrong-pass');
    fireEvent.press(screen.getByTestId('login-submit-button'));

    await waitFor(() =>
      expect(screen.getByTestId('login-error-banner')).toBeTruthy(),
    );
    expect(
      screen.getByText('이메일 또는 비밀번호가 올바르지 않습니다.'),
    ).toBeTruthy();
    expect(useAuthStore.getState().isLoggedIn).toBe(false);
  });
});
