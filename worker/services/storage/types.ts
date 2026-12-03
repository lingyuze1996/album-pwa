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

export interface ServerUploadParams {
  filename: string;
  mimeType: string;
  takenAt: number;
  mediaId: string;
}

export interface StorageProvider {
  readonly name: StorageProviderName;
  initDirectUpload(
    env: Env,
    params: UploadInitParams
  ): Promise<{ uploadUrl: string }>;
  uploadFromResponse(
    env: Env,
    params: ServerUploadParams,
    upstream: Response
  ): Promise<VerifiedFile>;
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
