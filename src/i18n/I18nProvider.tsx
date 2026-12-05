import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Locale } from './messages';
import {
  detectInitialLocale,
  formatErrorForLocale,
  getMessagesForLocale,
  I18nContext,
  LOCALE_STORAGE_KEY,
} from './useI18n';

type Props = {
  children: React.ReactNode;
};

export default function I18nProvider({ children }: Props) {
  const [locale, setLocaleState] = useState<Locale>(() => detectInitialLocale());

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Ignore storage failures in restricted browser modes
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === 'zh' ? 'en' : 'zh');
  }, [locale, setLocale]);

  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  }, [locale]);

  const value = useMemo(
    () => ({
      locale,
      dateLocale: locale === 'zh' ? 'zh-CN' : 'en',
      t: getMessagesForLocale(locale),
      setLocale,
      toggleLocale,
      formatError: (err: unknown, fallback?: string) =>
        formatErrorForLocale(err, locale, fallback),
    }),
    [locale, setLocale, toggleLocale]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
