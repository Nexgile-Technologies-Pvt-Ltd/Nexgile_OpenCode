/**
 * The copies of a hosted Runtime, as its machine keeps them (RDY-7, docs/agents/hosted-runtime.md#backups-and-restore): the log of the database all the time, the files as they are written, and a whole copy whenever the platform asks
 * for one, which is once a day and before each update.
 *
 * A *chain* is one row of whole copies and the log between them. A database that was brought back begins another one, and so does one whose log could not be copied for too long. Its name lies on the volume.
 */
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ObjectStore } from '@nexgile/agent-runtime/store'
import { errorWords, type Log } from '../../log.ts'
import { VERSION } from '../../version.ts'
import { BucketProblem } from '../bucket.ts'
import type { StoredFiles } from '../export.ts'
import type { Spec } from '../settings.ts'
import { type BaseMade, makeBase } from './base.ts'
import { type Compared, FileCopies } from './files.ts'
import { archiving, emptyFolder, LogCopies } from './log.ts'
import { type CopyPlace, placeOf } from './place.ts'
import type { CopyKey } from './sealed.ts'

/** How the copies stand, as the platform reads it. Numbers, moments and names of ours alone. */
export interface CopiesState {
  chain: string
  /** Everything until then can come back. Null: nothing was copied since this machine began. */
  until: string | null
  /** What lies on the volume and waits. */
  waiting: { files: number; bytes: number; since: string | null }
  /** Of the files of the Runtime. */
  filesWaiting: number
  compared: { at: string; files: number } | null
  /** `full`: the second place takes no more. `away`: it does not answer, or refuses. */
  problem: 'away' | 'full' | null
  base: ({ id: string; state: 'making' | 'failed'; bytes: number } | ({ id: string; state: 'made' } & BaseMade)) | null
}

export interface KeeperOf {
  /** On the volume. */
  folder: string
  bin: string
  /** Of the database of the Runtime, as its superuser. */
  adminUrl: string
  copies: NonNullable<Spec['copies']>
  seed: string
  files: StoredFiles
  log: Log
  /** For tests. */
  times?: { logMs?: number; compareMs?: number; firstCompareMs?: number; mostWaiting?: number; stopMs?: number }
  place?: CopyPlace
}

const DAY_MS = 24 * 60 * 60_000
const FIRST_COMPARE_MS = 60_000
const STOP_MS = 15_000
const ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/

/** Where PostgreSQL lays the files of its log. */
export const outOf = (folder: string): string => join(folder, 'log.out')
/** What PostgreSQL has to be told at its start. */
export const archivingIn = (folder: string): Record<string, string | number> => archiving(outOf(folder))

const chainFile = (folder: string): string => join(folder, 'chain')
/** What was brought back has a log of its own from now on. */
export const forgetChain = (folder: string): Promise<void> => rm(chainFile(folder), { force: true })

async function newChain(folder: string): Promise<string> {
  const chain = Bun.randomUUIDv7()
  await emptyFolder(outOf(folder))
  await mkdir(folder, { recursive: true })
  await writeFile(`${chainFile(folder)}.half`, chain, { mode: 0o600 })
  await rename(`${chainFile(folder)}.half`, chainFile(folder))
  return chain
}

export class Keeper {
  readonly files: FileCopies
  private readonly place: CopyPlace
  private readonly key: CopyKey
  private readonly stopped = new AbortController()
  private logs: LogCopies | null = null
  private base: CopiesState['base'] = null
  private making: Promise<void> = Promise.resolve()
  private comparing: Promise<void> = Promise.resolve()

  private constructor(private readonly o: KeeperOf, private chain: string) {
    this.place = o.place ?? placeOf(o.copies.place)
    this.key = o.copies.keys[0]!
    this.files = new FileCopies({ place: this.place, key: this.key, seed: o.seed, log: o.log })
    this.follow()
    this.comparing = this.compareAgain()
  }

  static async begin(of: KeeperOf): Promise<Keeper> {
    const known = await readFile(chainFile(of.folder), 'utf8').catch(() => '')
    return new Keeper(of, ID.test(known) ? known : await newChain(of.folder))
  }

  /** Files that the Runtime writes are copied from now on. */
  around = (objects: ObjectStore): ObjectStore => this.files.around(objects)

  private follow(): void {
    const { folder, adminUrl, log, times } = this.o
    this.logs = new LogCopies({
      folder: outOf(folder), adminUrl, place: this.place, key: this.key, chain: this.chain, log, ...(times?.logMs && { everyMs: times.logMs }), ...(times?.mostWaiting && { mostWaiting: times.mostWaiting }),
      onBroken: () => void this.breakChain().catch((err: unknown) => log.error('hosted_chain_not_begun', errorWords(err))),
    })
    this.logs.start()
  }

  /** What waited took too much of the volume. A new chain begins, and the platform asks for a whole copy when it sees that. */
  private async breakChain(): Promise<void> {
    await this.logs?.stop(0)
    if (this.stopped.signal.aborted) return
    this.chain = await newChain(this.o.folder)
    this.follow()
  }

  private async compareAgain(): Promise<void> {
    const { files, log, times } = this.o
    const { signal } = this.stopped
    let wait = times?.firstCompareMs ?? FIRST_COMPARE_MS
    for (;;) {
      await waitFor(wait, signal)
      if (signal.aborted) return
      wait = times?.compareMs ?? DAY_MS
      await this.files.compare(files, new Date()).catch((err: unknown) => {
        if (signal.aborted) return
        wait = Math.min(wait, 10 * 60_000)
        log.warn('hosted_files_not_compared', errorWords(err))
      })
    }
  }

  compareNow = (): Promise<Compared> => this.files.compare(this.o.files, new Date())

  /** Begins once for each id. False: another one is being made. */
  makeBase(id: string): boolean {
    if (this.base?.id === id && this.base.state !== 'failed') return true
    if (this.base?.state === 'making' || this.stopped.signal.aborted) return false
    const { bin, adminUrl, log } = this.o
    const { chain } = this
    const mine = { id, state: 'making' as 'making' | 'failed', bytes: 0 }
    this.base = mine
    const began = performance.now()
    this.making = makeBase({
      id, bin, adminUrl, place: this.place, key: this.key, chain, version: VERSION, signal: this.stopped.signal, onBytes: (bytes) => void (mine.bytes = bytes),
      flush: () => this.logs!.flush(this.stopped.signal),
    }).then(
      (made) => {
        this.base = { id, state: 'made', ...made }
        log.info('hosted_copy_made', { bytes: made.bytes, ms: Math.round(performance.now() - began) })
      },
      (err: unknown) => {
        mine.state = 'failed'
        if (!this.stopped.signal.aborted) log.error('hosted_copy_not_made', errorWords(err))
      },
    )
    return true
  }

  /** Everything until now is there when this ends. */
  flush = (signal?: AbortSignal): Promise<Date> => this.logs!.flush(signal)

  state(): CopiesState {
    const logs = this.logs!
    const problem = logs.problem ?? this.files.problem
    return {
      chain: this.chain, until: logs.until?.toISOString() ?? null, waiting: { ...logs.waiting, since: logs.waiting.since?.toISOString() ?? null }, filesWaiting: this.files.waiting,
      compared: this.files.compared && { at: this.files.compared.at.toISOString(), files: this.files.compared.files }, problem: problem === null ? null : isFull(problem) ? 'full' : 'away', base: this.base,
    }
  }

  /** The Runtime has stopped: what it did last is copied too, as far as that goes. */
  async stop(): Promise<void> {
    const ms = this.o.times?.stopMs ?? STOP_MS
    this.stopped.abort()
    await Promise.all([this.files.stop(ms), this.logs!.stop(ms), this.making, this.comparing])
  }
}

const waitFor = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })

/** 507 of S3, and what a disk says. */
export const isFull = (err: unknown): boolean => (err instanceof BucketProblem ? err.status === 507 : ['ENOSPC', 'EDQUOT'].includes(String((err as { code?: unknown } | null)?.code)))
