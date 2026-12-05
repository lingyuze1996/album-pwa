import { useCallback, useEffect, useRef, useState } from 'react';
import './App.css';
import type { MediaItem } from '../types/metadata';
import type { User } from '../types/user';
import {
  deleteMedia,
  listMedia,
  uploadFileWithProgress,
  type UploadProgressEvent,
} from './actions/api';
import AdminPanel from './components/AdminPanel';
import Lightbox from './components/Lightbox';
import { useI18n } from './i18n/useI18n';
import { getThumbnailUrl } from './utils/assetsUrlMapper';
import { isSupportedMediaFile } from './utils/mediaProcessor';

type Props = {
  user: User;
  onSignOut: () => Promise<void>;
};

interface UploadQueueItem {
  localId: string;
  name: string;
  stage: UploadProgressEvent['stage'] | 'done' | 'error';
  percent: number;
  error?: string;
}

function formatDurationBadge(ms: number | null, fallback: string): string {
  if (ms == null) return fallback;
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function App({ user, onSignOut }: Props) {
  const { t, dateLocale, toggleLocale, formatError } = useI18n();
  const [items, setItems] = useState<MediaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(24);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [showAdmin, setShowAdmin] = useState(() => {
    if (user.role !== 'admin') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('openAdmin') === 'picker';
  });
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('openAdmin')) {
      params.delete('openAdmin');
      const qs = params.toString();
      const cleanUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', cleanUrl);
    }
  }, []);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const refresh = useCallback(
    async (targetPage = page, targetPageSize = pageSize) => {
      setLoadingList(true);
      setListError(null);
      try {
        const res = await listMedia({
          page: targetPage,
          pageSize: targetPageSize,
        });
        setItems(res.items);
        setTotal(res.total);
      } catch (err) {
        setListError(formatError(err, 'Failed to load media.'));
      } finally {
        setLoadingList(false);
      }
    },
    [formatError, page, pageSize]
  );

  useEffect(() => {
    refresh(page, pageSize);
  }, [page, pageSize, refresh]);

  const startUploads = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter(isSupportedMediaFile);
    if (files.length === 0) return;

    const entries = files.map((file) => ({
      file,
      localId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    }));

    setQueue((prev) => [
      ...entries.map((e) => ({
        localId: e.localId,
        name: e.file.name,
        stage: 'processing' as const,
        percent: 0,
      })),
      ...prev,
    ]);

    let anySucceeded = false;

    for (const entry of entries) {
      try {
        await uploadFileWithProgress(entry.file, (ev) => {
          setQueue((prev) =>
            prev.map((q) =>
              q.localId === entry.localId
                ? { ...q, stage: ev.stage, percent: ev.percent }
                : q
            )
          );
        });
        anySucceeded = true;
        setQueue((prev) =>
          prev.map((q) =>
            q.localId === entry.localId
              ? { ...q, stage: 'done', percent: 100 }
              : q
          )
        );
      } catch (err) {
        const message = formatError(err, 'Upload failed.');
        setQueue((prev) =>
          prev.map((q) =>
            q.localId === entry.localId
              ? { ...q, stage: 'error', error: message }
              : q
          )
        );
      }
    }

    if (anySucceeded) {
      setPage(1);
      await refresh(1, pageSize);
    }
  };

  const handleDelete = async (item: MediaItem) => {
    await deleteMedia(item.id);
    setLightboxIndex(null);
    await refresh(page, pageSize);
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const activeUploads = queue.filter(
    (q) => q.stage !== 'done' && q.stage !== 'error'
  ).length;
  const canWrite = user.role === 'admin' || user.role === 'readwrite';
  const roleLabel =
    user.role === 'admin'
      ? t.roleAdmin
      : user.role === 'readwrite'
        ? t.roleReadWrite
        : t.roleReadOnly;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <h1>{t.brand}</h1>
          <span className="muted small">{t.itemCount(total)}</span>
        </div>

        <div className="topbar-actions">
          <span className="user-pill">
            {user.displayName}
            <em className="role-badge">{roleLabel}</em>
          </span>
          <button
            type="button"
            className="btn-secondary lang-toggle"
            onClick={toggleLocale}
          >
            {t.switchLanguageLabel}
          </button>
          {user.role === 'admin' && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setShowAdmin(true)}
            >
              {t.adminButton}
            </button>
          )}
          <button type="button" className="btn-secondary" onClick={onSignOut}>
            {t.signOut}
          </button>
        </div>
      </header>

      <main className="main-content">
        {canWrite && (
          <section
            className={isDragging ? 'upload-zone dragging' : 'upload-zone'}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files.length > 0) {
                startUploads(e.dataTransfer.files);
              }
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,video/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  startUploads(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <div>
              <strong>{t.uploadTitle}</strong>
              <p className="muted small">{t.uploadSubtitle}</p>
            </div>
            <button
              type="button"
              className="btn-primary"
              onClick={() => fileInputRef.current?.click()}
            >
              {activeUploads > 0
                ? t.uploadingCount(activeUploads)
                : t.chooseFiles}
            </button>
          </section>
        )}

        {canWrite && queue.length > 0 && (
          <section className="upload-queue">
            <div className="queue-header">
              <span className="small">{t.uploadActivity(queue.length)}</span>
              {activeUploads === 0 && (
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => setQueue([])}
                >
                  {t.clear}
                </button>
              )}
            </div>
            <ul>
              {queue.map((item) => (
                <li key={item.localId} className={`queue-item ${item.stage}`}>
                  <div className="queue-row">
                    <span className="queue-name">{item.name}</span>
                    <span className="small muted">
                      {item.stage === 'processing' && t.stageProcessing}
                      {item.stage === 'uploading' && `${item.percent}%`}
                      {item.stage === 'finalizing' && t.stageFinalizing}
                      {item.stage === 'done' && t.stageDone}
                      {item.stage === 'error' && (item.error || t.stageFailed)}
                    </span>
                  </div>
                  {item.stage !== 'error' && (
                    <div className="progress-track">
                      <div
                        className="progress-fill"
                        style={{ width: `${item.percent}%` }}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {listError && <div className="error-banner">{listError}</div>}

        <section className="gallery-section">
          <div className="gallery-controls">
            <label className="small">
              {t.perPage}
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value) || 24);
                  setPage(1);
                }}
              >
                <option value={12}>12</option>
                <option value={24}>24</option>
                <option value={48}>48</option>
                <option value={96}>96</option>
              </select>
            </label>

            <div className="pager">
              <button
                type="button"
                className="btn-secondary"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                {t.prev}
              </button>
              <span className="small muted">{t.pageOf(page, totalPages)}</span>
              <button
                type="button"
                className="btn-secondary"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                {t.next}
              </button>
            </div>
          </div>

          {loadingList && items.length === 0 ? (
            <p className="muted empty-state">{t.loadingTimeline}</p>
          ) : items.length === 0 ? (
            <p className="muted empty-state">
              {canWrite ? t.emptyTimelineWrite : t.emptyTimelineReadOnly}
            </p>
          ) : (
            <div className="media-grid">
              {items.map((item, idx) => (
                <button
                  type="button"
                  key={item.id}
                  className="media-tile"
                  onClick={() => setLightboxIndex(idx)}
                >
                  {item.hasThumb ? (
                    <img
                      src={getThumbnailUrl(item.id)}
                      alt={item.name}
                      loading="lazy"
                      className="tile-img"
                    />
                  ) : (
                    <div className="tile-placeholder">
                      <span>{item.mediaKind === 'video' ? '▶' : '🖼'}</span>
                      <span className="small">{item.name}</span>
                    </div>
                  )}

                  {item.mediaKind === 'video' && (
                    <span className="video-badge">
                      ▶{' '}
                      {formatDurationBadge(
                        item.durationMs,
                        t.videoBadgeFallback
                      )}
                    </span>
                  )}

                  <div className="tile-overlay">
                    <span className="tile-date">
                      {new Date(item.takenAt).toLocaleDateString(dateLocale)}
                    </span>
                    <span className="tile-uploader">{item.uploaderName}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </main>

      {lightboxIndex !== null && (
        <Lightbox
          items={items}
          index={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onNavigate={setLightboxIndex}
          onDelete={handleDelete}
        />
      )}

      {showAdmin && (
        <AdminPanel
          currentUserId={user.id}
          onClose={() => setShowAdmin(false)}
          onImported={() => {
            setPage(1);
            refresh(1, pageSize);
          }}
        />
      )}
    </div>
  );
}

export default App;
