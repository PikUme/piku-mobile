import {
  EmailVerificationProtocolError,
  parseEmailVerificationDateTime,
  parseRetryAfterSeconds,
  parseSendSignUpVerificationResponse,
  parseVerifySignUpEmailResponse,
  requireFutureEmailVerificationDeadline,
} from '@/lib/auth/emailVerification';

describe('email verification contracts', () => {
  const now = Date.parse('2026-10-05T00:00:00+09:00');

  it('interprets timezone-free LocalDateTime as KST', () => {
    expect(parseEmailVerificationDateTime('2026-10-05T12:34:56')).toBe(
      Date.parse('2026-10-05T12:34:56+09:00'),
    );
  });

  it('accepts fractional seconds through microsecond precision', () => {
    expect(parseEmailVerificationDateTime('2026-10-05T12:34:56.123456')).toBe(
      Date.parse('2026-10-05T12:34:56.123+09:00'),
    );
  });

  it.each([
    ['2026-10-05T12:34:56.987654+09:00', '2026-10-05T12:34:56.987+09:00'],
    ['2026-10-05T03:34:56.987Z', '2026-10-05T03:34:56.987Z'],
    ['2026-10-05T12:34:56+0900', '2026-10-05T12:34:56+09:00'],
  ])('accepts explicit offsets: %s', (value, expected) => {
    expect(parseEmailVerificationDateTime(value)).toBe(Date.parse(expected));
  });

  it.each([
    'not-a-date',
    '2026-02-30T12:00:00',
    '2026-10-05T25:00:00',
    '2026-10-05T12:00:00+25:00',
    '',
  ])('rejects malformed dates: %s', (value) => {
    expect(parseEmailVerificationDateTime(value)).toBeNull();
  });

  it('accepts a legacy message-only send response and a future send expiry', () => {
    expect(parseSendSignUpVerificationResponse({ message: 'sent' }, now)).toEqual({
      message: 'sent',
    });
    expect(
      parseSendSignUpVerificationResponse(
        { message: 'sent', expiresAt: '2026-10-05T00:05:00' },
        now,
      ),
    ).toEqual({ message: 'sent', expiresAt: Date.parse('2026-10-05T00:05:00+09:00') });
    expect(
      parseSendSignUpVerificationResponse(
        {
          message: 'sent',
          expiresAt: '2026-10-05T00:05:00',
          resendAvailableAt: '2026-10-05T00:01:00',
        },
        now,
      ),
    ).toEqual({
      message: 'sent',
      expiresAt: Date.parse('2026-10-05T00:05:00+09:00'),
      resendAvailableAt: Date.parse('2026-10-05T00:01:00+09:00'),
    });
  });

  it('accepts legacy verification and validates the token contract', () => {
    expect(parseVerifySignUpEmailResponse({ message: 'verified' }, now)).toEqual({
      message: 'verified',
    });
    expect(
      parseVerifySignUpEmailResponse(
        {
          message: 'verified',
          emailVerificationToken: 'secret-token',
          expiresAt: '2026-10-05T00:10:00',
        },
        now,
      ),
    ).toEqual({
      message: 'verified',
      emailVerificationToken: 'secret-token',
      expiresAt: Date.parse('2026-10-05T00:10:00+09:00'),
    });
  });

  it.each([
    { message: 'verified', emailVerificationToken: 'token' },
    { message: 'verified', emailVerificationToken: ' ' , expiresAt: '2026-10-05T00:10:00' },
    { message: 'verified', emailVerificationToken: 'token', expiresAt: 'broken' },
    { message: 'verified', emailVerificationToken: 'token', expiresAt: '2026-10-04T23:59:59' },
    { message: 'sent', expiresAt: 'not-a-date' },
    { message: 'sent', expiresAt: '2026-10-04T23:59:59' },
  ])('rejects partial, malformed, or expired new responses', (response) => {
    expect(() => {
      if ('emailVerificationToken' in response) {
        parseVerifySignUpEmailResponse(response, now);
      } else {
        parseSendSignUpVerificationResponse(response, now);
      }
    }).toThrow(EmailVerificationProtocolError);
  });

  it('requires a future deadline', () => {
    expect(() => requireFutureEmailVerificationDeadline('2026-10-04T23:59:59', now)).toThrow(
      EmailVerificationProtocolError,
    );
  });

  it('parses only positive Retry-After seconds and rounds partial seconds upward', () => {
    expect(parseRetryAfterSeconds('1.2')).toBe(2);
    expect(parseRetryAfterSeconds('0')).toBeNull();
    expect(parseRetryAfterSeconds('Wed, 21 Oct 2030 07:28:00 GMT')).toBeNull();
  });
});
