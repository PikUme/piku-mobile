import { isAxiosError } from 'axios';

export type ApiFieldErrors = Record<string, string>;

export interface ApiError extends Error {
  status?: number;
  code?: string;
  serverCode?: string;
  type?: string;
  instance?: string;
  fieldErrors?: ApiFieldErrors;
  details?: unknown;
  resendAvailableAt?: unknown;
  retryAfterSeconds?: number;
  authRetryBlocked?: boolean;
}

const getResponseData = (data: unknown) => {
  if (typeof data === 'object' && data) {
    return data as Record<string, unknown>;
  }

  return null;
};

const getFieldErrors = (
  data: Record<string, unknown> | null,
): ApiFieldErrors | undefined => {
  if (!data || typeof data.fieldErrors !== 'object' || !data.fieldErrors) {
    return undefined;
  }

  const entries = Object.entries(data.fieldErrors).filter(
    (entry): entry is [string, string] =>
      typeof entry[0] === 'string' && typeof entry[1] === 'string',
  );

  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
};

const getProblemMessage = (
  data: Record<string, unknown> | null,
  fallback?: string,
) =>
  (typeof data?.detail === 'string' && data.detail.trim() ? data.detail : undefined) ??
  (typeof data?.message === 'string' ? data.message : undefined) ??
  fallback ??
  '요청 처리 중 오류가 발생했습니다.';

const readHeader = (headers: unknown, name: string) => {
  if (!headers || typeof headers !== 'object') return undefined;
  const candidate = headers as {
    get?: (key: string) => unknown;
    [key: string]: unknown;
  };
  const viaGetter = candidate.get?.(name);
  if (viaGetter !== undefined && viaGetter !== null) return String(viaGetter);
  const key = Object.keys(candidate).find((item) => item.toLowerCase() === name.toLowerCase());
  return key ? String(candidate[key]) : undefined;
};

const parseRetryAfterSeconds = (value?: string) => {
  if (!value || !/^\d+(?:\.\d+)?$/.test(value.trim())) return undefined;
  const seconds = Math.ceil(Number(value.trim()));
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : undefined;
};

export function normalizeApiError(error: unknown): ApiError {
  if (isAxiosError(error)) {
    const responseData = getResponseData(error.response?.data);
    const message = getProblemMessage(responseData, error.message);
    const responseStatus =
      error.response?.status ??
      (typeof responseData?.status === 'number'
        ? responseData.status
        : undefined);

    const apiError = new Error(message) as ApiError;
    apiError.status = responseStatus;
    apiError.code = error.code;
    apiError.serverCode =
      typeof responseData?.code === 'string' ? responseData.code : undefined;
    apiError.type =
      typeof responseData?.type === 'string' ? responseData.type : undefined;
    apiError.instance =
      typeof responseData?.instance === 'string'
        ? responseData.instance
        : undefined;
    apiError.fieldErrors = getFieldErrors(responseData);
    apiError.details = error.response?.data;
    apiError.resendAvailableAt = responseData?.resendAvailableAt;
    apiError.retryAfterSeconds = parseRetryAfterSeconds(
      readHeader(error.response?.headers, 'Retry-After'),
    );
    return apiError;
  }

  if (error instanceof Error) {
    return error as ApiError;
  }

  return new Error('알 수 없는 오류가 발생했습니다.') as ApiError;
}
