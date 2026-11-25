import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { openPath, openUrl } from '@tauri-apps/plugin-opener';
import { check } from '@tauri-apps/plugin-updater';
import {
  AppSettings,
  DownloadRequest,
  HistoryEntry,
  isTauriRuntime,
  LibrarySyncPayload,
  LibraryVideo,
  LicenseDetails,
  LicenseStatus,
  loadStoredHistory,
  LogPayload,
  MandatoryUpdateInfo,
  ProgressPayload,
  QueueItem,
  ReferralRedeemResponse,
  ReferralStatus,
  ResetRequestInfo,
  saveStoredHistory,
  TrimRange,
  UiPreferences,
  UpdateCleanupReport,
  webRuntime,
} from './webRuntime';

export type {
  AppSettings,
  DownloadRequest,
  HistoryEntry,
  LibrarySyncPayload,
  LibraryVideo,
  LicenseDetails,
  LicenseStatus,
  LogPayload,
  MandatoryUpdateInfo,
  ProgressPayload,
  QueueItem,
  ReferralRedeemResponse,
  ReferralStatus,
  ResetRequestInfo,
  TrimRange,
  UiPreferences,
  UpdateCleanupReport,
};

export interface CloudPreferencesPayload {
  revision: number;
  quality: number;
  names: string[];
}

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

  consumeReferralCredit: (url: string) =>
    isTauriRuntime()
      ? invoke<ReferralStatus>('consume_referral_credit', { url })
      : webRuntime.consumeReferralCredit(url),

  setPreviewAccessMode: (mode: 'licensed' | 'referral') => {
    if (!isTauriRuntime()) webRuntime.setPreviewAccessMode(mode);
  },

  consumeTamperWarning: (): string | null =>
    isTauriRuntime() ? null : webRuntime.consumeTamperWarning(),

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

  syncPreferences: async (
    local: CloudPreferencesPayload,
    writeLocal: boolean
  ): Promise<CloudPreferencesPayload | null> => {
    if (!isTauriRuntime()) return local;
    try {
      return await invoke<CloudPreferencesPayload>('sync_preferences', {
        local,
        writeLocal,
      });
    } catch {
      return null;
    }
  },

  loadLibrary: () =>
    isTauriRuntime()
      ? invoke<LibraryVideo[]>('load_library')
      : webRuntime.loadLibrary(),

  syncLibrary: () =>
    isTauriRuntime()
      ? invoke<LibrarySyncPayload>('sync_library_with_disk')
      : webRuntime.syncLibrary(),

  deleteLibraryVideo: (idOrPath: string) =>
    isTauriRuntime()
      ? invoke<LibrarySyncPayload>('delete_library_video', { target: idOrPath })
      : webRuntime.deleteLibraryVideo(idOrPath),

  trimLibraryVideo: (
    target: string,
    startSecs: number,
    endSecs: number,
    replaceOriginal: boolean
  ) =>
    isTauriRuntime()
      ? invoke<LibraryVideo>('trim_library_video', {
          target,
          startSecs,
          endSecs,
          replaceOriginal,
        })
      : webRuntime.trimLibraryVideo(target, startSecs, endSecs, replaceOriginal),

  getMediaSrc: (filePath: string, cacheBust?: number): string => {
    if (!isTauriRuntime() || !filePath.trim()) return '';
    const base = convertFileSrc(filePath);
    return cacheBust ? `${base}${base.includes('?') ? '&' : '?'}v=${cacheBust}` : base;
  },

  getAutoStartup: () =>
    isTauriRuntime()
      ? invoke<boolean>('get_auto_startup')
      : webRuntime.getAutoStartup(),

  setAutoStartup: (enabled: boolean) =>
    isTauriRuntime()
      ? invoke<boolean>('set_auto_startup', { enabled })
      : webRuntime.setAutoStartup(enabled),

  cleanupOldUpdateFiles: () =>
    isTauriRuntime()
      ? invoke<UpdateCleanupReport>('cleanup_old_update_files')
      : webRuntime.cleanupOldUpdateFiles(),

  simulateExternalExplorerDelete: (filePath: string) =>
    webRuntime.simulateExternalExplorerDelete(filePath),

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

  onLibrarySynced: (cb: (payload: LibrarySyncPayload) => void) =>
    isTauriRuntime()
      ? listen<LibrarySyncPayload>('library-synced', (e) => cb(e.payload))
      : webRuntime.onLibrarySynced(cb),

  onUpdateLockout: (cb: (info: MandatoryUpdateInfo) => void) =>
    isTauriRuntime()
      ? listen<MandatoryUpdateInfo>('update-lockout', (e) => cb(e.payload))
      : webRuntime.onUpdateLockout(cb),

  onSecurityAlert: (cb: (message: string) => void) =>
    isTauriRuntime()
      ? listen<string>('security-alert', (e) => cb(e.payload))
      : Promise.resolve(() => {}),

  openFolder: async (folder: string): Promise<{ ok: boolean; error?: string }> => {
    if (isTauriRuntime()) {
      try {
        await invoke<void>('open_folder', { folder });
        return { ok: true };
      } catch (nativeErr) {
        try {
          await openPath(folder);
          return { ok: true };
        } catch (pluginErr) {
          const msg =
            nativeErr instanceof Error
              ? nativeErr.message
              : pluginErr instanceof Error
                ? pluginErr.message
                : String(nativeErr);
          return { ok: false, error: msg };
        }
      }
    }
    return { ok: false };
  },

  revealInExplorer: async (filePath: string, fallbackFolder?: string): Promise<{ ok: boolean; error?: string }> => {
    if (isTauriRuntime()) {
      try {
        await invoke<void>('reveal_in_explorer', {
          filePath,
          fallbackFolder: fallbackFolder ?? null,
        });
        return { ok: true };
      } catch (err) {
        if (fallbackFolder) {
          return api.openFolder(fallbackFolder);
        }
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    return { ok: false };
  },

  openMediaFile: async (filePath: string): Promise<{ ok: boolean; error?: string }> => {
    if (isTauriRuntime()) {
      try {
        await invoke<void>('open_media_file', { filePath });
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
    return { ok: false };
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

  pickFolder: async (defaultPath: string): Promise<{ path: string | null; error?: string }> => {
    if (isTauriRuntime()) {
      try {
        // Ensure default path exists so Windows folder dialog never aborts on a missing folder
        let resolvedDefault: string | undefined = defaultPath?.trim() || undefined;
        if (resolvedDefault) {
          try {
            resolvedDefault = await invoke<string>('ensure_folder_exists', { folder: resolvedDefault });
          } catch {
            resolvedDefault = undefined;
          }
        }
        const picked = await open({
          directory: true,
          multiple: false,
          defaultPath: resolvedDefault,
          title: 'Select download folder',
        });
        if (typeof picked === 'string' && picked.trim()) {
          return { path: picked };
        }
        return { path: null };
      } catch (err) {
        return {
          path: null,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
    return { path: null };
  },

  checkMandatoryUpdate: async (): Promise<MandatoryUpdateInfo> => {
    if (isTauriRuntime()) {
      return invoke<MandatoryUpdateInfo>('check_mandatory_update');
    }
    return webRuntime.checkMandatoryUpdate();
  },

  getUpdateLockout: async (): Promise<MandatoryUpdateInfo | null> => {
    if (isTauriRuntime()) {
      return invoke<MandatoryUpdateInfo | null>('get_update_lockout');
    }
    return webRuntime.getUpdateLockout();
  },

  checkAppUpdates: async (): Promise<{ version: string; downloadAndInstall: () => Promise<void> } | null> => {
    if (isTauriRuntime()) {
      return await check();
    }
    return null;
  },

  setFloatingMode: (enabled: boolean): Promise<boolean> =>
    isTauriRuntime()
      ? invoke<boolean>('set_floating_mode', { enabled })
      : webRuntime.setFloatingMode(enabled),
};
