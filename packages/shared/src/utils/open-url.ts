/**
 * Opens a URL in the default browser.
 *
 * Prefers Electron's shell.openExternal() which uses native OS APIs and
 * works reliably in packaged apps (no PATH dependency).  Falls back to
 * the 'open' npm package for non-Electron environments.
 *
 * The 'open' package spawns `open` (macOS) / `xdg-open` (Linux) as a
 * child process, which fails with `spawn open ENOENT` in some packaged
 * Electron builds where PATH is stripped.
 *
 * End-to-end tests play the browser with a script instead (DSK-06): with `NEXGILE_E2E=1` and
 * `NEXGILE_E2E_BROWSER` the absolute path of an existing `.ts` or `.js` file, in an app that is
 * not packaged, the URL goes to `bun <script> <url>`, started without a shell and with the URL as
 * one argument, so `&`, `|` or `"` in it are only characters. A packaged app never does this.
 * The main process's own `shell.openExternal` bridge (the sign-ins the preload runs) asks
 * `openInE2eBrowser` first too.
 *
 * ALWAYS use this instead of importing 'open' directly.
 *
 * Only pages of the web open here: a sign-in's address comes from the server that one signs in to, and the
 * system starts a program for an address of another kind.
 *
 * @param url - The URL to open in the default browser
 */
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { isWebPage } from './url-safety.ts';

/** Electron's part of opening a URL, where the code runs in Electron's main process */
export interface ElectronOpener {
  openExternal(url: string): Promise<void>;
  /** `app.isPackaged`: an installed app, where the test seam is off */
  isPackaged: boolean;
}

/** What openUrl uses; tests pass their own */
export interface OpenUrlDeps {
  env: Record<string, string | undefined>;
  /** Electron's shell and app, or null outside Electron's main process */
  electron(): Promise<ElectronOpener | null>;
  /** The `open` package (`xdg-open`, `open` or `start`) */
  openPackage(url: string): Promise<unknown>;
  spawn(command: string, args: string[], options: SpawnOptions): Pick<ChildProcess, 'once' | 'unref'>;
  isFile(path: string): boolean;
  /** The program that runs the test's browser script: Bun */
  runtime: string;
}

async function loadElectron(): Promise<ElectronOpener | null> {
  try {
    // Outside Electron's main process this is the `electron` package (the binary's path) or fails
    const electron = await import('electron') as unknown as {
      shell?: { openExternal?: (url: string) => Promise<void> };
      app?: { isPackaged?: boolean };
      default?: { shell?: { openExternal?: (url: string) => Promise<void> }; app?: { isPackaged?: boolean } };
    };
    const shell = electron.shell ?? electron.default?.shell;
    const app = electron.app ?? electron.default?.app;
    if (typeof shell?.openExternal !== 'function') return null;
    const openExternal = shell.openExternal.bind(shell);
    return { openExternal: url => openExternal(url), isPackaged: app?.isPackaged === true };
  } catch {
    return null;
  }
}

const defaultDeps: OpenUrlDeps = {
  get env() { return process.env; },
  electron: loadElectron,
  openPackage: async url => {
    const open = await import('open');
    const openFn = open.default || open;
    return openFn(url);
  },
  spawn: (command, args, options) => spawn(command, args, options),
  isFile: path => {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  },
  // In Bun (the server, the tests) Bun itself; in Electron's main process the `bun` on PATH
  get runtime() { return process.versions.bun ? process.execPath : 'bun'; },
};

/**
 * The test's browser script, when the seam is on: `NEXGILE_E2E=1`, not a packaged app, and
 * `NEXGILE_E2E_BROWSER` the absolute path of an existing `.ts` or `.js` file. Otherwise null.
 */
export function e2eBrowserScript(env: OpenUrlDeps['env'], isPackaged: boolean, isFile: OpenUrlDeps['isFile']): string | null {
  if (env.NEXGILE_E2E !== '1' || isPackaged) return null;
  const script = env.NEXGILE_E2E_BROWSER?.trim();
  if (!script || !isAbsolute(script) || !/\.(ts|js)$/i.test(script) || !isFile(script)) return null;
  return script;
}

/**
 * When the seam is on, hands the URL to the test's browser script and returns true; otherwise
 * does nothing and returns false. Rejects when the script cannot be started.
 */
export async function openInE2eBrowser(url: string, deps: OpenUrlDeps = defaultDeps, electron?: ElectronOpener | null): Promise<boolean> {
  const isPackaged = (electron === undefined ? await deps.electron() : electron)?.isPackaged === true;
  const script = e2eBrowserScript(deps.env, isPackaged, deps.isFile);
  if (!script) return false;
  // No shell: the URL reaches the script as one argument, whatever characters it has
  const child = deps.spawn(deps.runtime, [script, url], { shell: false, stdio: 'ignore', windowsHide: true });
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', () => resolve());
    child.once('error', reject);
  });
  child.unref();
  return true;
}

/** openUrl with what it uses passed in */
export async function openUrlWith(url: string, deps: OpenUrlDeps): Promise<void> {
  if (!isWebPage(url)) throw new Error('Only pages of the web are opened.');
  const electron = await deps.electron();
  if (await openInE2eBrowser(url, deps, electron)) return;

  // Prefer Electron's native API — no child process spawn, no PATH issues.
  if (electron) {
    try {
      await electron.openExternal(url);
      return;
    } catch {
      // Fall back to the 'open' package.
    }
  }

  await deps.openPackage(url);
}

export async function openUrl(url: string): Promise<void> {
  await openUrlWith(url, defaultDeps);
}
