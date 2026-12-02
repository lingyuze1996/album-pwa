import { describe, expect, it } from 'vitest';
import {
  generateInviteCode,
  generateToken,
  hashPassword,
  sha256Hex,
  timingSafeEqualStrings,
  verifyPassword,
} from './crypto';

describe('crypto utils', () => {
  it('hashes and verifies passwords with PBKDF2-SHA256', async () => {
    const { hash, salt } = await hashPassword('super-secret-pass');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(salt).toMatch(/^[0-9a-f]{32}$/);

    await expect(verifyPassword('super-secret-pass', hash, salt)).resolves.toBe(
      true
    );
    await expect(verifyPassword('wrong-password', hash, salt)).resolves.toBe(
      false
    );
  });

  it('produces unique salts for identical passwords', async () => {
    const a = await hashPassword('same-password');
    const b = await hashPassword('same-password');
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
  });

  it('generates formatted invite codes and random tokens', () => {
    const code = generateInviteCode();
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const token = generateToken(16);
    expect(token).toMatch(/^[0-9a-f]{32}$/);
  });

  it('computes SHA-256 hex digest and constant-time string equality', async () => {
    const digest = await sha256Hex('hello');
    expect(digest).toBe(
      '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'
    );
    expect(timingSafeEqualStrings('abc', 'abc')).toBe(true);
    expect(timingSafeEqualStrings('abc', 'abd')).toBe(false);
    expect(timingSafeEqualStrings('abc', 'abcd')).toBe(false);
  });
});
