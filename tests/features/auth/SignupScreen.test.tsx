import React from 'react';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { http, HttpResponse } from 'msw';

import * as authApi from '@/lib/api/auth';
import * as sessionStorage from '@/lib/auth/sessionStorage';
import { SignupScreen } from '@/features/auth/screens/SignupScreen';
import { renderWithProviders } from '../../test-utils/renderWithProviders';
import { routerMock } from '../../mocks/expo-router';
import { server } from '../../mocks/server';

let mockTriggerFocusBlur = () => {};

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  const ReactModule = require('react');
  return {
    ...actual,
    useNavigation: () => ({ dispatch: jest.fn() }),
    usePreventRemove: jest.fn(),
    useFocusEffect: (callback: () => void | (() => void)) =>
      ReactModule.useEffect(() => {
        const cleanup = callback();
        mockTriggerFocusBlur = () => {
          cleanup?.();
        };
        return cleanup;
      }, [callback]),
  };
});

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
  beforeEach(() => {
    routerMock.push.mockClear();
    routerMock.replace.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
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

  const completeSignupToCharacterStep = async (
    screen: ReturnType<typeof renderScreen>,
    email: string,
  ) => {
    fireEvent.changeText(screen.getByTestId('signup-email-input'), email);
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '123456');
    fireEvent.press(screen.getByTestId('signup-verify-code-button'));
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-password-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-password-confirm-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    if (!screen.getByTestId('signup-agreement-terms').props.accessibilityState.checked) {
      fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    }
    if (!screen.getByTestId('signup-agreement-privacy').props.accessibilityState.checked) {
      fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    }
    fireEvent.press(screen.getByTestId('signup-next-button'));
    await waitFor(() => expect(screen.getByTestId('signup-character-option-1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('signup-character-option-1'));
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
  });

  it('reserves a nickname after email verification and clears it when the nickname changes', async () => {
    const expiresAt = new Date(Date.now() + 180_000).toISOString();
    let reservationBody: unknown;
    server.use(
      http.post(`${API_BASE_URL}/auth/verify-code`, async () =>
        HttpResponse.json({
          message: 'verified',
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
    expect(screen.getByText('중복확인')).toBeTruthy();
    fireEvent.press(screen.getByTestId('signup-nickname-reserve-button'));

    await waitFor(() => expect(screen.getByText(/닉네임이 03:00 동안 예약/)).toBeTruthy());
    expect(screen.getByText('확인완료')).toBeTruthy();
    expect(screen.getByText('닉네임 중복확인이 완료되었습니다.')).toBeTruthy();
    expect(reservationBody).toEqual({
      emailVerificationToken: 'signup-proof',
      nickname: 'newbie',
    });

    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'another');
    expect(screen.queryByText(/닉네임이 03:00 동안 예약/)).toBeNull();
    expect(screen.getByTestId('signup-nickname-reserve-button').props.accessibilityState.disabled).toBe(false);
  });

  it('clears a nickname reservation when the server expiry time passes', async () => {
    const intervals = jest.spyOn(global, 'setInterval');
    server.use(
      http.post(`${API_BASE_URL}/auth/verify-code`, async () =>
        HttpResponse.json({
          message: 'verified',
          emailVerificationToken: 'signup-proof',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        }),
      ),
      http.post(`${API_BASE_URL}/auth/signup/nickname-reservations`, async () =>
        HttpResponse.json({
          nickname: 'newbie',
          expiresAt: new Date(Date.now() + 1_100).toISOString(),
        }),
      ),
    );
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeStep1Verification(screen);
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-nickname-reserve-button'));
    await waitFor(() => expect(screen.getByTestId('signup-nickname-reservation-status')).toBeTruthy());

    const tick = intervals.mock.calls.filter(([, delay]) => delay === 1000).at(-1)?.[0];
    expect(tick).toBeDefined();
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2_000);
    act(() => (tick as () => void)());
    expect(screen.queryByTestId('signup-nickname-reservation-status')).toBeNull();
    expect(screen.getByText('닉네임 예약 시간이 끝났습니다. 다시 중복확인할 수 있습니다.')).toBeTruthy();
    expect(screen.getByTestId('signup-nickname-reserve-button').props.accessibilityState.disabled).toBe(false);
  });

  it('ignores a nickname reservation response after the nickname changes', async () => {
    const pendingReservation = createDeferred<{ nickname: string; expiresAt: number }>();
    const reservationSpy = jest
      .spyOn(authApi, 'reserveSignUpNickname')
      .mockReturnValue(pendingReservation.promise);
    const screen = renderScreen();
    server.use(
      http.post(`${API_BASE_URL}/auth/verify-code`, async () =>
        HttpResponse.json({
          message: 'verified',
          emailVerificationToken: 'signup-proof',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        }),
      ),
    );
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeStep1Verification(screen);
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-nickname-reserve-button'));
    await waitFor(() => expect(reservationSpy).toHaveBeenCalledTimes(1));
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'another');
    pendingReservation.resolve({ nickname: 'newbie', expiresAt: Date.now() + 180_000 });
    await act(async () => pendingReservation.promise);

    expect(screen.queryByTestId('signup-nickname-reservation-status')).toBeNull();
    expect(screen.getByTestId('signup-nickname-reserve-button').props.accessibilityState.disabled).toBe(false);
  });

  it('keeps signup success when a pending optional reservation later reports a consumed proof', async () => {
    const pendingReservation = createDeferred<{ nickname: string; expiresAt: number }>();
    const pendingSignup = createDeferred<unknown>();
    const reservationSpy = jest
      .spyOn(authApi, 'reserveSignUpNickname')
      .mockReturnValue(pendingReservation.promise);
    const signupSpy = jest.spyOn(authApi, 'signup').mockReturnValue(pendingSignup.promise);
    const screen = renderScreen();
    server.use(
      http.post(`${API_BASE_URL}/auth/verify-code`, async () =>
        HttpResponse.json({
          message: 'verified',
          emailVerificationToken: 'signup-proof',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        }),
      ),
    );
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeStep1Verification(screen);
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-password-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-password-confirm-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    fireEvent.press(screen.getByTestId('signup-nickname-reserve-button'));
    await waitFor(() => expect(reservationSpy).toHaveBeenCalledTimes(1));
    fireEvent.press(screen.getByTestId('signup-next-button'));
    await waitFor(() => expect(screen.getByTestId('signup-character-option-1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('signup-character-option-1'));
    fireEvent.press(screen.getByTestId('signup-submit-button'));
    await waitFor(() => expect(signupSpy).toHaveBeenCalledTimes(1));
    fireEvent.press(screen.getByTestId('auth-back-button'));
    await waitFor(() => expect(screen.getByTestId('signup-nickname-reserve-button')).toBeTruthy());
    expect(screen.getByTestId('signup-nickname-reserve-button').props.accessibilityState.disabled).toBe(true);
    fireEvent.press(screen.getByTestId('signup-nickname-reserve-button'));
    expect(reservationSpy).toHaveBeenCalledTimes(1);

    pendingReservation.reject(
      Object.assign(new Error('이메일 인증 토큰을 사용할 수 없습니다.'), {
        serverCode: 'TOKEN_ALREADY_USED',
      }),
    );
    await act(async () => pendingReservation.promise.catch(() => undefined));

    expect(screen.getByText('인증완료')).toBeTruthy();
    pendingSignup.resolve({ message: 'created' });
    await act(async () => pendingSignup.promise);
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/login'));

    expect(routerMock.replace).toHaveBeenCalledTimes(1);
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

  it('clears email verification when the signup route loses focus', async () => {
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeStep1Verification(screen);
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());

    act(() => mockTriggerFocusBlur());

    expect(screen.getByTestId('signup-email-input').props.value).toBe('new-user@example.com');
    expect(screen.getByTestId('signup-email-input').props.editable).toBe(true);
    expect(screen.queryByTestId('signup-verification-code-input')).toBeNull();
    expect(
      screen.getByTestId('signup-next-button').props.accessibilityState.disabled,
    ).toBe(true);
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

  it('submits a valid tokenized proof in memory without persisting it', async () => {
    await sessionStorage.clearAuthSession();
    const codeDeadline = new Date(Date.now() + 5 * 60_000).toISOString();
    const tokenDeadline = new Date(Date.now() + 10 * 60_000).toISOString();
    let signupBody: unknown;
    server.use(
      http.post(`${API_BASE_URL}/auth/send-verification/sign-up`, async () =>
        HttpResponse.json({ message: 'sent', expiresAt: codeDeadline }),
      ),
      http.post(`${API_BASE_URL}/auth/verify-code`, async () =>
        HttpResponse.json({
          message: 'verified',
          emailVerificationToken: 'one-time-signup-proof',
          expiresAt: tokenDeadline,
        }),
      ),
      http.post(`${API_BASE_URL}/auth/signup`, async ({ request }) => {
        signupBody = await request.json();
        return HttpResponse.json({ message: 'created' }, { status: 201 });
      }),
    );
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'new-user@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '123456');
    fireEvent.press(screen.getByTestId('signup-verify-code-button'));
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    expect(await sessionStorage.getAuthSession()).toBeNull();

    fireEvent.changeText(screen.getByTestId('signup-password-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-password-confirm-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    fireEvent.press(screen.getByTestId('signup-next-button'));
    await waitFor(() => expect(screen.getByTestId('signup-character-option-1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('signup-character-option-1'));
    fireEvent.press(screen.getByTestId('signup-submit-button'));

    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/login'));
    expect(signupBody).toEqual({
      email: 'new-user@example.com',
      password: 'password123!',
      nickname: 'newbie',
      fixedCharacterId: 1,
      agreements: { terms: true, privacy: true },
      emailVerificationToken: 'one-time-signup-proof',
    });
    expect(await sessionStorage.getAuthSession()).toBeNull();
  });

  it('returns from character selection and blocks signup after the route loses focus', async () => {
    server.use(
      http.post(`${API_BASE_URL}/auth/send-verification/sign-up`, async () =>
        HttpResponse.json({
          message: 'sent',
          expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        }),
      ),
      http.post(`${API_BASE_URL}/auth/verify-code`, async () =>
        HttpResponse.json({
          message: 'verified',
          emailVerificationToken: 'blurred-proof',
          expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        }),
      ),
    );
    const signupSpy = jest.spyOn(authApi, 'signup');
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'new-user@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '123456');
    fireEvent.press(screen.getByTestId('signup-verify-code-button'));
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-password-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-password-confirm-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    fireEvent.press(screen.getByTestId('signup-next-button'));
    await waitFor(() => expect(screen.getByTestId('signup-character-option-1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('signup-character-option-1'));
    expect(screen.getByTestId('signup-submit-button').props.accessibilityState.disabled).toBe(false);

    act(() => mockTriggerFocusBlur());

    expect(screen.queryByTestId('signup-submit-button')).toBeNull();
    expect(screen.getByTestId('signup-next-button').props.accessibilityState.disabled).toBe(true);
    expect(signupSpy).not.toHaveBeenCalled();
  });

  it('ignores a verification success from before an accepted same-email resend', async () => {
    const pendingVerify = createDeferred<{ message: string; emailVerificationToken: string; expiresAt: number }>();
    const sendSpy = jest
      .spyOn(authApi, 'sendSignUpVerificationEmail')
      .mockResolvedValue({ message: 'sent' });
    const verifySpy = jest
      .spyOn(authApi, 'verifyEmailCode')
      .mockReturnValueOnce(pendingVerify.promise);
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'same@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '123456');
    fireEvent.press(screen.getByTestId('signup-verify-code-button'));
    await waitFor(() => expect(verifySpy).toHaveBeenCalledTimes(1));

    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input').props.value).toBe(''));

    await act(async () => {
      pendingVerify.resolve({
        message: 'old verification success',
        emailVerificationToken: 'pre-resend-proof',
        expiresAt: Date.now() + 600_000,
      });
      await pendingVerify.promise;
      await Promise.resolve();
    });

    expect(screen.queryByText('이메일 인증이 완료되었습니다.')).toBeNull();
    expect(screen.getByTestId('signup-verification-code-input').props.value).toBe('');
    expect(screen.getByTestId('signup-email-input').props.editable).toBe(true);
    expect(screen.getByTestId('signup-next-button').props.accessibilityState.disabled).toBe(true);
  });

  it('blocks step advance during a resend and resets stale proof when that resend is accepted', async () => {
    const verifyA = createDeferred<{
      message: string;
      emailVerificationToken: string;
      expiresAt: number;
    }>();
    const resendB = createDeferred<{ message: string }>();
    const sendSpy = jest.spyOn(authApi, 'sendSignUpVerificationEmail')
      .mockResolvedValueOnce({ message: 'sent A' })
      .mockReturnValueOnce(resendB.promise);
    const verifySpy = jest.spyOn(authApi, 'verifyEmailCode')
      .mockReturnValueOnce(verifyA.promise)
      .mockResolvedValueOnce({
        message: 'verified B',
        emailVerificationToken: 'proof-B',
        expiresAt: Date.now() + 600_000,
      });
    const signupSpy = jest.spyOn(authApi, 'signup').mockResolvedValue({ message: 'created' });
    const screen = renderScreen();

    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'same@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '123456');
    fireEvent.press(screen.getByTestId('signup-verify-code-button'));
    await waitFor(() => expect(verifySpy).toHaveBeenCalledTimes(1));

    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(2));
    await act(async () => {
      verifyA.resolve({
        message: 'verified A',
        emailVerificationToken: 'proof-A',
        expiresAt: Date.now() + 600_000,
      });
      await verifyA.promise;
    });
    expect(screen.getByTestId('signup-next-button').props.accessibilityState.disabled).toBe(true);
    fireEvent.press(screen.getByTestId('signup-next-button'));
    expect(screen.queryByTestId('signup-character-option-1')).toBeNull();

    await act(async () => {
      resendB.resolve({ message: 'sent B' });
      await resendB.promise;
    });
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    expect(screen.getByTestId('signup-verification-code-input').props.value).toBe('');
    expect(screen.getByTestId('signup-next-button').props.accessibilityState.disabled).toBe(true);

    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '654321');
    fireEvent.press(screen.getByTestId('signup-verify-code-button'));
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-password-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-password-confirm-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    fireEvent.press(screen.getByTestId('signup-next-button'));
    await waitFor(() => expect(screen.getByTestId('signup-character-option-1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('signup-character-option-1'));
    fireEvent.press(screen.getByTestId('signup-submit-button'));
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/login'));
    expect(signupSpy).toHaveBeenCalledWith(expect.objectContaining({
      email: 'same@example.com',
      emailVerificationToken: 'proof-B',
    }));
  });

  it('does not let an old invalid signup response erase a newer proof or release its loading state', async () => {
    const oldSignup = createDeferred<{ message: string }>();
    const newSignup = createDeferred<{ message: string }>();
    const sendSpy = jest.spyOn(authApi, 'sendSignUpVerificationEmail').mockResolvedValue({ message: 'sent' });
    const verifySpy = jest.spyOn(authApi, 'verifyEmailCode')
      .mockResolvedValueOnce({
        message: 'verified A',
        emailVerificationToken: 'proof-A',
        expiresAt: Date.now() + 600_000,
      })
      .mockResolvedValueOnce({
        message: 'verified B',
        emailVerificationToken: 'proof-B',
        expiresAt: Date.now() + 600_000,
      });
    const signupSpy = jest.spyOn(authApi, 'signup')
      .mockReturnValueOnce(oldSignup.promise)
      .mockReturnValueOnce(newSignup.promise);
    const screen = renderScreen();

    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeSignupToCharacterStep(screen, 'a@example.com');
    fireEvent.press(screen.getByTestId('signup-submit-button'));
    await waitFor(() => expect(signupSpy).toHaveBeenCalledTimes(1));

    act(() => mockTriggerFocusBlur());
    await completeSignupToCharacterStep(screen, 'b@example.com');
    fireEvent.press(screen.getByTestId('signup-submit-button'));
    await waitFor(() => expect(signupSpy).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('signup-submit-button').props.accessibilityState.disabled).toBe(true);

    await act(async () => {
      oldSignup.reject(Object.assign(new Error('Proof is invalid'), {
        status: 400,
        serverCode: 'VERIFICATION_INVALID',
      }));
      await oldSignup.promise.catch(() => undefined);
      await Promise.resolve();
    });

    expect(screen.getByTestId('signup-submit-button').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByText('가입 중...')).toBeTruthy();
    expect(screen.queryByText('Proof is invalid')).toBeNull();
    expect(routerMock.replace).not.toHaveBeenCalledWith('/login');

    await act(async () => {
      newSignup.resolve({ message: 'created B' });
      await newSignup.promise;
    });
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/login'));
    expect(sendSpy).toHaveBeenCalledTimes(2);
    expect(verifySpy).toHaveBeenCalledTimes(2);
    expect(signupSpy.mock.calls[1][0]).toMatchObject({
      email: 'b@example.com',
      emailVerificationToken: 'proof-B',
    });
  });

  it('ignores an old signup success after the route leaves and the user starts a new signup', async () => {
    const oldSignup = createDeferred<{ message: string }>();
    const sendSpy = jest.spyOn(authApi, 'sendSignUpVerificationEmail').mockResolvedValue({ message: 'sent' });
    const verifySpy = jest.spyOn(authApi, 'verifyEmailCode')
      .mockResolvedValueOnce({
        message: 'verified A',
        emailVerificationToken: 'proof-A',
        expiresAt: Date.now() + 600_000,
      })
      .mockResolvedValueOnce({
        message: 'verified B',
        emailVerificationToken: 'proof-B',
        expiresAt: Date.now() + 600_000,
      });
    const signupSpy = jest.spyOn(authApi, 'signup')
      .mockReturnValueOnce(oldSignup.promise)
      .mockResolvedValueOnce({ message: 'created B' });
    const screen = renderScreen();

    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeSignupToCharacterStep(screen, 'a@example.com');
    fireEvent.press(screen.getByTestId('signup-submit-button'));
    await waitFor(() => expect(signupSpy).toHaveBeenCalledTimes(1));

    act(() => mockTriggerFocusBlur());
    await completeSignupToCharacterStep(screen, 'b@example.com');
    await act(async () => {
      oldSignup.resolve({ message: 'created A' });
      await oldSignup.promise;
    });

    expect(routerMock.replace).not.toHaveBeenCalledWith('/login');
    expect(screen.getByTestId('signup-character-option-1')).toBeTruthy();
    fireEvent.press(screen.getByTestId('signup-submit-button'));
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/login'));
    expect(sendSpy).toHaveBeenCalledTimes(2);
    expect(verifySpy).toHaveBeenCalledTimes(2);
    expect(signupSpy.mock.calls[1][0]).toMatchObject({
      email: 'b@example.com',
      emailVerificationToken: 'proof-B',
    });
  });

  it('keeps each agreement in sync through select all, policy viewing and back', async () => {
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeStep1Verification(screen);
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-password-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-password-confirm-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    expect(screen.getByTestId('signup-next-button').props.accessibilityState.disabled).toBe(true);
    fireEvent.press(screen.getByTestId('signup-agreement-all'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    expect(screen.getByTestId('signup-agreement-all').props.accessibilityState.checked).toBe(false);
    expect(screen.getByTestId('signup-next-button').props.accessibilityState.disabled).toBe(true);
    fireEvent.press(screen.getByTestId('signup-agreement-privacy-view'));
    expect(screen.getByTestId('signup-policy-modal-content')).toBeTruthy();
    fireEvent.press(screen.getByTestId('signup-policy-agree-button'));
    fireEvent.press(screen.getByTestId('signup-next-button'));
    await waitFor(() => expect(screen.getByTestId('signup-character-option-1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('auth-back-button'));
    expect(screen.getByTestId('signup-agreement-terms').props.accessibilityState.checked).toBe(true);
    expect(screen.getByTestId('signup-agreement-privacy').props.accessibilityState.checked).toBe(true);
  });

  it('shows each agreement error and preserves proof and reservation for corrected submission', async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post(`${API_BASE_URL}/auth/verify-code`, async () => HttpResponse.json({
        message: 'verified', emailVerificationToken: 'agreement-proof',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      })),
      http.post(`${API_BASE_URL}/auth/signup`, async ({ request }) => {
        bodies.push(await request.json());
        if (bodies.length === 1) return HttpResponse.json({
          status: 400, detail: '동의를 확인해주세요.',
          fieldErrors: { 'agreements.terms': '이용약관 오류', 'agreements.privacy': '개인정보 오류' },
        }, { status: 400 });
        return HttpResponse.json({ message: 'created' }, { status: 201 });
      }),
    );
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeStep1Verification(screen);
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-password-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-password-confirm-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-nickname-reserve-button'));
    await waitFor(() => expect(screen.getByTestId('signup-nickname-reservation-status')).toBeTruthy());
    fireEvent.press(screen.getByTestId('signup-agreement-all'));
    fireEvent.press(screen.getByTestId('signup-next-button'));
    await waitFor(() => expect(screen.getByTestId('signup-character-option-1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('signup-character-option-1'));
    fireEvent.press(screen.getByTestId('signup-submit-button'));
    await waitFor(() => expect(screen.getByTestId('signup-agreement-terms-error')).toBeTruthy());
    expect(screen.getByTestId('signup-agreement-privacy-error').props.children).toBe('개인정보 오류');
    expect(screen.getByTestId('signup-nickname-reservation-status')).toBeTruthy();
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    fireEvent.press(screen.getByTestId('signup-next-button'));
    await waitFor(() => expect(screen.getByTestId('signup-submit-button')).toBeTruthy());
    fireEvent.press(screen.getByTestId('signup-submit-button'));
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/login'));
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toMatchObject({ agreements: { terms: true, privacy: true }, emailVerificationToken: 'agreement-proof' });
    expect(bodies[1]).toEqual(bodies[0]);
  });

  it('locks agreement controls and route exit after returning during submission', async () => {
    const pending = createDeferred<unknown>();
    const signupSpy = jest.spyOn(authApi, 'signup').mockReturnValue(pending.promise);
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeSignupToCharacterStep(screen, 'new-user@example.com');
    fireEvent.press(screen.getByTestId('signup-submit-button'));
    fireEvent.press(screen.getByTestId('auth-back-button'));
    expect(screen.getByTestId('signup-agreement-all').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByTestId('signup-agreement-terms').props.accessibilityState.disabled).toBe(true);
    fireEvent.press(screen.getByTestId('signup-agreement-all'));
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy-view'));
    expect(screen.queryByTestId('signup-policy-agree-button')).toBeNull();
    fireEvent.press(screen.getByTestId('signup-policy-close-button'));
    fireEvent.press(screen.getByTestId('auth-back-button'));
    expect(screen.getByTestId('signup-agreement-terms').props.accessibilityState.checked).toBe(true);
    expect(screen.getByTestId('signup-agreement-privacy').props.accessibilityState.checked).toBe(true);
    expect(screen.getByTestId('signup-next-button').props.accessibilityState.disabled).toBe(true);
    await act(async () => { pending.resolve({ message: 'created' }); await pending.promise; });
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/login'));
    expect(signupSpy).toHaveBeenCalledTimes(1);
  });

  it('sends only one request for repeated taps and reports a lost response without retrying', async () => {
    const pending = createDeferred<unknown>();
    const signupSpy = jest.spyOn(authApi, 'signup').mockReturnValue(pending.promise);
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    await completeSignupToCharacterStep(screen, 'new-user@example.com');
    const submit = screen.getByTestId('signup-submit-button');
    fireEvent.press(submit);
    fireEvent.press(submit);
    expect(signupSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.reject(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
      await pending.promise.catch(() => {});
    });
    await waitFor(() => expect(screen.getByText('가입 요청 결과를 확인할 수 없습니다. 로그인 여부를 확인한 뒤 다시 시도해주세요.')).toBeTruthy());
    expect(signupSpy).toHaveBeenCalledTimes(1);
    expect(routerMock.replace).not.toHaveBeenCalled();
  });

  it('keeps a valid verification proof after an ambiguous signup service failure for a manual retry', async () => {
    await sessionStorage.clearAuthSession();
    const codeDeadline = new Date(Date.now() + 5 * 60_000).toISOString();
    const tokenDeadline = new Date(Date.now() + 10 * 60_000).toISOString();
    const signupBodies: unknown[] = [];
    let signupAttempts = 0;
    server.use(
      http.post(`${API_BASE_URL}/auth/send-verification/sign-up`, async () =>
        HttpResponse.json({ message: 'sent', expiresAt: codeDeadline }),
      ),
      http.post(`${API_BASE_URL}/auth/verify-code`, async () =>
        HttpResponse.json({
          message: 'verified',
          emailVerificationToken: 'retryable-proof',
          expiresAt: tokenDeadline,
        }),
      ),
      http.post(`${API_BASE_URL}/auth/signup`, async ({ request }) => {
        signupBodies.push(await request.json());
        signupAttempts += 1;
        if (signupAttempts === 1) {
          return HttpResponse.json(
            {
              type: 'https://api.pikume.com/problems/email-verification/verification-unavailable',
              title: 'Service Unavailable',
              status: 503,
              code: 'VERIFICATION_UNAVAILABLE',
              detail: '가입 요청 결과를 확인할 수 없습니다. 잠시 후 다시 시도해주세요.',
            },
            { status: 503 },
          );
        }
        return HttpResponse.json({ message: 'created' }, { status: 201 });
      }),
    );

    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'new-user@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '123456');
    fireEvent.press(screen.getByTestId('signup-verify-code-button'));
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-password-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-password-confirm-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    fireEvent.press(screen.getByTestId('signup-next-button'));
    await waitFor(() => expect(screen.getByTestId('signup-character-option-1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('signup-character-option-1'));
    fireEvent.press(screen.getByTestId('signup-submit-button'));

    await waitFor(() => expect(screen.getByText('가입 요청 결과를 확인할 수 없습니다. 잠시 후 다시 시도해주세요.')).toBeTruthy());
    expect(screen.getByTestId('signup-submit-button').props.accessibilityState.disabled).toBe(false);
    expect(routerMock.replace).not.toHaveBeenCalledWith('/login');
    expect(await sessionStorage.getAuthSession()).toBeNull();

    fireEvent.press(screen.getByTestId('signup-submit-button'));
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/login'));
    expect(signupBodies).toHaveLength(2);
    expect(signupBodies).toEqual([
      expect.objectContaining({ emailVerificationToken: 'retryable-proof' }),
      expect.objectContaining({ emailVerificationToken: 'retryable-proof' }),
    ]);
    expect(await sessionStorage.getAuthSession()).toBeNull();
  });

  it('shows backend error message on verification failure', async () => {
    server.use(
      http.post(`${API_BASE_URL}/auth/verify-code`, async () =>
        HttpResponse.json(
          {
            type: 'https://api.pikume.com/problems/email-verification/code-mismatch',
            title: 'Bad Request',
            status: 400,
            code: 'CODE_MISMATCH',
            detail: '인증코드가 올바르지 않습니다.',
            instance: '/api/auth/verify-code',
          },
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
    expect(screen.getByTestId('signup-verification-code-input').props.value).toBe('000000');
  });

  it('returns to email verification when signup confirms the token is invalid', async () => {
    server.use(
      http.post(`${API_BASE_URL}/auth/signup`, async () =>
        HttpResponse.json(
          {
            type: 'https://api.pikume.com/problems/email-verification/verification-invalid',
            title: 'Bad Request',
            status: 400,
            code: 'VERIFICATION_INVALID',
            detail: '이메일 인증을 다시 진행해주세요.',
          },
          { status: 400 },
        ),
      ),
    );
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'new-user@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '123456');
    fireEvent.press(screen.getByTestId('signup-verify-code-button'));
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-password-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-password-confirm-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    fireEvent.press(screen.getByTestId('signup-next-button'));
    await waitFor(() => expect(screen.getByTestId('signup-character-option-1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('signup-character-option-1'));
    fireEvent.press(screen.getByTestId('signup-submit-button'));

    await waitFor(() => expect(screen.getByText('이메일 인증을 다시 진행해주세요.')).toBeTruthy());
    expect(screen.getByTestId('signup-email-input').props.editable).toBe(true);
    expect(screen.queryByTestId('signup-submit-button')).toBeNull();
    expect(screen.getByTestId('signup-next-button').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByTestId('signup-password-input').props.value).toBe('password123!');
    expect(screen.getByTestId('signup-nickname-input').props.value).toBe('newbie');
  });

  it.each([
    {
      type: 'https://api.pikume.com/problems/auth/email-already-exists',
      detail: '이미 가입된 이메일입니다.',
      email: 'already@example.com',
      field: 'email' as const,
    },
    {
      type: 'https://api.pikume.com/problems/user/nickname-conflict',
      detail: '이미 사용 중인 닉네임입니다.',
      email: 'new-user@example.com',
      field: 'nickname' as const,
    },
  ])('maps duplicate $field conflicts to the signup field without losing values', async ({
    type,
    detail,
    email,
    field,
  }) => {
    server.use(
      http.post(`${API_BASE_URL}/auth/signup`, async () =>
        HttpResponse.json(
          {
            type,
            title: 'Conflict',
            status: 409,
            detail,
            instance: '/api/auth/signup',
          },
          { status: 409 },
        ),
      ),
    );
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), email);
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '123456');
    fireEvent.press(screen.getByTestId('signup-verify-code-button'));
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-password-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-password-confirm-input'), 'password123!');
    fireEvent.changeText(screen.getByTestId('signup-nickname-input'), 'newbie');
    fireEvent.press(screen.getByTestId('signup-agreement-terms'));
    fireEvent.press(screen.getByTestId('signup-agreement-privacy'));
    fireEvent.press(screen.getByTestId('signup-next-button'));
    await waitFor(() => expect(screen.getByTestId('signup-character-option-1')).toBeTruthy());
    fireEvent.press(screen.getByTestId('signup-character-option-1'));
    fireEvent.press(screen.getByTestId('signup-submit-button'));

    await waitFor(() => expect(screen.getByText(detail)).toBeTruthy());
    fireEvent.press(screen.getByTestId('auth-back-button'));

    const fieldInput = screen.getByTestId(`signup-${field}-input`);
    expect(fieldInput.props.value).toBe(field === 'email' ? email : 'newbie');
    if (field === 'email') {
      expect(fieldInput.props.editable).toBe(false);
    }
    expect(screen.getByTestId(`signup-${field}-error`).props.children).toBe(detail);
    if (field === 'nickname') {
      expect(screen.getByTestId('signup-nickname-input').props.value).toBe('newbie');
    }
    expect(routerMock.replace).not.toHaveBeenCalledWith('/login');
  });

  it('shows the backend service-unavailable detail and keeps legacy signup retry state', async () => {
    server.use(
      http.post(`${API_BASE_URL}/auth/verify-code`, async () =>
        HttpResponse.json(
          {
            type: 'https://api.pikume.com/problems/email-verification/verification-unavailable',
            title: 'Service Unavailable',
            status: 503,
            code: 'VERIFICATION_UNAVAILABLE',
            detail: '이메일 인증 서비스를 일시적으로 사용할 수 없습니다.',
          },
          { status: 503 },
        ),
      ),
    );
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'new-user@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '123456');
    fireEvent.press(screen.getByTestId('signup-verify-code-button'));

    await waitFor(() =>
      expect(screen.getByText('이메일 인증 서비스를 일시적으로 사용할 수 없습니다.')).toBeTruthy(),
    );
    expect(screen.getByTestId('signup-email-input').props.value).toBe('new-user@example.com');
    expect(screen.getByTestId('signup-email-input').props.editable).toBe(true);
    expect(screen.queryByTestId('signup-verification-code-input')).toBeNull();
    expect(
      screen.getByTestId('signup-next-button').props.accessibilityState.disabled,
    ).toBe(true);
  });

  it('shows an SMTP failure detail without treating mail as sent', async () => {
    server.use(
      http.post(`${API_BASE_URL}/auth/send-verification/sign-up`, async () =>
        HttpResponse.json(
          {
            type: 'https://api.pikume.com/problems/email-verification/email-send-failed',
            title: 'Service Unavailable',
            status: 503,
            code: 'EMAIL_SEND_FAILED',
            detail: '인증 메일을 보내지 못했습니다. 잠시 후 다시 시도해주세요.',
          },
          { status: 503 },
        ),
      ),
    );
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'new-user@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));

    await waitFor(() =>
      expect(screen.getByText('인증 메일을 보내지 못했습니다. 잠시 후 다시 시도해주세요.')).toBeTruthy(),
    );
    expect(screen.queryByTestId('signup-verification-code-input')).toBeNull();
    expect(screen.getByTestId('signup-email-input').props.value).toBe('new-user@example.com');
  });

  it('keeps the entered code on resend RATE_LIMITED and waits for the server deadline', async () => {
    const resendAt = new Date(Date.now() + 30_000).toISOString();
    let sends = 0;
    server.use(
      http.post(`${API_BASE_URL}/auth/send-verification/sign-up`, async () => {
        sends += 1;
        if (sends === 1) return HttpResponse.json({ message: 'sent' });
        return HttpResponse.json(
          {
            type: 'https://api.pikume.com/problems/email-verification/rate-limited',
            status: 429,
            code: 'RATE_LIMITED',
            resendAvailableAt: resendAt,
            detail: '잠시 후 다시 인증 메일을 요청해주세요.',
          },
          { status: 429, headers: { 'Retry-After': '5' } },
        );
      }),
    );
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'new-user@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '123456');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));

    await waitFor(() => expect(screen.getByText('잠시 후 다시 인증 메일을 요청해주세요.')).toBeTruthy());
    expect(screen.getByTestId('signup-verification-code-input').props.value).toBe('123456');
    expect(screen.getByTestId('signup-send-verification-button').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByText(/재발송 대기/)).toBeTruthy();
  });

  it('clears only verification state after ATTEMPTS_EXHAUSTED while keeping signup fields', async () => {
    const resendAt = new Date(Date.now() + 30_000).toISOString();
    server.use(
      http.post(`${API_BASE_URL}/auth/verify-code`, async () =>
        HttpResponse.json(
          {
            type: 'https://api.pikume.com/problems/email-verification/attempts-exhausted',
            status: 429,
            code: 'ATTEMPTS_EXHAUSTED',
            resendAvailableAt: resendAt,
            detail: '인증 시도 횟수를 초과했습니다.',
          },
          { status: 429 },
        ),
      ),
    );
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'new-user@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '000000');
    fireEvent.press(screen.getByTestId('signup-verify-code-button'));

    await waitFor(() => expect(screen.getByText(/인증 시도 횟수를 초과했습니다/)).toBeTruthy());
    expect(screen.queryByTestId('signup-verification-code-input')).toBeNull();
    expect(screen.getByTestId('signup-email-input').props.value).toBe('new-user@example.com');
    expect(screen.getByTestId('signup-email-input').props.editable).toBe(true);
    expect(screen.getByTestId('signup-send-verification-button').props.accessibilityState.disabled).toBe(true);
  });

  it('does not let an old email send response overwrite a newer successful send', async () => {
    const first = createDeferred<{ message: string }>();
    const second = createDeferred<{ message: string }>();
    const sendSpy = jest
      .spyOn(authApi, 'sendSignUpVerificationEmail')
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'first@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1));

    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'second@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(2));
    second.resolve({ message: 'second email sent' });
    await act(async () => second.promise);
    await waitFor(() => expect(screen.getByText('인증코드가 발송되었습니다.')).toBeTruthy());

    first.resolve({ message: 'first email sent' });
    await act(async () => first.promise);

    expect(screen.getByText('인증코드가 발송되었습니다.')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    expect(screen.getByTestId('signup-email-input').props.value).toBe('second@example.com');
    sendSpy.mockRestore();
  });

  it('does not let an old send finally clear the busy state of a newer send', async () => {
    const first = createDeferred<{ message: string }>();
    const second = createDeferred<{ message: string }>();
    const sendSpy = jest
      .spyOn(authApi, 'sendSignUpVerificationEmail')
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'first@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1));
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'second@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(2));

    first.resolve({ message: 'first email sent' });
    await act(async () => first.promise);

    expect(
      screen.getByTestId('signup-send-verification-button').props.accessibilityState.disabled,
    ).toBe(true);
    expect(screen.queryByTestId('signup-verification-code-input')).toBeNull();
    second.resolve({ message: 'second email sent' });
    await act(async () => second.promise);
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    sendSpy.mockRestore();
  });

  it('does not let an old verification response overwrite a newer successful verification', async () => {
    const firstVerification = createDeferred<{ message: string }>();
    const secondVerification = createDeferred<{ message: string }>();
    const verifySpy = jest
      .spyOn(authApi, 'verifyEmailCode')
      .mockReturnValueOnce(firstVerification.promise)
      .mockReturnValueOnce(secondVerification.promise);
    const screen = renderScreen();
    await waitFor(() => expect(screen.getByTestId('signup-email-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'first@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '123456');
    fireEvent.press(screen.getByTestId('signup-verify-code-button'));
    await waitFor(() => expect(verifySpy).toHaveBeenCalledTimes(1));

    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'second@example.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));
    await waitFor(() => expect(screen.getByTestId('signup-verification-code-input')).toBeTruthy());
    fireEvent.changeText(screen.getByTestId('signup-verification-code-input'), '654321');
    fireEvent.press(screen.getByTestId('signup-verify-code-button'));
    await waitFor(() => expect(verifySpy).toHaveBeenCalledTimes(2));
    secondVerification.resolve({ message: '이메일 인증이 완료되었습니다.' });
    await act(async () => secondVerification.promise);
    await waitFor(() => expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy());
    expect(screen.getByTestId('signup-email-input').props.editable).toBe(false);

    firstVerification.resolve({ message: '이메일 인증이 완료되었습니다.' });
    await act(async () => firstVerification.promise);

    expect(screen.getByText('이메일 인증이 완료되었습니다.')).toBeTruthy();
    expect(screen.getByTestId('signup-email-input').props.value).toBe('second@example.com');
    expect(screen.getByTestId('signup-email-input').props.editable).toBe(false);
    expect(verifySpy).toHaveBeenCalledTimes(2);
    verifySpy.mockRestore();
  });

  it('shows field error from sign-up verification request', async () => {
    server.use(
      http.post(`${API_BASE_URL}/auth/send-verification/sign-up`, async () =>
        HttpResponse.json(
          {
            type: 'https://api.pikume.com/problems/validation/invalid-request',
            title: 'Bad Request',
            status: 400,
            detail: '요청 값이 올바르지 않습니다.',
            instance: '/api/auth/send-verification/sign-up',
            fieldErrors: {
              email: '이메일 형식이 올바르지 않습니다.',
            },
          },
          { status: 400 },
        ),
      ),
    );

    const screen = renderScreen();

    await waitFor(() =>
      expect(screen.getByTestId('signup-email-input')).toBeTruthy(),
    );

    fireEvent.changeText(screen.getByTestId('signup-email-input'), 'test@gmail.com');
    fireEvent.press(screen.getByTestId('signup-send-verification-button'));

    await waitFor(() =>
      expect(screen.getByText('이메일 형식이 올바르지 않습니다.')).toBeTruthy(),
    );
  });
});
