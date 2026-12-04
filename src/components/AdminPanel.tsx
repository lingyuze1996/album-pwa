import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Invite, User, UserRole } from '../../types/user';
import {
  createInvite,
  createPickerSession,
  deleteInvite,
  deletePickerSession,
  disconnectUserPicker,
  getGoogleStatus,
  getPickerSession,
  importPickerItem,
  listAllPickerItems,
  listInvites,
  listUsers,
  updateUserRole,
  type GoogleDriveStatus,
  type PickerSession,
} from '../actions/api';

type Props = {
  currentUserId: string;
  onClose: () => void;
  onImported?: () => void;
};

type PickerPhase = 'idle' | 'starting' | 'picking' | 'importing' | 'done';

interface ImportProgress {
  total: number;
  processed: number;
  imported: number;
  skipped: number;
  failed: number;
  currentName: string;
  errors: string[];
}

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

function parsePollIntervalMs(raw?: string): number {
  if (!raw) return 3000;
  const sec = parseFloat(raw.replace(/s$/i, ''));
  if (!Number.isFinite(sec) || sec <= 0) return 3000;
  return Math.min(10_000, Math.max(2000, Math.round(sec * 1000)));
}

function formatRoleLabel(role: UserRole): string {
  switch (role) {
    case 'admin':
      return 'Admin';
    case 'readwrite':
      return 'Read & Write';
    case 'readonly':
      return 'Read Only';
  }
}

export default function AdminPanel({
  currentUserId,
  onClose,
  onImported,
}: Props) {
  const [users, setUsers] = useState<User[]>([]);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [driveStatus, setDriveStatus] = useState<GoogleDriveStatus | null>(
    null
  );
  const [inviteRole, setInviteRole] = useState<UserRole>('readonly');
  const [maxUses, setMaxUses] = useState(5);
  const [expiresInDays, setExpiresInDays] = useState('30');
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Google Photos Picker state
  const [pickerPhase, setPickerPhase] = useState<PickerPhase>('idle');
  const [pickerSession, setPickerSession] = useState<PickerSession | null>(
    null
  );
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(
    null
  );

  const pollTimerRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);

  const clearPollTimer = () => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      clearPollTimer();
    };
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [usersRes, invRes, statusRes] = await Promise.all([
        listUsers(),
        listInvites(),
        getGoogleStatus(),
      ]);
      setUsers(usersRes.users);
      setInvites(invRes.invites);
      setDriveStatus(statusRes);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load admin data.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const runPickerImport = useCallback(
    async (sessionId: string) => {
      setPickerPhase('importing');
      setPickerError(null);

      try {
        const pickedItems = await listAllPickerItems(sessionId);
        const progress: ImportProgress = {
          total: pickedItems.length,
          processed: 0,
          imported: 0,
          skipped: 0,
          failed: 0,
          currentName: '',
          errors: [],
        };
        setImportProgress({ ...progress });

        for (const item of pickedItems) {
          if (cancelledRef.current) break;
          progress.currentName = item.mediaFile.filename;
          setImportProgress({ ...progress });

          try {
            const res = await importPickerItem(sessionId, item);
            if (res.status === 'skipped') {
              progress.skipped += 1;
            } else {
              progress.imported += 1;
            }
          } catch (err) {
            progress.failed += 1;
            const msg = err instanceof Error ? err.message : 'Import failed';
            progress.errors.push(`${item.mediaFile.filename}: ${msg}`);
          }

          progress.processed += 1;
          setImportProgress({ ...progress, errors: [...progress.errors] });
        }

        await deletePickerSession(sessionId).catch(() => {});
        setPickerSession(null);
        setPickerPhase('done');

        if (progress.imported > 0) {
          onImported?.();
          loadData();
        }
      } catch (err) {
        setPickerError(
          err instanceof Error ? err.message : 'Failed to import picked items.'
        );
        setPickerPhase('idle');
      }
    },
    [loadData, onImported]
  );

  const schedulePoll = useCallback(
    (sessionId: string, intervalMs: number) => {
      clearPollTimer();
      pollTimerRef.current = window.setTimeout(async () => {
        if (cancelledRef.current) return;
        try {
          const { session } = await getPickerSession(sessionId);
          if (cancelledRef.current) return;

          if (session.mediaItemsSet) {
            clearPollTimer();
            await runPickerImport(sessionId);
            return;
          }

          const nextInterval = parsePollIntervalMs(
            session.pollingConfig?.pollInterval
          );
          schedulePoll(sessionId, nextInterval);
        } catch (err) {
          if (cancelledRef.current) return;
          setPickerError(
            err instanceof Error
              ? err.message
              : 'Failed while polling Google Photos Picker session.'
          );
          setPickerPhase('idle');
        }
      }, intervalMs);
    },
    [runPickerImport]
  );

  const handleStartPicker = async (source?: 'user' | 'owner') => {
    cancelledRef.current = false;
    setPickerError(null);
    setImportProgress(null);
    setPickerPhase('starting');

    try {
      const { session } = await createPickerSession(source);
      setPickerSession(session);
      setPickerPhase('picking');

      window.open(`${session.pickerUri}/autoclose`, '_blank', 'noopener');

      const intervalMs = parsePollIntervalMs(
        session.pollingConfig?.pollInterval
      );
      schedulePoll(session.id, intervalMs);
    } catch (err) {
      setPickerError(
        err instanceof Error
          ? err.message
          : 'Failed to start Google Photos Picker.'
      );
      setPickerPhase('idle');
    }
  };

  const handleDisconnectUserPicker = async () => {
    setPickerError(null);
    try {
      await disconnectUserPicker();
      await loadData();
    } catch (err) {
      setPickerError(
        err instanceof Error
          ? err.message
          : 'Failed to disconnect Google Photos.'
      );
    }
  };

  const handleCancelPicker = async () => {
    cancelledRef.current = true;
    clearPollTimer();
    if (pickerSession) {
      await deletePickerSession(pickerSession.id).catch(() => {});
    }
    setPickerSession(null);
    setPickerPhase('idle');
  };

  const handleRoleChange = async (userId: string, nextRole: UserRole) => {
    setUpdatingUserId(userId);
    setError(null);
    try {
      const { user: updated } = await updateUserRole(userId, nextRole);
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to update user role.'
      );
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const days = Number(expiresInDays);
      const res = await createInvite({
        role: inviteRole,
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
    quotaLimit > 0
      ? Math.min(100, Math.round((quotaUsage / quotaLimit) * 100))
      : 0;

  const importPct =
    importProgress && importProgress.total > 0
      ? Math.round((importProgress.processed / importProgress.total) * 100)
      : 0;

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
              <p>
                {driveStatus?.error || 'Google Drive is not connected yet.'}
              </p>
              {driveStatus?.configured && (
                <a
                  className="btn-primary inline-btn"
                  href="/api/admin/google/connect"
                >
                  Connect Google Account
                </a>
              )}
            </div>
          )}
        </section>

        <section className="admin-section">
          <h3>Import from Google Photos</h3>
          {loading ? (
            <p className="muted">Checking Photos Picker permission...</p>
          ) : !driveStatus?.connected ? (
            <p className="muted small">
              Connect the shared Google Drive storage above before importing
              from Google Photos.
            </p>
          ) : (
            <div className="picker-box">
              {pickerError && <div className="error-banner">{pickerError}</div>}

              {pickerPhase === 'idle' && (
                <>
                  <p className="muted small" style={{ marginTop: 0 }}>
                    {driveStatus.userPickerConnected
                      ? 'Signed in with your personal Google Photos account (~1 hour session). Selected items are copied into the shared Google Drive and cached in R2.'
                      : 'Sign in with your own Google Photos account to import your photos into the shared Google Drive, or use the owner account if enabled.'}
                  </p>
                  <div className="invite-actions" style={{ flexWrap: 'wrap' }}>
                    {driveStatus.userPickerConnected ? (
                      <>
                        <button
                          type="button"
                          className="btn-primary"
                          onClick={() => handleStartPicker('user')}
                        >
                          Pick &amp; Import from My Google Photos
                        </button>
                        <a
                          className="btn-secondary"
                          href="/api/admin/picker/connect"
                        >
                          Switch Google Account
                        </a>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={handleDisconnectUserPicker}
                        >
                          Disconnect
                        </button>
                      </>
                    ) : (
                      <>
                        <a
                          className="btn-primary"
                          href="/api/admin/picker/connect"
                        >
                          Sign in with My Google Photos
                        </a>
                        {driveStatus.ownerPickerEnabled && (
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => handleStartPicker('owner')}
                          >
                            Import from Owner Google Photos
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </>
              )}

              {pickerPhase === 'starting' && (
                <p className="muted small">Creating Google Photos session...</p>
              )}

              {pickerPhase === 'picking' && pickerSession && (
                <div className="picker-waiting">
                  <p className="small" style={{ marginTop: 0 }}>
                    Select your photos in Google Photos and tap{' '}
                    <strong>Done</strong>. If the tab did not open
                    automatically, tap below:
                  </p>
                  <div className="invite-actions">
                    <a
                      className="btn-primary"
                      href={`${pickerSession.pickerUri}/autoclose`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open Google Photos Picker
                    </a>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={handleCancelPicker}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {(pickerPhase === 'importing' || pickerPhase === 'done') &&
                importProgress && (
                  <div className="picker-progress">
                    <div className="queue-row">
                      <span className="small">
                        {pickerPhase === 'importing'
                          ? `Importing ${importProgress.processed + 1} of ${importProgress.total}: ${importProgress.currentName}`
                          : `Finished — ${importProgress.imported} imported, ${importProgress.skipped} skipped, ${importProgress.failed} failed`}
                      </span>
                      <span className="small muted">{importPct}%</span>
                    </div>
                    <div className="progress-track">
                      <div
                        className="progress-fill"
                        style={{ width: `${importPct}%` }}
                      />
                    </div>
                    {importProgress.errors.length > 0 && (
                      <ul className="picker-errors">
                        {importProgress.errors.map((msg, i) => (
                          <li key={i} className="small">
                            {msg}
                          </li>
                        ))}
                      </ul>
                    )}
                    {pickerPhase === 'done' && (
                      <button
                        type="button"
                        className="btn-secondary inline-btn"
                        onClick={() =>
                          handleStartPicker(
                            driveStatus.userPickerConnected ? 'user' : 'owner'
                          )
                        }
                      >
                        Import More Photos
                      </button>
                    )}
                  </div>
                )}
            </div>
          )}
        </section>

        <section className="admin-section">
          <h3>Access Management (Users &amp; Roles)</h3>
          <p className="muted small" style={{ marginTop: 0 }}>
            <strong>Admin</strong>: full management &amp; Picker import ·{' '}
            <strong>Read &amp; Write</strong>: view, upload &amp; delete own ·{' '}
            <strong>Read Only</strong>: view &amp; download only
          </p>
          {loading ? (
            <p className="muted">Loading users...</p>
          ) : users.length === 0 ? (
            <p className="muted">No users found.</p>
          ) : (
            <ul className="invite-list">
              {users.map((u) => {
                const isSelf = u.id === currentUserId;
                return (
                  <li key={u.id} className="invite-row">
                    <div>
                      <strong>{u.displayName}</strong>{' '}
                      <span className="muted small">
                        @{u.username}
                        {isSelf ? ' (You)' : ''}
                      </span>
                    </div>
                    <div className="invite-actions">
                      <select
                        className="role-select"
                        aria-label={`Role for ${u.username}`}
                        value={u.role}
                        disabled={isSelf || updatingUserId === u.id}
                        onChange={(e) =>
                          handleRoleChange(u.id, e.target.value as UserRole)
                        }
                      >
                        <option value="readonly">Read Only</option>
                        <option value="readwrite">Read &amp; Write</option>
                        <option value="admin">Admin</option>
                      </select>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="admin-section">
          <h3>Family Invite Codes</h3>
          <form className="invite-form" onSubmit={handleCreateInvite}>
            <label>
              <span>Role</span>
              <select
                className="role-select"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as UserRole)}
              >
                <option value="readonly">Read Only</option>
                <option value="readwrite">Read &amp; Write</option>
                <option value="admin">Admin</option>
              </select>
            </label>
            <label>
              <span>Max uses</span>
              <input
                type="number"
                min={1}
                max={100}
                value={maxUses}
                onChange={(e) =>
                  setMaxUses(Math.max(1, Number(e.target.value) || 1))
                }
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
                    <code className="invite-code">{inv.code}</code>{' '}
                    <em className="role-badge">{formatRoleLabel(inv.role)}</em>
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
