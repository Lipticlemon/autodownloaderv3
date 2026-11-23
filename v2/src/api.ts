import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { openPath, openUrl } from '@tauri-apps/plugin-opener';
import { check } from '@tauri-apps/plugin-updater';
import {
  AppSettings,
  DownloadRequest,
  HistoryEntry,
  isTauriRuntime,
  LicenseDetails,
  LicenseStatus,
  loadStoredHistory,
  LogPayload,
  ProgressPayload,
  QueueItem,
  ReferralRedeemResponse,
  ReferralStatus,
  ResetRequestInfo,
  saveStoredHistory,
  TrimRange,
  webRuntime,
} from './webRuntime';

export type {
  AppSettings,
  DownloadRequest,
  HistoryEntry,
  LicenseDetails,
  LicenseStatus,
  LogPayload,
  ProgressPayload,
  QueueItem,
  ReferralRedeemResponse,
  ReferralStatus,
  ResetRequestInfo,
  TrimRange,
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

  getReferralStatus: () =>
    isTauriRuntime()
      ? invoke<ReferralStatus>('get_referral_status')
      : webRuntime.getReferralStatus(),

  redeemReferralCode: (code: string) =>
    isTauriRuntime()
      ? invoke<ReferralRedeemResponse>('redeem_referral_code', { code })
      : webRuntime.redeemReferralCode(code),

  consumeReferralCredit: () =>
    isTauriRuntime()
      ? invoke<ReferralStatus>('consume_referral_credit')
      : webRuntime.consumeReferralCredit(),

  loadHistory: () => loadStoredHistory(),

  saveHistory: (entries: HistoryEntry[]) => saveStoredHistory(entries),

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

  openExternalUrl: async (url: string): Promise<boolean> => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:') return false;
      if (isTauriRuntime()) {
        await openUrl(parsed.toString());
        return true;
      }
      return false;
    } catch {
      return false;
    }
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
