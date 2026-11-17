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

/**
 * Program names apps on the default blocklist run as where they differ from the app's name
 * (Windows names an app by its program file). Keyed by the normalized blocklist entry, so removing
 * the entry in Settings unblocks these too.
 */
export const BLOCKLIST_PROGRAM_NAMES: Readonly<Record<string, readonly string[]>> = {
  metatrader: ['terminal64', 'metaeditor64', 'metaeditor'],
  'trader workstation': ['tws'],
  'interactive brokers': ['tws', 'ibgateway'],
};

/**
 * True when one of `names` (the app's name, its product name) is on the blocklist: the same name,
 * a name that starts with the entry as a whole word ("MetaTrader" blocks "MetaTrader 5"), or a
 * program name of the entry ({@link BLOCKLIST_PROGRAM_NAMES}). Blocking errs on the safe side.
 */
export function blocklistIncludes(list: readonly string[], names: readonly (string | undefined)[]): boolean {
  const wanted = names.map(name => (name ? normalizeAppName(name) : '')).filter(Boolean);
  if (wanted.length === 0) return false;
  return list.some((entry) => {
    const blocked = normalizeAppName(entry);
    if (!blocked) return false;
    const programs = BLOCKLIST_PROGRAM_NAMES[blocked] ?? [];
    return wanted.some(name => name === blocked || name.startsWith(`${blocked} `) || programs.includes(name));
  });
}

/** Other names of a window's app the blocklist checks (its product name). */
export function otherAppNames(window: Pick<ComputerUseWindow, 'product'> | null | undefined): string[] {
  return window?.product ? [window.product] : [];
}

/**
 * Terminal apps (as named by Windows, macOS and Linux). The agent never uses them by screen:
 * commands typed there would skip the checks and approvals of the shell tools. Not a setting.
 */
export const TERMINAL_APPS: readonly string[] = [
  // Windows
  'WindowsTerminal', 'Windows Terminal', 'wt', 'OpenConsole', 'conhost', 'cmd', 'powershell', 'powershell_ise', 'pwsh',
  'mintty', 'wsl', 'wslhost', 'ConEmu', 'ConEmu64', 'Cmder',
  // macOS
  'Terminal', 'iTerm', 'iTerm2', 'Warp', 'Ghostty',
  // Linux
  'gnome-terminal', 'gnome-terminal-server', 'org.gnome.Terminal', 'kgx', 'org.gnome.Console', 'ptyxis', 'org.gnome.Ptyxis',
  'konsole', 'xterm', 'uxterm', 'urxvt', 'rxvt', 'xfce4-terminal', 'mate-terminal', 'lxterminal', 'qterminal', 'tilix',
  'terminator', 'terminology', 'guake', 'yakuake', 'tilda', 'deepin-terminal', 'foot',
  // Any platform
  'Alacritty', 'kitty', 'WezTerm', 'wezterm-gui', 'org.wezfurlong.wezterm', 'Hyper', 'Tabby',
];

/**
 * Administrator, password and security/privacy permission prompts (UAC and Windows credential
 * prompts, the macOS authorization and Touch ID prompts, polkit and keyring prompts, the lock
 * screen). The agent never authenticates as an administrator or answers them. Not a setting.
 */
export const SECURITY_PROMPT_APPS: readonly string[] = [
  // Windows
  'consent', 'CredentialUIBroker', 'LogonUI', 'LockApp',
  // macOS
  'SecurityAgent', 'coreautha', 'universalAccessAuthWarn', 'loginwindow',
  // Linux
  'polkit-gnome-authentication-agent-1', 'polkit-kde-authentication-agent-1', 'polkit-mate-authentication-agent-1',
  'lxpolkit', 'lxqt-policykit-agent', 'gcr-prompter', 'pinentry', 'ssh-askpass', 'ksshaskpass',
];

/** Why an app is off-limits whatever the settings say. */
export type ProtectedAppKind = 'terminal' | 'security-prompt';

/**
 * True when one of `names` is an entry of `list`; with `wholeWordPrefix`, also when it starts with
 * one as a whole word ("pinentry" covers "pinentry-gtk-2").
 */
function namedIn(list: readonly string[], names: readonly string[], wholeWordPrefix: boolean): boolean {
  return list.some((entry) => {
    const fixed = normalizeAppName(entry);
    return names.some(name => name === fixed || (wholeWordPrefix && name.startsWith(`${fixed} `)));
  });
}

/**
 * Whether one of `names` (the app's name, its product name) is a terminal app or a security prompt,
 * which the agent never sees or uses (as Nexgile Code itself): null for any other app. Terminal
 * names match exactly ("Hyper" is not "Hyper-V Manager").
 */
export function protectedAppKind(names: readonly (string | undefined)[]): ProtectedAppKind | null {
  const wanted = names.map(name => (name ? normalizeAppName(name) : '')).filter(Boolean);
  if (wanted.length === 0) return null;
  if (namedIn(SECURITY_PROMPT_APPS, wanted, true)) return 'security-prompt';
  if (namedIn(TERMINAL_APPS, wanted, false)) return 'terminal';
  return null;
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
 * Decide whether the agent may use `app` right now. Terminal apps and security prompts
 * ({@link protectedAppKind}) and the blocklist always win (even over an earlier "Always allow"),
 * then this session's answers, then the saved "Always allow" list (which never covers
 * {@link ENTIRE_SCREEN_APP}).
 */
export function decideAppAccess(
  app: string,
  settings: ComputerUseSettings,
  grants: SessionAppGrants,
  otherNames: readonly string[] = [],
): AppAccess {
  if (protectedAppKind([app, ...otherNames])) return 'blocked';
  if (blocklistIncludes(settings.blockedApps, [app, ...otherNames])) return 'blocked';
  const key = normalizeAppName(app);
  if (grants.denied.has(key)) return 'denied';
  if (grants.allowed.has(key)) return 'allowed';
  // Seeing the entire screen is asked once per session; a saved "Always allow" does not cover it.
  if (isEntireScreenApp(app)) return 'ask';
  if (appListIncludes(settings.allowedApps, app)) return 'allowed';
  return 'ask';
}

/** True when `text` (normalized) contains `word` (normalized) as whole words. */
function containsWords(text: string, word: string): boolean {
  return ` ${text} `.includes(` ${word} `);
}

/**
 * Find the window an action targets: an explicit window id wins (a window that has closed is not
 * swapped for another one: null), else the app's focused window, else its largest one. Minimized
 * windows are picked only when the app has no other. App names match case-insensitively, then by
 * leading words (`Visual Studio` finds `Visual Studio Code`, `notepad` does not find `notepad++`),
 * then by whole words of the window title. Pop-ups and menus are never targets.
 */
export function resolveTargetWindow(
  windows: readonly ComputerUseWindow[],
  target: { app?: string; window?: string },
): ComputerUseWindow | null {
  const candidates = windows.filter(w => !w.popup);
  if (target.window) {
    return candidates.find(w => w.id === target.window) ?? null;
  }
  if (!target.app) return null;
  const wanted = normalizeAppName(target.app);
  if (!wanted) return null;
  let matches = candidates.filter(w => normalizeAppName(w.app) === wanted);
  if (matches.length === 0) {
    matches = candidates.filter(w => normalizeAppName(w.app).startsWith(`${wanted} `));
  }
  if (matches.length === 0) {
    // Some apps are better known by their window title (e.g. Linux WM_CLASS "gnome-text-editor").
    matches = candidates.filter(w => containsWords(normalizeAppName(w.title), wanted));
  }
  if (matches.length === 0) return null;
  const shown = matches.filter(w => !w.minimized);
  const pool = shown.length > 0 ? shown : matches;
  const focused = pool.find(w => w.focused);
  if (focused) return focused;
  return [...pool].sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height)[0] ?? null;
}
