/**
 * Computer use: which apps the agent may control (pure helpers).
 */

import { ENTIRE_SCREEN_APP, type ComputerUseSettings, type ComputerUseWindow } from './types.ts';

/** True for the "see the entire screen" pseudo-app, which is only ever allowed for one session. */
export function isEntireScreenApp(app: string): boolean {
  return normalizeAppName(app) === normalizeAppName(ENTIRE_SCREEN_APP);
}

/** Comparable form of an app name: lowercase, no `.app`/`.exe` suffix, single spaces. */
export function normalizeAppName(name: string): string {
  return name
    .trim()
    .replace(/\.(app|exe)$/i, '')
    .replace(/[\s_-]+/g, ' ')
    .toLowerCase();
}

/** True when `app` is in `list` (case-insensitive; `Code` matches `code.exe`). */
export function appListIncludes(list: readonly string[], app: string): boolean {
  const target = normalizeAppName(app);
  if (!target) return false;
  return list.some(entry => normalizeAppName(entry) === target);
}

/** Add `app` to `list` unless it is already there (keeps the user's spelling of existing entries). */
export function addAppToList(list: readonly string[], app: string): string[] {
  const trimmed = app.trim();
  if (!trimmed || appListIncludes(list, trimmed)) return [...list];
  return [...list, trimmed];
}

export function removeAppFromList(list: readonly string[], app: string): string[] {
  const target = normalizeAppName(app);
  return list.filter(entry => normalizeAppName(entry) !== target);
}

export type AppAccess = 'allowed' | 'blocked' | 'denied' | 'ask';

/** Per-session answers to the per-app prompts. */
export interface SessionAppGrants {
  allowed: Set<string>;
  denied: Set<string>;
}

export function createSessionAppGrants(): SessionAppGrants {
  return { allowed: new Set(), denied: new Set() };
}

/**
 * Decide whether the agent may use `app` right now. The blocklist always wins (even over an
 * earlier "Always allow"), then this session's answers, then the saved "Always allow" list (which
 * never covers {@link ENTIRE_SCREEN_APP}).
 */
export function decideAppAccess(app: string, settings: ComputerUseSettings, grants: SessionAppGrants): AppAccess {
  if (appListIncludes(settings.blockedApps, app)) return 'blocked';
  const key = normalizeAppName(app);
  if (grants.denied.has(key)) return 'denied';
  if (grants.allowed.has(key)) return 'allowed';
  // Seeing the entire screen is asked once per session; a saved "Always allow" does not cover it.
  if (isEntireScreenApp(app)) return 'ask';
  if (appListIncludes(settings.allowedApps, app)) return 'allowed';
  return 'ask';
}

/**
 * Find the window an action targets: an explicit window id wins, else the app's focused window,
 * else its largest window. App names match case-insensitively, then by prefix
 * (`Visual Studio` finds `Visual Studio Code`).
 */
export function resolveTargetWindow(
  windows: readonly ComputerUseWindow[],
  target: { app?: string; window?: string },
): ComputerUseWindow | null {
  if (target.window) {
    const byId = windows.find(w => w.id === target.window);
    if (byId) return byId;
  }
  if (!target.app) return null;
  const wanted = normalizeAppName(target.app);
  let matches = windows.filter(w => normalizeAppName(w.app) === wanted);
  if (matches.length === 0) {
    matches = windows.filter(w => normalizeAppName(w.app).startsWith(wanted));
  }
  if (matches.length === 0) {
    // Some apps are better known by their window title (e.g. Linux WM_CLASS "gnome-text-editor").
    matches = windows.filter(w => normalizeAppName(w.title).includes(wanted));
  }
  if (matches.length === 0) return null;
  const focused = matches.find(w => w.focused);
  if (focused) return focused;
  return [...matches].sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height)[0] ?? null;
}
