import { apiClient } from '@/lib/api/client';
import { reserveSignUpNickname, signup, verifySignUpEmailCode } from '@/lib/api/auth';

describe('signup nickname reservation API', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sends the verification proof and trimmed nickname, then parses the server expiry', async () => {
    const postSpy = jest.spyOn(apiClient, 'post').mockResolvedValue({
      data: { nickname: 'Newbie', expiresAt: '2099-01-02T08:59:59' },
    });

    await expect(reserveSignUpNickname({
      emailVerificationToken: 'proof-token',
      nickname: ' Newbie ',
    })).resolves.toEqual({
      nickname: 'Newbie',
      expiresAt: Date.UTC(2099, 0, 1, 23, 59, 59),
    });
    expect(postSpy).toHaveBeenCalledWith('/auth/signup/nickname-reservations', {
      emailVerificationToken: 'proof-token',
      nickname: 'Newbie',
    });
  });

  it('returns a validated signup proof from the verification response', async () => {
    jest.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        message: 'verified',
        emailVerificationToken: ' proof-token ',
        expiresAt: '2099-01-02T08:59:59',
      },
    });
    await expect(verifySignUpEmailCode({
      email: 'TEST@example.com',
      code: '123456',
    })).resolves.toEqual({
      message: 'verified',
      emailVerificationToken: 'proof-token',
      expiresAt: Date.UTC(2099, 0, 1, 23, 59, 59),
    });
  });

  it('sends the existing email verification proof with optional signup payload', async () => {
    const postSpy = jest.spyOn(apiClient, 'post').mockResolvedValue({ data: { message: 'created' } });
    await signup({
      email: 'TEST@example.com',
      password: 'password123!',
      nickname: 'Newbie',
      character: '1',
      emailVerificationToken: 'proof-token',
    });
    expect(postSpy).toHaveBeenCalledWith('/auth/signup', {
      email: 'test@example.com',
      password: 'password123!',
      nickname: 'Newbie',
      fixedCharacterId: 1,
      emailVerificationToken: 'proof-token',
    });
  });
});
