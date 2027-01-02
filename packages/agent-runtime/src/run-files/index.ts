/**
 * The runs that a filter finds, as a file (SEE-2, #2195): who has one, and the work on it beside everything else. What a line looks like is the matter of
 * whoever makes them (`apps/agent-runtime/src/runs/file-lines.ts`). docs/agents/console.md#the-list-as-a-file is the page.
 *
 * What goes into a file is written down at one moment. Then its lines are made, 1,000 rows at a time, and each part is kept as soon as it is there. A
 * program that is killed is followed by another one after half a minute, which goes on behind the last part.
 */
import { randomBytes } from 'node:crypto'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import type { Clock, Json, JsonObject } from '../contracts/index.ts'
import { decrypt, encrypt, type RuntimeKeys } from '../record/case-keys.ts'
import { addAreaEvent } from '../record/index.ts'
import { openSecret, sealSecret } from '../secrets/stored.ts'
import { addRunFile, deleteOldRunFiles, deleteRunFile, endRunFile, getRunFile, leaveRunFile, listRunFiles, type LotAsked, nextRunFilePart, planRunFile, putRunFilePart, readRunFileKeys, readRunFilePart, type RowsAsked, type RunFileOwner, type RunFileRow, type RunFileTake, type Store, takeRunFile } from '../store/index.ts'

/** So many rows one file has at most. */
export const MOST_FILE_ROWS = 100_000
const ROWS_OF_A_PART = 1000
/** For so long after it is ready somebody can open it. */
export const FILE_KEPT_MS = 24 * 3_600_000
/** An audit takes longer: so long for runs that were drawn by lot. */
export const LOT_KEPT_MS = 30 * 24 * 3_600_000
/** So many rows are drawn at most: each of them is for a person who reads it. */
export const MOST_DRAWN = 500
/** A word that nobody has chosen. */
export const wordForLot = (): string => randomBytes(8).toString('hex')
/** A program says with each part that it goes on. After so long without a word another one takes the file. */
const TAKEN_MS = 30_000
/** Whoever could not make it so often will not make it. */
const MOST_TAKES = 5

/** What makes the lines of one file. */
export interface FileMaker {
  rows: Pick<RowsAsked, 'by' | 'sort' | 'isRising' | 'finder' | 'until'>
  /** What stands before the first line. */
  head: string
  /** The lines of these rows, in their order. One that is not there any more has none. */
  linesOf(keys: readonly string[], signal: AbortSignal): Promise<{ text: string; rows: number }>
}
export interface RunFileOptions {
  store: Store
  clock: Clock
  keys: RuntimeKeys
  /** Which of several programs with one database this is. */
  program: string
  makerFor(areaId: string, asked: Json): Promise<FileMaker>
  onError(error: unknown, about: { areaId: string; file: string }): void
  /** For tests. */
  takenMs?: number
  rowsOfPart?: number
  most?: number
}

const aboutPart = (areaId: string, id: string, number: number): string => JSON.stringify(['run_file_part', areaId, id, number])

export class RunFileDesk {
  private readonly wakes = new Map<string, Set<() => void>>()

  constructor(private readonly options: RunFileOptions) {}

  /** Asks for one. It stands in the record of the area who took which runs out of the Runtime. `too_many`: so many of theirs are on their way already. */
  async ask(areaId: string, { owner, asked, told, lot }: { owner: RunFileOwner; asked: Json; told: JsonObject; lot?: LotAsked | undefined }): Promise<RunFileRow | 'too_many'> {
    const { store, clock, keys } = this.options
    const id = Bun.randomUUIDv7()
    const sealed = sealSecret(keys, ['run_file', areaId, id], randomBytes(32).toString('base64'))
    const done = await store.inArea(areaId, async (tx) => {
      const askedAt = clock.now()
      if ((await addRunFile(tx, { id, owner, askedAt, asked, key: sealed, lot })) === 'too_many') return 'too_many'
      await addAreaEvent(tx, clock, { type: 'runs.saved', v: 1, actor: owner, details: { file: id, ...told, ...(lot && { lot: { ...lot } }) } })
      return getRunFile(tx, id, owner, askedAt)
    }, 'run_files.ask')
    for (const wake of this.wakes.get(areaId) ?? []) wake()
    return done!
  }

  list(areaId: string, owner: RunFileOwner): Promise<RunFileRow[]> {
    return this.options.store.inArea(areaId, (tx) => listRunFiles(tx, owner, this.options.clock.now()), 'run_files.list')
  }

  get(areaId: string, owner: RunFileOwner, id: string): Promise<RunFileRow | null> {
    return this.options.store.inArea(areaId, (tx) => getRunFile(tx, id, owner, this.options.clock.now()), 'run_files.get')
  }

  delete(areaId: string, owner: RunFileOwner, id: string): Promise<boolean> {
    return this.options.store.inArea(areaId, (tx) => deleteRunFile(tx, id, owner), 'run_files.delete')
  }

  /** The rows of it in their order: the ids of runs, or those of cases. */
  keysOf(areaId: string, id: string): Promise<string[]> {
    return this.options.store.inArea(areaId, (tx) => readRunFileKeys(tx, id), 'run_files.keys')
  }

  /** The bytes of a file that is ready, a part after the other. Throws when a part is gone meanwhile, so that nobody takes half a file for a whole one. */
  async *bytesOf(areaId: string, { id, key, parts }: Pick<RunFileRow, 'id' | 'key' | 'parts'>): AsyncGenerator<Uint8Array> {
    const opened = this.keyOf(areaId, id, key)
    for (let number = 0; number < parts; number++) {
      const body = await this.options.store.inArea(areaId, (tx) => readRunFilePart(tx, id, number), 'run_files.read')
      if (body === null) throw new Error('This file was deleted while somebody read it.')
      yield inflateRawSync(decrypt(opened, aboutPart(areaId, id, number), body))
    }
  }

  private keyOf(areaId: string, id: string, key: RunFileRow['key']): Buffer {
    return Buffer.from(openSecret(this.options.keys, ['run_file', areaId, id], key), 'base64')
  }

  // --- The work on them -----------------------------------------------------------------------------------------------------------------------

  /** Until somebody asks for a file, or for so long. */
  waitFor(areaId: string, ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve()
    return new Promise((resolve) => {
      const wakes = this.wakes.get(areaId) ?? new Set()
      this.wakes.set(areaId, wakes)
      const end = (): void => {
        clearTimeout(timer)
        wakes.delete(end)
        signal.removeEventListener('abort', end)
        resolve()
      }
      const timer = setTimeout(end, ms)
      wakes.add(end)
      signal.addEventListener('abort', end)
    })
  }

  clean(areaId: string): Promise<number> {
    return this.options.store.inArea(areaId, (tx) => deleteOldRunFiles(tx, this.options.clock.now()), 'run_files.clean')
  }

  /** Makes the next file that waits. `none`: nobody waits for one. `failed`: it goes on later, or is given up after some times. */
  async work(areaId: string, signal: AbortSignal): Promise<'worked' | 'none' | 'failed'> {
    const { store, clock, program, onError, takenMs = TAKEN_MS } = this.options
    const now = clock.now()
    const file = await store.inArea(areaId, (tx) => takeRunFile(tx, { program, now, until: new Date(now.getTime() + takenMs) }), 'run_files.take')
    if (!file) return 'none'
    const take: RunFileTake = { id: file.id, program, takes: file.takes }
    const end = (state: 'done' | 'failed'): Promise<boolean> => {
      const at = clock.now()
      return store.inArea(areaId, (tx) => endRunFile(tx, take, { state, at, endsAt: new Date(at.getTime() + (file.lot && state === 'done' ? LOT_KEPT_MS : FILE_KEPT_MS)) }), 'run_files.end')
    }
    try {
      if ((await this.make(areaId, file, take, signal)) === 'whole') await end('done')
      else if (signal.aborted) await store.inArea(areaId, (tx) => leaveRunFile(tx, take), 'run_files.leave')
    } catch (error) {
      if (!signal.aborted) onError(error, { areaId, file: file.id })
      if (file.takes >= MOST_TAKES && !signal.aborted) await end('failed').catch(() => {})
      // after a failure such as a database that is away, its time ends by itself
      else await store.inArea(areaId, (tx) => leaveRunFile(tx, take), 'run_files.leave').catch(() => {})
      return 'failed'
    }
    return 'worked'
  }

  /** `not_mine`: it was deleted, or somebody else has gone on with it. */
  private async make(areaId: string, file: RunFileRow, take: RunFileTake, signal: AbortSignal): Promise<'whole' | 'not_mine'> {
    const { store, clock, makerFor, takenMs = TAKEN_MS, rowsOfPart = ROWS_OF_A_PART, most = MOST_FILE_ROWS } = this.options
    const { id } = file
    const maker = await makerFor(areaId, file.asked)
    const key = this.keyOf(areaId, id, file.key)
    if (file.rows === null) {
      const planned = await store.inArea(areaId, async (tx) => {
        const plan = await planRunFile(tx, take, maker.rows, { most, perPart: rowsOfPart })
        // whoever draws again until the right ones come stands there with each draw, and the digest says out of which runs it was
        if (plan?.lot) await addAreaEvent(tx, clock, { type: 'runs.drawn', v: 1, actor: file.owner, details: { file: id, rows: maker.rows.by, drawn: plan.rows, lot: { ...plan.lot } } })
        return plan
      }, 'run_files.plan')
      if (!planned) return 'not_mine'
    }
    const keep = (number: number, { text, rows }: { text: string; rows: number }): Promise<boolean> => {
      const whole = Buffer.from(`${number === 0 ? maker.head : ''}${text}`)
      const body = encrypt(key, aboutPart(areaId, id, number), deflateRawSync(whole, { level: 3 }))
      return store.inArea(areaId, (tx) => putRunFilePart(tx, take, { number, body, rows, bytes: whole.length, until: new Date(clock.now().getTime() + takenMs) }), 'run_files.keep')
    }
    while (!signal.aborted) {
      const next = await store.inArea(areaId, (tx) => nextRunFilePart(tx, id), 'run_files.next')
      if (next === null) return 'whole'
      if (!(await keep(next.number, await maker.linesOf(next.keys, signal)))) return 'not_mine'
    }
    return 'not_mine'
  }
}
