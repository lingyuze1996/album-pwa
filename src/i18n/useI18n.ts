import { createContext, useContext } from 'react';
import {
  enMessages,
  translateError,
  zhMessages,
  type Locale,
  type Messages,
} from './messages';

export const LOCALE_STORAGE_KEY = 'album_locale';

export function detectInitialLocale(
  stored: string | null = typeof window !== 'undefined'
    ? window.localStorage.getItem(LOCALE_STORAGE_KEY)
    : null,
  browserLanguages: readonly string[] | undefined = typeof navigator !==
  'undefined'
    ? navigator.languages?.length
      ? navigator.languages
      : navigator.language
        ? [navigator.language]
        : []
    : []
): Locale {
  if (stored === 'en' || stored === 'zh') {
    return stored;
  }

  for (const lang of browserLanguages ?? []) {
    const normalized = lang.toLowerCase();
    if (normalized === 'zh' || normalized.startsWith('zh-')) {
      return 'zh';
    }
    if (normalized === 'en' || normalized.startsWith('en-')) {
      return 'en';
    }
  }

  return 'en';
}

export interface I18nContextValue {
  locale: Locale;
  dateLocale: string;
  t: Messages;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  formatError: (err: unknown, fallback?: string) => string;
}

export const I18nContext = createContext<I18nContextValue>({
  locale: 'en',
  dateLocale: 'en',
  t: enMessages,
  setLocale: () => {},
  toggleLocale: () => {},
  formatError: (err, fallback = 'An error occurred.') =>
    err instanceof Error ? err.message : fallback,
});

export function getMessagesForLocale(locale: Locale): Messages {
  return locale === 'zh' ? zhMessages : enMessages;
}

export function formatErrorForLocale(
  err: unknown,
  locale: Locale,
  fallbackEn = 'Request failed.'
): string {
  const raw = err instanceof Error ? err.message : fallbackEn;
  return translateError(raw, locale);
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
