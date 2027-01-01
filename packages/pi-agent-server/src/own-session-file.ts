/**
 * The file in which Pi keeps what the model has heard lies in the folder of the chat, which the commands of the chat write too, and Pi opens it by its name at each
 * answer. In a cloud workspace a command may do less than this process: a link under that name would have Pi add its lines to a file of the runner, such as the
 * one with the keys (#2305). So nothing is added through a link, and what somebody put in the place of the file goes: the file is then written whole again.
 */
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionManager } from '@earendil-works/pi-coding-agent';
import { isSandboxForced } from '../../shared/src/sandbox/settings.ts';

/** What the class does not say of itself. `own-session-file.test.ts` fails when a later version of Pi has it another way. */
interface Inside {
  sessionFile?: string;
  /** Whether the file is there. Otherwise Pi makes it with all entries, and only where nothing is. */
  flushed: boolean;
  _persist(entry: unknown): void;
}

/** The `.jsonl` file of a folder that was written last, with which the chat goes on. In a cloud workspace a link there is nothing that Pi wrote. */
export function newestOwnFile(folder: string): string | null {
  if (!existsSync(folder)) return null;
  let newest: { path: string; at: number } | null = null;
  for (const name of readdirSync(folder)) {
    if (!name.endsWith('.jsonl')) continue;
    const path = join(folder, name);
    const stat = isSandboxForced() ? lstatSync(path) : statSync(path);
    if (isSandboxForced() && !stat.isFile()) continue;
    if (!newest || stat.mtimeMs > newest.at) newest = { path, at: stat.mtimeMs };
  }
  return newest?.path ?? null;
}

export function keepToOwnFile(manager: SessionManager): SessionManager {
  if (!isSandboxForced()) return manager;
  const inside = manager as unknown as Inside;
  const persist = inside._persist;
  inside._persist = function (this: Inside, entry: unknown) {
    if (this.sessionFile && this.flushed) {
      if (added(this.sessionFile, `${JSON.stringify(entry)}\n`)) return;
      rmSync(this.sessionFile, { recursive: true, force: true });
      this.flushed = false;
    }
    persist.call(this, entry);
  };
  return manager;
}

/** Whether `text` stands at the end of the plain file `path` now. */
function added(path: string, text: string): boolean {
  let fd: number;
  try {
    fd = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (['ELOOP', 'ENOENT', 'EISDIR', 'ENXIO'].includes((error as NodeJS.ErrnoException).code ?? '')) return false;
    throw error;
  }
  try {
    if (!fstatSync(fd).isFile()) return false;
    writeFileSync(fd, text);
    return true;
  } finally {
    closeSync(fd);
  }
}
