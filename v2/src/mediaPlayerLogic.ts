import type { LibraryVideo } from './api';

export interface TrimRange {
  start: number;
  end: number;
}

export interface TrimPercentages {
  startPct: number;
  endPct: number;
  widthPct: number;
  rightMaskPct: number;
}

export function formatPreciseTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatEditableClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.0';
  const clamped = Math.max(0, seconds);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const rem = clamped % 60;
  const whole = Math.floor(rem);
  const tenth = Math.min(9, Math.floor(Math.round((rem - whole) * 10)));
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenth}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${tenth}`;
}

export function parseClockInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(':');
  if (parts.length === 1) {
    const secs = Number(parts[0]);
    return Number.isFinite(secs) && secs >= 0 ? secs : null;
  }
  if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    if (Number.isFinite(m) && Number.isFinite(s) && m >= 0 && s >= 0 && s < 60) {
      return m * 60 + s;
    }
    return null;
  }
  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const s = Number(parts[2]);
    if (
      Number.isFinite(h) &&
      Number.isFinite(m) &&
      Number.isFinite(s) &&
      h >= 0 &&
      m >= 0 &&
      m < 60 &&
      s >= 0 &&
      s < 60
    ) {
      return h * 3600 + m * 60 + s;
    }
    return null;
  }
  return null;
}

export function clampTrimRange(
  nextStart: number,
  nextEnd: number,
  totalDuration: number,
  minSpanSecs = 0.5,
): TrimRange {
  const maxD = Number.isFinite(totalDuration) && totalDuration > 0 ? totalDuration : 1;
  const minSpan = Math.min(Math.max(0.1, minSpanSecs), maxD);
  const rawStart = Number.isFinite(nextStart) ? nextStart : 0;
  const rawEnd = Number.isFinite(nextEnd) ? nextEnd : maxD;

  let start = Math.max(0, Math.min(maxD - minSpan, rawStart));
  let end = Math.max(start + minSpan, Math.min(maxD, rawEnd));
  if (end - start < minSpan) {
    start = Math.max(0, end - minSpan);
  }
  return {
    start: Number(start.toFixed(2)),
    end: Number(end.toFixed(2)),
  };
}

export function nudgeTrimBoundary(
  current: TrimRange,
  edge: 'start' | 'end',
  deltaSecs: number,
  totalDuration: number,
  minSpanSecs = 0.5,
): TrimRange {
  const maxD = Number.isFinite(totalDuration) && totalDuration > 0 ? totalDuration : 1;
  const minSpan = Math.min(Math.max(0.1, minSpanSecs), maxD);
  if (edge === 'start') {
    const maxStart = Math.max(0, Math.min(maxD - minSpan, current.end - minSpan));
    const clampedStart = Math.max(0, Math.min(maxStart, current.start + deltaSecs));
    return clampTrimRange(clampedStart, current.end, maxD, minSpan);
  }
  const minEnd = Math.min(maxD, current.start + minSpan);
  const clampedEnd = Math.max(minEnd, Math.min(maxD, current.end + deltaSecs));
  return clampTrimRange(current.start, clampedEnd, maxD, minSpan);
}

export function computeTrimPercentages(range: TrimRange, totalDuration: number): TrimPercentages {
  const maxD = Math.max(0.1, Number.isFinite(totalDuration) && totalDuration > 0 ? totalDuration : 1);
  const startPct = Math.min(100, Math.max(0, (range.start / maxD) * 100));
  const endPct = Math.min(100, Math.max(startPct, (range.end / maxD) * 100));
  return {
    startPct,
    endPct,
    widthPct: Math.max(0, endPct - startPct),
    rightMaskPct: Math.max(0, 100 - endPct),
  };
}

export function resolveActivePlayerClip(
  items: LibraryVideo[],
  activeId: string | null,
): LibraryVideo | null {
  if (!items || items.length === 0) return null;
  if (activeId) {
    const found = items.find((item) => item.id === activeId);
    if (found) return found;
  }
  return items[0];
}
