export type MediaKind = 'image' | 'video';

export type StorageProviderName = 'google_drive' | 'r2';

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
