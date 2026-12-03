export type MediaKind = 'image' | 'video';

export type StorageProviderName = 'google_drive' | 'r2';

export const DERIVATIVE_LIMITS = {
  thumbMaxSide: 400,
  thumbMaxBytes: 512 * 1024, // 512 KiB
  previewMaxSide: 1600,
  previewMaxBytes: Math.floor(2.5 * 1024 * 1024), // 2.5 MiB
} as const;

export interface MediaItem {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  mediaKind: MediaKind;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  takenAt: number;
  uploadedBy: string;
  uploaderName: string;
  hasThumb: boolean;
  hasPreview: boolean;
  createdAt: number;
  canDelete: boolean;
}

export interface ListMediaResponse {
  items: MediaItem[];
  total: number;
  page: number;
  pageSize: number;
}
