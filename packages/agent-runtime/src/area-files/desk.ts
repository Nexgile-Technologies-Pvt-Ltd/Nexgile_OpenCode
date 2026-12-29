/**
 * All files of an area (FIL-7, docs/agents/files.md#all-files-of-an-area): the list, how long they stay, how much room they take, and what deletes them after their case is over.
 *
 * A deletion is one transaction: the files lose their keys, so nobody can read them any more, and the record of each case and of the area says so. What
 * lies elsewhere goes right after it, and after a stop of the program or a store that is away the next round goes on: the bytes, and what the
 * engine kept of the steps that had read them.
 */
import type { Clock } from '../contracts/index.ts'
import { jsonDigest } from '../record/digest.ts'
import { addAreaEvent, cleanUp, type ForgettingEngine, type StoredRunRecord } from '../record/index.ts'
import {
  type AreaActor, type AreaFile, type AreaFilesAfter, type AreaFilesFilter, type AreaTx, countAreaFiles, dropFile, dropFilesOfCase, endLegalHold, type FileTime, getAreaFiles, getRecordTime, holdArea, holdCaseToDelete, holdConversationOfCase,
  holdLegalHold, letEngineForget, listAreaFiles, type ListedHold, listFileDays, listFilesPastTime, listLegalHolds, listRunsOfCase, putLegalHold, settleTroubles, type Store, takeCaseToHold,
} from '../store/index.ts'
import { fileTimeOf, GRACE_MS, type KeptUntil, keptUntil } from './time.ts'

export interface AreaFilesOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  record: Pick<StoredRunRecord, 'appendIn'>
  engine: ForgettingEngine
  /** For how many days after the end of a case the settings want its files to be kept. Null: as long as its record. Undefined: they do not name the area any more, and what they said last goes on. */
  daysOf(areaId: string): number | null | undefined
  /** How many bytes the files of an area may take together. Null: nobody has said it. */
  mostOf(areaId: string): number | null
  /** What could not be deleted now, and is tried again by the next round. */
  onError(areaId: string, error: unknown): void
}

export interface ListedFile extends AreaFile {
  kept: KeptUntil
}

/** How much room files take. `most`: how much they may take. */
export interface FileSpace {
  files: number
  bytes: number
  most: number | null
}

/**
 * Why a file stayed.
 *
 * - `gone`: it is not there any more, or it is being deleted
 * - `open`: its case is not over, or nobody knows yet what became of one of its actions
 * - `held`: its case has to stay for a legal case
 * - `base`: a knowledge base has it
 * - `try`: it belongs to a try of a draft, which goes after 30 days
 */
export type WhyLeft = 'gone' | 'open' | 'held' | 'base' | 'try'

export interface Deletion {
  /** Those that were deleted because somebody asked, without the PDFs that went along. */
  deleted: string[]
  left: Array<{ id: string; why: WhyLeft }>
  /** Of so many, the bytes were still there when the answer went out. It goes on by itself. */
  deleting: number
}

/** The most files that people delete with one press. */
export const MOST_FILES_DELETED = 200
/** From this share of the room on, people hear that it gets tight. */
export const TIGHT = 0.8
const DELETED = 'files.deleted'
/** The database reads this event too: `listFileDays`. */
const DAYS_SET = 'files.days_set'
const SPACE = 'files.space'
/** A sum over all files of an area is right enough for a hundred times as long as it took, and never for longer than this: with a million of them, PostgreSQL adds for a third of a second. */
const SUM_MS = 30_000
/** Whoever deletes something waits so long for the bytes. */
const WAIT_MS = 1_500
/** So many cases in one transaction of the round. */
const AT_ONCE = 50

type Because = { because: 'person'; reason: string } | { because: 'time'; days: number }
type OfCase = { caseId: string; files: string[] } & Because

export class AreaFiles {
  private readonly sums = new Map<string, { until: number; sum: Promise<{ files: number; bytes: number }> }>()

  constructor(private readonly options: AreaFilesOptions) {}

  async list(areaId: string, filter: AreaFilesFilter, page: { after?: AreaFilesAfter | null; limit?: number }): Promise<ListedFile[]> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const [files, about] = [await listAreaFiles(tx, filter, page), await this.aboutTime(tx, clock.now())]
      return files.map((file) => ({ ...file, kept: keptUntil(file, about) }))
    }, 'area_files.list')
  }

  /** For how many days files stay now, and from when on another time holds. */
  time(areaId: string): Promise<FileTime> {
    return this.options.store.inArea(areaId, (tx) => this.timeIn(tx, this.options.clock.now()), 'area_files.time')
  }

  private async timeIn(tx: AreaTx, now: Date): Promise<FileTime> {
    return fileTimeOf(await listFileDays(tx, new Date(now.getTime() - GRACE_MS)), this.options.daysOf(tx.area), now)
  }

  private async aboutTime(tx: AreaTx, now: Date): Promise<{ time: FileTime; recordDays: number | null }> {
    return { time: await this.timeIn(tx, now), recordDays: (await getRecordTime(tx, now))?.days ?? null }
  }

  /** How many files fit, and their bytes. Of all files of the area, a sum of the last moments will do. */
  async space(areaId: string, filter: AreaFilesFilter = {}): Promise<FileSpace> {
    const { store, mostOf } = this.options
    const most = mostOf(areaId)
    const isAll = Object.values(filter).every((value) => value === undefined)
    if (!isAll) return { ...(await store.inArea(areaId, (tx) => countAreaFiles(tx, filter), 'area_files.count')), most }
    const known = this.sums.get(areaId)
    if (known && performance.now() < known.until) return { ...(await known.sum), most }
    const begun = performance.now()
    const sum = store.inArea(areaId, (tx) => countAreaFiles(tx, {}), 'area_files.count')
    // whoever asks in the meantime waits for the same one
    const asked = { until: Infinity, sum }
    this.sums.set(areaId, asked)
    try {
      const counted = await sum
      asked.until = performance.now() + Math.min(SUM_MS, (performance.now() - begun) * 100)
      return { ...counted, most }
    } catch (error) {
      if (this.sums.get(areaId) === asked) this.sums.delete(areaId)
      throw error
    }
  }

  /** Whether a file of this size still has room, and takes it. What runs bring and write while they work has room in any case: a limit of the space does not end them. */
  async hasRoom(areaId: string, size: number): Promise<boolean> {
    if (this.options.mostOf(areaId) === null) return true
    if (await this.takeRoom(areaId, size)) return true
    // somebody may just have deleted some
    this.sums.delete(areaId)
    return this.takeRoom(areaId, size)
  }

  /** The next one counts with it, although the sum is some seconds old. Another copy of the program hears of it with its next sum. */
  private async takeRoom(areaId: string, size: number): Promise<boolean> {
    const { bytes, most } = await this.space(areaId)
    if (most !== null && bytes + size > most) return false
    const known = this.sums.get(areaId)
    if (known) known.sum = known.sum.then((sum) => ({ files: sum.files + 1, bytes: sum.bytes + size }))
    return true
  }

  /** Deletes files whose case is over, with every copy of their text, and those that nobody has used yet. What cannot go stays, and the answer says why. The same once more deletes nothing. */
  async delete(areaId: string, ids: readonly string[], reason: string, actor: AreaActor & { id: string }): Promise<Deletion> {
    const { store, clock } = this.options
    const wanted = [...new Set(ids)]
    const { deleted, left, all } = await store.inArea(areaId, async (tx) => {
      const files = new Map((await getAreaFiles(tx, wanted)).map((file) => [file.id, file]))
      const left: Deletion['left'] = []
      const cases = new Map<string, string[]>()
      const unused: AreaFile[] = []
      for (const id of wanted) {
        const file = files.get(id)
        if (!file || file.state === 'gone') left.push({ id, why: 'gone' })
        else if (file.baseId !== null) left.push({ id, why: 'base' })
        else if (file.caseId === null) unused.push(file)
        else cases.set(file.caseId, [...(cases.get(file.caseId) ?? []), id])
      }
      const done: OfCase[] = []
      // always in the same order, so that two who delete at the same moment do not wait for each other
      for (const [caseId, files] of [...cases].sort(([a], [b]) => (a < b ? -1 : 1))) {
        const { state } = await holdCaseToDelete(tx, caseId)
        if (state === 'free') done.push({ caseId, files, because: 'person', reason })
        else for (const id of files) left.push({ id, why: state === 'forgotten' ? 'gone' : state })
      }
      const alone: AreaFile[] = []
      for (const file of unused) {
        // a run may have begun with it in this moment
        if (await dropFile(tx, file.id)) alone.push(file)
        else left.push({ id: file.id, why: 'open' })
      }
      const gone = await this.drop(tx, done, actor, alone)
      for (const id of wanted) if (!gone.has(id) && !left.some((one) => one.id === id)) left.push({ id, why: 'gone' })
      return { deleted: wanted.filter((id) => gone.has(id)), left, all: [...gone] }
    }, 'area_files.delete')
    if (all.length === 0) return { deleted, left, deleting: 0 }
    this.sums.delete(areaId)
    const { engine } = this.options
    const cleaning = cleanUp({ store, clock, engine }, areaId).catch((error: unknown) => this.options.onError(areaId, error))
    await Promise.race([cleaning, Bun.sleep(WAIT_MS)])
    const deleting = await store.inArea(areaId, async (tx) => (await getAreaFiles(tx, all)).length, 'area_files.deleting')
    return { deleted, left, deleting }
  }

  /** Files of cases that the transaction holds, and those that no run has: gives the numbers of all that went, also of the PDFs that went along. */
  private async drop(tx: AreaTx, cases: readonly OfCase[], actor: AreaActor, alone: readonly AreaFile[]): Promise<Set<string>> {
    const { record, clock } = this.options
    const gone = new Map<string, number>(alone.map(({ id, size }) => [id, size]))
    let ofCases = 0
    for (const { caseId, files, ...because } of cases) {
      const dropped = await dropFilesOfCase(tx, caseId, files)
      if (dropped.length === 0) continue
      ofCases++
      const runs = await listRunsOfCase(tx, caseId)
      // each run of the case can have read each of its files
      await letEngineForget(tx, runs.map(({ runId }) => runId))
      for (const { id, runId, name, size, with: madeFrom } of dropped) {
        gone.set(id, size)
        const run = runs.find((one) => one.runId === runId)
        if (!run?.isRecordThere) continue
        await record.appendIn(tx, {
          scope: { areaId: tx.area, runId, caseId, releaseDigest: run.releaseDigest }, eventKey: `file.deleted:${id}`, actor: actor.kind === 'person' ? { kind: 'person', id: actor.id } : { kind: 'system' },
          event: { type: 'file.deleted', v: 1, file: id, name, size, because: because.because, reason: because.because === 'person' ? because.reason : null, days: because.because === 'time' ? because.days : null, madeFrom },
        })
      }
    }
    if (gone.size === 0) return new Set()
    const [first] = cases
    // The record of a case says which files. This line stays longer than any of them, and tells whether one is missing there
    await addAreaEvent(tx, clock, {
      type: DELETED, v: 1, actor,
      details: {
        files: gone.size, bytes: [...gone.values()].reduce((sum, size) => sum + size, 0), cases: ofCases, digest: jsonDigest([...gone.keys()].sort()),
        ...(first?.because === 'time' ? { because: 'time', days: Math.min(...cases.map((one) => (one.because === 'time' ? one.days : Infinity))) } : { because: 'person' }),
        ...(first?.because === 'person' && { reason: first.reason }),
      },
    })
    return new Set(gone.keys())
  }

  /** The round of every hour: it writes down for how long files stay, deletes those whose time is over, and says when the room gets tight. Gives how many went. Their bytes go with the next `cleanUp`. */
  async keep(areaId: string, ending?: AbortSignal): Promise<number> {
    const time = await this.settleDays(areaId)
    const count = await this.deleteOld(areaId, time.days, ending)
    if (count > 0) this.sums.delete(areaId)
    await this.tellSpace(areaId)
    return count
  }

  private async settleDays(areaId: string): Promise<FileTime> {
    const { store, clock, daysOf } = this.options
    const wanted = daysOf(areaId)
    return store.inArea(areaId, async (tx) => {
      const now = clock.now()
      const since = new Date(now.getTime() - GRACE_MS)
      const said = await listFileDays(tx, since)
      if (wanted === undefined || (said[0]?.days ?? null) === wanted) return fileTimeOf(said, wanted, now)
      // several programs find the same change, and one of them says it
      await holdArea(tx)
      if (((await listFileDays(tx, since))[0]?.days ?? null) !== wanted) await addAreaEvent(tx, clock, { type: DAYS_SET, v: 1, actor: { kind: 'system' }, details: { days: wanted } })
      return this.timeIn(tx, now)
    }, 'area_files.days')
  }

  private async deleteOld(areaId: string, areaDays: number | null, ending?: AbortSignal): Promise<number> {
    const { store, clock } = this.options
    let count = 0
    const stayed = new Set<string>()
    while (!ending?.aborted) {
      const now = clock.now()
      const due = (await store.inArea(areaId, (tx) => listFilesPastTime(tx, { now, areaDays, limit: AT_ONCE + stayed.size }), 'area_files.old')).filter(({ caseId }) => !stayed.has(caseId))
      if (due.length === 0) return count
      const went = await store.inArea(areaId, async (tx) => {
        const cases: OfCase[] = []
        for (const { caseId, files, days } of due.sort((a, b) => (a.caseId < b.caseId ? -1 : 1))) {
          const { state, endedAt } = await holdCaseToDelete(tx, caseId)
          // somebody has put a hold on it since, or it went on
          if (state === 'free' && endedAt !== null && endedAt.getTime() <= now.getTime() - days * 86_400_000) cases.push({ caseId, files, because: 'time', days })
          else stayed.add(caseId)
        }
        const gone = await this.drop(tx, cases, { kind: 'system' }, [])
        for (const { caseId, files } of cases) if (!files.some((id) => gone.has(id))) stayed.add(caseId)
        return gone.size
      }, 'area_files.delete_old')
      count += went
    }
    return count
  }

  /** An operator hears that the room gets tight, once and not each hour, and the line goes away when there is room again. */
  private async tellSpace(areaId: string): Promise<void> {
    const { store, clock } = this.options
    const { bytes, most } = this.options.mostOf(areaId) === null ? { bytes: 0, most: null } : await this.space(areaId)
    const isTight = most !== null && bytes >= most * TIGHT
    const share = isTight && most > 0 ? Math.floor((bytes / most) * 100) : 0
    // it says 80 % or 100 %, and not each number between: every other word would be news again
    const message = share >= 100
      ? 'The files of this area take all the room that the settings give them. People and programs cannot hand in a file until some are deleted, or "files.spaceGb" is more. Runs go on.'
      : 'The files of this area take more than 80 % of the room that the settings give them ("files.spaceGb"). When it is full, people and programs cannot hand in a file any more. The page Files shows which ones are there.'
    await store.inArea(areaId, (tx) => settleTroubles(tx, SPACE, isTight ? [{ about: {}, message }] : [], clock.now()), 'area_files.space')
  }

  // ── holds ──────────────────────────────────────────────────────────────────

  /** What has to stay for a legal case now, the newest first: cases, and what agents remember. */
  holds(areaId: string): Promise<ListedHold[]> {
    return this.options.store.inArea(areaId, (tx) => listLegalHolds(tx), 'area_files.holds')
  }

  /** From now on nothing of this case is deleted, whoever wants it. `held`: there is a hold on it already. `gone`: there is no such case, its data is deleted, or it is a try. */
  async hold(areaId: string, caseId: string, reason: string, actor: AreaActor & { id: string }): Promise<'done' | 'held' | 'gone'> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      // whoever deletes takes the same rows in the same order, and comes before or after
      await holdConversationOfCase(tx, caseId)
      const found = await takeCaseToHold(tx, caseId)
      if (!found) return 'gone'
      const id = `hold-${Bun.randomUUIDv7()}`
      if (!(await putLegalHold(tx, { id, kind: 'case', target: caseId, reason, person: actor.id, at: clock.now() }))) return 'held'
      await addAreaEvent(tx, clock, { type: 'hold.put', v: 1, actor, details: { hold: id, case: caseId, package: found.package, reason } })
      return 'done'
    }, 'area_files.hold')
  }

  /** Ends the hold on a case: what is past its time goes with the next round. `memory`: it is one on what an agent remembers, and this is its number. */
  async endHold(areaId: string, id: string, reason: string, actor: AreaActor & { id: string }): Promise<'done' | 'gone' | { memory: string }> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx) => {
      const hold = await holdLegalHold(tx, id)
      if (!hold) return 'gone'
      if (hold.kind === 'memory') return { memory: hold.target }
      await endLegalHold(tx, id, { person: actor.id, reason, at: clock.now() })
      await addAreaEvent(tx, clock, { type: 'hold.ended', v: 1, actor, details: { hold: id, case: hold.target, reason } })
      return 'done'
    }, 'area_files.end_hold')
  }
}
