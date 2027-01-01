/**
 * Folders for the moment: what one piece of work writes lies in one, and goes with it. A program that is killed (the machine has no memory
 * left, an update waited long enough) takes nothing away, and in a pod the temporary folder outlives it: the file of a customer would
 * stay there for ever, and after some of them the disk is full. So whoever is alive touches its folders, and each program takes away those
 * that nobody has touched for a while (`takeAwayLeft`).
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { lstat, readdir, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const TOUCH_MS = 60_000
/** Ten times as long: a program that is busy, or whose machine is, still lives. */
const LEFT_AFTER_MS = 10 * TOUCH_MS
const LOOK_MS = 5 * TOUCH_MS
const NAME = /^nexgile-[a-z-]+-now-[A-Za-z0-9]{6}$/

/** Those of this program. */
const mine = new Set<string>()
let touching: ReturnType<typeof setInterval> | null = null

export interface FolderForNow {
  path: string
  /** Takes it away with all that is in it. */
  away(): Promise<void>
  /** The same, for work that waits for nothing. */
  awayNow(): void
}

/** `kind`: what it is for, in small letters. Without room, or where nobody may write, it throws what the system says. */
export function folderForNow(kind: string, root = tmpdir()): FolderForNow {
  const path = mkdtempSync(join(root, `nexgile-${kind}-now-`))
  mine.add(path)
  touching ??= touchAll()
  const forget = (): void => {
    mine.delete(path)
    if (mine.size > 0 || touching === null) return
    clearInterval(touching)
    touching = null
  }
  return {
    path,
    away: () => rm(path, { recursive: true, force: true }).finally(forget),
    awayNow: () => {
      try {
        rmSync(path, { recursive: true, force: true })
      } finally {
        forget()
      }
    },
  }
}

function touchAll(): ReturnType<typeof setInterval> {
  const timer = setInterval(() => {
    const now = new Date()
    for (const path of mine) void utimes(path, now, now).catch(() => {})
  }, TOUCH_MS)
  timer.unref()
  return timer
}

/**
 * Looks now and again and again for the folders of programs that are gone, until the function that it gives is called. It keeps no program
 * alive. What another login has left stays.
 */
export function takeAwayLeft({ root = tmpdir(), leftAfterMs = LEFT_AFTER_MS, everyMs = LOOK_MS }: { root?: string; leftAfterMs?: number; everyMs?: number } = {}): () => void {
  /** When each was touched for the last time, at the look before. */
  let before: ReadonlyMap<string, number> | null = null
  const look = async (): Promise<void> => {
    const seen = new Map<string, number>()
    for (const name of await readdir(root).catch(() => [])) {
      const path = join(root, name)
      if (!NAME.test(name) || mine.has(path)) continue
      const touched = await lstat(path).then((it) => (it.isDirectory() ? it.mtimeMs : null), () => null)
      if (touched === null) continue
      // after a sleep of the whole machine every folder looks old: whoever is alive has until the next look to touch its own
      const isLeft = Date.now() - touched > leftAfterMs && (before === null || before.get(path) === touched)
      if (isLeft) await rm(path, { recursive: true, force: true }).catch(() => {})
      else seen.set(path, touched)
    }
    before = seen
  }
  void look()
  const timer = setInterval(() => void look(), everyMs)
  timer.unref()
  return () => clearInterval(timer)
}
