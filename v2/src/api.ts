import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { openPath } from '@tauri-apps/plugin-opener';
import { check } from '@tauri-apps/plugin-updater';
import {
  AppSettings,
  DownloadRequest,
  isTauriRuntime,
  LicenseDetails,
  LicenseStatus,
  LogPayload,
  ProgressPayload,
  ResetRequestInfo,
  webRuntime,
} from './webRuntime';

export type {
  AppSettings,
  DownloadRequest,
  LicenseDetails,
  LicenseStatus,
  LogPayload,
  ProgressPayload,
  ResetRequestInfo,
};

export const api = {
  isDesktop: () => isTauriRuntime(),

  autoValidateLicense: () =>
    isTauriRuntime()
      ? invoke<LicenseStatus | null>('auto_validate_saved_license')
      : webRuntime.autoValidateLicense(),

  activateLicense: (key: string) =>
    isTauriRuntime()
      ? invoke<LicenseStatus>('activate_license', { key })
      : webRuntime.activateLicense(key),

  getLicenseDetails: (ackResetId?: string | null) =>
    isTauriRuntime()
      ? invoke<LicenseDetails>('get_license_details', { ackResetId: ackResetId ?? null })
      : webRuntime.getLicenseDetails(ackResetId),

  requestDeviceReset: (reason: string) =>
    isTauriRuntime()
      ? invoke<ResetRequestInfo>('request_device_reset', { reason })
      : webRuntime.requestDeviceReset(reason),

  loadSettings: () =>
    isTauriRuntime()
      ? invoke<AppSettings>('load_settings')
      : webRuntime.loadSettings(),

  saveSettings: (value: AppSettings) =>
    isTauriRuntime()
      ? invoke<void>('save_settings', { value })
      : webRuntime.saveSettings(value),

  startDownload: (req: DownloadRequest) =>
    isTauriRuntime()
      ? invoke<void>('start_download', { req })
      : webRuntime.startDownload(req),

  cancelDownload: (id: string) =>
    isTauriRuntime()
      ? invoke<boolean>('cancel_download', { id })
      : webRuntime.cancelDownload(id),

  onProgress: (cb: (p: ProgressPayload) => void) =>
    isTauriRuntime()
      ? listen<ProgressPayload>('download-progress', (e) => cb(e.payload))
      : webRuntime.onProgress(cb),

  onLog: (cb: (l: LogPayload) => void) =>
    isTauriRuntime()
      ? listen<LogPayload>('download-log', (e) => cb(e.payload))
      : webRuntime.onLog(cb),

  openFolder: async (folder: string): Promise<boolean> => {
    if (isTauriRuntime()) {
      await openPath(folder);
      return true;
    }
    return false;
  },

  pickFolder: async (defaultPath: string): Promise<string | null> => {
    if (isTauriRuntime()) {
      const picked = await open({ directory: true, defaultPath });
      return typeof picked === 'string' ? picked : null;
    }
    return null;
  },

  checkAppUpdates: async (): Promise<{ version: string; downloadAndInstall: () => Promise<void> } | null> => {
    if (isTauriRuntime()) {
      return await check();
    }
    return null;
  },
};
