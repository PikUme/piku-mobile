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

export function parseEmailVerificationDateTime(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = LOCAL_DATE_TIME_PATTERN.exec(value);
  if (match) {
    const [, year, month, day, hour, minute, second, fraction] = match;
    const yearNumber = Number(year);
    const monthNumber = Number(month);
    const dayNumber = Number(day);
    const hourNumber = Number(hour);
    const minuteNumber = Number(minute);
    const secondNumber = Number(second);
    if (
      !hasValidCalendarTime(
        yearNumber,
        monthNumber,
        dayNumber,
        hourNumber,
        minuteNumber,
        secondNumber,
      )
    ) {
      return null;
    }
    const date = new Date(
      Date.UTC(
        yearNumber,
        monthNumber - 1,
        dayNumber,
        hourNumber - 9,
        minuteNumber,
        secondNumber,
        Number((fraction ?? '').slice(0, 3).padEnd(3, '0')),
      ),
    );
    return date.getTime();
  }

  const explicit = EXPLICIT_DATE_TIME_PATTERN.exec(value);
  if (!explicit) return null;
  const [, year, month, day, hour, minute, second, fraction, zone] = explicit;
  if (
    !hasValidCalendarTime(
      Number(year),
      Number(month),
      Number(day),
      Number(hour),
      Number(minute),
      Number(second),
    )
  ) return null;
  const milliseconds = Number((fraction ?? '').slice(0, 3).padEnd(3, '0'));
  const normalizedZone =
    zone.toUpperCase() === 'Z'
      ? 'Z'
      : zone.includes(':')
        ? zone
        : `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const parsed = Date.parse(
    `${year}-${month}-${day}T${hour}:${minute}:${second}.${String(milliseconds).padStart(3, '0')}${normalizedZone}`,
  );
  return Number.isFinite(parsed) ? parsed : null;
}

export function requireFutureEmailVerificationDeadline(
  value: unknown,
  now = Date.now(),
) {
  const deadline = parseEmailVerificationDateTime(value);
  if (deadline === null || deadline <= now) {
    throw new EmailVerificationProtocolError('이메일 인증 토큰 만료 시각이 올바르지 않습니다.');
  }
  return deadline;
}

export interface SignupEmailVerificationProof {
  message: string;
  emailVerificationToken: string;
  expiresAt: number;
}

export function parseSignupEmailVerificationProof(
  response: unknown,
  now = Date.now(),
): SignupEmailVerificationProof {
  if (!response || typeof response !== 'object') {
    throw new EmailVerificationProtocolError();
  }
  const value = response as Record<string, unknown>;
  if (
    typeof value.message !== 'string' ||
    typeof value.emailVerificationToken !== 'string' ||
    !value.emailVerificationToken.trim()
  ) {
    throw new EmailVerificationProtocolError();
  }
  return {
    message: value.message,
    emailVerificationToken: value.emailVerificationToken.trim(),
    expiresAt: requireFutureEmailVerificationDeadline(value.expiresAt, now),
  };
}
