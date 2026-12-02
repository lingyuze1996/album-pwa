import type { StorageProviderName } from '../../../types/metadata';

export interface UploadInitParams {
  filename: string;
  mimeType: string;
  totalBytes: number;
  takenAt: number;
  mediaId: string;
  origin?: string | null;
}

export interface VerifiedFile {
  providerFileId: string;
  size: number;
  mimeType?: string;
}

export interface StorageProvider {
  readonly name: StorageProviderName;
  initDirectUpload(
    env: Env,
    params: UploadInitParams
  ): Promise<{ uploadUrl: string }>;
  verifyUploadedFile(
    env: Env,
    providerFileId: string
  ): Promise<VerifiedFile | null>;
  fetchStream(
    env: Env,
    providerFileId: string,
    rangeHeader?: string | null
  ): Promise<Response>;
  deleteFile(env: Env, providerFileId: string): Promise<void>;
}
