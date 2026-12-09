import React from 'react';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import { SignupScreen } from '@/features/auth/screens/SignupScreen';
import * as authApi from '@/lib/api/auth';
import { renderWithProviders } from '../../test-utils/renderWithProviders';
import { routerMock } from '../../mocks/expo-router';
import { server } from '../../mocks/server';

const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8080/api';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe('SignupScreen', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    routerMock.push.mockClear();
    routerMock.replace.mockClear();
  });

  const renderScreen = () => renderWithProviders(<SignupScreen />);

  const completeStep1Verification = async (
    screen: ReturnType<typeof renderScreen>,
    code = '123456',
  ) => {
    fireEvent.changeText(
      screen.getByTestId('signup-email-input'),
      'new-user@example.com',
    );
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));

    await waitFor(() =>
      expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy(),
    );

    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), code);
    fireEvent.press(screen.getByTestId('signup-verify-code-button'));
  };

  it('renders step 1 fields and policy links', async () => {
    const screen = renderScreen();

    await waitFor(() =>
      expect(screen.getByTestId('signup-email-input')).toBeTruthy(),
    );

    expect(screen.getByTestId('signup-password-input')).toBeTruthy();
    expect(screen.getByTestId('signup-password-confirm-input')).toBeTruthy();
    expect(screen.getByTestId('signup-nickname-input')).toBeTruthy();
    expect(screen.getByTestId('signup-agreement-terms-view')).toBeTruthy();
    expect(screen.getByTestId('signup-agreement-privacy-view')).toBeTruthy();
    expect(screen.queryByText('기본 정보')).toBeNull();
    expect(screen.queryByText(/이메일 인증과 캐릭터 선택/)).toBeNull();
  });

  it('checks nickname availability with the verified email proof and shows the server expiry countdown', async () => {
    let reservationBody: unknown;
    const expiresAt = new Date(Date.now() + 180_000).toISOString();
    server.use(
      http.post(`${API_BASE_URL}/auth/verify-code`, async () =>
        HttpResponse.json({
          message: '이메일 인증이 완료되었습니다.',
          emailVerificationToken: 'signup-proof',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        }),
      ),
      http.post(`${API_BASE_URL}/auth/signup/nickname-reservations`, async ({ request }) => {
        reservationBody = await request.json();
        return HttpResponse.json({ nickname: 'newbie', expiresAt });
      }),
    );
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeStep1Verification(screen);
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-nickname-check-button'));

    await waitFor(() => expect(screen.getByText('확인완료')).toBeTruthy());
    expect(reservationBody).toEqual({
      emailVerificationToken: 'signup-proof',
      nickname: 'newbie',
    });
    expect(screen.getByTestId('signup-nickname-reservation-status').props.children).toContain('03:00');

    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'another');
    expect(screen.queryByTestId('signup-nickname-reservation-status')).toBeNull();
    expect(screen.getByText('중복확인')).toBeTruthy();
  });

  it('ignores a nickname check response after the entered nickname changes', async () => {
    const pendingCheck = createDeferred<{ nickname: string; expiresAt: number }>();
    const checkSpy = jest
      .spyOn(authApi, 'reserveSignUpNickname')
      .mockReturnValue(pendingCheck.promise);
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeStep1Verification(screen);
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-nickname-check-button'));
    await waitFor(() => expect(checkSpy).toHaveBeenCalledTimes(1));
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'another');
    pendingCheck.resolve({ nickname: 'newbie', expiresAt: Date.now() + 180_000 });
    await act(async () => pendingCheck.promise);

    expect(screen.queryByTestId('signup-nickname-reservation-status')).toBeNull();
    expect(screen.getByText('중복확인')).toBeTruthy();
  });

  it('clears the nickname check state at the server expiry time', async () => {
    server.use(
      http.post(`${API_BASE_URL}/auth/signup/nickname-reservations`, async ({ request }) => {
        const body = await request.json() as { nickname: string };
        return HttpResponse.json({
          nickname: body.nickname,
          expiresAt: new Date(Date.now() + 1_500).toISOString(),
        });
      }),
    );
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeStep1Verification(screen);
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-nickname-check-button'));
    await waitFor(() => expect(screen.getByTestId('signup-nickname-reservation-status')).toBeTruthy());
    await waitFor(
      () => expect(screen.queryByTestId('signup-nickname-reservation-status')).toBeNull(),
      { timeout: 4_000, interval: 100 },
    );
    expect(screen.getByText('중복확인')).toBeTruthy();
  });

  it('does not let a pending optional check invalidate a signup already in progress', async () => {
    const pendingCheck = createDeferred<{ nickname: string; expiresAt: number }>();
    const pendingSignup = createDeferred<unknown>();
    const checkSpy = jest
      .spyOn(authApi, 'reserveSignUpNickname')
      .mockReturnValue(pendingCheck.promise);
    const signupSpy = jest.spyOn(authApi, 'signup').mockReturnValue(pendingSignup.promise);
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeStep1Verification(screen);
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-password-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-password-confirm-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    fireEvent.press(screen.getByTestId('signup-nickname-check-button'));
    await waitFor(() => expect(checkSpy).toHaveBeenCalledTimes(1));
    fireEvent.press(screen.getByTestId('signup-next-button'));
    await waitFor(() => expect(screen.getByTestId('signup-character-option-1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('signup-character-option-1'));
    fireEvent.press(screen.getByTestId('signup-submit-button'));
    await waitFor(() => expect(signupSpy).toHaveBeenCalledTimes(1));
    fireEvent.press(screen.getByTestId('auth-back-button'));
    expect(screen.getByTestId('signup-nickname-check-button').props.accessibilityState.disabled).toBe(true);

    pendingCheck.reject(
      Object.assign(new Error('인증 토큰이 이미 사용되었습니다.'), {
        details: { code: 'TOKEN_ALREADY_USED' },
      }),
    );
    await act(async () => pendingCheck.promise.catch(() => undefined));
    expect(screen.getByText('인증완료')).toBeTruthy();

    pendingSignup.resolve({ message: 'created' });
    await act(async () => pendingSignup.promise);
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/login'));
    expect(routerMock.replace).toHaveBeenCalledTimes(1);
  });

  it('blocks resending while verification is pending and keeps the verified nickname check usable', async () => {
    const pendingVerification = createDeferred<{
      message: string;
      emailVerificationToken: string;
      expiresAt: number;
    }>();
    const sendSpy = jest.spyOn(authApi, 'sendSignUpVerificationEmail').mockResolvedValue({ message: 'sent' });
    const verifySpy = jest.spyOn(authApi, 'verifySignUpEmailCode').mockReturnValue(pendingVerification.promise);
    const checkSpy = jest.spyOn(authApi, 'reserveSignUpNickname').mockResolvedValue({
      nickname: 'newbie', expiresAt: Date.now() + 180_000,
    });
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeStep1Verification(screen);
    await waitFor(() => expect(verifySpy).toHaveBeenCalledTimes(1));

    expect(screen.getByTestId('signup-send-verification-button').props.accessibilityState.disabled).toBe(true);
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    expect(sendSpy).toHaveBeenCalledTimes(1);
    pendingVerification.resolve({
      message: 'verified', emailVerificationToken: 'proof-one', expiresAt: Date.now() + 600_000,
    });
    await act(async () => pendingVerification.promise);
    expect(screen.queryByTestId('signup-verification-code-input')).toBeNull();
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-nickname-check-button'));
    await waitFor(() => expect(screen.getByText('확인완료')).toBeTruthy());
    expect(checkSpy).toHaveBeenCalledWith({ emailVerificationToken: 'proof-one', nickname: 'newbie' });
  });

  it('validates disallowed email domains while typing', async () => {
    const screen = renderScreen();

    await waitFor(() =>
      expect(screen.getByTestId('signup-email-input')).toBeTruthy(),
    );

    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'test@t.t');

    await waitFor(() =>
      expect(screen.getByText('허용된 이메일 도메인이 아닙니다.')).toBeTruthy(),
    );
  });

  it('toggles signup password visibility', async () => {
    const screen = renderScreen();

    await waitFor(() =>
      expect(screen.getByTestId('signup-password-input')).toBeTruthy(),
    );

    expect(screen.getByTestId('signup-password-input').props.secureTextEntry).toBe(
      true,
    );
    expect(
      screen.getByTestId('signup-password-confirm-input').props.secureTextEntry,
    ).toBe(true);

    fireEvent.press(screen.getByTestId('signup-password-visibility-toggle'));
    fireEvent.press(
      screen.getByTestId('signup-password-confirm-visibility-toggle'),
    );

    expect(screen.getByTestId('signup-password-input').props.secureTextEntry).toBe(
      false,
    );
    expect(
      screen.getByTestId('signup-password-confirm-input').props.secureTextEntry,
    ).toBe(false);
  });

  it('opens policy modal and agrees to terms', async () => {
    const screen = renderScreen();

    await waitFor(() =>
      expect(screen.getByTestId('signup-agreement-terms-view')).toBeTruthy(),
    );

    expect(
      screen.getByTestId('signup-agreement-terms').props.accessibilityState.checked,
    ).toBe(false);

    fireEvent.press(screen.getByTestId('signup-agreement-terms-view'));

    await waitFor(() =>
      expect(screen.getByTestId('signup-policy-modal-content')).toBeTruthy(),
    );
    expect(screen.getByText('이용약관')).toBeTruthy();

    fireEvent.press(screen.getByTestId('signup-policy-agree-button'));

    expect(
      screen.getByTestId('signup-agreement-terms').props.accessibilityState.checked,
    ).toBe(true);
  });

  it('completes step 1 verification and moves to step 2', async () => {
    const screen = renderScreen();

    await waitFor(() =>
      expect(screen.getByTestId('signup-email-input')).toBeTruthy(),
    );

    await completeStep1Verification(screen);

    await waitFor(() =>
      expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy(),
    );

    fireEvent.changeText(screen.getByTestId('signup-password-input'), 'password123!');
    fireEvent.changeText(
      screen.getByTestId('signup-password-confirm-input'),
      'password123!',
    );
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    fireEvent.press(screen.getByTestId('signup-next-button'));

    await waitFor(() =>
      expect(screen.getByTestId('signup-character-option-1')).toBeTruthy(),
    );
  });

  it('submits signup and routes back to login', async () => {
    const screen = renderScreen();

    await waitFor(() =>
      expect(screen.getByTestId('signup-email-input')).toBeTruthy(),
    );

    await completeStep1Verification(screen);

    await waitFor(() =>
      expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy(),
    );

    fireEvent.changeText(screen.getByTestId('signup-password-input'), 'password123!');
    fireEvent.changeText(
      screen.getByTestId('signup-password-confirm-input'),
      'password123!',
    );
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    fireEvent.press(screen.getByTestId('signup-next-button'));

    await waitFor(() =>
      expect(screen.getByTestId('signup-character-option-1')).toBeTruthy(),
    );

    fireEvent.press(screen.getByTestId('signup-character-option-1'));
    fireEvent.press(screen.getByTestId('signup-submit-button'));

    await waitFor(() =>
      expect(routerMock.replace).toHaveBeenCalledWith('/login'),
    );
  });

  it('clears rejected signup proof and reservation so the user can verify again', async () => {
    server.use(
      http.post(`${API_BASE_URL}/auth/signup/nickname-reservations`, async ({ request }) => {
        const body = (await request.json()) as { nickname: string };
        return HttpResponse.json({
          nickname: body.nickname,
          expiresAt: new Date(Date.now() + 180_000).toISOString(),
        });
      }),
      http.post(`${API_BASE_URL}/auth/signup`, async () =>
        HttpResponse.json(
          {
            type: 'https://api.pikume.com/problems/auth/email-verification',
            title: 'Invalid verification token',
            status: 400,
            detail: '이메일 인증을 다시 진행해주세요.',
            code: 'TOKEN_INVALID',
          },
          { status: 400 },
        ),
      ),
    );

    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeStep1Verification(screen);
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-password-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-password-confirm-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    fireEvent.press(screen.getByTestId('signup-nickname-check-button'));
    await waitFor(() => expect(screen.getByText('확인완료')).toBeTruthy());
    fireEvent.press(screen.getByTestId('signup-next-button'));
    await waitFor(() => expect(screen.getByTestId('signup-character-option-1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('signup-character-option-1'));
    fireEvent.press(screen.getByTestId('signup-submit-button'));

    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    expect(screen.getByText('이메일 인증이 만료되었거나 사용할 수 없습니다. 다시 인증해주세요.')).toBeTruthy();
    expect(screen.getByTestId('signup-send-verification-button').props.accessibilityState.disabled).toBe(false);
    expect(screen.getByTestId('signup-nickname-check-button').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByTestId('signup-next-button').props.accessibilityState.disabled).toBe(true);
    expect(screen.queryByText('확인완료')).toBeNull();

    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
  });

  it('preserves the existing verification code when a resend is rate limited', async () => {
    const sendSpy = jest
      .spyOn(authApi, 'sendSignUpVerificationEmail')
      .mockResolvedValueOnce({ message: 'sent' })
      .mockRejectedValueOnce(new Error('잠시 후 다시 시도해주세요.'));
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'new-user@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '123456');

    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByText('잠시 후 다시 시도해주세요.')).toBeTruthy());

    expect(screen.getByTestId('signup-verification-code-input').props.value).toBe('123456');
    expect(screen.getByTestId('signup-verify-code-button').props.accessibilityState.disabled).toBe(false);
  });

  it('shows backend error message on verification failure', async () => {
    server.use(
      http.post(`${API_BASE_URL}/auth/verify-code`, async () =>
        HttpResponse.json(
          { message: '인증코드가 올바르지 않습니다.' },
          { status: 400 },
        ),
      ),
    );

    const screen = renderScreen();

    await waitFor(() =>
      expect(screen.getByTestId('signup-email-input')).toBeTruthy(),
    );

    await completeStep1Verification(screen, '000000');

    await waitFor(() =>
      expect(screen.getByText('인증코드가 올바르지 않습니다.')).toBeTruthy(),
    );
  });
});
