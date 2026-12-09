import { useCallback, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import {
  Animated,
  FlatList,
  LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import { AppTopBar } from '@/components/shell/AppTopBar';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { LoadingState } from '@/components/ui/LoadingState';
import { ScreenContainer } from '@/components/ui/ScreenContainer';
import { FeedCard } from '@/features/feed/components/FeedCard';
import { FeedCommentSheet } from '@/features/feed/components/FeedCommentSheet';
import { FeedSortSubheader } from '@/features/feed/components/FeedSortSubheader';
import {
  addFeedLike,
  getFeedCursor,
  removeFeedLike,
  type FeedSortMode,
} from '@/lib/api/feed';
import { cancelFriendRequest, sendFriendRequest } from '@/lib/api/friends';
import { showAlert } from '@/lib/ui/feedback';
import { useAuthStore } from '@/store/authStore';
import type { FeedDiary } from '@/types/diary';
import { FriendshipStatus } from '@/types/friend';
import { colors, radius, spacing, typography } from '@/theme';

interface FeedScreenProps {
  entryPoint?: 'home' | 'feed';
}

const FEED_HEADER_HIDE_OFFSET = 56;
const FEED_HEADER_SCROLL_DOWN_THRESHOLD = 12;
const FEED_HEADER_SCROLL_UP_THRESHOLD = 6;
const FEED_HEADER_SPACER = 56;

function flattenUniqueItems(pages: { items: FeedDiary[] }[]) {
  const map = new Map<number, FeedDiary>();

  pages.forEach((page) => {
    page.items.forEach((item) => {
      map.set(item.diaryId, item);
    });
  });

  return Array.from(map.values());
}

export function FeedScreen({ entryPoint: _entryPoint = 'feed' }: FeedScreenProps) {
  void _entryPoint;
  const router = useRouter();
  const queryClient = useQueryClient();
  const isLoggedIn = useAuthStore((state) => state.isLoggedIn);
  const user = useAuthStore((state) => state.user);
  const [selectedPost, setSelectedPost] = useState<FeedDiary | null>(null);
  const [selectedSort, setSelectedSort] = useState<FeedSortMode>('latest');
  const [isHeaderVisible, setIsHeaderVisible] = useState(true);
  const [headerHeight, setHeaderHeight] = useState(FEED_HEADER_SPACER);
  const [statusOverrides, setStatusOverrides] = useState<Record<number, FriendshipStatus>>(
    {},
  );
  const [likeOverrides, setLikeOverrides] = useState<
    Record<number, Pick<FeedDiary, 'isLiked' | 'likeCount'>>
  >({});
  const likePendingIdsRef = useRef(new Set<number>());
  const [likePendingIds, setLikePendingIds] = useState<Record<number, boolean>>({});
  const [commentCountOverrides, setCommentCountOverrides] = useState<Record<number, number>>(
    {},
  );
  const headerTranslateY = useRef(new Animated.Value(0)).current;
  const headerOpacity = useRef(new Animated.Value(1)).current;
  const lastScrollOffsetRef = useRef(0);
  const headerVisibleRef = useRef(true);
  const listRef = useRef<FlatList<FeedDiary>>(null);
  const feedViewerKey = isLoggedIn ? user?.id ?? 'member' : 'guest';

  const {
    data,
    error,
    fetchNextPage,
    hasNextPage,
    isError,
    isFetching,
    isFetchingNextPage,
    isFetchNextPageError,
    isPending,
    isRefetching,
    refetch,
  } = useInfiniteQuery({
    queryKey: ['feed', feedViewerKey, selectedSort],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => getFeedCursor(pageParam, 20, selectedSort),
    getNextPageParam: (lastPage) =>
      lastPage.hasNext ? lastPage.nextCursor ?? undefined : undefined,
  });

  const rawItems = useMemo(() => flattenUniqueItems(data?.pages ?? []), [data?.pages]);

  const items = useMemo(
    () =>
      rawItems.map((item) => ({
        ...item,
        friendStatus: statusOverrides[item.diaryId] ?? item.friendStatus,
        likeCount: likeOverrides[item.diaryId]?.likeCount ?? item.likeCount,
        isLiked: likeOverrides[item.diaryId]?.isLiked ?? item.isLiked,
        commentCount: commentCountOverrides[item.diaryId] ?? item.commentCount,
      })),
    [commentCountOverrides, likeOverrides, rawItems, statusOverrides],
  );

  const requestNextPage = () => {
    if (!hasNextPage || isFetching) {
      return;
    }

    void (fetchNextPage as () => Promise<unknown>)();
  };

  const animateHeader = useCallback(
    (nextVisible: boolean) => {
      if (headerVisibleRef.current === nextVisible) {
        return;
      }

      headerVisibleRef.current = nextVisible;
      setIsHeaderVisible(nextVisible);
      Animated.parallel([
        Animated.timing(headerTranslateY, {
          toValue: nextVisible ? 0 : -(headerHeight + spacing.xs),
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(headerOpacity, {
          toValue: nextVisible ? 1 : 0,
          duration: nextVisible ? 180 : 120,
          useNativeDriver: true,
        }),
      ]).start();
    },
    [headerHeight, headerOpacity, headerTranslateY],
  );

  const handleFeedScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const nextOffset = event.nativeEvent.contentOffset.y;
      const delta = nextOffset - lastScrollOffsetRef.current;

      if (nextOffset <= 0) {
        animateHeader(true);
        lastScrollOffsetRef.current = nextOffset;
        return;
      }

      if (
        delta > FEED_HEADER_SCROLL_DOWN_THRESHOLD &&
        nextOffset > FEED_HEADER_HIDE_OFFSET
      ) {
        animateHeader(false);
      } else if (delta < -FEED_HEADER_SCROLL_UP_THRESHOLD) {
        animateHeader(true);
      }

      lastScrollOffsetRef.current = nextOffset;
    },
    [animateHeader],
  );

  const handleSortChange = (nextSort: FeedSortMode) => {
    if (nextSort === selectedSort) {
      return;
    }

    queryClient.removeQueries({
      queryKey: ['feed', feedViewerKey, nextSort],
      exact: true,
    });
    setSelectedSort(nextSort);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
    lastScrollOffsetRef.current = 0;
    animateHeader(true);
  };

  const handleOpenDetail = (post: FeedDiary) => {
    setSelectedPost(null);
    router.push({
      pathname: '/diary/story',
      params: { id: String(post.diaryId), source: 'feed' },
    });
  };

  const handleOpenComments = (post: FeedDiary) => {
    setSelectedPost(post);
  };

  const handleToggleLike = async (post: FeedDiary) => {
    if (!useAuthStore.getState().isLoggedIn) {
      router.push('/login');
      return;
    }

    if (likePendingIdsRef.current.has(post.diaryId)) {
      return;
    }

    const rollbackState = {
      isLiked: post.isLiked,
      likeCount: post.likeCount,
    };
    const optimisticState = {
      isLiked: !post.isLiked,
      likeCount: Math.max(0, post.likeCount + (post.isLiked ? -1 : 1)),
    };

    setLikeOverrides((current) => ({
      ...current,
      [post.diaryId]: optimisticState,
    }));
    likePendingIdsRef.current.add(post.diaryId);
    setLikePendingIds((current) => ({
      ...current,
      [post.diaryId]: true,
    }));

    try {
      const response = post.isLiked
        ? await removeFeedLike(post.diaryId)
        : await addFeedLike(post.diaryId);

      setLikeOverrides((current) => ({
        ...current,
        [post.diaryId]: {
          isLiked: response.isLiked,
          likeCount: response.likeCount,
        },
      }));
    } catch (requestError) {
      setLikeOverrides((current) => ({
        ...current,
        [post.diaryId]: rollbackState,
      }));

      const message =
        requestError instanceof Error
          ? requestError.message
          : '좋아요 처리 중 오류가 발생했습니다.';
      showAlert('좋아요 실패', message);
    } finally {
      likePendingIdsRef.current.delete(post.diaryId);
      setLikePendingIds((current) => {
        if (!current[post.diaryId]) {
          return current;
        }

        const next = { ...current };
        delete next[post.diaryId];
        return next;
      });
    }
  };

  const handleCommentCountChange = useCallback((diaryId: number, count: number) => {
    setCommentCountOverrides((current) => {
      if (current[diaryId] === count) {
        return current;
      }

      return {
        ...current,
        [diaryId]: count,
      };
    });
  }, []);

  const handleSendFriendRequest = async (post: FeedDiary) => {
    if (!post.userId) {
      return;
    }

    if (!useAuthStore.getState().isLoggedIn) return;
    try {
      await sendFriendRequest(post.userId);
      setStatusOverrides((current) => ({
        ...current,
        [post.diaryId]: FriendshipStatus.SENT,
      }));
    } catch (requestError) {
      const message =
        requestError instanceof Error
          ? requestError.message
          : '친구 요청 처리 중 오류가 발생했습니다.';
      showAlert('친구 요청 실패', message);
    }
  };

  const handleCancelFriendRequest = async (post: FeedDiary) => {
    if (!post.userId) {
      return;
    }

    if (!useAuthStore.getState().isLoggedIn) return;
    try {
      await cancelFriendRequest(post.userId);
      setStatusOverrides((current) => ({
        ...current,
        [post.diaryId]: FriendshipStatus.NONE,
      }));
    } catch (requestError) {
      const message =
        requestError instanceof Error
          ? requestError.message
          : '친구 요청 취소 중 오류가 발생했습니다.';
      showAlert('요청 취소 실패', message);
    }
  };

  const handleHeaderLayout = (event: LayoutChangeEvent) => {
    const nextHeight = Math.ceil(event.nativeEvent.layout.height);

    if (nextHeight > 0 && nextHeight !== headerHeight) {
      setHeaderHeight(nextHeight);

      if (!headerVisibleRef.current) {
        headerTranslateY.setValue(-(nextHeight + spacing.xs));
        headerOpacity.setValue(0);
      }
    }
  };

  const floatingHeader = (
    <Animated.View
      accessibilityState={{ expanded: isHeaderVisible }}
      style={[
        styles.floatingHeader,
        {
          opacity: headerOpacity,
          transform: [{ translateY: headerTranslateY }],
        },
      ]}
      pointerEvents={isHeaderVisible ? 'auto' : 'none'}
      testID="feed-floating-header">
      <View onLayout={handleHeaderLayout} style={styles.floatingHeaderInner}>
        <AppTopBar compact title="PikUme" variant="brand" />
        <FeedSortSubheader
          onSortChange={handleSortChange}
          selectedSort={selectedSort}
        />
      </View>
    </Animated.View>
  );

  if (isPending) {
    return (
      <ScreenContainer contentStyle={styles.screen}>
        {floatingHeader}
        <View style={[styles.stateContent, { paddingTop: headerHeight }]}>
          <LoadingState label="피드를 불러오는 중입니다." />
        </View>
      </ScreenContainer>
    );
  }

  if (isError) {
    return (
      <ScreenContainer contentStyle={styles.screen}>
        {floatingHeader}
        <View style={[styles.stateContent, { paddingTop: headerHeight }]}>
          <ErrorState
            actionLabel="다시 시도"
            description={error instanceof Error ? error.message : undefined}
            onPressAction={() => {
              void refetch();
            }}
            title="피드를 불러오지 못했습니다."
          />
        </View>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer contentStyle={styles.screen}>
      {floatingHeader}
      <FlatList
        ref={listRef}
        contentContainerStyle={[styles.listContent, { paddingTop: headerHeight }]}
        data={items}
        keyExtractor={(item) => String(item.diaryId)}
        ListEmptyComponent={
          <EmptyState
            title="피드가 비어 있습니다."
          />
        }
        ListFooterComponent={
          items.length > 0 ? (
            <View style={styles.footerState}>
              {isFetchingNextPage ? (
                <LoadingState label="피드를 더 불러오는 중입니다." />
              ) : null}
              {isFetchNextPageError ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    requestNextPage();
                  }}
                  style={styles.retryButton}
                  testID="feed-next-page-retry-button">
                  <Text style={styles.retryButtonLabel}>다음 피드 다시 시도</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null
        }
        onEndReached={() => {
          requestNextPage();
        }}
        onEndReachedThreshold={0.45}
        onRefresh={() => {
          void refetch();
        }}
        onScroll={handleFeedScroll}
        refreshing={isRefetching}
        renderItem={({ item }) => (
          <FeedCard
            isLoggedIn={isLoggedIn}
            isLikePending={Boolean(likePendingIds[item.diaryId])}
            onCancelFriendRequest={(post) => {
              void handleCancelFriendRequest(post);
            }}
            onOpenComments={handleOpenComments}
            onOpenDetail={handleOpenDetail}
            onOpenFriendRequests={() => router.push('/friends')}
            onSendFriendRequest={(post) => {
              void handleSendFriendRequest(post);
            }}
            onToggleLike={(post) => {
              void handleToggleLike(post);
            }}
            post={item}
            viewerUserId={user?.id}
          />
        )}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        style={styles.list}
        testID="feed-list"
      />

      <FeedCommentSheet
        onClose={() => setSelectedPost(null)}
        onCommentCountChange={handleCommentCountChange}
        post={selectedPost}
        visible={Boolean(selectedPost)}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  screen: {
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
  stateContent: {
    flex: 1,
  },
  floatingHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  floatingHeaderInner: {
    paddingHorizontal: spacing['2xl'],
    paddingTop: spacing.xs,
    paddingBottom: 0,
    backgroundColor: colors.background,
  },
  list: {
    flex: 1,
  },
  listContent: {
    gap: spacing.lg,
    paddingBottom: spacing['4xl'],
  },
  footerState: {
    paddingVertical: spacing.xl,
    alignItems: 'center',
    gap: spacing.md,
  },
  retryButton: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
  },
  retryButtonLabel: {
    ...typography.caption,
    color: colors.text,
    fontWeight: '700',
  },
});
