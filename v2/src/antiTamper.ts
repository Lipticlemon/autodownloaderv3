import { isTauriRuntime } from './webRuntime';

export interface KeyShortcutLike {
  key: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  altKey?: boolean;
}

/**
 * Returns true if the keyboard event matches a WebView2 / browser inspection
 * shortcut (F12, Ctrl/Cmd+Shift+I/J/C, Ctrl/Cmd+U, Ctrl/Cmd+S).
 */
export function isDevToolsShortcut(ev: KeyShortcutLike): boolean {
  const k = (ev.key || '').toUpperCase();
  if (k === 'F12') return true;
  const mod = ev.ctrlKey || ev.metaKey;
  if (mod && ev.shiftKey && (k === 'I' || k === 'J' || k === 'C' || k === 'K')) {
    return true;
  }
  if (mod && !ev.shiftKey && (k === 'U' || k === 'S')) {
    return true;
  }
  return false;
}

/**
 * Blocks the default WebView2 context menu ("Inspect" / "View page source")
 * outside editable text inputs so normal paste/copy in link fields still works.
 */
export function shouldBlockContextMenu(
  targetTagName: string | null | undefined,
  isContentEditable: boolean
): boolean {
  if (isContentEditable) return false;
  const tag = (targetTagName || '').toUpperCase();
  return tag !== 'INPUT' && tag !== 'TEXTAREA';
}

let lockdownInstalled = false;

/**
 * Locks down WebView2 inspection shortcuts and context menus in production
 * desktop builds while keeping local Vite dev mode ergonomic.
 */
export function installProductionWebViewLockdown(options?: { force?: boolean }): boolean {
  if (lockdownInstalled || typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  const isDev = Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
  const shouldEnforce = options?.force === true || (isTauriRuntime() && !isDev);
  if (!shouldEnforce) {
    return false;
  }

  lockdownInstalled = true;

  document.addEventListener(
    'contextmenu',
    (ev) => {
      const target = ev.target as HTMLElement | null;
      if (shouldBlockContextMenu(target?.tagName, Boolean(target?.isContentEditable))) {
        ev.preventDefault();
      }
    },
    { capture: true }
  );

  window.addEventListener(
    'keydown',
    (ev) => {
      if (isDevToolsShortcut(ev)) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    },
    { capture: true }
  );

  return true;
}
