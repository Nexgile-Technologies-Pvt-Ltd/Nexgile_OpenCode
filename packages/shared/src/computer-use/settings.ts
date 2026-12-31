/**
 * Computer use settings, stored in config.json under `computerUse`.
 */

import { loadStoredConfig, saveConfig } from '../config/storage/config-file.ts';
import {
  DEFAULT_COMPUTER_USE_SETTINGS,
  type ComputerUseMode,
  type ComputerUsePlace,
  type ComputerUseSettings,
} from './types.ts';
import { addAppToList, appListIncludes, isEntireScreenApp, removeAppFromList } from './app-policy.ts';

function cleanList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  let list: string[] = [];
  for (const entry of value) {
    if (typeof entry === 'string') list = addAppToList(list, entry);
  }
  return list;
}

let place: ComputerUsePlace = 'computer';

/** Whose screen `computer_use` works on here, as its host says. */
export function computerUsePlace(): ComputerUsePlace {
  return place;
}

/**
 * On a cloud workspace's own screen (MCH-7) computer use is on unless its owner turned it off, and always has the whole
 * screen: there is no person's pointer or window to give back.
 */
export function setComputerUsePlace(next: ComputerUsePlace): void {
  if (place === next) return;
  place = next;
  invalidateToolCaches();
}

/** Fill in defaults and drop malformed values. */
export function normalizeComputerUseSettings(stored: Partial<ComputerUseSettings> | undefined | null): ComputerUseSettings {
  const mode: ComputerUseMode = place === 'workspace' || stored?.mode === 'full' ? 'full' : 'background';
  return {
    enabled: place === 'workspace' ? stored?.enabled !== false : stored?.enabled === true,
    mode,
    // "Entire screen" is never saved: it is asked once per session (older versions saved it).
    allowedApps: (cleanList(stored?.allowedApps) ?? [...DEFAULT_COMPUTER_USE_SETTINGS.allowedApps]).filter(app => !isEntireScreenApp(app)),
    blockedApps: cleanList(stored?.blockedApps) ?? [...DEFAULT_COMPUTER_USE_SETTINGS.blockedApps],
  };
}

export function getComputerUseSettings(): ComputerUseSettings {
  return normalizeComputerUseSettings(loadStoredConfig()?.computerUse);
}

export function getComputerUseEnabled(): boolean {
  return getComputerUseSettings().enabled;
}

/** What the desktop host last said about this machine: null = can work, a string = what is missing. */
let lastUnavailableReason: string | null | undefined;

function invalidateToolCaches(): void {
  // Lazy import to avoid a cycle (storage ← session-scoped-tools ← storage).
  import('../agent/session-scoped-tools.ts').then(m => m.invalidateAllSessionToolsCaches()).catch(() => {});
}

/**
 * Record whether computer use can work on this machine (the desktop host checks: X11 and xdotool,
 * macOS permissions). While it cannot, the tool is not offered; new turns pick up a change.
 */
export function setComputerUseUnavailableReason(reason: string | null): void {
  if (lastUnavailableReason === reason) return;
  const wasOffered = !lastUnavailableReason;
  lastUnavailableReason = reason;
  if (wasOffered !== !reason) invalidateToolCaches();
}

/**
 * Chats the person ran `/computer-use` in: computer use is on for them even while the Settings switch
 * is off. Kept in memory by session id; the session layer stores the mark on the session
 * (`computerUseAllowed`) and adds it back here when the session's agent is set up after a restart.
 */
const sessionsWithComputerUse = new Set<string>();

/**
 * Turn computer use on for one chat (`/computer-use`). Resolves once the chat's cached tool list is
 * dropped, so the next turn's tools include `computer_use`.
 */
export async function allowComputerUseForSession(sessionId: string): Promise<void> {
  if (sessionsWithComputerUse.has(sessionId)) return;
  sessionsWithComputerUse.add(sessionId);
  await invalidateSessionToolCache(sessionId);
}

/** Turn it off again for that chat (`/computer-use off`, or the chat was deleted). */
export async function forgetComputerUseForSession(sessionId: string): Promise<void> {
  if (!sessionsWithComputerUse.delete(sessionId)) return;
  await invalidateSessionToolCache(sessionId);
}

/** Whether the person turned computer use on for this chat with `/computer-use`. */
export function isComputerUseAllowedForSession(sessionId: string | undefined): boolean {
  return !!sessionId && sessionsWithComputerUse.has(sessionId);
}

async function invalidateSessionToolCache(sessionId: string): Promise<void> {
  // Lazy import to avoid a cycle (storage ← session-scoped-tools ← storage).
  try {
    const tools = await import('../agent/session-scoped-tools.ts');
    tools.cleanupSessionScopedTools(sessionId);
  } catch {
    // Nothing cached to drop
  }
}

/** The settings as one chat sees them: on when the Settings switch is on or the chat ran `/computer-use`. */
export function getComputerUseSettingsForSession(sessionId: string): ComputerUseSettings {
  const settings = getComputerUseSettings();
  return settings.enabled || !isComputerUseAllowedForSession(sessionId) ? settings : { ...settings, enabled: true };
}

/**
 * Whether the agent gets the `computer_use` tool: turned on (in Settings, or for this chat with
 * `/computer-use`), and not known to be unable to work here.
 */
export function isComputerUseOffered(sessionId?: string): boolean {
  return (getComputerUseEnabled() || isComputerUseAllowedForSession(sessionId)) && !lastUnavailableReason;
}

/** {@link isComputerUseOffered}, for the tool list: `workspace` on a cloud workspace's own screen, where the tool has more to it. */
export function computerUseOffer(sessionId?: string): boolean | 'workspace' {
  return isComputerUseOffered(sessionId) && (place === 'workspace' ? 'workspace' : true);
}

/**
 * Update computer use settings. Turning it on or off changes the tool list and the
 * system prompt, so the session tool caches are cleared (new turns pick it up).
 */
export function setComputerUseSettings(patch: Partial<ComputerUseSettings>): ComputerUseSettings {
  const config = loadStoredConfig();
  const current = getComputerUseSettings();
  const next = normalizeComputerUseSettings({ ...current, ...patch });
  if (!config) return next;
  config.computerUse = next;
  saveConfig(config);
  if (next.enabled !== current.enabled) invalidateToolCaches();
  const removed = current.allowedApps.filter(app => !appListIncludes(next.allowedApps, app));
  if (removed.length > 0) {
    for (const listener of allowedAppsRemovedListeners) {
      try { listener(removed); } catch { /* a listener must not stop the save */ }
    }
  }
  return next;
}

type AllowedAppsRemovedListener = (apps: string[]) => void;
const allowedAppsRemovedListeners = new Set<AllowedAppsRemovedListener>();

/**
 * Called with the apps taken off "Always allowed" (Settings), so open sessions stop using what
 * they were allowed earlier and ask again. Returns the unsubscribe function.
 */
export function onComputerUseAllowedAppsRemoved(listener: AllowedAppsRemovedListener): () => void {
  allowedAppsRemovedListeners.add(listener);
  return () => { allowedAppsRemovedListeners.delete(listener); };
}

/** "Always allow" from a permission prompt: remember the app. */
export function addComputerUseAllowedApp(app: string): ComputerUseSettings {
  const current = getComputerUseSettings();
  if (!app.trim() || isEntireScreenApp(app) || appListIncludes(current.allowedApps, app)) return current;
  return setComputerUseSettings({ allowedApps: addAppToList(current.allowedApps, app) });
}

export function removeComputerUseAllowedApp(app: string): ComputerUseSettings {
  const current = getComputerUseSettings();
  return setComputerUseSettings({ allowedApps: removeAppFromList(current.allowedApps, app) });
}
