export class EmailVerificationProtocolError extends Error {
  constructor(message = '이메일 인증 응답을 확인할 수 없습니다.') {
    super(message);
    this.name = 'EmailVerificationProtocolError';
  }
}

const LOCAL_DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/;
const EXPLICIT_DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})$/i;

function toMilliseconds(fraction?: string) {
  return Number((fraction ?? '').slice(0, 3).padEnd(3, '0'));
}

function hasValidCalendarTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
) {
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day &&
    hour <= 23 &&
    minute <= 59 &&
    second <= 59
  );
}

/** Parses the backend's timezone-free LocalDateTime as Korea Standard Time. */
export function parseEmailVerificationDateTime(value: unknown): number | null {
  if (typeof value !== 'string') return null;

  const localMatch = LOCAL_DATE_TIME_PATTERN.exec(value);
  if (localMatch) {
    const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction] =
      localMatch;
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    const hour = Number(hourText);
    const minute = Number(minuteText);
    const second = Number(secondText);
    if (!hasValidCalendarTime(year, month, day, hour, minute, second)) return null;
    return Date.UTC(year, month - 1, day, hour - 9, minute, second, toMilliseconds(fraction));
  }

  const explicitMatch = EXPLICIT_DATE_TIME_PATTERN.exec(value);
  if (!explicitMatch) return null;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction, zone] =
    explicitMatch;
  if (
    !hasValidCalendarTime(
      Number(yearText),
      Number(monthText),
      Number(dayText),
      Number(hourText),
      Number(minuteText),
      Number(secondText),
    )
  ) return null;

  const milliseconds = toMilliseconds(fraction);
  const normalizedZone =
    zone.toUpperCase() === 'Z'
      ? 'Z'
      : zone.includes(':')
        ? zone
        : `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const canonical = `${yearText}-${monthText}-${dayText}T${hourText}:${minuteText}:${secondText}.${String(milliseconds).padStart(3, '0')}${normalizedZone}`;
  const parsed = Date.parse(canonical);
  return Number.isFinite(parsed) ? parsed : null;
}

export function requireFutureEmailVerificationDeadline(
  value: unknown,
  now = Date.now(),
) {
  const deadline = parseEmailVerificationDateTime(value);
  if (deadline === null || deadline <= now) {
    throw new EmailVerificationProtocolError('이메일 인증 응답의 만료 시각이 올바르지 않습니다.');
  }
  return deadline;
}

export function parseOptionalResendDeadline(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  return parseEmailVerificationDateTime(value);
}

export function parseRetryAfterSeconds(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) return null;
  const seconds = Math.ceil(Number(text));
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
}

function getObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function hasOwn(value: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function requireMessage(value: Record<string, unknown>) {
  if (typeof value.message !== 'string' || !value.message.trim()) {
    throw new EmailVerificationProtocolError();
  }
  return value.message;
}

export type SendSignUpVerificationResponse = {
  message: string;
  expiresAt?: number;
  resendAvailableAt?: number;
};

export function parseSendSignUpVerificationResponse(
  response: unknown,
  now = Date.now(),
): SendSignUpVerificationResponse {
  const value = getObject(response);
  if (!value) throw new EmailVerificationProtocolError();
  const message = requireMessage(value);
  if (!hasOwn(value, 'expiresAt')) {
    if (hasOwn(value, 'resendAvailableAt')) {
      throw new EmailVerificationProtocolError();
    }
    return { message };
  }
  const resendAvailableAt = hasOwn(value, 'resendAvailableAt')
    ? parseOptionalResendDeadline(value.resendAvailableAt)
    : null;
  if (hasOwn(value, 'resendAvailableAt') && resendAvailableAt === null) {
    throw new EmailVerificationProtocolError('이메일 재발송 가능 시각이 올바르지 않습니다.');
  }
  return {
    message,
    expiresAt: requireFutureEmailVerificationDeadline(value.expiresAt, now),
    ...(resendAvailableAt !== null ? { resendAvailableAt } : {}),
  };
}

export type VerifySignUpEmailResponse =
  | { message: string; emailVerificationToken?: never; expiresAt?: never }
  | { message: string; emailVerificationToken: string; expiresAt: number };

export function parseVerifySignUpEmailResponse(
  response: unknown,
  now = Date.now(),
): VerifySignUpEmailResponse {
  const value = getObject(response);
  if (!value) throw new EmailVerificationProtocolError();
  const message = requireMessage(value);
  const hasToken = hasOwn(value, 'emailVerificationToken');
  const hasExpiry = hasOwn(value, 'expiresAt');
  if (!hasToken && !hasExpiry) return { message };

  if (
    typeof value.emailVerificationToken !== 'string' ||
    !value.emailVerificationToken.trim() ||
    !hasExpiry
  ) throw new EmailVerificationProtocolError();

  return {
    message,
    emailVerificationToken: value.emailVerificationToken.trim(),
    expiresAt: requireFutureEmailVerificationDeadline(value.expiresAt, now),
  };
}
