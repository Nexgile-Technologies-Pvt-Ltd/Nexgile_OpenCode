/**
 * The file functions of `node:fs` for what the app itself reads and writes in the folders of a project: its rules for the agent, its skills, specs, modes, hooks,
 * commands and MCP servers.
 *
 * In the cloud anybody who can push a commit, and every command of an agent, can put a link into such a folder. A command sees none of the runner's own files and
 * none of another person's secrets, but the app does: an `AGENTS.md` that leads to one would bring it into the agent's words, and a page would show it. So here a path
 * that leads over a link to something on the deny list (`agent/core/cloud-path-guard.ts`) is a path where nothing is. A file that the app names itself, such as its
 * own settings beside those of the project, is read as ever, and on the desktop, where the computer is the person's, nothing changes.
 *
 * Another program may change a link between the look and the reading. So reading, writing and copying ask the open file where it is. What removes or moves a file has only its
 * name to go by; it can take away something of the same workspace at the worst, and it tells nothing.
 *
 * `__tests__/guarded-fs-users.test.ts` keeps the modules that read a project's folders here.
 */
import * as fs from 'node:fs';
import { dirname } from 'node:path';
import { isSandboxForced } from '../sandbox/settings.ts';
import { leadsToClosed } from '../agent/core/cloud-path-guard.ts';
import { copyOpen, copyPlaced, type CopyPlacedOptions } from './copy-place.ts';
import { isSameFile, openPlaced } from './open-place.ts';
import { overwriteFileSync, overwriteSync } from './overwrite.ts';

export { accessSync, chmodSync, closeSync, constants, fstatSync, lstatSync, mkdtempSync, readlinkSync, readSync, realpathSync, unwatchFile, watch, watchFile } from 'node:fs';
export type { BigIntStats, Dirent, FSWatcher, Stats } from 'node:fs';

/** `path` when it is a name that a link could lead away from here, in the cloud. */
export const nameOf = (path: unknown): string | null => (typeof path === 'string' && isSandboxForced() ? path : null);

export const isNotThere = (path: unknown): boolean => {
  const name = nameOf(path);
  return name !== null && leadsToClosed(name);
};
/** Of something that is removed or moved: a link goes itself, and not what it leads to. */
export const isPlaceNotThere = (path: unknown): boolean => {
  const name = nameOf(path);
  return name !== null && leadsToClosed(dirname(name));
};

export function notThere(syscall: string, path: unknown): never {
  throw Object.assign(new Error(`ENOENT: no such file or directory, ${syscall} '${String(path)}'`), { code: 'ENOENT', errno: -2, syscall, path });
}

/** For `open-place.ts`: what was opened under this name may not lie where nobody may look. */
export const unlessClosed = (path: string) => (place: string): void => {
  if (leadsToClosed(path, process.env, place)) notThere('open', path);
};

/** Opens `path` and lets `use` have it, unless the file that was opened lies where nobody may look. */
function withOpen<T>(path: string, flags: number, mode: fs.Mode | undefined, use: (fd: number) => T): T {
  if (leadsToClosed(path)) notThere('open', path);
  // A pipe under this name would hold the whole program until somebody writes into it
  const fd = openPlaced(path, flags | (fs.constants.O_NONBLOCK ?? 0), unlessClosed(path), mode);
  try {
    return use(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export const existsSync: typeof fs.existsSync = (path) => !isNotThere(path) && fs.existsSync(path);

export const readFileSync = ((path: fs.PathOrFileDescriptor, options?: Parameters<typeof fs.readFileSync>[1]) => {
  const name = nameOf(path);
  return name === null ? fs.readFileSync(path, options) : withOpen(name, fs.constants.O_RDONLY, undefined, (fd) => fs.readFileSync(fd, options));
}) as typeof fs.readFileSync;

export const openSync: typeof fs.openSync = (path, flags, mode) => {
  const name = nameOf(path);
  if (isNotThere(path)) notThere('open', path);
  return name === null ? fs.openSync(path, flags, mode) : openPlaced(name, flags, unlessClosed(name), mode ?? undefined);
};

export const statSync = ((path: fs.PathLike, options?: fs.StatSyncOptions) => {
  if (!isNotThere(path)) return fs.statSync(path, options);
  return options?.throwIfNoEntry === false ? undefined : notThere('stat', path);
}) as typeof fs.statSync;

export const readdirSync = ((path: fs.PathLike, options?: never) => (isNotThere(path) ? notThere('scandir', path) : fs.readdirSync(path, options))) as typeof fs.readdirSync;

export const mkdirSync = ((path: fs.PathLike, options?: never) => (isNotThere(path) ? notThere('mkdir', path) : fs.mkdirSync(path, options))) as typeof fs.mkdirSync;

/** As that of Node, and what the file held stays in it when there is no room for the new (`overwrite.ts`). */
export const writeFileSync: typeof fs.writeFileSync = (path, data, options) => {
  const name = nameOf(path);
  const { flag = 'w', mode, encoding } = typeof options === 'object' && options !== null ? options : { encoding: options };
  if (name === null) return flag === 'w' && typeof path !== 'number' ? overwriteFileSync(path, data, options) : fs.writeFileSync(path, data, options);
  if (flag !== 'w') {
    if (isNotThere(path)) notThere('open', path);
    const fd = openPlaced(name, flag, unlessClosed(name), mode ?? undefined);
    try {
      return fs.writeFileSync(fd, data, { encoding });
    } finally {
      fs.closeSync(fd);
    }
  }
  withOpen(name, fs.constants.O_WRONLY | fs.constants.O_CREAT, mode, (fd) => overwriteSync(fd, data, encoding as BufferEncoding | null | undefined));
};

export const copyFileSync: typeof fs.copyFileSync = (from, to, mode = 0) => {
  const [source, target] = [nameOf(from), nameOf(to)];
  if (source === null || target === null) return fs.copyFileSync(from, to, mode);
  const { COPYFILE_EXCL, O_CREAT, O_EXCL, O_RDONLY, O_WRONLY } = fs.constants;
  withOpen(source, O_RDONLY, undefined, (out) => {
    withOpen(target, O_WRONLY | O_CREAT | (mode & COPYFILE_EXCL ? O_EXCL : 0), fs.fstatSync(out).mode & 0o777, (into) => {
      // Onto itself: it is there already
      if (isSameFile(fs.fstatSync(out, { bigint: true }), fs.fstatSync(into, { bigint: true }))) return;
      fs.ftruncateSync(into, 0);
      copyOpen(out, into);
    });
  });
};

/** As that of Node, and a link that a command puts somewhere in it meanwhile is not followed (`copy-place.ts`). */
export const cpSync = (from: string, to: string, options: CopyPlacedOptions = {}): void => {
  if (nameOf(from) === null) return fs.cpSync(from, to, options);
  for (const path of [from, to]) if (isNotThere(path)) notThere('cp', path);
  copyPlaced(from, to, options, unlessClosed(from), unlessClosed(to));
};

export const renameSync: typeof fs.renameSync = (from, to) => {
  for (const path of [from, to]) if (isPlaceNotThere(path)) notThere('rename', path);
  fs.renameSync(from, to);
};

export const rmSync: typeof fs.rmSync = (path, options) => {
  if (!isPlaceNotThere(path)) fs.rmSync(path, options);
  else if (!options?.force) notThere('rm', path);
};

export const rmdirSync: typeof fs.rmdirSync = (path) => (isPlaceNotThere(path) ? notThere('rmdir', path) : fs.rmdirSync(path));

export const unlinkSync: typeof fs.unlinkSync = (path) => (isPlaceNotThere(path) ? notThere('unlink', path) : fs.unlinkSync(path));
