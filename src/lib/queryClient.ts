import { QueryClient } from '@tanstack/react-query';

import type { ApiError } from '@/lib/api/errors';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) =>
        failureCount < 1 && !(error as ApiError | undefined)?.authRetryBlocked,
      staleTime: 30_000,
    },
    mutations: {
      retry: 0,
    },
  },
});
