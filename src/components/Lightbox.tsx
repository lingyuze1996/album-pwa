import { useEffect, useState } from 'react';
import type { MediaItem } from '../../types/metadata';
import { useI18n } from '../i18n/useI18n';
import { getOriginalUrl, getPreviewUrl } from '../utils/assetsUrlMapper';

type Props = {
  items: MediaItem[];
  index: number;
  onClose: () => void;
  onNavigate: (nextIndex: number) => void;
  onDelete: (item: MediaItem) => Promise<void>;
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let unit = 0;
  while (val >= 1024 && unit < units.length - 1) {
    val /= 1024;
    unit++;
  }
  return `${val.toFixed(val >= 10 ? 1 : 2)} ${units[unit]}`;
}

function formatDuration(ms: number | null): string | null {
  if (ms == null) return null;
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export default function Lightbox({
  items,
  index,
  onClose,
  onNavigate,
  onDelete,
}: Props) {
  const { t, dateLocale } = useI18n();
  const item = items[index];
  const [deleting, setDeleting] = useState(false);
  const [fallbackOriginal, setFallbackOriginal] = useState(false);

  const hasPrev = index > 0;
  const hasNext = index < items.length - 1;

  useEffect(() => {
    setFallbackOriginal(false);
  }, [item?.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && hasPrev) onNavigate(index - 1);
      if (e.key === 'ArrowRight' && hasNext) onNavigate(index + 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [index, hasPrev, hasNext, onClose, onNavigate]);

  if (!item) return null;

  const handleDeleteClick = async () => {
    if (!window.confirm(t.deleteConfirm(item.name))) {
      return;
    }
    setDeleting(true);
    try {
      await onDelete(item);
    } finally {
      setDeleting(false);
    }
  };

  const durationLabel = formatDuration(item.durationMs);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div className="lightbox" onClick={(e) => e.stopPropagation()}>
        <div className="lightbox-topbar">
          <div className="lightbox-title" title={item.name}>
            {item.name}
          </div>
          <div className="lightbox-actions">
            <a
              className="btn-secondary"
              href={getOriginalUrl(item.id, true)}
              download={item.name}
            >
              {t.downloadOriginal}
            </a>
            {item.canDelete && (
              <button
                type="button"
                className="btn-danger"
                disabled={deleting}
                onClick={handleDeleteClick}
              >
                {deleting ? t.deleting : t.delete}
              </button>
            )}
            <button
              type="button"
              className="btn-secondary"
              onClick={onClose}
              aria-label={t.close}
            >
              {t.close}
            </button>
          </div>
        </div>

        <div className="lightbox-stage">
          {hasPrev && (
            <button
              type="button"
              className="lightbox-nav prev"
              onClick={() => onNavigate(index - 1)}
              aria-label={t.prev}
            >
              ‹
            </button>
          )}

          {item.mediaKind === 'video' ? (
            <video
              key={item.id}
              src={getOriginalUrl(item.id)}
              controls
              autoPlay
              playsInline
              className="lightbox-media"
            />
          ) : (
            <img
              key={item.id}
              src={
                fallbackOriginal || !item.hasPreview
                  ? getOriginalUrl(item.id)
                  : getPreviewUrl(item.id)
              }
              alt={item.name}
              className="lightbox-media"
              onError={() => setFallbackOriginal(true)}
            />
          )}

          {hasNext && (
            <button
              type="button"
              className="lightbox-nav next"
              onClick={() => onNavigate(index + 1)}
              aria-label={t.next}
            >
              ›
            </button>
          )}
        </div>

        <div className="lightbox-meta">
          <span>{t.uploadedBy(item.uploaderName)}</span>
          <span>
            {t.takenAt(new Date(item.takenAt).toLocaleString(dateLocale))}
          </span>
          <span>{formatBytes(item.size)}</span>
          {item.width && item.height && (
            <span>
              {item.width} × {item.height}
            </span>
          )}
          {durationLabel && <span>{durationLabel}</span>}
        </div>
      </div>
    </div>
  );
}
