import React from 'react';
import { render, waitFor } from '@testing-library/react-native';

import RootLayout from '../../app/_layout';
import { useAuthStore } from '@/store/authStore';
import { routerMock, useSegments } from '../mocks/expo-router';

const mockedUseSegments = useSegments as jest.Mock;

describe('RootLayout auth guard', () => {
  beforeEach(() => {
    routerMock.push.mockClear();
    routerMock.replace.mockClear();
    mockedUseSegments.mockReturnValue([]);

    useAuthStore.setState({
      ...useAuthStore.getState(),
      isHydrated: true,
      isLoggedIn: false,
      needsLogin: false,
      user: null,
      hydrateSession: jest.fn(async () => undefined),
    });
  });

  it('redirects guests away from protected tabs', async () => {
    mockedUseSegments.mockReturnValue(['(tabs)', 'compose']);

    render(<RootLayout />);

    await waitFor(() =>
      expect(routerMock.replace).toHaveBeenCalledWith('/login'),
    );
  });

  it('redirects logged in users away from auth routes', async () => {
    mockedUseSegments.mockReturnValue(['(auth)', 'login']);
    useAuthStore.setState({
      ...useAuthStore.getState(),
      isHydrated: true,
      isLoggedIn: true,
      user: {
        id: 'user-1',
        email: 'tester@example.com',
        nickname: 'tester',
      },
      hydrateSession: jest.fn(async () => undefined),
    });

    render(<RootLayout />);

    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/'));
  });

  it('handles single segment routes without crashing', () => {
    mockedUseSegments.mockReturnValue(['notifications']);

    expect(() => render(<RootLayout />)).not.toThrow();
  });
});

it('redirects an expired session from the public home to login', async () => {
  mockedUseSegments.mockReturnValue(['(tabs)', 'index']);
  useAuthStore.setState({
    isHydrated: true, isLoggedIn: false, needsLogin: true, user: null,
    hydrateSession: jest.fn(async () => undefined),
  });
  render(<RootLayout />);
  await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/login'));
});

it('keeps an explicit logout on the public home', async () => {
  mockedUseSegments.mockReturnValue(['(tabs)', 'index']);
  useAuthStore.setState({
    isHydrated: true, isLoggedIn: false, needsLogin: false, user: null,
    hydrateSession: jest.fn(async () => undefined),
  });
  routerMock.replace.mockClear();
  render(<RootLayout />);
  expect(routerMock.replace).not.toHaveBeenCalled();
});

it('consumes the expiration redirect after reaching login and allows returning home', async () => {
  routerMock.replace.mockClear();
  mockedUseSegments.mockReturnValue(['(tabs)', 'index']);
  useAuthStore.setState({
    isHydrated: true, isLoggedIn: false, needsLogin: true, user: null,
    hydrateSession: jest.fn(async () => undefined),
  });
  const screen = render(<RootLayout />);
  await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/login'));
  mockedUseSegments.mockReturnValue(['(auth)', 'login']);
  screen.rerender(<RootLayout />);
  await waitFor(() => expect(useAuthStore.getState().needsLogin).toBe(false));
  routerMock.replace.mockClear();
  mockedUseSegments.mockReturnValue(['(tabs)', 'index']);
  screen.rerender(<RootLayout />);
  expect(routerMock.replace).not.toHaveBeenCalled();
});

it('returns an explicitly logged out user from a protected screen to home', async () => {
  routerMock.replace.mockClear();
  mockedUseSegments.mockReturnValue(['settings', 'index']);
  useAuthStore.setState({
    isHydrated: true, isLoggedIn: false, needsLogin: false, needsLogoutHome: true,
    user: null, hydrateSession: jest.fn(async () => undefined),
  });
  const screen = render(<RootLayout />);
  await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/'));
  expect(routerMock.replace).not.toHaveBeenCalledWith('/login');
  mockedUseSegments.mockReturnValue(['(tabs)', 'index']);
  screen.rerender(<RootLayout />);
  await waitFor(() => expect(useAuthStore.getState().needsLogoutHome).toBe(false));
});
