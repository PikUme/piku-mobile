import {
  resolveNotificationResponseRoute,
  resolvePushNotificationRoute,
} from '@/lib/push/notifications';

describe('resolvePushNotificationRoute', () => {
  it('builds a diary story route when the notification type is COMMENT', () => {
    expect(
      resolvePushNotificationRoute({
        type: 'COMMENT',
        diaryUserId: 'user-2',
        diaryDate: '2026-03-08',
        relatedDiaryId: 202603080,
      }),
    ).toEqual({
      pathname: '/diary/story',
      params: {
        id: '202603080',
      },
    });
  });

  it('builds a profile calendar route when diary context exists', () => {
    expect(
      resolvePushNotificationRoute({
        diaryUserId: 'user-2',
        diaryDate: '2026-03-08',
        relatedDiaryId: 202603080,
      }),
    ).toEqual({
      pathname: '/profile/[userId]/calendar',
      params: {
        userId: 'user-2',
        date: '2026-03-08',
        diaryId: '202603080',
      },
    });
  });

  it('falls back to the profile route when only a user id exists', () => {
    expect(resolvePushNotificationRoute({ userId: 'user-8' })).toEqual({
      pathname: '/profile/[userId]',
      params: {
        userId: 'user-8',
      },
    });
  });

  it('uses senderUserId when the notification payload does not include diaryUserId', () => {
    expect(
      resolvePushNotificationRoute({
        senderUserId: 'user-9',
        date: '2026-03-01',
        diaryId: 202603010,
      }),
    ).toEqual({
      pathname: '/profile/[userId]/calendar',
      params: {
        userId: 'user-9',
        date: '2026-03-01',
        diaryId: '202603010',
      },
    });
  });

  it('returns null when no supported routing payload exists', () => {
    expect(resolvePushNotificationRoute({})).toBeNull();
  });
});

describe('resolveNotificationResponseRoute', () => {
  it('routes local reminders to login when the user is logged out', async () => {
    await expect(
      resolveNotificationResponseRoute(
        { type: 'LOCAL_DIARY_REMINDER' },
        {
          isLoggedIn: false,
          userId: null,
        },
      ),
    ).resolves.toBe('/login');
  });

  it('routes local reminders to compose when no diary exists for today', async () => {
    await expect(
      resolveNotificationResponseRoute(
        { type: 'LOCAL_DIARY_REMINDER' },
        {
          isLoggedIn: true,
          userId: 'user-1',
          now: new Date(2026, 3, 7, 9, 0, 0, 0),
          loadMonthlyDiaries: async () => [],
        },
      ),
    ).resolves.toEqual({
      pathname: '/compose',
      params: {
        date: '2026-04-07',
      },
    });
  });

  it('routes local reminders to the existing diary when today already has a record', async () => {
    await expect(
      resolveNotificationResponseRoute(
        { type: 'LOCAL_DIARY_REMINDER' },
        {
          isLoggedIn: true,
          userId: 'user-1',
          now: new Date(2026, 3, 7, 9, 0, 0, 0),
          loadMonthlyDiaries: async () => [
            {
              diaryId: 77,
              date: '2026-04-07',
              coverPhotoUrl: null,
            },
          ],
        },
      ),
    ).resolves.toEqual({
      pathname: '/diary/story',
      params: {
        id: '77',
      },
    });
  });
});
