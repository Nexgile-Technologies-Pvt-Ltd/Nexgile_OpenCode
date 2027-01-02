/**
 * Waits until the disk has what was written into an open file (#2305). The name of a file reaches the disk before what is in it: when the power goes just after a
 * rename, the file is there under its name, empty or full of zeros, and the one before is gone. Whoever writes a new file and then puts it in the place of another
 * one asks for this in between.
 */
import { fsyncSync } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';

/** Not every disk can be asked (a folder of another machine). Then it is as it was before. */
const NO_SYNC = new Set(['EINVAL', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM']);
const unlessUnable = (error: unknown): void => { if (!NO_SYNC.has(String((error as NodeJS.ErrnoException).code))) throw error; };

export function onDiskSync(fd: number): void {
  try { fsyncSync(fd); } catch (error) { unlessUnable(error); }
}

export async function onDisk(handle: FileHandle): Promise<void> {
  try { await handle.sync(); } catch (error) { unlessUnable(error); }
}
