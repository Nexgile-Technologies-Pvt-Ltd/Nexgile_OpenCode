/**
 * Which life of the installation a database holds, and whether it is an older copy (SHP-2, #1438).
 *
 * A program compares its database with the mark in the object store when it starts, before anything can act, and every few seconds after that.
 * When the database is an older copy, or another one has taken over, a new life begins: the actions of all areas wait for their operators
 * (`Recoveries`). The new life leaves no mark until one of them opens an area, and in the meantime it watches the mark of the other one, to
 * see whether that one still runs.
 *
 * Is there no mark at all where this database has left one, the object store is another one (`own-objects.ts`). Then nothing begins and nothing
 * is written: every value of every case would be missing.
 */
import type { Clock } from '../contracts/index.ts'
import { type AdminTx, askForSentMemory, askForSentTalks, beginNewSeries, beginRecoveries, closeOutsidePages, endActionsOfWorkers, endAllSessions, endChannelWork, fillOwnIndexesAgain, holdInstallation, type InstallationRow, isFull, noteMarked, putInstallation, readChangesAgain, readInstallation, type RecoveryReason, type Store, writeFactGraphsAgain } from '../store/index.ts'
import { type Mark, markKeyOf, readMark, whatMarkSays, writeMark } from './mark.ts'
import { notOurs } from './own-objects.ts'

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
  /** The life of the installation, which the notes of its changes are of. */
  life: string
  /** The object that shows from now on that the object store is ours. Null: the next beat writes the first one. */
  mark: string | null
}

/** Whether the one that this database was copied from still runs. `unknown`: that takes a moment, or the object store does not answer. */
export type OtherRuns = 'yes' | 'no' | 'unknown'

export class Installation {
  constructor(private readonly deps: InstallationDeps) {}

  /** Before a program changes anything. Rejects when this is not the object store of the database. */
  async assertOurs(): Promise<void> {
    const { store } = this.deps
    const row = await store.asAdministrator(readInstallation, 'installation.look')
    if (row?.isMarked && (await readMark(store.objects, row.waits ? row.life : undefined)) === null) throw notOurs()
  }

  /** One comparison and one beat. Rejects when the database or the object store does not answer, or when that is another one. */
  async beat(): Promise<Beat> {
    for (;;) {
      const beat = await this.tryBeat()
      if (beat) return beat
    }
  }

  /** Null: another life began, or an area was opened, while the marks were read. */
  private async tryBeat(): Promise<Beat | null> {
    const { store, clock } = this.deps
    const hold = (tx: AdminTx) => holdInstallation(tx, { life: crypto.randomUUID(), at: clock.now() })
    const seen = await store.asAdministrator(hold, 'installation.read')
    // both before the row that is compared: see `whatMarkSays`
    const [mark, own] = await Promise.all([readMark(store.objects), seen.waits ? readMark(store.objects, seen.life) : null])
    const done = await store.asAdministrator(async (tx) => {
      const row = await hold(tx)
      if (row.life !== seen.life || row.waits !== seen.waits) return null
      const [now, lastBeatAt] = [clock.now(), row.beatAt]
      if (row.isMarked && (row.waits ? own : mark) === null) {
        if (seen.isMarked) throw notOurs()
        // another program has written the first one just now
        return null
      }
      const says = own !== null && own.beat > row.beat ? 'older' : whatMarkSays(row, mark)
      if (says !== 'ours') return { ...(await this.begin(tx, row, mark, { why: says, at: now, backTo: row.beat === 0 ? null : lastBeatAt })), lastBeatAt }
      const counted = { ...row, beat: row.beat + 1, beatAt: now }
      const next = row.waits ? { ...counted, other: watched(row.other, mark, now) } : counted
      await putInstallation(tx, next)
      return { row: next, began: null, lastBeatAt }
    }, 'installation.beat')
    if (done === null) return null
    const { row, began, lastBeatAt } = done
    // the first mark of a new life comes with its next beat: what has begun is told also when the object store goes away now
    // On a full disk the mark of before stays, and it shows whose the object store is: the comparison is made, and that is what counts
    if (began === null) await this.leaveMark(row).catch((err: unknown) => {
      if (!row.isMarked || !isFull(err)) throw err
    })
    return { began, lastBeatAt, waits: row.waits, life: row.life, mark: began === null ? markKeyOf(row) : null }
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
      // its own mark of the time in which it waited is no longer the one that is missed
      const next = runs === 'no' ? { ...row, other: null, waits: false, isMarked: false, beat: row.beat + 1, beatAt: now } : { ...row, other }
      await putInstallation(tx, next)
      return { row: next, runs }
    }, 'installation.take_over')
    if (runs === 'no') await this.leaveMark(row)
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

  private async leaveMark(row: InstallationRow): Promise<void> {
    const { store } = this.deps
    await writeMark(store.objects, row, { isWaiting: row.waits })
    // at once, and not with the next beat: a program that ends before that would not miss it
    if (!row.isMarked) await store.asAdministrator((tx) => noteMarked(tx, row), 'installation.marked')
  }

  private async begin(tx: AdminTx, row: InstallationRow, mark: Mark | null, { why, at, backTo }: { why: RecoveryReason; at: Date; backTo: Date | null }) {
    const known = [...new Set([row.life, ...(mark ? [mark.life, ...mark.known] : []), ...row.known])].slice(0, MOST_KNOWN)
    const next: InstallationRow = { ...row, life: crypto.randomUUID(), known, beatAt: at, isMarked: false, waits: true, other: watched(null, mark, at) }
    await putInstallation(tx, next)
    const recoveryId = `recovery-${crypto.randomUUID()}`
    const areas = await beginRecoveries(tx, { id: recoveryId, why, at, backTo })
    await readChangesAgain(tx, { life: row.life, recoveryId, at })
    await endAllSessions(tx, at)
    await endActionsOfWorkers(tx, at)
    await endChannelWork(tx, at)
    await askForSentMemory(tx, at)
    await askForSentTalks(tx, at)
    await fillOwnIndexesAgain(tx, at)
    await writeFactGraphsAgain(tx, at)
    await beginNewSeries(tx, crypto.randomUUID())
    await closeOutsidePages(tx)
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
