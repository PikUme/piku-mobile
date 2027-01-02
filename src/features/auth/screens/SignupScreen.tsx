import { useCallback, useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useFocusEffect, useNavigation, usePreventRemove } from '@react-navigation/native';
import {
  BackHandler,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppTextField } from '@/components/ui/AppTextField';
import { AuthScreenLayout } from '@/features/auth/components/AuthScreenLayout';
import { PasswordVisibilityToggle } from '@/features/auth/components/PasswordVisibilityToggle';
import { PolicyModal } from '@/features/auth/components/PolicyModal';
import {
  getEmailError,
  getPasswordError,
} from '@/features/auth/lib/validation';
import { privacyPolicy } from '@/content/policies/privacy';
import { termsOfService } from '@/content/policies/terms';
import { getFixedCharacters } from '@/lib/api/characters';
import { normalizeApiError } from '@/lib/api/errors';
import {
  EmailVerificationProtocolError,
  parseOptionalResendDeadline,
} from '@/lib/auth/emailVerification';
import {
  getAllowedEmailDomains,
  reserveSignUpNickname,
  sendSignUpVerificationEmail,
  signup,
  verifyEmailCode,
} from '@/lib/api/auth';
import type { Agreements, SignupValues } from '@/types/auth';
import type { FixedCharacter } from '@/types/character';
import { colors, radius, spacing, typography } from '@/theme';

type ModalType = 'terms' | 'privacy' | null;

type EmailVerificationProof = {
  token: string;
  email: string;
  generation: number;
  expiresAt: number;
};

type NicknameReservation = {
  nickname: string;
  email: string;
  token: string;
  emailGeneration: number;
  verificationCycle: number;
  expiresAt: number;
};

const INITIAL_VALUES: SignupValues = {
  email: '',
  password: '',
  passwordConfirm: '',
  nickname: '',
  character: '',
  verificationCode: '',
};

const INITIAL_ERRORS = {
  email: '',
  password: '',
  passwordConfirm: '',
  nickname: '',
};

const INITIAL_AGREEMENTS: Agreements = {
  terms: false,
  privacy: false,
};

const EMAIL_ALREADY_EXISTS_TYPE =
  'https://api.pikume.com/problems/auth/email-already-exists';
const NICKNAME_CONFLICT_TYPE =
  'https://api.pikume.com/problems/user/nickname-conflict';
const TOKEN_INVALIDATION_CODES = new Set([
  'TOKEN_INVALID',
  'TOKEN_EXPIRED',
  'TOKEN_ALREADY_USED',
  'EMAIL_VERIFICATION_TOKEN_INVALID',
  'EMAIL_VERIFICATION_TOKEN_EXPIRED',
  'EMAIL_VERIFICATION_TOKEN_ALREADY_USED',
]);
const CODE_RESTART_CODES = new Set([
  'CODE_EXPIRED',
  'VERIFICATION_INVALID',
  'VERIFICATION_ALREADY_COMPLETED',
]);
const RATE_LIMITED_CODES = new Set(['RATE_LIMITED']);
const ATTEMPTS_EXHAUSTED_CODES = new Set(['ATTEMPTS_EXHAUSTED']);
const SIGNUP_PROOF_INVALID_CODES = new Set([
  ...TOKEN_INVALIDATION_CODES,
  'VERIFICATION_INVALID',
]);

function getResendDeadline(error: ReturnType<typeof normalizeApiError>) {
  const jsonDeadline = parseOptionalResendDeadline(error.resendAvailableAt);
  if (jsonDeadline !== null) return jsonDeadline;
  return error.retryAfterSeconds
    ? Date.now() + error.retryAfterSeconds * 1000
    : null;
}

const CHARACTER_EMOJI: Record<string, string> = {
  fox: '🦊',
  cat: '🐱',
  bear: '🐻',
  rabbit: '🐰',
};

function AgreementRow({
  checked,
  disabled,
  label,
  onToggle,
  onView,
  error,
  testID,
}: {
  checked: boolean;
  disabled: boolean;
  label: string;
  onToggle: () => void;
  onView: () => void;
  error?: string;
  testID: string;
}) {
  return (
    <View>
      <View style={styles.agreementRow}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked, disabled }}
          disabled={disabled}
          onPress={onToggle}
          style={styles.agreementToggle}
          testID={testID}>
          <Ionicons
            color={checked ? colors.primary : colors.border}
            name={checked ? 'checkmark-circle' : 'ellipse-outline'}
            size={22}
          />
          <Text style={styles.agreementLabel}>{label}</Text>
        </Pressable>
        <Pressable onPress={onView} testID={`${testID}-view`}>
          <Text style={styles.agreementViewLabel}>보기</Text>
        </Pressable>
      </View>
      {error ? <Text style={styles.agreementError} testID={`${testID}-error`}>{error}</Text> : null}
    </View>
  );
}

export function SignupScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const [step, setStep] = useState<1 | 2>(1);
  const [values, setValues] = useState<SignupValues>(INITIAL_VALUES);
  const emailRef = useRef(INITIAL_VALUES.email);
  const emailGenerationRef = useRef(0);
  const verificationCycleRef = useRef(0);
  const reservationAttemptRef = useRef(0);
  const activeReservationAttemptRef = useRef<number | null>(null);
  const signupAttemptRef = useRef(0);
  const activeSignupAttemptRef = useRef<number | null>(null);
  const signupCompletedRef = useRef(false);
  const sendAttemptRef = useRef(0);
  const activeSendAttemptRef = useRef<number | null>(null);
  const [errors, setErrors] = useState(INITIAL_ERRORS);
  const [message, setMessage] = useState('');
  const [verificationMessage, setVerificationMessage] = useState('');
  const [emailDomains, setEmailDomains] = useState<string[]>([]);
  const [characters, setCharacters] = useState<FixedCharacter[]>([]);
  const [isEmailDomainsLoading, setIsEmailDomainsLoading] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [isSendingVerification, setIsSendingVerification] = useState(false);
  const [isVerifyingCode, setIsVerifyingCode] = useState(false);
  const [isVerificationSent, setIsVerificationSent] = useState(false);
  const [isEmailVerified, setIsEmailVerified] = useState(false);
  const [verificationCodeExpiresAt, setVerificationCodeExpiresAt] =
    useState<number | null>(null);
  const [resendAvailableAt, setResendAvailableAt] = useState<number | null>(null);
  const [clockNow, setClockNow] = useState(Date.now());
  const [emailVerificationProof, setEmailVerificationProof] =
    useState<EmailVerificationProof | null>(null);
  const [nicknameReservation, setNicknameReservation] =
    useState<NicknameReservation | null>(null);
  const [isReservingNickname, setIsReservingNickname] = useState(false);
  const [agreements, setAgreements] = useState<Agreements>(INITIAL_AGREEMENTS);
  const [agreementErrors, setAgreementErrors] = useState<Partial<Record<keyof Agreements, string>>>({});
  const [modalType, setModalType] = useState<ModalType>(null);
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const [isPasswordConfirmVisible, setIsPasswordConfirmVisible] = useState(false);

  const cancelNicknameReservationRequest = useCallback(() => {
    reservationAttemptRef.current += 1;
    activeReservationAttemptRef.current = null;
    setIsReservingNickname(false);
  }, []);

  const invalidateNicknameReservation = useCallback(() => {
    cancelNicknameReservationRequest();
    setNicknameReservation(null);
  }, [cancelNicknameReservationRequest]);

  const resetVerification = useCallback((notice?: string, nextResendAvailableAt?: number | null) => {
    emailGenerationRef.current += 1;
    verificationCycleRef.current += 1;
    signupAttemptRef.current += 1;
    activeSignupAttemptRef.current = null;
    activeSendAttemptRef.current = null;
    invalidateNicknameReservation();
    setIsSendingVerification(false);
    setIsVerifyingCode(false);
    setIsLoading(false);
    setIsVerificationSent(false);
    setIsEmailVerified(false);
    setVerificationCodeExpiresAt(null);
    setEmailVerificationProof(null);
    setStep(1);
    if (nextResendAvailableAt !== undefined) {
      setResendAvailableAt(nextResendAvailableAt);
    }
    setValues((prev) => ({ ...prev, verificationCode: '' }));
    if (notice) setMessage(notice);
  }, [invalidateNicknameReservation]);

  useFocusEffect(
    useCallback(() => () => resetVerification(), [resetVerification]),
  );

  usePreventRemove(step === 2 || isLoading, ({ data }) => {
    if (signupCompletedRef.current) {
      navigation.dispatch(data.action);
    } else if (step === 2) {
      setStep(1);
      setMessage('');
    }
  });

  useEffect(() => {
    if (step !== 2 && !isLoading) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 2) {
        setStep(1);
        setMessage('');
        return true;
      }
      return activeSignupAttemptRef.current !== null;
    });
    return () => subscription.remove();
  }, [step, isLoading]);

  useEffect(() => {
    if (emailVerificationProof && isLoading) return;
    const deadline = emailVerificationProof?.expiresAt ?? verificationCodeExpiresAt;
    if (deadline === null || deadline === undefined) return;
    const expiresVerifiedToken = emailVerificationProof !== null;
    const delay = Math.max(0, deadline - Date.now());
    const timeout = setTimeout(() => {
      resetVerification(
        expiresVerifiedToken
          ? '이메일 인증이 만료되었습니다. 다시 인증해주세요.'
          : '인증 코드가 만료되었습니다. 새 코드를 요청해주세요.',
      );
    }, delay);
    return () => clearTimeout(timeout);
  }, [emailVerificationProof, isLoading, resetVerification, verificationCodeExpiresAt]);

  useEffect(() => {
    if (resendAvailableAt === null && nicknameReservation === null) return;
    const updateClock = () => {
      const now = Date.now();
      setClockNow(now);
      if (resendAvailableAt !== null && now >= resendAvailableAt) {
        setResendAvailableAt(null);
      }
      if (nicknameReservation && now >= nicknameReservation.expiresAt) {
        setNicknameReservation(null);
      setMessage('닉네임 예약 시간이 끝났습니다. 다시 중복확인할 수 있습니다.');
      }
    };
    updateClock();
    const interval = setInterval(updateClock, 1000);
    return () => clearInterval(interval);
  }, [nicknameReservation, resendAvailableAt]);

  useEffect(() => {
    let isMounted = true;

    void (async () => {
      try {
        const [domains, fixedCharacters] = await Promise.all([
          getAllowedEmailDomains(),
          getFixedCharacters(),
        ]);

        if (!isMounted) {
          return;
        }

        setEmailDomains(domains);
        setCharacters(fixedCharacters);
      } finally {
        if (isMounted) {
          setIsEmailDomainsLoading(false);
        }
      }
    })();

    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (!values.email) {
      return;
    }

    const nextEmailError = getEmailError(
      values.email,
      emailDomains,
      !isEmailDomainsLoading,
    );

    setErrors((prev) =>
      prev.email === nextEmailError
        ? prev
        : { ...prev, email: nextEmailError },
    );
  }, [emailDomains, isEmailDomainsLoading, values.email]);

  const isAgreed = agreements.terms && agreements.privacy;
  const canProceedToStep2 =
    isEmailVerified &&
    !isSendingVerification &&
    !isVerifyingCode &&
    isAgreed &&
    values.nickname.trim().length > 0 &&
    values.password.length > 0 &&
    values.passwordConfirm.length > 0 &&
    !isEmailDomainsLoading &&
    !errors.email &&
    !errors.password &&
    !errors.passwordConfirm &&
    !agreementErrors.terms &&
    !agreementErrors.privacy;

  const policyTitle = modalType === 'terms' ? '이용약관' : '개인정보 처리방침';
  const policyContent = modalType === 'terms' ? termsOfService : privacyPolicy;

  const updateField = (field: keyof SignupValues, value: string) => {
    const previousEmail = emailRef.current;
    if (field === 'email') {
      emailRef.current = value;
      invalidateNicknameReservation();
      emailGenerationRef.current += 1;
      verificationCycleRef.current += 1;
      signupAttemptRef.current += 1;
      activeSignupAttemptRef.current = null;
      activeSendAttemptRef.current = null;
      setIsSendingVerification(false);
      setIsVerifyingCode(false);
      setIsLoading(false);
      setVerificationCodeExpiresAt(null);
      setEmailVerificationProof(null);
      setResendAvailableAt(null);
    }
    setValues((prev) => ({
      ...prev,
      [field]: value,
      ...(field === 'email' ? { verificationCode: '' } : {}),
    }));
    setMessage('');

    if (field === 'verificationCode') {
      setVerificationMessage('');
    }

    if (field === 'email') {
      setIsEmailVerified(false);
      setIsVerificationSent(false);
      setVerificationMessage('');
      if (
        previousEmail.trim().toLowerCase() !== value.trim().toLowerCase() &&
        previousEmail.trim()
      ) {
        setMessage('이메일이 변경되어 다시 인증해주세요.');
      }
      setErrors((prev) => ({
        ...prev,
        email: getEmailError(value, emailDomains, !isEmailDomainsLoading),
      }));
    }

    if (field === 'password') {
      const passwordError = getPasswordError(value);
      setErrors((prev) => ({ ...prev, password: passwordError }));

      if (values.passwordConfirm && value !== values.passwordConfirm) {
        setErrors((prev) => ({
          ...prev,
          passwordConfirm: '비밀번호가 일치하지 않습니다.',
        }));
      } else if (values.passwordConfirm && value === values.passwordConfirm) {
        setErrors((prev) => ({ ...prev, passwordConfirm: '' }));
      }
    }

    if (field === 'passwordConfirm') {
      setErrors((prev) => ({
        ...prev,
        passwordConfirm:
          value !== values.password ? '비밀번호가 일치하지 않습니다.' : '',
      }));
    }

    if (field === 'nickname') {
      invalidateNicknameReservation();
      setErrors((prev) => ({
        ...prev,
        nickname: '',
      }));
    }
  };

  const toggleAgreement = (field: keyof Agreements) => {
    if (activeSignupAttemptRef.current !== null) return;
    setAgreementErrors((prev) => ({ ...prev, [field]: undefined }));
    setAgreements((prev) => ({ ...prev, [field]: !prev[field] }));
  };

  const toggleAllAgreements = () => {
    if (activeSignupAttemptRef.current !== null) return;
    setAgreementErrors({});
    const next = !(agreements.terms && agreements.privacy);
    setAgreements({
      terms: next,
      privacy: next,
    });
  };

  const handleReserveNickname = async () => {
    if (isLoading) return;
    const proof = emailVerificationProof;
    const nickname = values.nickname.trim();
    if (!nickname) {
      setErrors((prev) => ({ ...prev, nickname: '닉네임을 입력해주세요.' }));
      return;
    }
    if (!isEmailVerified || !proof) {
      setMessage('이메일 인증을 완료한 뒤 닉네임을 예약할 수 있습니다.');
      return;
    }
    if (proof.expiresAt <= Date.now()) {
      resetVerification('이메일 인증이 만료되었습니다. 다시 인증해주세요.');
      return;
    }

    const attempt = ++reservationAttemptRef.current;
    activeReservationAttemptRef.current = attempt;
    const requestEmailGeneration = emailGenerationRef.current;
    const requestVerificationCycle = verificationCycleRef.current;
    const requestEmail = emailRef.current.trim().toLowerCase();
    const requestToken = proof.token;
    const isCurrentAttempt = () =>
      activeReservationAttemptRef.current === attempt &&
      emailGenerationRef.current === requestEmailGeneration &&
      verificationCycleRef.current === requestVerificationCycle &&
      emailRef.current.trim().toLowerCase() === requestEmail &&
      values.nickname.trim() === nickname &&
      emailVerificationProof?.token === requestToken;

    setIsReservingNickname(true);
    setMessage('');
    setErrors((prev) => ({ ...prev, nickname: '' }));
    try {
      const response = await reserveSignUpNickname({
        emailVerificationToken: requestToken,
        nickname,
      });
      if (!isCurrentAttempt()) return;
      setNicknameReservation({
        nickname: response.nickname,
        email: requestEmail,
        token: requestToken,
        emailGeneration: requestEmailGeneration,
        verificationCycle: requestVerificationCycle,
        expiresAt: response.expiresAt,
      });
      setMessage('닉네임 중복확인이 완료되었습니다.');
    } catch (error) {
      if (!isCurrentAttempt()) return;
      const normalizedError = normalizeApiError(error);
      if (TOKEN_INVALIDATION_CODES.has(normalizedError.serverCode ?? '')) {
        resetVerification('이메일 인증이 만료되었거나 사용할 수 없습니다. 다시 인증해주세요.');
        return;
      }
      const nicknameConflict = normalizedError.type === NICKNAME_CONFLICT_TYPE;
      if (nicknameConflict) {
        setErrors((prev) => ({ ...prev, nickname: normalizedError.message }));
      }
      setMessage(normalizedError.message || '닉네임 중복확인에 실패했습니다.');
    } finally {
      if (isCurrentAttempt()) {
        activeReservationAttemptRef.current = null;
        setIsReservingNickname(false);
      }
    }
  };

  const isNicknameReserved = Boolean(
    nicknameReservation &&
      nicknameReservation.nickname === values.nickname.trim() &&
      nicknameReservation.email === emailRef.current.trim().toLowerCase() &&
      nicknameReservation.token === emailVerificationProof?.token &&
      nicknameReservation.emailGeneration === emailGenerationRef.current &&
      nicknameReservation.verificationCycle === verificationCycleRef.current &&
      nicknameReservation.expiresAt > clockNow,
  );
  const reservationSecondsRemaining = nicknameReservation
    ? Math.max(0, Math.ceil((nicknameReservation.expiresAt - clockNow) / 1000))
    : 0;
  const reservationCountdown = `${String(Math.floor(reservationSecondsRemaining / 60)).padStart(2, '0')}:${String(reservationSecondsRemaining % 60).padStart(2, '0')}`;

  const handleSendVerification = async () => {
    const normalizedEmail = values.email.trim().toLowerCase();
    const requestGeneration = emailGenerationRef.current;
    const nextEmailError = getEmailError(
      normalizedEmail,
      emailDomains,
      !isEmailDomainsLoading,
    );

    if (!normalizedEmail) {
      setMessage('이메일을 입력해주세요.');
      return;
    }
    if (isEmailDomainsLoading) {
      setMessage('허용된 이메일 도메인을 확인하는 중입니다.');
      return;
    }
    if (nextEmailError) {
      setErrors((prev) => ({ ...prev, email: nextEmailError }));
      setMessage(nextEmailError);
      return;
    }

    const requestAttempt = ++sendAttemptRef.current;
    activeSendAttemptRef.current = requestAttempt;
    setIsSendingVerification(true);
    setMessage('');

    try {
      const response = await sendSignUpVerificationEmail(normalizedEmail);
      if (
        emailGenerationRef.current !== requestGeneration ||
        emailRef.current.trim().toLowerCase() !== normalizedEmail ||
        activeSendAttemptRef.current !== requestAttempt
      ) return;
      resetVerification();
      setVerificationCodeExpiresAt(response.expiresAt ?? null);
      setResendAvailableAt(response.resendAvailableAt ?? null);
      setValues((prev) => ({ ...prev, verificationCode: '' }));
      setIsVerificationSent(true);
      setVerificationMessage('');
      setMessage('인증코드가 발송되었습니다.');
    } catch (error) {
      const normalizedError = normalizeApiError(error);
      if (
        emailGenerationRef.current !== requestGeneration ||
        emailRef.current.trim().toLowerCase() !== normalizedEmail ||
        activeSendAttemptRef.current !== requestAttempt
      ) return;
      if (normalizedError.status === 503 || normalizedError.status === undefined) {
        resetVerification(undefined, null);
      } else if (RATE_LIMITED_CODES.has(normalizedError.serverCode ?? '')) {
        const deadline = getResendDeadline(normalizedError);
        if (deadline !== null) setResendAvailableAt(deadline);
      }
      const emailError =
        normalizedError.fieldErrors?.email ??
        (normalizedError.type === EMAIL_ALREADY_EXISTS_TYPE
          ? normalizedError.message
          : undefined);
      setErrors((prev) => ({
        ...prev,
        email: emailError ?? prev.email,
      }));
      setMessage(normalizedError.message || '인증코드 발송에 실패했습니다.');
    } finally {
      if (
        emailGenerationRef.current === requestGeneration &&
        activeSendAttemptRef.current === requestAttempt
      ) {
        setIsSendingVerification(false);
      }
      if (activeSendAttemptRef.current === requestAttempt) {
        activeSendAttemptRef.current = null;
      }
    }
  };

  const handleVerifyCode = async () => {
    if (!values.verificationCode.trim()) {
      setVerificationMessage('인증코드를 입력해주세요.');
      return;
    }

    const verifiedEmail = emailRef.current.trim().toLowerCase();
    const requestGeneration = emailGenerationRef.current;
    const requestVerificationCycle = verificationCycleRef.current;
    if (
      verificationCodeExpiresAt !== null &&
      Date.now() >= verificationCodeExpiresAt
    ) {
      resetVerification('인증 코드가 만료되었습니다. 새 코드를 요청해주세요.');
      return;
    }
    setIsVerifyingCode(true);
    setVerificationMessage('');

    try {
      const response = await verifyEmailCode({
        email: verifiedEmail,
        code: values.verificationCode,
        type: 'SIGN_UP',
      });
      if (
        emailGenerationRef.current !== requestGeneration ||
        verificationCycleRef.current !== requestVerificationCycle ||
        emailRef.current.trim().toLowerCase() !== verifiedEmail
      ) return;
      setVerificationCodeExpiresAt(null);
      setEmailVerificationProof(
        response.emailVerificationToken
          ? {
              token: response.emailVerificationToken,
              email: verifiedEmail,
              generation: requestGeneration,
              expiresAt: response.expiresAt,
            }
          : null,
      );
      setIsEmailVerified(true);
      setIsVerificationSent(false);
      setMessage('이메일 인증이 완료되었습니다.');
    } catch (error) {
      const normalizedError = normalizeApiError(error);
      if (
        emailGenerationRef.current !== requestGeneration ||
        verificationCycleRef.current !== requestVerificationCycle ||
        emailRef.current.trim().toLowerCase() !== verifiedEmail
      ) return;
      if (
        TOKEN_INVALIDATION_CODES.has(normalizedError.serverCode ?? '') ||
        CODE_RESTART_CODES.has(normalizedError.serverCode ?? '') ||
        Boolean(normalizedError.fieldErrors?.emailVerificationToken)
      ) {
        const deadline = getResendDeadline(normalizedError);
        resetVerification(
          CODE_RESTART_CODES.has(normalizedError.serverCode ?? '')
            ? '인증 코드가 만료되었거나 사용할 수 없습니다. 새 코드를 요청해주세요.'
            : '이메일 인증을 다시 진행해주세요.',
          deadline,
        );
        return;
      }
      if (ATTEMPTS_EXHAUSTED_CODES.has(normalizedError.serverCode ?? '')) {
        resetVerification(
          '인증 시도 횟수를 초과했습니다. 재발송 가능 시각에 새 코드를 요청해주세요.',
          getResendDeadline(normalizedError),
        );
        return;
      }
      if (RATE_LIMITED_CODES.has(normalizedError.serverCode ?? '')) {
        const deadline = getResendDeadline(normalizedError);
        if (deadline !== null) setResendAvailableAt(deadline);
        setVerificationMessage(normalizedError.message);
        return;
      }
      if (
        error instanceof EmailVerificationProtocolError ||
        normalizedError.status === 503 ||
        normalizedError.status === undefined
      ) {
        resetVerification(
          error instanceof EmailVerificationProtocolError
            ? '이메일 인증 응답을 확인할 수 없어 다시 인증해야 합니다.'
            : normalizedError.message,
        );
        return;
      }
      setVerificationMessage(
        normalizedError.fieldErrors?.verificationCode ??
          normalizedError.fieldErrors?.code ??
          normalizedError.message ??
          '인증코드가 올바르지 않습니다.',
      );
    } finally {
      if (
        emailGenerationRef.current === requestGeneration &&
        verificationCycleRef.current === requestVerificationCycle
      ) {
        setIsVerifyingCode(false);
      }
    }
  };

  const handleNextStep = () => {
    if (isSendingVerification || isVerifyingCode) {
      setMessage('이메일 인증 요청이 끝난 뒤 다음 단계로 이동해주세요.');
      return;
    }
    if (!isEmailVerified) {
      setMessage('이메일 인증을 완료해주세요.');
      return;
    }
    if (errors.password || errors.passwordConfirm || errors.email) {
      setMessage('입력값을 다시 확인해주세요.');
      return;
    }
    if (!values.nickname.trim()) {
      setMessage('닉네임을 입력해주세요.');
      return;
    }
    if (!isAgreed) {
      setMessage('이용약관과 개인정보 처리방침에 동의해주세요.');
      return;
    }

    cancelNicknameReservationRequest();
    setStep(2);
    setMessage('');
  };

  const handleSubmit = async () => {
    if (activeSignupAttemptRef.current !== null) return;
    if (!agreements.terms || !agreements.privacy || agreementErrors.terms || agreementErrors.privacy) {
      setStep(1);
      setMessage('이용약관과 개인정보 처리방침에 동의해주세요.');
      return;
    }
    if (isSendingVerification || isVerifyingCode) {
      setMessage('이메일 인증 요청이 끝난 뒤 가입을 완료해주세요.');
      return;
    }
    if (!isEmailVerified) {
      setStep(1);
      setMessage('이메일 인증을 다시 진행해주세요.');
      return;
    }
    if (!values.character) {
      setMessage('캐릭터를 선택해주세요.');
      return;
    }

    cancelNicknameReservationRequest();

    const proof = emailVerificationProof;
    if (
      proof &&
      (proof.email !== emailRef.current.trim().toLowerCase() ||
        proof.generation !== emailGenerationRef.current)
    ) {
      resetVerification('이메일 인증을 다시 진행해주세요.');
      return;
    }
    if (proof && Date.now() >= proof.expiresAt) {
      resetVerification('이메일 인증이 만료되었습니다. 다시 인증해주세요.');
      return;
    }

    const signupAttempt = ++signupAttemptRef.current;
    activeSignupAttemptRef.current = signupAttempt;
    const requestEmailGeneration = emailGenerationRef.current;
    const requestVerificationCycle = verificationCycleRef.current;
    const requestEmail = emailRef.current.trim().toLowerCase();
    const isCurrentSignupAttempt = () =>
      activeSignupAttemptRef.current === signupAttempt &&
      emailGenerationRef.current === requestEmailGeneration &&
      verificationCycleRef.current === requestVerificationCycle &&
      emailRef.current.trim().toLowerCase() === requestEmail;

    setIsLoading(true);
    setMessage('');

    try {
      await signup({
        email: values.email,
        password: values.password,
        nickname: values.nickname,
        character: values.character,
        agreements: { ...agreements },
        ...(proof ? { emailVerificationToken: proof.token } : {}),
      });

      if (!isCurrentSignupAttempt()) return;
      signupCompletedRef.current = true;
      router.replace('/login');
    } catch (error) {
      if (!isCurrentSignupAttempt()) return;
      const normalizedError = normalizeApiError(error);
      const termsError = normalizedError.fieldErrors?.['agreements.terms'];
      const privacyError = normalizedError.fieldErrors?.['agreements.privacy'];
      if (normalizedError.status === 400 && (termsError || privacyError)) {
        setAgreementErrors({ terms: termsError, privacy: privacyError });
        setStep(1);
      }
      if (
        SIGNUP_PROOF_INVALID_CODES.has(normalizedError.serverCode ?? '') ||
        Boolean(normalizedError.fieldErrors?.emailVerificationToken)
      ) {
        resetVerification('이메일 인증이 만료되었거나 사용할 수 없습니다. 다시 인증해주세요.');
      }
      const emailAlreadyExists =
        normalizedError.type === EMAIL_ALREADY_EXISTS_TYPE;
      const nicknameConflict =
        normalizedError.type === NICKNAME_CONFLICT_TYPE;
      setErrors((prev) => ({
        ...prev,
        email:
          normalizedError.fieldErrors?.email ??
          (emailAlreadyExists ? normalizedError.message : prev.email),
        password: normalizedError.fieldErrors?.password ?? prev.password,
        passwordConfirm:
          normalizedError.fieldErrors?.passwordConfirm ?? prev.passwordConfirm,
        nickname:
          normalizedError.fieldErrors?.nickname ??
          (nicknameConflict ? normalizedError.message : prev.nickname),
      }));
      setMessage(normalizedError.status === undefined
        ? '가입 요청 결과를 확인할 수 없습니다. 로그인 여부를 확인한 뒤 다시 시도해주세요.'
        : normalizedError.message || '회원가입에 실패했습니다.');
    } finally {
      if (isCurrentSignupAttempt()) {
        setIsLoading(false);
        activeSignupAttemptRef.current = null;
      }
    }
  };

  return (
    <>
      <AuthScreenLayout
        footer={
          <View style={styles.footerActions}>
            {message ? (
              <Text
                style={[
                  styles.message,
                  message.includes('완료') || message.includes('발송')
                    ? styles.messageSuccess
                    : styles.messageError,
                ]}>
                {message}
              </Text>
            ) : null}
            {step === 1 ? (
              <AppButton
                disabled={!canProceedToStep2 || isLoading || isSendingVerification || isVerifyingCode}
                label="다음"
                onPress={handleNextStep}
                testID="signup-next-button"
                variant="neutral"
              />
            ) : (
              <AppButton
                disabled={
                  isLoading ||
                  isSendingVerification ||
                  isVerifyingCode ||
                  !values.character ||
                  !isAgreed ||
                  !isEmailVerified
                }
                label={isLoading ? '가입 중...' : '회원 가입'}
                onPress={handleSubmit}
                testID="signup-submit-button"
                variant="neutral"
              />
            )}
          </View>
        }
        onBack={() => {
          if (step === 2) {
            setStep(1);
            return;
          }
          if (activeSignupAttemptRef.current !== null) return;

          resetVerification();
          if (router.canGoBack()) {
            router.back();
            return;
          }

          router.replace('/login');
        }}
        title="가입하기">
        {step === 1 ? (
          <View style={styles.section}>
            <AppTextField
              autoCapitalize="none"
              autoComplete="email"
              editable={!isEmailVerified}
              keyboardType="email-address"
              label="이메일"
              onChangeText={(text) => updateField('email', text)}
              placeholder="이메일을 입력해주세요"
              testID="signup-email-input"
              value={values.email}
              errorText={errors.email || undefined}
              errorTestID="signup-email-error"
              helperText={
                !values.email || !isEmailDomainsLoading
                  ? undefined
                  : '허용된 이메일 도메인을 확인하는 중입니다.'
              }
              leading={<Ionicons color={colors.mutedText} name="mail-outline" size={18} />}
            />
            <AppButton
              disabled={
                isEmailVerified ||
                isEmailDomainsLoading ||
                !values.email ||
                Boolean(errors.email) ||
                isSendingVerification ||
                (resendAvailableAt !== null && resendAvailableAt > clockNow)
              }
              label={
                isEmailVerified
                  ? '인증완료'
                  : isSendingVerification
                    ? '전송 중...'
                    : resendAvailableAt !== null && resendAvailableAt > clockNow
                      ? `재발송 대기 ${Math.ceil((resendAvailableAt - clockNow) / 1000)}초`
                    : '인증코드 전송'
              }
              onPress={handleSendVerification}
              testID="signup-send-verification-button"
              variant="secondary"
            />

            {isVerificationSent ? (
              <View style={styles.verificationCard}>
                <AppTextField
                  keyboardType="number-pad"
                  label="인증코드"
                  onChangeText={(text) => updateField('verificationCode', text)}
                  placeholder="인증코드를 입력하세요"
                  testID="signup-verification-code-input"
                  value={values.verificationCode}
                  errorText={verificationMessage || undefined}
                  leading={<Ionicons color={colors.mutedText} name="key-outline" size={18} />}
                />
                <AppButton
                  disabled={isVerifyingCode}
                  label={isVerifyingCode ? '인증 중...' : '인증 확인'}
                  onPress={handleVerifyCode}
                  testID="signup-verify-code-button"
                  variant="ghost"
                />
              </View>
            ) : null}

            <AppTextField
              autoCapitalize="none"
              autoCorrect={false}
              label="비밀번호"
              onChangeText={(text) => updateField('password', text)}
              placeholder="비밀번호를 입력해주세요"
              secureTextEntry={!isPasswordVisible}
              spellCheck={false}
              testID="signup-password-input"
              value={values.password}
              errorText={errors.password || undefined}
              leading={<Ionicons color={colors.mutedText} name="lock-closed-outline" size={18} />}
              trailing={
                <PasswordVisibilityToggle
                  onPress={() => setIsPasswordVisible((prev) => !prev)}
                  testID="signup-password-visibility-toggle"
                  visible={isPasswordVisible}
                />
              }
            />
            <AppTextField
              autoCapitalize="none"
              autoCorrect={false}
              label="비밀번호 확인"
              onChangeText={(text) => updateField('passwordConfirm', text)}
              placeholder="비밀번호를 다시 입력해주세요"
              secureTextEntry={!isPasswordConfirmVisible}
              spellCheck={false}
              testID="signup-password-confirm-input"
              value={values.passwordConfirm}
              errorText={errors.passwordConfirm || undefined}
              leading={<Ionicons color={colors.mutedText} name="checkmark-circle-outline" size={18} />}
              trailing={
                <PasswordVisibilityToggle
                  onPress={() => setIsPasswordConfirmVisible((prev) => !prev)}
                  testID="signup-password-confirm-visibility-toggle"
                  visible={isPasswordConfirmVisible}
                />
              }
            />
            <AppTextField
              label="닉네임"
              onChangeText={(text) => updateField('nickname', text)}
              placeholder="닉네임을 입력해주세요"
              testID="signup-nickname-input"
              value={values.nickname}
              errorText={errors.nickname || undefined}
              errorTestID="signup-nickname-error"
              leading={<Ionicons color={colors.mutedText} name="person-outline" size={18} />}
              trailing={
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{
                    disabled:
                      isReservingNickname ||
                      isLoading ||
                      isNicknameReserved ||
                      !isEmailVerified ||
                      !emailVerificationProof ||
                      !values.nickname.trim(),
                  }}
                  disabled={
                    isReservingNickname ||
                    isLoading ||
                    isNicknameReserved ||
                    !isEmailVerified ||
                    !emailVerificationProof ||
                    !values.nickname.trim()
                  }
                  onPress={handleReserveNickname}
                  style={styles.nicknameReservationButton}
                  testID="signup-nickname-reserve-button">
                  <Text style={styles.nicknameReservationButtonText}>
                    {isReservingNickname
                      ? '확인 중...'
                      : isNicknameReserved
                        ? '확인완료'
                        : '중복확인'}
                  </Text>
                </Pressable>
              }
            />
            {isNicknameReserved ? (
              <Text style={styles.nicknameReservationHint} testID="signup-nickname-reservation-status">
                닉네임이 {reservationCountdown} 동안 예약되어 있습니다.
              </Text>
            ) : (
              <Text style={styles.nicknameReservationHint}>
                이메일 인증 후 중복확인하면 닉네임이 3분간 예약됩니다. 선택 사항입니다.
              </Text>
            )}

            <View style={styles.agreementSection}>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: isAgreed, disabled: isLoading }}
                disabled={isLoading}
                onPress={toggleAllAgreements}
                style={styles.agreementToggle}
                testID="signup-agreement-all">
                <Ionicons
                  color={isAgreed ? colors.primary : colors.border}
                  name={isAgreed ? 'checkmark-circle' : 'ellipse-outline'}
                  size={22}
                />
                <Text style={styles.agreementLabel}>모두 동의</Text>
              </Pressable>
              <AgreementRow
                error={agreementErrors.terms}
                disabled={isLoading}
                checked={agreements.terms}
                label="이용약관 동의"
                onToggle={() => toggleAgreement('terms')}
                onView={() => setModalType('terms')}
                testID="signup-agreement-terms"
              />
              <AgreementRow
                error={agreementErrors.privacy}
                disabled={isLoading}
                checked={agreements.privacy}
                label="개인정보 처리방침 동의"
                onToggle={() => toggleAgreement('privacy')}
                onView={() => setModalType('privacy')}
                testID="signup-agreement-privacy"
              />
            </View>
          </View>
        ) : (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>캐릭터 선택</Text>
            <Text style={styles.sectionDescription}>
              선택한 캐릭터를 기준으로 일기 이미지가 생성됩니다.
            </Text>
            <View style={styles.characterGrid}>
              {characters.map((character) => {
                const isSelected = values.character === String(character.id);
                const fallbackEmoji =
                  CHARACTER_EMOJI[character.type.toLowerCase()] ?? '✨';

                return (
                  <Pressable
                    key={character.id}
                    onPress={() => updateField('character', String(character.id))}
                    style={({ pressed }) => [
                      styles.characterCard,
                      isSelected && styles.characterCardSelected,
                      pressed && styles.characterCardPressed,
                    ]}
                    testID={`signup-character-option-${character.id}`}>
                    {character.displayImageUrl ? (
                      <Image
                        source={{ uri: character.displayImageUrl }}
                        style={styles.characterImage}
                      />
                    ) : (
                      <Text style={styles.characterFallback}>{fallbackEmoji}</Text>
                    )}
                    <Text style={styles.characterLabel}>{character.type}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}
      </AuthScreenLayout>

      <PolicyModal
        content={policyContent}
        onAgree={isLoading ? undefined : () => {
          if (activeSignupAttemptRef.current !== null) return;
          if (modalType) {
            setAgreementErrors((prev) => ({ ...prev, [modalType]: undefined }));
            setAgreements((prev) => ({ ...prev, [modalType]: true }));
          }
          setModalType(null);
        }}
        onClose={() => setModalType(null)}
        title={policyTitle}
        visible={modalType !== null}
      />
    </>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: spacing.lg,
  },
  sectionTitle: {
    ...typography.bodyStrong,
    color: colors.text,
  },
  sectionDescription: {
    ...typography.caption,
    color: colors.mutedText,
  },
  domainSection: {
    gap: spacing.sm,
  },
  domainChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  domainChip: {
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  domainChipText: {
    ...typography.caption,
    color: colors.mutedText,
  },
  verificationCard: {
    gap: spacing.md,
    borderRadius: radius.xl,
    padding: spacing.lg,
    backgroundColor: colors.surfaceMuted,
  },
  agreementSection: {
    gap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.lg,
  },
  nicknameReservationButton: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.secondarySoft,
  },
  nicknameReservationButtonText: {
    ...typography.caption,
    color: colors.secondary,
    fontWeight: '700',
  },
  nicknameReservationHint: {
    ...typography.caption,
    color: colors.success,
    marginTop: -spacing.sm,
  },
  agreementError: {
    ...typography.caption,
    color: colors.danger,
  },
  agreementRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  agreementToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
  },
  agreementLabel: {
    ...typography.body,
    color: colors.text,
  },
  agreementViewLabel: {
    ...typography.caption,
    color: colors.primary,
    fontWeight: '700',
  },
  characterGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  characterCard: {
    width: '47%',
    minHeight: 164,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    gap: spacing.md,
  },
  characterCardSelected: {
    borderColor: colors.black,
    borderWidth: 2,
  },
  characterCardPressed: {
    opacity: 0.85,
  },
  characterImage: {
    width: 84,
    height: 84,
    borderRadius: radius.lg,
  },
  characterFallback: {
    fontSize: 40,
  },
  characterLabel: {
    ...typography.bodyStrong,
    color: colors.text,
    textTransform: 'capitalize',
  },
  footerActions: {
    gap: spacing.md,
  },
  message: {
    ...typography.caption,
    textAlign: 'center',
  },
  messageSuccess: {
    color: colors.success,
  },
  messageError: {
    color: colors.danger,
  },
});
