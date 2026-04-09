import { isAxiosError } from 'axios';

export type ApiFieldErrors = Record<string, string>;

export interface ApiError extends Error {
  status?: number;
  code?: string;
  type?: string;
  instance?: string;
  fieldErrors?: ApiFieldErrors;
  details?: unknown;
}

const getResponseData = (data: unknown) => {
  if (typeof data === 'object' && data) {
    return data as Record<string, unknown>;
  }

  return null;
};

const getFieldErrors = (data: Record<string, unknown> | null): ApiFieldErrors | undefined => {
  if (!data || typeof data.fieldErrors !== 'object' || !data.fieldErrors) {
    return undefined;
  }

  const entries = Object.entries(data.fieldErrors).filter(
    (entry): entry is [string, string] => typeof entry[0] === 'string' && typeof entry[1] === 'string',
  );

  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
};

const getProblemMessage = (data: Record<string, unknown> | null, fallback?: string) =>
  (typeof data?.detail === 'string' ? data.detail : undefined) ??
  (typeof data?.message === 'string' ? data.message : undefined) ??
  fallback ??
  '요청 처리 중 오류가 발생했습니다.';

export function normalizeApiError(error: unknown): ApiError {
  if (isAxiosError(error)) {
    const responseData = getResponseData(error.response?.data);
    const message = getProblemMessage(responseData, error.message);
    const responseStatus =
      error.response?.status ??
      (typeof responseData?.status === 'number' ? responseData.status : undefined);

    const apiError = new Error(message) as ApiError;
    apiError.status = responseStatus;
    apiError.code = error.code;
    apiError.type = typeof responseData?.type === 'string' ? responseData.type : undefined;
    apiError.instance =
      typeof responseData?.instance === 'string' ? responseData.instance : undefined;
    apiError.fieldErrors = getFieldErrors(responseData);
    apiError.details = error.response?.data;
    return apiError;
  }

  if (error instanceof Error) {
    return error as ApiError;
  }

  return new Error('알 수 없는 오류가 발생했습니다.') as ApiError;
}
