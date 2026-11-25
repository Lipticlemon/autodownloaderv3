import { VisitorPlatform } from './releases';

export type ShowcaseLayout = 'both' | 'windows' | 'android';
export type ShowcaseScreen = 'downloader' | 'library' | 'floating';
export type ShowcaseTheme = 'dark' | 'light';
export type ShowcasePresetId = 'youtube' | 'instagram' | 'tiktok' | 'mp3';

export interface ShowcaseLibraryClip {
  id: string;
  title: string;
  filename: string;
  platform: 'YouTube' | 'Instagram' | 'TikTok' | 'Audio';
  durationSec: number;
  sizeLabel: string;
  codecLabel: string;
  accentColor: string;
}

export interface ShowcasePreset {
  id: ShowcasePresetId;
  label: string;
  platformKey: 'youtube' | 'instagram' | 'tiktok' | 'all';
  platformAccent: string;
  url: string;
  title: string;
  filename: string;
  quality: string;
  formatLabel: string;
  folder: string;
  androidFolder: string;
  slotIndex: number;
  sizeLabel: string;
  durationSec: number;
  defaultTrimStartSec: number;
  defaultTrimEndSec: number;
  speedLabel: string;
  androidSpeedLabel: string;
}

export interface ShowcaseFolderSlot {
  index: number;
  label: string;
  windowsPath: string;
  androidPath: string;
}

export const SHOWCASE_FOLDER_SLOTS: ShowcaseFolderSlot[] = [
  {
    index: 1,
    label: 'Client Clips',
    windowsPath: 'C:\\Users\\Studio\\Videos\\Client Clips',
    androidPath: 'Movies/ClipDownloader/Client Clips',
  },
  {
    index: 2,
    label: 'Social Cuts',
    windowsPath: 'C:\\Users\\Studio\\Videos\\Social Cuts',
    androidPath: 'Movies/ClipDownloader/Social Cuts',
  },
  {
    index: 3,
    label: 'References',
    windowsPath: 'C:\\Users\\Studio\\Videos\\References',
    androidPath: 'Movies/ClipDownloader/References',
  },
  {
    index: 4,
    label: 'Soundbeds',
    windowsPath: 'C:\\Users\\Studio\\Music\\Soundbeds',
    androidPath: 'Music/ClipDownloader/Soundbeds',
  },
  {
    index: 5,
    label: 'Archive',
    windowsPath: 'D:\\Media\\Archive',
    androidPath: 'Movies/ClipDownloader/Archive',
  },
];

export const SHOWCASE_PRESETS: ShowcasePreset[] = [
  {
    id: 'youtube',
    label: 'YouTube',
    platformKey: 'youtube',
    platformAccent: '#E62117',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: 'Studio Lighting Breakdown — 4K Master',
    filename: 'studio-lighting-breakdown-4k.mp4',
    quality: '2160p · 60fps MP4',
    formatLabel: 'Editor-Ready H.264',
    folder: SHOWCASE_FOLDER_SLOTS[0].windowsPath,
    androidFolder: SHOWCASE_FOLDER_SLOTS[0].androidPath,
    slotIndex: 1,
    sizeLabel: '184.2 MB',
    durationSec: 402,
    defaultTrimStartSec: 34,
    defaultTrimEndSec: 128,
    speedLabel: '42.6 MB/s',
    androidSpeedLabel: '28.4 MB/s',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    platformKey: 'instagram',
    platformAccent: '#E1306C',
    url: 'https://www.instagram.com/reel/C8xK2p9L0mQ/',
    title: 'Product Reel — Vertical B-Roll Cut',
    filename: 'product-reel-broll.mp4',
    quality: '1080p · Vertical MP4',
    formatLabel: 'Clean H.264 MP4',
    folder: SHOWCASE_FOLDER_SLOTS[1].windowsPath,
    androidFolder: SHOWCASE_FOLDER_SLOTS[1].androidPath,
    slotIndex: 2,
    sizeLabel: '24.8 MB',
    durationSec: 38,
    defaultTrimStartSec: 4,
    defaultTrimEndSec: 26,
    speedLabel: '31.4 MB/s',
    androidSpeedLabel: '22.9 MB/s',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    platformKey: 'tiktok',
    platformAccent: '#14B8A6',
    url: 'https://www.tiktok.com/@editcraft/video/7394812094',
    title: 'Motion Graphics Transition Reference',
    filename: 'motion-transition-ref.mp4',
    quality: '1080p · Original MP4',
    formatLabel: 'Original MP4',
    folder: SHOWCASE_FOLDER_SLOTS[2].windowsPath,
    androidFolder: SHOWCASE_FOLDER_SLOTS[2].androidPath,
    slotIndex: 3,
    sizeLabel: '18.4 MB',
    durationSec: 29,
    defaultTrimStartSec: 3,
    defaultTrimEndSec: 21,
    speedLabel: '29.8 MB/s',
    androidSpeedLabel: '21.5 MB/s',
  },
  {
    id: 'mp3',
    label: 'MP3 Audio',
    platformKey: 'all',
    platformAccent: '#635BFF',
    url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
    title: 'Ambient Synth Session — Clean Track',
    filename: 'ambient-synth-session-320k.mp3',
    quality: '320 kbps · Stereo MP3',
    formatLabel: 'Audio Only (MP3)',
    folder: SHOWCASE_FOLDER_SLOTS[3].windowsPath,
    androidFolder: SHOWCASE_FOLDER_SLOTS[3].androidPath,
    slotIndex: 4,
    sizeLabel: '14.6 MB',
    durationSec: 378,
    defaultTrimStartSec: 15,
    defaultTrimEndSec: 105,
    speedLabel: '19.2 MB/s',
    androidSpeedLabel: '15.8 MB/s',
  },
];

export const SHOWCASE_LIBRARY_CLIPS: ShowcaseLibraryClip[] = [
  {
    id: 'clip-1',
    title: 'Studio Lighting Breakdown — 4K Master',
    filename: 'studio-lighting-breakdown-4k.mp4',
    platform: 'YouTube',
    durationSec: 402,
    sizeLabel: '184.2 MB',
    codecLabel: 'H.264 · 60fps',
    accentColor: '#E62117',
  },
  {
    id: 'clip-2',
    title: 'Product Reel — Vertical B-Roll Cut',
    filename: 'product-reel-broll.mp4',
    platform: 'Instagram',
    durationSec: 38,
    sizeLabel: '24.8 MB',
    codecLabel: '1080p MP4',
    accentColor: '#E1306C',
  },
  {
    id: 'clip-3',
    title: 'Ambient Synth Session — Clean Track',
    filename: 'ambient-synth-session-320k.mp3',
    platform: 'Audio',
    durationSec: 378,
    sizeLabel: '14.6 MB',
    codecLabel: '320k MP3',
    accentColor: '#635BFF',
  },
];

export interface ShowcaseState {
  layout: ShowcaseLayout;
  screen: ShowcaseScreen;
  appTheme: ShowcaseTheme;
  activePresetId: ShowcasePresetId;
  activeSlotIndex: number;
  editorReadyH264: boolean;
  running: boolean;
  progress: number;
  completed: boolean;
  trimStartSec: number;
  trimEndSec: number;
  trimSavedLabel: string | null;
  playbackSpeed: 1 | 1.5 | 2;
}

export function getPresetById(id: ShowcasePresetId): ShowcasePreset {
  return SHOWCASE_PRESETS.find((item) => item.id === id) ?? SHOWCASE_PRESETS[0];
}

export function getFolderSlot(index: number): ShowcaseFolderSlot {
  return SHOWCASE_FOLDER_SLOTS.find((slot) => slot.index === index) ?? SHOWCASE_FOLDER_SLOTS[0];
}

export function formatSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function clampTrimWindow(
  startSec: number,
  endSec: number,
  durationSec: number,
  minSpanSec = 2
): { startSec: number; endSec: number } {
  const safeDuration = Math.max(minSpanSec, Math.floor(durationSec));
  let start = Math.max(0, Math.min(safeDuration - minSpanSec, Math.floor(startSec)));
  let end = Math.max(minSpanSec, Math.min(safeDuration, Math.floor(endSec)));
  if (end - start < minSpanSec) {
    if (start + minSpanSec <= safeDuration) {
      end = start + minSpanSec;
    } else {
      start = Math.max(0, end - minSpanSec);
    }
  }
  return { startSec: start, endSec: end };
}

export function computeTrimSelectionPercent(
  startSec: number,
  endSec: number,
  durationSec: number
): { leftPct: number; widthPct: number } {
  if (durationSec <= 0) return { leftPct: 0, widthPct: 100 };
  const clamped = clampTrimWindow(startSec, endSec, durationSec);
  const leftPct = Math.round((clamped.startSec / durationSec) * 1000) / 10;
  const widthPct = Math.max(4, Math.round(((clamped.endSec - clamped.startSec) / durationSec) * 1000) / 10);
  return { leftPct, widthPct: Math.min(100 - leftPct, widthPct) };
}

export function createInitialShowcaseState(visitorPlatform: VisitorPlatform): ShowcaseState {
  const preset = SHOWCASE_PRESETS[0];
  return {
    layout: visitorPlatform === 'android' ? 'android' : 'both',
    screen: 'downloader',
    appTheme: 'dark',
    activePresetId: preset.id,
    activeSlotIndex: preset.slotIndex,
    editorReadyH264: true,
    running: false,
    progress: 0,
    completed: false,
    trimStartSec: preset.defaultTrimStartSec,
    trimEndSec: preset.defaultTrimEndSec,
    trimSavedLabel: null,
    playbackSpeed: 1,
  };
}

export function selectShowcaseLayout(state: ShowcaseState, layout: ShowcaseLayout): ShowcaseState {
  if (state.layout === layout) return state;
  return { ...state, layout };
}

export function selectShowcaseScreen(state: ShowcaseState, screen: ShowcaseScreen): ShowcaseState {
  if (state.screen === screen) return state;
  return {
    ...state,
    screen,
    trimSavedLabel: null,
  };
}

export function selectShowcasePreset(state: ShowcaseState, presetId: ShowcasePresetId): ShowcaseState {
  const preset = getPresetById(presetId);
  return {
    ...state,
    activePresetId: preset.id,
    activeSlotIndex: preset.slotIndex,
    running: false,
    progress: 0,
    completed: false,
    trimStartSec: preset.defaultTrimStartSec,
    trimEndSec: preset.defaultTrimEndSec,
    trimSavedLabel: null,
  };
}

export function toggleShowcaseTheme(state: ShowcaseState): ShowcaseState {
  return {
    ...state,
    appTheme: state.appTheme === 'dark' ? 'light' : 'dark',
  };
}

export function setShowcaseFolderSlot(state: ShowcaseState, slotIndex: number): ShowcaseState {
  const safeSlot = getFolderSlot(slotIndex).index;
  return {
    ...state,
    activeSlotIndex: safeSlot,
  };
}

export function toggleEditorReadyH264(state: ShowcaseState): ShowcaseState {
  return {
    ...state,
    editorReadyH264: !state.editorReadyH264,
  };
}

export function cyclePlaybackSpeed(state: ShowcaseState): ShowcaseState {
  const nextSpeed: 1 | 1.5 | 2 =
    state.playbackSpeed === 1 ? 1.5 : state.playbackSpeed === 1.5 ? 2 : 1;
  return {
    ...state,
    playbackSpeed: nextSpeed,
  };
}

export function adjustTrimWindow(
  state: ShowcaseState,
  edge: 'start' | 'end',
  deltaSec: number
): ShowcaseState {
  const preset = getPresetById(state.activePresetId);
  const rawStart = edge === 'start' ? state.trimStartSec + deltaSec : state.trimStartSec;
  const rawEnd = edge === 'end' ? state.trimEndSec + deltaSec : state.trimEndSec;
  const clamped = clampTrimWindow(rawStart, rawEnd, preset.durationSec);
  return {
    ...state,
    trimStartSec: clamped.startSec,
    trimEndSec: clamped.endSec,
    trimSavedLabel: null,
  };
}

export function applyTrimExport(state: ShowcaseState, mode: 'copy' | 'replace'): ShowcaseState {
  const duration = Math.max(1, state.trimEndSec - state.trimStartSec);
  const label =
    mode === 'copy'
      ? `Saved trimmed copy (${formatSeconds(duration)})`
      : `Replaced clip cleanly (${formatSeconds(duration)})`;
  return {
    ...state,
    trimSavedLabel: label,
  };
}

export function startShowcaseDownload(state: ShowcaseState): ShowcaseState {
  if (state.running) return state;
  return {
    ...state,
    running: true,
    completed: false,
    progress: 14,
  };
}

export function advanceShowcaseDownload(state: ShowcaseState, step = 18): ShowcaseState {
  if (!state.running) return state;
  const next = Math.min(100, state.progress + Math.max(1, step));
  if (next >= 100) {
    return {
      ...state,
      running: false,
      progress: 100,
      completed: true,
    };
  }
  return {
    ...state,
    progress: next,
  };
}
