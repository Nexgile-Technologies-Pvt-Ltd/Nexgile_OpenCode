/**
 * Files that only the app writes, in a folder that the commands of a chat write too: the chat itself, what is kept beside it (#2305). In a cloud workspace such a
 * command may do less than the runner. A link that it put under such a name would have the runner write a chat over its own settings, or read there what another
 * chat says. So no link is followed, and what stands where a new file is to be made goes away first. Nobody but the runner can move the folder itself.
 */
import { closeSync, constants, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { open, rm, writeFile, type FileHandle } from 'node:fs/promises';
import { isSandboxForced } from './settings.ts';

/** How one that is there is opened, to be read. */
export const ownFileFlags = (): string | number => (isSandboxForced() ? constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK : 'r');

/** As `readFileSync(path, 'utf-8')`. */
export function readOwnText(path: string): string {
  const fd = openSync(path, ownFileFlags());
  try { return readFileSync(fd, 'utf-8'); } finally { closeSync(fd); }
}

const NEW = { flag: 'wx' } as const;
const ALL = { recursive: true, force: true } as const;

/** As `writeFileSync(path, content)`. */
export function writeOwnFile(path: string, content: string): void {
  if (!isSandboxForced()) return writeFileSync(path, content);
  rmSync(path, ALL);
  writeFileSync(path, content, NEW);
}

/** As `writeFile(path, content)` of `node:fs/promises`. */
export async function writeOwnFileAsync(path: string, content: string): Promise<void> {
  if (!isSandboxForced()) return writeFile(path, content);
  await rm(path, ALL);
  await writeFile(path, content, NEW);
}

/** As `open(path, 'w')` of `node:fs/promises`. */
export async function openNewOwnFile(path: string): Promise<FileHandle> {
  if (!isSandboxForced()) return open(path, 'w');
  await rm(path, ALL);
  return open(path, 'wx');
}
