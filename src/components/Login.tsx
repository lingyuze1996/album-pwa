import React, { useEffect, useState } from 'react';
import type { User } from '../../types/user';
import {
  bootstrapAdmin,
  getMe,
  login,
  logout,
  register,
} from '../actions/api';
import { useI18n } from '../i18n/useI18n';

type Props = {
  children: (props: {
    user: User;
    onSignOut: () => Promise<void>;
  }) => React.ReactNode;
};

type AuthTab = 'login' | 'register';

export default function LoginWrapper({ children }: Props) {
  const { t, toggleLocale, formatError } = useI18n();
  const [user, setUser] = useState<User | null>(null);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [checking, setChecking] = useState(true);
  const [tab, setTab] = useState<AuthTab>('login');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [bootstrapKey, setBootstrapKey] = useState('');

  useEffect(() => {
    let cancelled = false;
    getMe()
      .then((res) => {
        if (cancelled) return;
        setUser(res.user);
        setNeedsBootstrap(res.needsBootstrap);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(formatError(err, 'Failed to check session.'));
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [formatError]);

  const handleSignOut = async () => {
    await logout().catch(() => {});
    setUser(null);
    setPassword('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (needsBootstrap) {
        const res = await bootstrapAdmin({
          bootstrapKey,
          username,
          displayName,
          password,
        });
        setUser(res.user);
        setNeedsBootstrap(false);
      } else if (tab === 'login') {
        const res = await login({ username, password });
        setUser(res.user);
      } else {
        const res = await register({
          inviteCode,
          username,
          displayName,
          password,
        });
        setUser(res.user);
      }
      setPassword('');
    } catch (err) {
      setError(formatError(err, 'Authentication failed.'));
    } finally {
      setSubmitting(false);
    }
  };

  if (checking) {
    return (
      <div className="auth-shell">
        <div className="auth-card">
          <p className="muted">{t.loadingApp}</p>
        </div>
      </div>
    );
  }

  if (user) {
    return <>{children({ user, onSignOut: handleSignOut })}</>;
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-header">
          <div className="auth-header-row">
            <h1>{t.brand}</h1>
            <button
              type="button"
              className="btn-secondary lang-toggle"
              onClick={toggleLocale}
            >
              {t.switchLanguageLabel}
            </button>
          </div>
          <p className="muted">
            {needsBootstrap ? t.bootstrapSubtitle : t.authSubtitle}
          </p>
        </div>

        {!needsBootstrap && (
          <div className="auth-tabs">
            <button
              type="button"
              className={tab === 'login' ? 'tab active' : 'tab'}
              onClick={() => {
                setTab('login');
                setError(null);
              }}
            >
              {t.signIn}
            </button>
            <button
              type="button"
              className={tab === 'register' ? 'tab active' : 'tab'}
              onClick={() => {
                setTab('register');
                setError(null);
              }}
            >
              {t.joinWithInvite}
            </button>
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          {needsBootstrap && (
            <label>
              <span>{t.bootstrapKey}</span>
              <input
                type="password"
                required
                value={bootstrapKey}
                onChange={(e) => setBootstrapKey(e.target.value)}
                placeholder={t.bootstrapKeyPlaceholder}
                autoComplete="off"
              />
            </label>
          )}

          {!needsBootstrap && tab === 'register' && (
            <label>
              <span>{t.inviteCode}</span>
              <input
                type="text"
                required
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder={t.inviteCodePlaceholder}
                autoComplete="off"
              />
            </label>
          )}

          <label>
            <span>{t.username}</span>
            <input
              type="text"
              required
              minLength={3}
              maxLength={32}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={t.usernamePlaceholder}
              autoComplete="username"
            />
          </label>

          {(needsBootstrap || tab === 'register') && (
            <label>
              <span>{t.displayName}</span>
              <input
                type="text"
                required
                maxLength={64}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={t.displayNamePlaceholder}
                autoComplete="name"
              />
            </label>
          )}

          <label>
            <span>{t.password}</span>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={
                needsBootstrap || tab === 'register'
                  ? t.passwordMinHint
                  : t.passwordPlaceholder
              }
              autoComplete={
                needsBootstrap || tab === 'register'
                  ? 'new-password'
                  : 'current-password'
              }
            />
          </label>

          {error && <div className="error-banner">{error}</div>}

          <button type="submit" className="btn-primary" disabled={submitting}>
            {submitting
              ? t.pleaseWait
              : needsBootstrap
                ? t.createAdminAccount
                : tab === 'login'
                  ? t.signIn
                  : t.createAccount}
          </button>
        </form>

        <p
          className="muted small"
          style={{ marginTop: '1rem', marginBottom: 0, textAlign: 'center' }}
        >
          <a href="/privacy.html" className="btn-link">
            {t.privacyPolicy}
          </a>
          {' · '}
          <a href="/terms.html" className="btn-link">
            {t.termsOfService}
          </a>
        </p>
      </div>
    </div>
  );
}
