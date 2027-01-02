/**
 * MCH-11: the temp and the cache folder that Apple's own programs use (`/var/folders/…/T` and `…/C`). They ask the system for them and do not look at `TMPDIR`, so in the
 * sandbox `git`, `make`, `cc` and `swift` of a Mac said that they could not create a cache file, looked up everything anew at each call, and `swift build` ended with an
 * error. With `DIRHELPER_USER_DIR_SUFFIX` the system itself gives a program a folder inside of each of the two. Each chat has such a pair of its own, and its commands
 * write in these and nowhere else there. Apple describes the variable in no document: a macOS that does not know it leaves everything as it was.
 */
import { lstatSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';

export const APPLE_FOLDERS_ENV = 'DIRHELPER_USER_DIR_SUFFIX';

/** Short: programs put their sockets there, and the whole path of one has at most 103 letters. */
const PREFIX = 'nxsb-';
const OWN_NAME = /^nxsb-([A-Za-z0-9]{6})$/;

export interface AppleFolders {
  /** What the system adds to the path of each of the two. */
  suffix: string;
  paths: string[];
}

const ofSandbox = (baseDir: string): string => basename(baseDir).slice(-6);

const isFolder = (path: string): boolean => {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
};

/**
 * The pair of the sandbox whose own folder is `baseDir`; made when it is not there, as the system empties the temp folder of what nobody read for three days.
 * Null when it cannot be made: the commands then run as they do without it.
 */
export function appleFoldersFor(roots: readonly string[], baseDir: string): AppleFolders | null {
  const suffix = `${PREFIX}${ofSandbox(baseDir)}`;
  if (roots.length === 0 || !OWN_NAME.test(suffix)) return null;
  const paths = roots.map(root => join(root, suffix));
  for (const path of paths) {
    try {
      mkdirSync(path, { mode: 0o700 });
    } catch { /* there already, or not possible: the look below tells which */ }
    if (!isFolder(path)) return null;
  }
  return { suffix, paths };
}

/** Removes the pair of a sandbox that ends. */
export function removeAppleFolders(roots: readonly string[], baseDir: string): void {
  const suffix = `${PREFIX}${ofSandbox(baseDir)}`;
  if (OWN_NAME.test(suffix)) for (const root of roots) rmSync(join(root, suffix), { recursive: true, force: true });
}

/** Removes the pairs whose sandbox is gone: an app that was killed, or `/tmp` emptied with a new start of the computer. `sandboxes`: the folders of those that are there. */
export function removeAbandonedAppleFolders(roots: readonly string[], sandboxes: readonly string[]): void {
  const there = new Set(sandboxes.map(ofSandbox));
  for (const root of roots) {
    let names: string[];
    try {
      names = readdirSync(root);
    } catch {
      continue;
    }
    for (const name of names) {
      const own = OWN_NAME.exec(name);
      if (own && !there.has(own[1]!)) {
        try { rmSync(join(root, name), { recursive: true, force: true }); } catch { /* the next one tries again */ }
      }
    }
  }
}
