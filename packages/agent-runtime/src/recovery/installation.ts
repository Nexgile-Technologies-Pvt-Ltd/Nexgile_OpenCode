/**
 * Which life of the installation a database holds, and whether it is an older copy (SHP-2, #1438).
 *
 * A program compares its database with the mark in the object store when it starts, before anything can act, and every few seconds after that.
 * When the database is an older copy, or another one has taken over, a new life begins: the actions of all areas wait for their operators
 * (`Recoveries`). The new life leaves no mark until one of them opens an area, and in the meantime it watches the mark of the other one, to
 * see whether that one still runs.
 */
import type { Clock } from '../contracts/index.ts'
import { type AdminTx, beginRecoveries, endActionsOfWorkers, endAllSessions, holdInstallation, type InstallationRow, putInstallation, type RecoveryReason, type Store } from '../store/index.ts'
import { type Mark, readMark, whatMarkSays, writeMark } from './mark.ts'

export const BEAT_EVERY_MS = 10_000
/** So long without a new beat, the other one does not run any more. */
export const SILENT_AFTER_MS = 3 * BEAT_EVERY_MS
/** Lives that are remembered. */
const MOST_KNOWN = 200

export interface InstallationDeps {
  store: Store
  clock: Pick<Clock, 'now'>
}

/** `began`: a new life has begun in this moment. */
export interface Beat {
  began: { why: RecoveryReason; areas: string[]; backTo: Date | null } | null
  /** Before this beat: when the database counted the last one. */
  lastBeatAt: Date
  waits: boolean
}

/** Whether the one that this database was copied from still runs. `unknown`: that takes a moment, or the object store does not answer. */
export type OtherRuns = 'yes' | 'no' | 'unknown'

export class Installation {
  constructor(private readonly deps: InstallationDeps) {}

  /** One comparison and one beat. Rejects when the database or the object store does not answer. */
  async beat(): Promise<Beat> {
    const { store, clock } = this.deps
    const mark = await readMark(store.objects)
    const { row, ...beat } = await store.asAdministrator(async (tx) => {
      const now = clock.now()
      const row = await holdInstallation(tx, { life: crypto.randomUUID(), at: now })
      const { beatAt: lastBeatAt } = row
      if (row.waits) {
        const next = { ...row, beatAt: now, other: watched(row.other, mark, now) }
        await putInstallation(tx, next)
        return { row: next, began: null, lastBeatAt, waits: true }
      }
      const says = whatMarkSays(row, mark)
      if (says === 'ours') {
        const next = { ...row, beat: row.beat + 1, beatAt: now, isMarked: row.isMarked || mark?.life === row.life }
        await putInstallation(tx, next)
        return { row: next, began: null, lastBeatAt, waits: false }
      }
      const began = await this.begin(tx, row, mark, { why: says, at: now, backTo: row.beat === 0 ? null : row.beatAt })
      return { ...began, lastBeatAt, waits: true }
    }, 'installation.beat')
    if (!beat.waits) await writeMark(store.objects, row)
    return beat
  }

  /** Somebody says that this database came back from a backup, where the Runtime cannot know it: the object store came back too. */
  async restoredByHand(backTo: Date | null): Promise<NonNullable<Beat['began']>> {
    const { store, clock } = this.deps
    const mark = await readMark(store.objects)
    return store.asAdministrator(async (tx) => {
      const now = clock.now()
      const row = await holdInstallation(tx, { life: crypto.randomUUID(), at: now })
      return (await this.begin(tx, row, mark, { why: 'by_hand', at: now, backTo: backTo ?? row.beatAt })).began
    }, 'installation.restored')
  }

  /** An area is about to be opened. From then on the mark is that of this life, and the other one stops acting when it reads it. */
  async takeOver(): Promise<OtherRuns> {
    const { store, clock } = this.deps
    const mark = await readMark(store.objects)
    const { row, runs } = await store.asAdministrator(async (tx) => {
      const now = clock.now()
      const row = await holdInstallation(tx, { life: crypto.randomUUID(), at: now })
      if (!row.waits) return { row, runs: 'no' as const }
      const other = watched(row.other, mark, now)
      const runs = stillRuns(other, now)
      const next = runs === 'no' ? { ...row, other: null, waits: false, beat: row.beat + 1, beatAt: now } : { ...row, other }
      await putInstallation(tx, next)
      return { row: next, runs }
    }, 'installation.take_over')
    if (runs === 'no') await writeMark(store.objects, row)
    return runs
  }

  /** Whether the other one still runs, as it was seen by the last beat. */
  async otherRuns(): Promise<OtherRuns> {
    const { store, clock } = this.deps
    return store.asAdministrator(async (tx) => {
      const now = clock.now()
      const { waits, other } = await holdInstallation(tx, { life: crypto.randomUUID(), at: now })
      return waits ? stillRuns(other, now) : 'no'
    }, 'installation.other')
  }

  private async begin(tx: AdminTx, row: InstallationRow, mark: Mark | null, { why, at, backTo }: { why: RecoveryReason; at: Date; backTo: Date | null }) {
    const known = [...new Set([row.life, ...(mark ? [mark.life, ...mark.known] : []), ...row.known])].slice(0, MOST_KNOWN)
    const next: InstallationRow = { ...row, life: crypto.randomUUID(), known, beatAt: at, isMarked: false, waits: true, other: watched(null, mark, at) }
    await putInstallation(tx, next)
    const areas = await beginRecoveries(tx, { id: `recovery-${crypto.randomUUID()}`, why, at, backTo })
    await endAllSessions(tx, at)
    await endActionsOfWorkers(tx, at)
    return { row: next, began: { why, areas, backTo } }
  }
}

function watched(before: InstallationRow['other'], mark: Mark | null, now: Date): InstallationRow['other'] {
  if (mark === null) return before && { ...before, lookedAt: now }
  const { life, beat } = mark
  if (before === null) return { life, beat, since: now, movedAt: null, lookedAt: now }
  const isSame = before.life === life && before.beat === beat
  return { life, beat, since: before.since, movedAt: isSame ? before.movedAt : now, lookedAt: now }
}

function stillRuns(other: InstallationRow['other'], now: Date): OtherRuns {
  if (other === null) return 'no'
  const ago = (time: Date) => now.getTime() - time.getTime()
  if (other.movedAt !== null && ago(other.movedAt) < SILENT_AFTER_MS) return 'yes'
  return ago(other.since) < SILENT_AFTER_MS || ago(other.lookedAt) >= SILENT_AFTER_MS ? 'unknown' : 'no'
}
