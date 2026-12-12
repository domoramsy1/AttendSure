import { requireOptionalNativeModule } from 'expo-modules-core';

export interface SavedDownloadResult {
  uri: string;
  filename: string;
  displayPath: string;
}

interface AttendSureDownloadsNativeModule {
  saveBase64ToDownloads(
    base64Data: string,
    filename: string,
    mimeType: string
  ): Promise<SavedDownloadResult>;
  openFile(uriString: string, mimeType: string): Promise<boolean>;
  shareFile(uriString: string, mimeType: string, title: string): Promise<boolean>;
}

const nativeModule =
  requireOptionalNativeModule<AttendSureDownloadsNativeModule>('AttendSureDownloads');

export const isDirectDownloadsAvailable = (): boolean => Boolean(nativeModule);

export async function saveBase64DirectlyToDownloads(
  base64Data: string,
  filename: string,
  mimeType: string
): Promise<SavedDownloadResult | null> {
  if (!nativeModule) return null;
  return nativeModule.saveBase64ToDownloads(base64Data, filename, mimeType);
}

export async function openDownloadedNativeFile(
  uriString: string,
  mimeType: string
): Promise<boolean> {
  if (!nativeModule) return false;
  return nativeModule.openFile(uriString, mimeType);
}

export async function shareDownloadedNativeFile(
  uriString: string,
  mimeType: string,
  title: string
): Promise<boolean> {
  if (!nativeModule) return false;
  return nativeModule.shareFile(uriString, mimeType, title);
}
