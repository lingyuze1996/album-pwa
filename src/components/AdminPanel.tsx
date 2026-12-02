import React, { useCallback, useEffect, useState } from 'react';
import type { Invite } from '../../types/user';
import {
  createInvite,
  deleteInvite,
  getGoogleStatus,
  listInvites,
  type GoogleDriveStatus,
} from '../actions/api';

type Props = {
  onClose: () => void;
};

function formatQuotaBytes(raw?: string): string {
  const bytes = Number(raw);
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(val >= 10 ? 1 : 2)} ${units[i]}`;
}

export default function AdminPanel({ onClose }: Props) {
  const [invites, setInvites] = useState<Invite[]>([]);
  const [driveStatus, setDriveStatus] = useState<GoogleDriveStatus | null>(
    null
  );
  const [maxUses, setMaxUses] = useState(5);
  const [expiresInDays, setExpiresInDays] = useState('30');
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [invRes, statusRes] = await Promise.all([
        listInvites(),
        getGoogleStatus(),
      ]);
      setInvites(invRes.invites);
      setDriveStatus(statusRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const days = Number(expiresInDays);
      const res = await createInvite({
        maxUses,
        expiresInDays: Number.isFinite(days) && days > 0 ? days : null,
      });
      setInvites((prev) => [res.invite, ...prev]);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to create invite code.'
      );
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteInvite = async (code: string) => {
    try {
      await deleteInvite(code);
      setInvites((prev) => prev.filter((i) => i.code !== code));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to revoke invite code.'
      );
    }
  };

  const handleCopy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      // Fallback if clipboard unavailable
    }
  };

  const quotaLimit = Number(driveStatus?.storageQuota?.limit ?? 0);
  const quotaUsage = Number(driveStatus?.storageQuota?.usage ?? 0);
  const quotaPct =
    quotaLimit > 0 ? Math.min(100, Math.round((quotaUsage / quotaLimit) * 100)) : 0;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div className="admin-modal" onClick={(e) => e.stopPropagation()}>
        <div className="admin-header">
          <h2>Admin Panel</h2>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>

        {error && <div className="error-banner">{error}</div>}

        <section className="admin-section">
          <h3>Google Drive Storage (2 TB Pool)</h3>
          {loading ? (
            <p className="muted">Checking Google Drive connection...</p>
          ) : driveStatus?.connected ? (
            <div className="drive-status ok">
              <div className="drive-status-row">
                <strong>Connected</strong>
                {driveStatus.account?.emailAddress && (
                  <span className="muted">
                    {driveStatus.account.emailAddress}
                  </span>
                )}
              </div>
              {quotaLimit > 0 && (
                <>
                  <div className="progress-track">
                    <div
                      className="progress-fill"
                      style={{ width: `${quotaPct}%` }}
                    />
                  </div>
                  <p className="muted small">
                    {formatQuotaBytes(driveStatus.storageQuota?.usage)} used of{' '}
                    {formatQuotaBytes(driveStatus.storageQuota?.limit)} (
                    {quotaPct}%)
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="drive-status warn">
              <p>{driveStatus?.error || 'Google Drive is not connected yet.'}</p>
              {driveStatus?.configured && (
                <a
                  className="btn-primary inline-btn"
                  href="/api/admin/google/connect"
                >
                  Connect Google Drive
                </a>
              )}
            </div>
          )}
        </section>

        <section className="admin-section">
          <h3>Family Invite Codes</h3>
          <form className="invite-form" onSubmit={handleCreateInvite}>
            <label>
              <span>Max uses</span>
              <input
                type="number"
                min={1}
                max={100}
                value={maxUses}
                onChange={(e) => setMaxUses(Math.max(1, Number(e.target.value) || 1))}
              />
            </label>
            <label>
              <span>Expires in (days, optional)</span>
              <input
                type="number"
                min={0}
                max={365}
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(e.target.value)}
                placeholder="Never"
              />
            </label>
            <button type="submit" className="btn-primary" disabled={creating}>
              {creating ? 'Creating...' : 'Generate Code'}
            </button>
          </form>

          {invites.length === 0 ? (
            <p className="muted">No invite codes yet.</p>
          ) : (
            <ul className="invite-list">
              {invites.map((inv) => (
                <li key={inv.code} className="invite-row">
                  <div>
                    <code className="invite-code">{inv.code}</code>
                    <span className="muted small">
                      {' '}
                      · {inv.usesCount}/{inv.maxUses} used
                      {inv.expiresAt
                        ? ` · expires ${new Date(inv.expiresAt).toLocaleDateString()}`
                        : ' · no expiry'}
                    </span>
                  </div>
                  <div className="invite-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => handleCopy(inv.code)}
                    >
                      {copiedCode === inv.code ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      className="btn-danger"
                      onClick={() => handleDeleteInvite(inv.code)}
                    >
                      Revoke
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
