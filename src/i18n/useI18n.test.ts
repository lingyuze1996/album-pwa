import { describe, expect, it } from 'vitest';
import { enMessages, translateError, zhMessages } from './messages';
import { detectInitialLocale } from './useI18n';

describe('i18n locale detection and messages', () => {
  it('prefers stored localStorage override over browser language', () => {
    expect(detectInitialLocale('en', ['zh-CN', 'zh'])).toBe('en');
    expect(detectInitialLocale('zh', ['en-AU', 'en'])).toBe('zh');
  });

  it('detects zh for Simplified/Traditional Chinese browser languages and en otherwise', () => {
    expect(detectInitialLocale(null, ['zh-CN', 'en-US'])).toBe('zh');
    expect(detectInitialLocale(null, ['zh-Hans-CN'])).toBe('zh');
    expect(detectInitialLocale(null, ['zh-TW'])).toBe('zh');
    expect(detectInitialLocale(null, ['en-AU', 'zh-CN'])).toBe('en');
    expect(detectInitialLocale(null, ['ja-JP', 'zh-CN'])).toBe('zh');
    expect(detectInitialLocale(null, ['fr-FR'])).toBe('en');
    expect(detectInitialLocale(null, [])).toBe('en');
  });

  it('keeps Ruby & Co. brand consistent and matches all message keys', () => {
    expect(enMessages.brand).toBe('Ruby & Co.');
    expect(zhMessages.brand).toBe('Ruby & Co.');
    expect(Object.keys(zhMessages).sort()).toEqual(
      Object.keys(enMessages).sort()
    );
  });

  it('translates known API error messages in zh and preserves unknown messages', () => {
    expect(translateError('Invalid username or password.', 'zh')).toBe(
      '用户名或密码错误。'
    );
    expect(translateError('Write access required', 'zh')).toBe(
      '当前账号为只读权限，无法上传。'
    );
    expect(translateError('Invalid username or password.', 'en')).toBe(
      'Invalid username or password.'
    );
    expect(translateError('Unexpected custom error', 'zh')).toBe(
      'Unexpected custom error'
    );
  });
});
