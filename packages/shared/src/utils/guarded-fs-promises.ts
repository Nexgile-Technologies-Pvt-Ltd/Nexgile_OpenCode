/** The file functions of `node:fs/promises` under the same rule as `guarded-fs.ts`: what a link of a project leads to and nobody may look at in the cloud is not there. */
import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import type { PathLike } from 'node:fs';
import { copyFileSync, isNotThere, isPlaceNotThere, nameOf, notThere, unlessClosed } from './guarded-fs.ts';
import { leadsToClosed } from '../agent/core/cloud-path-guard.ts';
import { openPlacedFile } from './open-place.ts';
import { overwrite } from './overwrite.ts';

export type { FileHandle } from 'node:fs/promises';

export { constants, lstat, mkdtemp, readlink, realpath } from 'node:fs/promises';

/** Opens `path`, and has it only when the file that was opened lies where somebody may look. */
async function openHere(path: string, flags: number, mode?: number | string): Promise<fs.FileHandle> {
  if (leadsToClosed(path)) notThere('open', path);
  // A pipe under this name would hold the whole program until somebody writes into it
  return openPlacedFile(path, flags | (constants.O_NONBLOCK ?? 0), unlessClosed(path), mode);
}

export const readFile = (async (path: PathLike | fs.FileHandle, options?: Parameters<typeof fs.readFile>[1]) => {
  const name = nameOf(path);
  if (name === null) return fs.readFile(path, options);
  const file = await openHere(name, constants.O_RDONLY);
  try {
    return await file.readFile(options as never);
  } finally {
    await file.close();
  }
}) as typeof fs.readFile;

/** As that of Node, and what the file held stays in it when there is no room for the new (`overwrite.ts`). */
export const writeFile = (async (path: PathLike | fs.FileHandle, data: never, options?: Parameters<typeof fs.writeFile>[2]) => {
  const name = nameOf(path);
  const { flag = 'w', mode, encoding } = typeof options === 'object' && options !== null ? options : { encoding: options };
  if (name === null) return fs.writeFile(path, data, options);
  if (flag !== 'w') {
    if (isNotThere(path)) notThere('open', path);
    const there = await openPlacedFile(name, flag, unlessClosed(name), mode as number | undefined);
    try {
      return await there.writeFile(data, { encoding: encoding as BufferEncoding | null | undefined });
    } finally {
      await there.close();
    }
  }
  const file = await openHere(name, constants.O_WRONLY | constants.O_CREAT, mode as number | undefined);
  try {
    await overwrite(file, data, encoding as BufferEncoding | null | undefined);
  } finally {
    await file.close();
  }
}) as typeof fs.writeFile;

export const open: typeof fs.open = async (path, flags, mode) => {
  const name = nameOf(path);
  if (name === null || typeof flags === 'number') return isNotThere(path) ? notThere('open', path) : fs.open(path, flags, mode);
  return flags === 'r' || flags === undefined ? openHere(name, constants.O_RDONLY, mode) : isNotThere(path) ? notThere('open', path) : fs.open(path, flags, mode);
};

export const stat = (async (path: PathLike, options?: never) => (isNotThere(path) ? notThere('stat', path) : fs.stat(path, options))) as typeof fs.stat;
export const access: typeof fs.access = async (path, mode) => (isNotThere(path) ? notThere('access', path) : fs.access(path, mode));
export const readdir = (async (path: PathLike, options?: never) => (isNotThere(path) ? notThere('scandir', path) : fs.readdir(path, options))) as typeof fs.readdir;
export const mkdir = (async (path: PathLike, options?: never) => (isNotThere(path) ? notThere('mkdir', path) : fs.mkdir(path, options))) as typeof fs.mkdir;
export const appendFile: typeof fs.appendFile = (path, data, options) =>
  writeFile(path as PathLike, data as never, { ...(typeof options === 'object' && options !== null ? options : { encoding: options }), flag: 'a' });

export const copyFile: typeof fs.copyFile = async (from, to, mode) => copyFileSync(from, to, mode);

export const rename: typeof fs.rename = async (from, to) => {
  for (const path of [from, to]) if (isPlaceNotThere(path)) notThere('rename', path);
  await fs.rename(from, to);
};

export const rm: typeof fs.rm = async (path, options) => {
  if (!isPlaceNotThere(path)) await fs.rm(path, options);
  else if (!options?.force) notThere('rm', path);
};

export const unlink: typeof fs.unlink = async (path) => (isPlaceNotThere(path) ? notThere('unlink', path) : fs.unlink(path));
