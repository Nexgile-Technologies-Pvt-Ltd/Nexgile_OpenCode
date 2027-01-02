import { rename } from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'

/** What Windows says while somebody has the old file open: a reader, another writer, or a program that looks for viruses. */
const HELD = new Set<unknown>(['EPERM', 'EACCES', 'EBUSY'])
const MOST_MS = 2_000

/** Puts a finished file in the place of an older one. Linux and macOS do that while others read the old one. Windows does not, so there it waits for them, two seconds at most. */
export async function takePlace(from: string, to: string, { platform = process.platform, move = rename, mostMs = MOST_MS }: { platform?: string; move?: typeof rename; mostMs?: number } = {}): Promise<void> {
  for (const end = performance.now() + mostMs; ; await pause(10)) {
    try {
      return await move(from, to)
    } catch (err) {
      if (platform !== 'win32' || !HELD.has((err as NodeJS.ErrnoException).code) || performance.now() > end) throw err
    }
  }
}
