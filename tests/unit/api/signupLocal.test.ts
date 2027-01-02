describe('local signup agreements', () => {
  it('requires both checked values before accepting a verified email', async () => {
    const environment = jest.replaceProperty(process, 'env', {
      ...process.env,
      NODE_ENV: 'development',
      EXPO_PUBLIC_APP_ENV: 'local',
      EXPO_PUBLIC_API_BASE_URL: 'http://localhost:8080/api',
    });
    try {
      const post = jest.fn();
      jest.doMock('@/lib/api/client', () => ({ apiClient: { post } }));
      let auth!: typeof import('@/lib/api/auth');
      jest.isolateModules(() => {
        auth = require('@/lib/api/auth') as typeof import('@/lib/api/auth');
      });
      await auth.verifyEmailCode({ email: 'local@example.com', code: '123456', type: 'SIGN_UP' });
      const payload = {
        email: 'local@example.com',
        password: 'password123!',
        nickname: 'tester',
        character: '1',
      };
      await expect(auth.signup({ ...payload, agreements: { terms: true, privacy: false } }))
        .rejects.toThrow('동의해주세요');
      await expect(auth.signup({ ...payload, agreements: { terms: false, privacy: true } }))
        .rejects.toThrow('동의해주세요');
      await expect(auth.signup({ ...payload, agreements: { terms: true, privacy: true } }))
        .resolves.toEqual({ message: '회원가입 성공' });
      expect(post).not.toHaveBeenCalled();
    } finally {
      environment.restore();
      jest.dontMock('@/lib/api/client');
    }
  });
});
