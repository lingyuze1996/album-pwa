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
import { useI18n } from '../i18n/useI18n';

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

export default function AdminPanel({
  currentUserId,
  onClose,
  onImported,
}: Props) {
  const { t, dateLocale, formatError } = useI18n();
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

  const formatRoleLabel = (role: UserRole): string => {
    switch (role) {
      case 'admin':
        return t.roleAdmin;
      case 'readwrite':
        return t.roleReadWrite;
      case 'readonly':
        return t.roleReadOnly;
    }
  };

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
      setError(formatError(err, 'Failed to load admin data.'));
    } finally {
      setLoading(false);
    }
  }, [formatError]);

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
            const msg = formatError(err, 'Import failed');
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
        setPickerError(formatError(err, 'Failed to import picked items.'));
        setPickerPhase('idle');
      }
    },
    [formatError, loadData, onImported]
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
            formatError(err, 'Failed while polling Google Photos Picker session.')
          );
          setPickerPhase('idle');
        }
      }, intervalMs);
    },
    [formatError, runPickerImport]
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
      setPickerError(formatError(err, 'Failed to start Google Photos Picker.'));
      setPickerPhase('idle');
    }
  };

  const handleDisconnectUserPicker = async () => {
    setPickerError(null);
    try {
      await disconnectUserPicker();
      await loadData();
    } catch (err) {
      setPickerError(formatError(err, 'Failed to disconnect Google Photos.'));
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
      setError(formatError(err, 'Failed to update user role.'));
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
      setError(formatError(err, 'Failed to create invite code.'));
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteInvite = async (code: string) => {
    try {
      await deleteInvite(code);
      setInvites((prev) => prev.filter((i) => i.code !== code));
    } catch (err) {
      setError(formatError(err, 'Failed to revoke invite code.'));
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
          <h2>{t.adminPanelTitle}</h2>
          <button type="button" className="btn-secondary" onClick={onClose}>
            {t.close}
          </button>
        </div>

        {error && <div className="error-banner">{error}</div>}

        <section className="admin-section">
          <h3>{t.googleDriveHeading}</h3>
          {loading ? (
            <p className="muted">{t.checkingDrive}</p>
          ) : driveStatus?.connected ? (
            <div className="drive-status ok">
              <div className="drive-status-row">
                <strong>{t.connected}</strong>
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
                    {t.storageUsage(
                      formatQuotaBytes(driveStatus.storageQuota?.usage),
                      formatQuotaBytes(driveStatus.storageQuota?.limit),
                      quotaPct
                    )}
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="drive-status warn">
              <p>{driveStatus?.error || t.driveNotConnected}</p>
              {driveStatus?.configured && (
                <a
                  className="btn-primary inline-btn"
                  href="/api/admin/google/connect"
                >
                  {t.connectGoogleAccount}
                </a>
              )}
            </div>
          )}
        </section>

        <section className="admin-section">
          <h3>{t.pickerHeading}</h3>
          {loading ? (
            <p className="muted">{t.checkingPicker}</p>
          ) : !driveStatus?.connected ? (
            <p className="muted small">{t.pickerNeedDrive}</p>
          ) : (
            <div className="picker-box">
              {pickerError && <div className="error-banner">{pickerError}</div>}

              {pickerPhase === 'idle' && (
                <>
                  <p className="muted small" style={{ marginTop: 0 }}>
                    {driveStatus.userPickerConnected
                      ? t.pickerUserConnectedDesc
                      : t.pickerNotConnectedDesc}
                  </p>
                  <div className="invite-actions" style={{ flexWrap: 'wrap' }}>
                    {driveStatus.userPickerConnected ? (
                      <>
                        <button
                          type="button"
                          className="btn-primary"
                          onClick={() => handleStartPicker('user')}
                        >
                          {t.pickFromMyPhotos}
                        </button>
                        <a
                          className="btn-secondary"
                          href="/api/admin/picker/connect"
                        >
                          {t.switchGoogleAccount}
                        </a>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={handleDisconnectUserPicker}
                        >
                          {t.disconnect}
                        </button>
                      </>
                    ) : (
                      <>
                        <a
                          className="btn-primary"
                          href="/api/admin/picker/connect"
                        >
                          {t.signInMyPhotos}
                        </a>
                        {driveStatus.ownerPickerEnabled && (
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => handleStartPicker('owner')}
                          >
                            {t.importFromOwnerPhotos}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </>
              )}

              {pickerPhase === 'starting' && (
                <p className="muted small">{t.pickerStarting}</p>
              )}

              {pickerPhase === 'picking' && pickerSession && (
                <div className="picker-waiting">
                  <p className="small" style={{ marginTop: 0 }}>
                    {t.pickerWaiting}
                  </p>
                  <div className="invite-actions">
                    <a
                      className="btn-primary"
                      href={`${pickerSession.pickerUri}/autoclose`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t.openPhotosPicker}
                    </a>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={handleCancelPicker}
                    >
                      {t.cancel}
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
                          ? t.pickerImporting(
                              importProgress.processed + 1,
                              importProgress.total,
                              importProgress.currentName
                            )
                          : t.pickerFinished(
                              importProgress.imported,
                              importProgress.skipped,
                              importProgress.failed
                            )}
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
                        {t.importMorePhotos}
                      </button>
                    )}
                  </div>
                )}
            </div>
          )}
        </section>

        <section className="admin-section">
          <h3>{t.accessMgmtHeading}</h3>
          <p className="muted small" style={{ marginTop: 0 }}>
            {t.accessMgmtLegend}
          </p>
          {loading ? (
            <p className="muted">{t.loadingUsers}</p>
          ) : users.length === 0 ? (
            <p className="muted">{t.noUsersFound}</p>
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
                        {isSelf ? t.youSuffix : ''}
                      </span>
                    </div>
                    <div className="invite-actions">
                      <select
                        className="role-select"
                        aria-label={t.roleForUser(u.username)}
                        value={u.role}
                        disabled={isSelf || updatingUserId === u.id}
                        onChange={(e) =>
                          handleRoleChange(u.id, e.target.value as UserRole)
                        }
                      >
                        <option value="readonly">{t.roleReadOnly}</option>
                        <option value="readwrite">{t.roleReadWrite}</option>
                        <option value="admin">{t.roleAdmin}</option>
                      </select>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="admin-section">
          <h3>{t.invitesHeading}</h3>
          <form className="invite-form" onSubmit={handleCreateInvite}>
            <label>
              <span>{t.roleLabel}</span>
              <select
                className="role-select"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as UserRole)}
              >
                <option value="readonly">{t.roleReadOnly}</option>
                <option value="readwrite">{t.roleReadWrite}</option>
                <option value="admin">{t.roleAdmin}</option>
              </select>
            </label>
            <label>
              <span>{t.maxUsesLabel}</span>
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
              <span>{t.expiresDaysLabel}</span>
              <input
                type="number"
                min={0}
                max={365}
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(e.target.value)}
                placeholder={t.neverPlaceholder}
              />
            </label>
            <button type="submit" className="btn-primary" disabled={creating}>
              {creating ? t.creating : t.generateCode}
            </button>
          </form>

          {invites.length === 0 ? (
            <p className="muted">{t.noInvitesYet}</p>
          ) : (
            <ul className="invite-list">
              {invites.map((inv) => (
                <li key={inv.code} className="invite-row">
                  <div>
                    <code className="invite-code">{inv.code}</code>{' '}
                    <em className="role-badge">{formatRoleLabel(inv.role)}</em>
                    <span className="muted small">
                      {' '}
                      · {t.inviteUsage(inv.usesCount, inv.maxUses)} ·{' '}
                      {inv.expiresAt
                        ? t.inviteExpires(
                            new Date(inv.expiresAt).toLocaleDateString(
                              dateLocale
                            )
                          )
                        : t.inviteNoExpiry}
                    </span>
                  </div>
                  <div className="invite-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => handleCopy(inv.code)}
                    >
                      {copiedCode === inv.code ? t.copied : t.copy}
                    </button>
                    <button
                      type="button"
                      className="btn-danger"
                      onClick={() => handleDeleteInvite(inv.code)}
                    >
                      {t.revoke}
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
