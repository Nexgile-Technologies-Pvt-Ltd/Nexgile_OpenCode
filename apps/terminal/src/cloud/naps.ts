/**
 * Whether a connection may start a workspace that sleeps (CLI-4). Editors connect again by themselves, and programs look at a database every few seconds, for hours. A
 * workspace that was stopped, by somebody or because nobody used it, would start again at once, and never sleep as long as one of them is open somewhere.
 *
 * So it stays asleep for whoever tries again and again. It is started for a person: with `nexgile cloud ssh`, in the app, or by the first connection after nobody tried
 * for `QUIET_MS`.
 */
import { rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { NoLine } from './line'
import type { SshPlace } from './ssh-files'

/** Longer than any program waits between two tries. */
export const QUIET_MS = 2 * 60_000

/** Why a line ended, or did not come about, after which the next ones have to be asked by a person. */
export const isNap = (why: NoLine | null): boolean => why === 'workspace_stopped' || why === 'asleep'

/** For one program that stays: it knows of every try. */
export class Naps {
  private triedAt: number | null = null
  constructor(private readonly now: () => number = Date.now) {}

  mayWake(): boolean {
    return this.triedAt === null || this.now() - this.triedAt > QUIET_MS
  }

  tried(): void {
    this.triedAt = this.now()
  }
}

/** For programs that start anew for each connection, as ssh does. They count after a stop that one of them saw: the time of a file says when the last try was. */
export class NapsOnDisk {
  private readonly file: string
  constructor(at: SshPlace, workspaceId: string, private readonly now: () => number = Date.now) {
    this.file = join(at.folder, 'nexgile', `asleep-${workspaceId}`)
  }

  mayWake(): boolean {
    const at = statSync(this.file, { throwIfNoEntry: false })?.mtimeMs
    return at === undefined || Math.abs(this.now() - at) > QUIET_MS
  }

  heard(why: NoLine | null): void {
    if (!isNap(why)) return
    try {
      writeFileSync(this.file, '', { mode: 0o600 })
    } catch {
      // the folder went away, or the disk is full: then the next connection starts the workspace, as the first one does
    }
  }

  /** Somebody wants it to run. */
  forget(): void {
    rmSync(this.file, { force: true })
  }
}
