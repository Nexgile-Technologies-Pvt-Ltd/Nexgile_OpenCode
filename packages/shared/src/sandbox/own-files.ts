/**
 * Files that only the app writes, in a folder that the commands of a chat write too: the chat itself, what is kept beside it (#2305). In a cloud workspace such a
 * command may do less than the runner. A link that it put under such a name would have the runner write a chat over its own settings, or read there what another
 * chat says. So no link is followed, and what stands where a new file is to be made goes away first. Nobody but the runner can move the folder itself.
 */
import { closeSync, constants, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { open, rm, type FileHandle } from 'node:fs/promises';
import { onDisk, onDiskSync } from '../utils/on-disk.ts';
import { isSandboxForced } from './settings.ts';

/** How one that is there is opened, to be read. */
export const ownFileFlags = (): string | number => (isSandboxForced() ? constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK : 'r');

/** As `readFileSync(path, 'utf-8')`. */
export function readOwnText(path: string): string {
  const fd = openSync(path, ownFileFlags());
  try { return readFileSync(fd, 'utf-8'); } finally { closeSync(fd); }
}

const ALL = { recursive: true, force: true } as const;

/** As `writeFileSync(path, content)`, and the disk has it afterwards. */
export function writeOwnFile(path: string, content: string): void {
  if (isSandboxForced()) rmSync(path, ALL);
  const fd = openSync(path, isSandboxForced() ? 'wx' : 'w');
  try {
    writeFileSync(fd, content);
    onDiskSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** As `writeFile(path, content)` of `node:fs/promises`, and the disk has it afterwards. */
export async function writeOwnFileAsync(path: string, content: string): Promise<void> {
  const handle = await openNewOwnFile(path);
  try {
    await handle.writeFile(content);
    await onDisk(handle);
  } finally {
    await handle.close();
  }
}

/** As `open(path, 'w')` of `node:fs/promises`. */
export async function openNewOwnFile(path: string): Promise<FileHandle> {
  if (!isSandboxForced()) return open(path, 'w');
  await rm(path, ALL);
  return open(path, 'wx');
}
