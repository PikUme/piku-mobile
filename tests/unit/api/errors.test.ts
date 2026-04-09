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

  it('returns a generic error for unknown values', () => {
    const error = normalizeApiError('boom');

    expect(error.message).toBe('알 수 없는 오류가 발생했습니다.');
  });
});
