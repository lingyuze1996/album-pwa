import type { StorageProviderName } from '../../../types/metadata';
import { googleDriveProvider } from './googleDrive';
import type { StorageProvider } from './types';

export function getStorageProvider(
  name: StorageProviderName = 'google_drive'
): StorageProvider {
  switch (name) {
    case 'google_drive':
      return googleDriveProvider;
    default:
      throw new Error(`Unsupported storage provider: ${name}`);
  }
}

export type {
  ServerUploadParams,
  StorageProvider,
  UploadInitParams,
  VerifiedFile,
} from './types';
