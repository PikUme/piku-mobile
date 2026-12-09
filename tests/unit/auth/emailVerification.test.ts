import { parseEmailVerificationDateTime } from '@/lib/auth/emailVerification';

describe('email verification deadline parsing', () => {
  it('parses timezone-free backend times as Korea local time across UTC date rollover', () => {
    expect(parseEmailVerificationDateTime('2099-01-02T08:59:59')).toBe(
      Date.UTC(2099, 0, 1, 23, 59, 59),
    );
  });

  it('rejects impossible local calendar dates', () => {
    expect(parseEmailVerificationDateTime('2099-02-29T08:00:00')).toBeNull();
    expect(parseEmailVerificationDateTime('2099-01-02T24:00:00')).toBeNull();
  });
});
