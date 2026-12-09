import React from 'react';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { QueryClient } from '@tanstack/react-query';
import { Image, StyleSheet } from 'react-native';
import { http, HttpResponse } from 'msw';

import { FeedScreen } from '@/features/feed/screens/FeedScreen';
import { buildLocalRootCommentPageMock } from '@/lib/api/comments';
import { useAuthStore } from '@/store/authStore';
import { FriendshipStatus } from '@/types/friend';
import { server } from '../../mocks/server';
import { routerMock } from '../../mocks/expo-router';
import { renderWithProviders } from '../../test-utils/renderWithProviders';

const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8080/api';

const buildFeedItem = (
  diaryId: number,
  overrides: Partial<{
    content: string;
    nickname: string;
    userId: string;
    commentCount: number;
    likeCount: number;
    isLiked: boolean;
    friendStatus: FriendshipStatus;
    imgUrls: string[];
  }> = {},
) => ({
  diaryId,
  status: 'PUBLIC' as const,
  content: overrides.content ?? `피드 카드 ${diaryId} 본문입니다.`,
  imgUrls:
    overrides.imgUrls ??
    [`https://picsum.photos/seed/feed-test-${diaryId}/640/640`],
  date: '2026-03-08',
  nickname: overrides.nickname ?? `user-${diaryId}`,
  avatar: '',
  userId: overrides.userId ?? `user-${diaryId}`,
  createdAt: '2026-03-08T01:00:00.000Z',
  commentCount: overrides.commentCount ?? 2,
  likeCount: overrides.likeCount ?? 0,
  isLiked: overrides.isLiked ?? false,
  friendStatus: overrides.friendStatus ?? FriendshipStatus.NONE,
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });

  return { promise, resolve };
}

describe('FeedScreen', () => {
  beforeEach(() => {
    routerMock.push.mockClear();
    routerMock.replace.mockClear();
    useAuthStore.setState({
      ...useAuthStore.getState(),
      isHydrated: true,
      isLoggedIn: true,
      user: {
        id: 'user-1',
        email: 'test@gmail.com',
        nickname: 'test',
        avatar: '',
      },
    });
  });

  it('renders feed cards and opens story detail on card press', async () => {
    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-301')).toBeTruthy());

    expect(screen.getByTestId('feed-floating-header').props.accessibilityState.expanded).toBe(
      true,
    );
    expect(screen.getByTestId('shell-brand-title')).toBeTruthy();
    expect(screen.queryByTestId('shell-user-name')).toBeNull();
    expect(screen.getAllByText('피쿠').length).toBeGreaterThan(0);
    expect(screen.getByTestId('feed-sort-latest').props.accessibilityState.selected).toBe(
      true,
    );
    expect(screen.getByTestId('feed-sort-recommended').props.accessibilityState.selected).toBe(
      false,
    );
    fireEvent.press(screen.getByTestId('feed-card-open-301'));

    expect(routerMock.push).toHaveBeenCalledWith({
      pathname: '/diary/story',
      params: { id: '301', source: 'feed' },
    });
    expect(screen.getByTestId('feed-like-button-301')).toBeTruthy();
    expect(screen.getByTestId('feed-like-count-301')).toHaveTextContent('0');
    expect(screen.getByTestId('feed-like-button-301').props.accessibilityLabel).toBe(
      '좋아요 0개',
    );
    expect(screen.getByTestId('feed-comment-button-301').props.accessibilityLabel).toBe(
      '댓글 4개',
    );
    expect(screen.queryByText('좋아요 0')).toBeNull();
    expect(screen.queryByText('댓글 4')).toBeNull();
    expect(screen.getByTestId('feed-card-footer-301').props.style).toEqual(
      expect.objectContaining({ flexDirection: 'row', alignItems: 'center' }),
    );
  });

  it('switches sort from a fresh first page and keeps it for pagination and refresh', async () => {
    const requests: { sort: string | null; cursor: string | null }[] = [];
    server.use(
      http.get(`${API_BASE_URL}/diary`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        const sort = params.get('sort') ?? 'recommended';
        const cursor = params.get('cursor');
        requests.push({ sort: params.get('sort'), cursor });

        if (sort === 'recommended') {
          return HttpResponse.json({
            items: [buildFeedItem(cursor ? 304 : 303)],
            nextCursor: cursor ? null : 'recommended-cursor',
            hasNext: !cursor,
          });
        }

        return HttpResponse.json({
          items: [buildFeedItem(cursor ? 302 : 301)],
          nextCursor: cursor ? null : 'latest-cursor',
          hasNext: !cursor,
        });
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: Infinity, staleTime: 30_000 },
      },
    });
    const screen = renderWithProviders(<FeedScreen />, { queryClient });

    await waitFor(() => expect(screen.getByTestId('feed-card-301')).toBeTruthy());
    expect(requests).toEqual([{ sort: 'latest', cursor: null }]);

    fireEvent.press(screen.getByTestId('feed-sort-latest'));
    expect(requests).toHaveLength(1);

    await act(async () => {
      screen.getByTestId('feed-list').props.onEndReached();
    });
    await waitFor(() => expect(screen.getByTestId('feed-card-302')).toBeTruthy());
    expect(requests[1]).toEqual({ sort: 'latest', cursor: 'latest-cursor' });
    fireEvent.press(screen.getByTestId('feed-sort-latest'));
    expect(requests).toHaveLength(2);

    fireEvent.press(screen.getByTestId('feed-sort-recommended'));
    await waitFor(() => expect(screen.getByTestId('feed-card-303')).toBeTruthy());
    expect(screen.queryByTestId('feed-card-301')).toBeNull();
    expect(screen.getByTestId('feed-sort-recommended').props.accessibilityState.selected).toBe(
      true,
    );

    await act(async () => {
      screen.getByTestId('feed-list').props.onEndReached();
    });
    await waitFor(() => expect(screen.getByTestId('feed-card-304')).toBeTruthy());
    expect(requests[3]).toEqual({ sort: null, cursor: 'recommended-cursor' });

    fireEvent.press(screen.getByTestId('feed-sort-latest'));
    await waitFor(() => expect(screen.getByTestId('feed-card-301')).toBeTruthy());
    expect(screen.queryByTestId('feed-card-302')).toBeNull();
    expect(requests[4]).toEqual({ sort: 'latest', cursor: null });

    await act(async () => {
      screen.getByTestId('feed-list').props.onRefresh();
    });
    await waitFor(() => expect(requests).toHaveLength(6));
    expect(requests[5]).toEqual({ sort: 'latest', cursor: null });
  });

  it('does not request another page while refreshing the current sort', async () => {
    const refreshFirstPage = createDeferred<Response>();
    const requests: { sort: string | null; cursor: string | null }[] = [];
    let firstPageRequestCount = 0;

    server.use(
      http.get(`${API_BASE_URL}/diary`, ({ request }) => {
        const params = new URL(request.url).searchParams;
        const sort = params.get('sort');
        const cursor = params.get('cursor');
        requests.push({ sort, cursor });

        if (cursor === 'initial-cursor') {
          return HttpResponse.json({
            items: [buildFeedItem(812)],
            nextCursor: 'old-next-cursor',
            hasNext: true,
          });
        }
        if (cursor === 'old-next-cursor') {
          return HttpResponse.json({
            items: [buildFeedItem(815)],
            nextCursor: null,
            hasNext: false,
          });
        }
        if (cursor === 'refreshed-cursor') {
          return HttpResponse.json({
            items: [buildFeedItem(814)],
            nextCursor: null,
            hasNext: false,
          });
        }

        firstPageRequestCount += 1;
        if (firstPageRequestCount === 1) {
          return HttpResponse.json({
            items: [buildFeedItem(811)],
            nextCursor: 'initial-cursor',
            hasNext: true,
          });
        }

        return refreshFirstPage.promise;
      }),
    );

    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-811')).toBeTruthy());
    await act(async () => {
      screen.getByTestId('feed-list').props.onEndReached();
    });
    await waitFor(() => expect(screen.getByTestId('feed-card-812')).toBeTruthy());

    await act(async () => {
      screen.getByTestId('feed-list').props.onRefresh();
    });
    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests[2]).toEqual({ sort: 'latest', cursor: null });

    await act(async () => {
      screen.getByTestId('feed-list').props.onEndReached();
    });
    expect(requests).toHaveLength(3);

    await act(async () => {
      refreshFirstPage.resolve(
        HttpResponse.json({
          items: [buildFeedItem(813)],
          nextCursor: 'refreshed-cursor',
          hasNext: true,
        }),
      );
      await refreshFirstPage.promise;
    });

    await waitFor(() => expect(screen.getByTestId('feed-card-814')).toBeTruthy());
    expect(requests[3]).toEqual({ sort: 'latest', cursor: 'refreshed-cursor' });
    expect(screen.queryByTestId('feed-card-812')).toBeNull();
  });

  it('ignores late responses from previous sort selections', async () => {
    const latestFirst = createDeferred<Response>();
    const recommended = createDeferred<Response>();
    const latestSecond = createDeferred<Response>();
    let latestRequestCount = 0;
    let recommendedRequestCount = 0;

    server.use(
      http.get(`${API_BASE_URL}/diary`, async ({ request }) => {
        const sort = new URL(request.url).searchParams.get('sort') ?? 'recommended';
        if (sort === 'recommended') {
          recommendedRequestCount += 1;
          return recommended.promise;
        }

        latestRequestCount += 1;
        return latestRequestCount === 1
          ? latestFirst.promise
          : latestSecond.promise;
      }),
    );

    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(latestRequestCount).toBe(1));
    fireEvent.press(screen.getByTestId('feed-sort-recommended'));
    await waitFor(() => expect(recommendedRequestCount).toBe(1));
    fireEvent.press(screen.getByTestId('feed-sort-latest'));
    await waitFor(() => expect(latestRequestCount).toBe(2));

    await act(async () => {
      latestFirst.resolve(
        HttpResponse.json({
          items: [buildFeedItem(801)],
          nextCursor: null,
          hasNext: false,
        }),
      );
      await latestFirst.promise;
    });
    expect(screen.queryByTestId('feed-card-801')).toBeNull();

    await act(async () => {
      recommended.resolve(
        HttpResponse.json({
          items: [buildFeedItem(802)],
          nextCursor: null,
          hasNext: false,
        }),
      );
      await recommended.promise;
    });
    expect(screen.queryByTestId('feed-card-802')).toBeNull();

    await act(async () => {
      latestSecond.resolve(
        HttpResponse.json({
          items: [buildFeedItem(803)],
          nextCursor: null,
          hasNext: false,
        }),
      );
      await latestSecond.promise;
    });

    await waitFor(() => expect(screen.getByTestId('feed-card-803')).toBeTruthy());
    expect(screen.queryByTestId('feed-card-801')).toBeNull();
    expect(screen.queryByTestId('feed-card-802')).toBeNull();
  });

  it('renders a masked anonymous author as a person icon without an initial', async () => {
    server.use(
      http.get(`${API_BASE_URL}/diary`, () =>
        HttpResponse.json({
          items: [
            {
              ...buildFeedItem(777),
              status: 'ANONYMOUS',
              nickname: '익명',
              avatar: null,
              userId: null,
              friendStatus: 'ANONYMOUS',
            },
          ],
          nextCursor: null,
          hasNext: false,
        }),
      ),
    );

    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-777')).toBeTruthy());

    expect(screen.queryByText('익')).toBeNull();
    expect(screen.getByRole('image', { name: '익명 프로필 아이콘' })).toHaveStyle({
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: '#e5e7eb',
    });
  });

  it('preserves initials for a normal author whose nickname is also 익명', async () => {
    server.use(
      http.get(`${API_BASE_URL}/diary`, () =>
        HttpResponse.json({
          items: [{ ...buildFeedItem(777, { nickname: '익명' }), avatar: null }],
          nextCursor: null,
          hasNext: false,
        }),
      ),
    );

    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-777')).toBeTruthy());

    expect(screen.getByText('익')).toBeTruthy();
    expect(screen.queryByRole('image', { name: '익명 프로필 아이콘' })).toBeNull();
  });

  it('preserves a normal author profile image', async () => {
    server.use(
      http.get(`${API_BASE_URL}/diary`, () =>
        HttpResponse.json({
          items: [
            {
              ...buildFeedItem(777),
              avatar: 'https://example.com/author-avatar.webp',
            },
          ],
          nextCursor: null,
          hasNext: false,
        }),
      ),
    );

    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-777')).toBeTruthy());

    const avatar = screen.UNSAFE_getAllByType(Image).find(
      (image) => image.props.source?.uri === 'https://example.com/author-avatar.webp',
    );
    expect(avatar).toBeDefined();
    expect(StyleSheet.flatten(avatar?.props.style)).toEqual(
      expect.objectContaining({ width: 40, height: 40, borderRadius: 20 }),
    );
    expect(screen.queryByRole('image', { name: '익명 프로필 아이콘' })).toBeNull();
  });

  it('optimistically toggles likes and applies the server response', async () => {
    server.use(
      http.post(`${API_BASE_URL}/likes/diary/:diaryId`, ({ params }) =>
        HttpResponse.json({
          diaryId: Number(params.diaryId),
          likeCount: 3,
          liked: true,
        }),
      ),
    );

    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-301')).toBeTruthy());
    fireEvent.press(screen.getByTestId('feed-like-button-301'));

    expect(screen.getByTestId('feed-like-count-301')).toHaveTextContent('1');
    expect(screen.getByTestId('feed-like-button-301').props.accessibilityState.selected).toBe(
      true,
    );

    await waitFor(() =>
      expect(screen.getByTestId('feed-like-count-301')).toHaveTextContent('3'),
    );
  });

  it('rolls likes back when the request fails', async () => {
    server.use(
      http.post(`${API_BASE_URL}/likes/diary/:diaryId`, () =>
        HttpResponse.json(
          { status: 500, message: '좋아요 처리 중 오류가 발생했습니다.' },
          { status: 500 },
        ),
      ),
    );

    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-301')).toBeTruthy());
    fireEvent.press(screen.getByTestId('feed-like-button-301'));

    expect(screen.getByTestId('feed-like-count-301')).toHaveTextContent('1');

    await waitFor(() =>
      expect(screen.getByTestId('feed-like-count-301')).toHaveTextContent('0'),
    );
    expect(screen.getByTestId('feed-like-button-301').props.accessibilityState.selected).toBe(
      false,
    );
  });

  it('sends unlike requests for already-liked posts', async () => {
    server.use(
      http.get(`${API_BASE_URL}/diary`, () =>
        HttpResponse.json({
          items: [buildFeedItem(777, { likeCount: 4, isLiked: true })],
          nextCursor: null,
          hasNext: false,
        }),
      ),
      http.delete(`${API_BASE_URL}/likes/diary/:diaryId`, ({ params }) =>
        HttpResponse.json({
          diaryId: Number(params.diaryId),
          likeCount: 3,
          liked: false,
        }),
      ),
    );

    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-777')).toBeTruthy());
    fireEvent.press(screen.getByTestId('feed-like-button-777'));

    expect(screen.getByTestId('feed-like-count-777')).toHaveTextContent('3');
    expect(screen.getByTestId('feed-like-button-777').props.accessibilityState.selected).toBe(
      false,
    );
  });

  it('ignores repeated like taps while the same request is in flight', async () => {
    let resolveRequest: () => void = () => {};
    let requestCount = 0;

    server.use(
      http.post(`${API_BASE_URL}/likes/diary/:diaryId`, async ({ params }) => {
        requestCount += 1;
        await new Promise<void>((resolve) => {
          resolveRequest = resolve;
        });

        return HttpResponse.json({
          diaryId: Number(params.diaryId),
          likeCount: 1,
          liked: true,
        });
      }),
    );

    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-301')).toBeTruthy());

    fireEvent.press(screen.getByTestId('feed-like-button-301'));
    fireEvent.press(screen.getByTestId('feed-like-button-301'));

    await waitFor(() => expect(requestCount).toBe(1));
    expect(screen.getByTestId('feed-like-count-301')).toHaveTextContent('1');

    resolveRequest();

    await waitFor(() =>
      expect(screen.getByTestId('feed-like-button-301').props.accessibilityState.selected).toBe(
        true,
      ),
    );
  });

  it('opens the comment sheet on mobile without showing the story detail action', async () => {
    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() =>
      expect(screen.getByTestId('feed-comment-button-301')).toBeTruthy(),
    );

    fireEvent.press(screen.getByTestId('feed-comment-button-301'));

    expect(screen.getByText('댓글 4개')).toBeTruthy();
    expect(screen.getByTestId('feed-comment-sheet-body')).toBeTruthy();
    expect(screen.queryByTestId('feed-comment-sheet-preview-image')).toBeNull();
    expect(screen.queryByTestId('feed-comment-sheet-detail-button')).toBeNull();
  });

  it('shows the diary body and supports preview expansion inside the feed comment sheet', async () => {
    server.use(
      http.get(`${API_BASE_URL}/diary`, () =>
        HttpResponse.json({
          items: [
            buildFeedItem(901, {
              content:
                '이 본문은 충분히 길어서 댓글 시트 상단의 더 보기 버튼이 노출되어야 합니다. 사용자가 탭하면 전체 문자열을 확인할 수 있어야 합니다. 이 문장은 두 줄을 넘겨 더 보기 노출을 유도합니다.',
            }),
          ],
          nextCursor: null,
          hasNext: false,
        }),
      ),
    );

    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-901')).toBeTruthy());
    fireEvent.press(screen.getByTestId('feed-comment-button-901'));
    fireEvent(screen.getByTestId('feed-comment-sheet-preview-body-measure'), 'textLayout', {
      nativeEvent: {
        lines: [{ text: '본문 일부' }, { text: '본문 둘째 줄' }, { text: '본문 셋째 줄' }],
      },
    });

    expect(screen.getByTestId('feed-comment-sheet-preview-body-more')).toBeTruthy();
    expect(screen.getByTestId('feed-comment-sheet-preview-body').props.numberOfLines).toBe(2);

    fireEvent.press(screen.getByTestId('feed-comment-sheet-preview-body-more'));

    expect(screen.queryByTestId('feed-comment-sheet-preview-body-more')).toBeNull();
    expect(screen.getByTestId('feed-comment-sheet-preview-body').props.numberOfLines).toBeUndefined();
  });

  it('does not refetch comments in a loop when the feed comment sheet is opened', async () => {
    let commentRequestCount = 0;

    server.use(
      http.get(`${API_BASE_URL}/comments`, ({ request }) => {
        commentRequestCount += 1;

        const url = new URL(request.url);
        const diaryId = Number(url.searchParams.get('diaryId'));
        const page = Number(url.searchParams.get('page') ?? '0');
        const size = Number(url.searchParams.get('size') ?? '10');

        return HttpResponse.json(buildLocalRootCommentPageMock(diaryId, page, size));
      }),
    );

    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() =>
      expect(screen.getByTestId('feed-comment-button-301')).toBeTruthy(),
    );

    fireEvent.press(screen.getByTestId('feed-comment-button-301'));

    await waitFor(() => expect(screen.getByText('댓글 4개')).toBeTruthy());

    await act(async () => {
      await Promise.resolve();
    });

    expect(commentRequestCount).toBe(1);
  });

  it('loads the next feed page and shows the end label', async () => {
    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-301')).toBeTruthy());

    await act(async () => {
      screen.getByTestId('feed-list').props.onEndReached();
    });

    await waitFor(() => expect(screen.getByTestId('feed-card-303')).toBeTruthy());
    expect(screen.queryByTestId('feed-end-label')).toBeNull();
  });

  it.each([
    {
      imageCount: 3,
      visibleIndexesByPosition: [
        [0, 1, 2],
        [0, 1, 2],
        [0, 1, 2],
      ],
    },
    {
      imageCount: 5,
      visibleIndexesByPosition: [
        [0, 1, 2, 3, 4],
        [0, 1, 2, 3, 4],
        [0, 1, 2, 3, 4],
        [0, 1, 2, 3, 4],
        [0, 1, 2, 3, 4],
      ],
    },
    {
      imageCount: 6,
      visibleIndexesByPosition: [
        [0, 1, 2, 3, 4],
        [0, 1, 2, 3, 4],
        [0, 1, 2, 3, 4],
        [1, 2, 3, 4, 5],
        [1, 2, 3, 4, 5],
        [1, 2, 3, 4, 5],
      ],
    },
    {
      imageCount: 10,
      visibleIndexesByPosition: [
        [0, 1, 2, 3, 4],
        [0, 1, 2, 3, 4],
        [0, 1, 2, 3, 4],
        [1, 2, 3, 4, 5],
        [2, 3, 4, 5, 6],
        [3, 4, 5, 6, 7],
        [4, 5, 6, 7, 8],
        [5, 6, 7, 8, 9],
        [5, 6, 7, 8, 9],
        [5, 6, 7, 8, 9],
      ],
    },
  ])(
    'shows a five-dot window with correct sizes and accessible position for $imageCount images',
    async ({ imageCount, visibleIndexesByPosition }) => {
      server.use(
        http.get(`${API_BASE_URL}/diary`, () =>
          HttpResponse.json({
            items: [
              buildFeedItem(777, {
                imgUrls: Array.from(
                  { length: imageCount },
                  (_, index) =>
                    `https://picsum.photos/seed/feed-test-777-${index + 1}/640/640`,
                ),
              }),
            ],
            nextCursor: null,
            hasNext: false,
          }),
        ),
      );

      const screen = renderWithProviders(<FeedScreen />);

      await waitFor(() => expect(screen.getByTestId('feed-card-777')).toBeTruthy());
      expect(screen.queryByTestId('feed-image-pagination-label-777')).toBeNull();
      expect(screen.getAllByTestId(/^feed-card-open-777(?:-\d+)?$/)).toHaveLength(imageCount);

      const swipeToIndex = (index: number) => {
        fireEvent(screen.getByTestId('feed-image-carousel-777'), 'momentumScrollEnd', {
          nativeEvent: {
            layoutMeasurement: { width: 320, height: 320 },
            contentOffset: { x: 320 * index, y: 0 },
          },
        });
      };
      const expectPosition = (activeIndex: number) => {
        const visibleIndexes = visibleIndexesByPosition[activeIndex];
        const dots = screen.getAllByTestId(/^feed-image-pagination-dot-777-/);
        expect(dots.map((dot) => dot.props.testID)).toEqual(
          visibleIndexes.map((index) => `feed-image-pagination-dot-777-${index}`),
        );
        expect(
          dots.filter((dot) =>
            dot.props.style.some((style: { width?: number }) => style.width === 18),
          ),
        ).toHaveLength(1);

        visibleIndexes.forEach((dotIndex, slot) => {
          const isActive = dotIndex === activeIndex;
          const hasImagesBefore = visibleIndexes[0] > 0;
          const hasImagesAfter = visibleIndexes[visibleIndexes.length - 1] < imageCount - 1;
          const isSmallEnd =
            !isActive &&
            ((slot === 0 && hasImagesBefore) ||
              (slot === visibleIndexes.length - 1 && hasImagesAfter));
          expect(screen.getByTestId(`feed-image-pagination-dot-777-${dotIndex}`)).toHaveStyle({
            width: isActive ? 18 : isSmallEnd ? 4 : 7,
            height: isSmallEnd ? 4 : 7,
          });
        });
        expect(screen.getByTestId('feed-image-pagination-777').props.accessibilityLabel).toBe(
          `이미지 ${activeIndex + 1} / ${imageCount}`,
        );
      };

      const positionsToCheck = [
        ...Array.from({ length: imageCount }, (_, index) => index),
        ...Array.from({ length: imageCount }, (_, index) => imageCount - index - 1),
      ];
      positionsToCheck.forEach((index) => {
        swipeToIndex(index);
        expectPosition(index);
      });
    },
  );

  it('hides image pagination for zero or one image', async () => {
    server.use(
      http.get(`${API_BASE_URL}/diary`, () =>
        HttpResponse.json({
          items: [buildFeedItem(780, { imgUrls: [] }), buildFeedItem(781)],
          nextCursor: null,
          hasNext: false,
        }),
      ),
    );

    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-781')).toBeTruthy());
    expect(screen.queryByTestId('feed-image-pagination-780')).toBeNull();
    expect(screen.queryByTestId('feed-image-pagination-781')).toBeNull();
  });

  it('hides the floating header on downward scroll and shows it again on upward scroll', async () => {
    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-301')).toBeTruthy());

    fireEvent.scroll(screen.getByTestId('feed-list'), {
      nativeEvent: {
        contentOffset: { x: 0, y: 120 },
        contentSize: { width: 390, height: 1200 },
        layoutMeasurement: { width: 390, height: 844 },
      },
    });

    await waitFor(() =>
      expect(screen.getByTestId('feed-floating-header').props.accessibilityState.expanded).toBe(
        false,
      ),
    );

    fireEvent.scroll(screen.getByTestId('feed-list'), {
      nativeEvent: {
        contentOffset: { x: 0, y: 70 },
        contentSize: { width: 390, height: 1200 },
        layoutMeasurement: { width: 390, height: 844 },
      },
    });

    await waitFor(() =>
      expect(screen.getByTestId('feed-floating-header').props.accessibilityState.expanded).toBe(
        true,
      ),
    );
  });

  it('handles friend CTA transitions', async () => {
    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() =>
      expect(screen.getByTestId('feed-friend-action-301')).toBeTruthy(),
    );

    expect(screen.getByText('친구 추가')).toBeTruthy();
    expect(screen.getByText('요청 취소')).toBeTruthy();
    fireEvent.press(screen.getByTestId('feed-friend-action-301'));

    await waitFor(() => expect(screen.getAllByText('요청 취소').length).toBeGreaterThan(1));

    fireEvent.press(screen.getByTestId('feed-friend-action-302'));
    await waitFor(() => expect(screen.getByText('친구 추가')).toBeTruthy());

    await act(async () => {
      screen.getByTestId('feed-list').props.onEndReached();
    });

    await waitFor(() => expect(screen.getByTestId('feed-friend-action-303')).toBeTruthy());
    fireEvent.press(screen.getByTestId('feed-friend-action-303'));

    expect(routerMock.push).toHaveBeenCalledWith('/friends');
  });

  it('shows guest restrictions when the comment sheet is opened', async () => {
    useAuthStore.setState({
      ...useAuthStore.getState(),
      isHydrated: true,
      isLoggedIn: false,
      user: null,
    });

    const screen = renderWithProviders(<FeedScreen />);

    expect(screen.queryByTestId('public-feed-title')).toBeNull();
    await waitFor(() =>
      expect(screen.getByTestId('feed-comment-button-301')).toBeTruthy(),
    );

    fireEvent.press(screen.getByTestId('feed-comment-button-301'));
    expect(screen.getByTestId('feed-comment-sheet-login-button')).toBeTruthy();

    fireEvent.press(screen.getByTestId('feed-comment-sheet-login-button'));

    expect(routerMock.push).toHaveBeenCalledWith('/login');
  });

  it('routes guests to login when they press like', async () => {
    useAuthStore.setState({
      ...useAuthStore.getState(),
      isHydrated: true,
      isLoggedIn: false,
      user: null,
    });

    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-301')).toBeTruthy());
    fireEvent.press(screen.getByTestId('feed-like-button-301'));

    expect(routerMock.push).toHaveBeenCalledWith('/login');
  });

  it('shows error and empty states for feed responses', async () => {
    server.use(
      http.get(`${API_BASE_URL}/diary`, () =>
        HttpResponse.json({ message: '피드를 불러오지 못했습니다.' }, { status: 500 }),
      ),
    );

    const errorScreen = renderWithProviders(<FeedScreen />);

    await waitFor(() =>
      expect(errorScreen.getAllByText('피드를 불러오지 못했습니다.').length).toBeGreaterThan(0),
    );

    server.use(
      http.get(`${API_BASE_URL}/diary`, () =>
        HttpResponse.json({
          items: [],
          nextCursor: null,
          hasNext: false,
        }),
      ),
    );

    const emptyScreen = renderWithProviders(<FeedScreen />);

    await waitFor(() =>
      expect(emptyScreen.getByText('피드가 비어 있습니다.')).toBeTruthy(),
    );
  });

  it('expands long feed card content on demand', async () => {
    server.use(
      http.get(`${API_BASE_URL}/diary`, () =>
        HttpResponse.json({
          items: [
            buildFeedItem(901, {
              content:
                '이 본문은 충분히 길어서 더 보기 버튼이 노출되어야 합니다.\n사용자가 탭하면 전체 문자열을 확인할 수 있어야 합니다.',
            }),
          ],
          nextCursor: null,
          hasNext: false,
        }),
      ),
    );

    const screen = renderWithProviders(<FeedScreen />);

    await waitFor(() => expect(screen.getByTestId('feed-card-901')).toBeTruthy());
    fireEvent(screen.getByTestId('feed-content-measure-901'), 'textLayout', {
      nativeEvent: {
        lines: [{ text: 'user-901 본문 일부' }, { text: '본문 다음 줄' }],
      },
    });

    expect(screen.getByTestId('feed-content-more-901')).toBeTruthy();
    expect(screen.getByText('더보기')).toBeTruthy();
    expect(screen.getByTestId('feed-content-text-901').props.children[1]).not.toContain('\n');
    fireEvent.press(screen.getByTestId('feed-content-more-901'));

    expect(screen.queryByTestId('feed-content-more-901')).toBeNull();
    expect(screen.getByTestId('feed-content-text-901').props.numberOfLines).toBeUndefined();
  });
});
