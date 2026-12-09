import { normalizeApiError } from '@/lib/api/errors';

describe('normalizeApiError', () => {
  it('prefers problem detail fields and preserves metadata', () => {
    const error = normalizeApiError({
      isAxiosError: true,
      message: 'Request failed',
      code: 'ERR_BAD_REQUEST',
      response: {
        status: 400,
        data: {
          type: 'https://api.pikume.com/problems/validation/invalid-request',
          title: 'Bad Request',
          status: 400,
          detail: '요청 값이 올바르지 않습니다.',
          instance: '/api/diary',
          fieldErrors: {
            content: '일기 내용은 비어 있을 수 없습니다.',
          },
        },
      },
    });

    expect(error).toMatchObject({
      message: '요청 값이 올바르지 않습니다.',
      status: 400,
      code: 'ERR_BAD_REQUEST',
      type: 'https://api.pikume.com/problems/validation/invalid-request',
      instance: '/api/diary',
      fieldErrors: {
        content: '일기 내용은 비어 있을 수 없습니다.',
      },
    });
  });

  it('normalizes axios-shaped errors with status and message', () => {
    const error = normalizeApiError({
      isAxiosError: true,
      message: 'Request failed',
      code: 'ERR_BAD_REQUEST',
      response: {
        status: 400,
        data: {
          message: '잘못된 요청입니다.',
        },
      },
    });

    expect(error).toMatchObject({
      message: '잘못된 요청입니다.',
      status: 400,
      code: 'ERR_BAD_REQUEST',
    });
  });

  it('preserves server resend time and parses Retry-After seconds', () => {
    const error = normalizeApiError({
      isAxiosError: true,
      message: 'Request failed',
      response: {
        status: 429,
        data: {
          status: 429,
          code: 'RATE_LIMITED',
          resendAvailableAt: '2026-10-05T00:01:00',
        },
        headers: { 'retry-after': '1.2' },
      },
    });

    expect(error).toMatchObject({
      status: 429,
      serverCode: 'RATE_LIMITED',
      resendAvailableAt: '2026-10-05T00:01:00',
      retryAfterSeconds: 2,
    });
  });

  it('falls back to status and message from the common response body', () => {
    const error = normalizeApiError({
      isAxiosError: true,
      message: 'Request failed',
      code: 'ERR_BAD_REQUEST',
      response: {
        data: {
          status: 401,
          detail: '이메일 또는 비밀번호를 확인해 주세요.',
        },
      },
    });

    expect(error).toMatchObject({
      message: '이메일 또는 비밀번호를 확인해 주세요.',
      status: 401,
      code: 'ERR_BAD_REQUEST',
    });
  });

  it('uses the backend ProblemDetail detail for login failures', () => {
    const error = normalizeApiError({
      isAxiosError: true,
      message: 'Request failed with status code 401',
      code: 'ERR_BAD_REQUEST',
      response: {
        status: 401,
        data: {
          type: 'https://api.pikume.com/problems/security/invalid-credentials',
          title: 'Unauthorized',
          status: 401,
          detail: '이메일 또는 비밀번호가 올바르지 않습니다.',
        },
      },
    });

    expect(error).toMatchObject({
      message: '이메일 또는 비밀번호가 올바르지 않습니다.',
      status: 401,
      code: 'ERR_BAD_REQUEST',
    });
    expect(error.details).toMatchObject({
      detail: '이메일 또는 비밀번호가 올바르지 않습니다.',
    });
  });

  it.each(['   ', 123, null])(
    'falls back to the legacy message when ProblemDetail detail is not usable (%p)',
    (detail) => {
      const error = normalizeApiError({
        isAxiosError: true,
        message: 'Request failed with status code 401',
        response: {
          status: 401,
          data: {
            detail,
            message: '이메일 또는 비밀번호를 확인해 주세요.',
          },
        },
      });

      expect(error.message).toBe('이메일 또는 비밀번호를 확인해 주세요.');
    },
  );

  it('returns a generic error for unknown values', () => {
    const error = normalizeApiError('boom');

    expect(error.message).toBe('알 수 없는 오류가 발생했습니다.');
  });
});
