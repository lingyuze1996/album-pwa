import React, { useEffect, useState } from 'react';
import type { User } from '../../types/user';
import {
  bootstrapAdmin,
  getMe,
  login,
  logout,
  register,
} from '../actions/api';

type Props = {
  children: (props: {
    user: User;
    onSignOut: () => Promise<void>;
  }) => React.ReactNode;
};

type AuthTab = 'login' | 'register';

export default function LoginWrapper({ children }: Props) {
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
        setError(
          err instanceof Error ? err.message : 'Failed to check session.'
        );
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (checking) {
    return (
      <div className="auth-shell">
        <div className="auth-card">
          <p className="muted">Loading Ruby &amp; Co....</p>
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
          <h1>Ruby &amp; Co.</h1>
          <p className="muted">
            {needsBootstrap
              ? 'First-time setup: create the administrator account.'
              : 'Sign in or join with a family invite code.'}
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
              Sign In
            </button>
            <button
              type="button"
              className={tab === 'register' ? 'tab active' : 'tab'}
              onClick={() => {
                setTab('register');
                setError(null);
              }}
            >
              Join with Invite
            </button>
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          {needsBootstrap && (
            <label>
              <span>Bootstrap Key</span>
              <input
                type="password"
                required
                value={bootstrapKey}
                onChange={(e) => setBootstrapKey(e.target.value)}
                placeholder="BOOTSTRAP_ADMIN_KEY secret"
                autoComplete="off"
              />
            </label>
          )}

          {!needsBootstrap && tab === 'register' && (
            <label>
              <span>Invite Code</span>
              <input
                type="text"
                required
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="XXXX-XXXX-XXXX"
                autoComplete="off"
              />
            </label>
          )}

          <label>
            <span>Username</span>
            <input
              type="text"
              required
              minLength={3}
              maxLength={32}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. roger"
              autoComplete="username"
            />
          </label>

          {(needsBootstrap || tab === 'register') && (
            <label>
              <span>Display Name</span>
              <input
                type="text"
                required
                maxLength={64}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="How your name appears on uploads"
                autoComplete="name"
              />
            </label>
          )}

          <label>
            <span>Password</span>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={
                needsBootstrap || tab === 'register'
                  ? 'At least 8 characters'
                  : 'Your password'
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
              ? 'Please wait...'
              : needsBootstrap
                ? 'Create Admin Account'
                : tab === 'login'
                  ? 'Sign In'
                  : 'Create Account'}
          </button>
        </form>

        <p className="muted small" style={{ marginTop: '1rem', marginBottom: 0, textAlign: 'center' }}>
          <a href="/privacy.html" className="btn-link">
            Privacy Policy
          </a>
          {' · '}
          <a href="/terms.html" className="btn-link">
            Terms of Service
          </a>
        </p>
      </div>
    </div>
  );
}
