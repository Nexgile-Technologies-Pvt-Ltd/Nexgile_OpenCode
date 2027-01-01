import { rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';

const EVERY_MS = 100;
/** Something still writes in the folder, or stands in it. Windows says so, and with two other numbers too, for a while after a program ended that had a file open there. */
const IS_HELD = ['EBUSY', 'ENOTEMPTY', ...(process.platform === 'win32' ? ['EPERM', 'EACCES'] : [])];
const isHeld = (error: unknown): boolean => IS_HELD.includes(String((error as NodeJS.ErrnoException | null)?.code));

/** Removes a folder, or what else is there, and waits up to `forMs` for who still holds it: Bun leaves `maxRetries` of `rm` and `rmSync` aside. Throws when it stays. */
export async function removeFolder(path: string, forMs = 3_000): Promise<void> {
  for (const until = Date.now() + forMs; ;) {
    try {
      return await rm(path, { recursive: true, force: true });
    } catch (error) {
      if (!isHeld(error) || Date.now() >= until) throw error;
    }
    await pause(EVERY_MS);
  }
}

/** The same where nothing may happen meanwhile: the program stands still. */
export function removeFolderNow(path: string, forMs = 500): void {
  for (const until = Date.now() + forMs; ;) {
    try {
      return rmSync(path, { recursive: true, force: true });
    } catch (error) {
      if (!isHeld(error) || Date.now() >= until) throw error;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, EVERY_MS);
  }
}
