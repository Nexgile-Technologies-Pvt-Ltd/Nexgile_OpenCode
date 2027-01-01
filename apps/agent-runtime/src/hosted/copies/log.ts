/**
 * The log of the database, copied piece by piece (RDY-7). PostgreSQL writes everything first into its log, in files of 16 MB. With a whole copy of the database and the log since then, it comes back to each moment.
 *
 * PostgreSQL lays each file that is full into a folder of the volume, and once a minute also one that is not. From there they are sealed and sent to the second place, in their order, and a file is taken away here only
 * when it is there. So when the disk breaks, a minute or two of work are lost and no more.
 *
 * While the second place does not answer, the files wait on the volume. They may not take it away from the database: from `MOST_WAITING` on they are given up. Then the chain is broken, a new one begins
 * with the next whole copy, and the moments in between are gone. The page says so.
 */
import { SQL } from 'bun'
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { errorWords, type Log } from '../../log.ts'
import type { CopyPlace } from './place.ts'
import { type CopyKey, once, seal } from './sealed.ts'

/** A minute is the most that is lost. */
const EVERY_MS = 60_000
const LOOK_MS = 1_000
/** After a failure, by how many there were. */
const AGAIN_MS = [1_000, 5_000, 15_000, 30_000]
const AT_ONCE = 4
export const MOST_WAITING = 4_000_000_000
const FILE = /^[0-9A-F]{24}(?:\.partial|\.[0-9A-F]{8}\.backup)?$|^[0-9A-F]{8}\.history$/
/** The files of the log themselves, without what PostgreSQL writes about them. */
export const isPiece = (name: string): boolean => /^[0-9A-F]{24}$/.test(name)

export const logName = (chain: string, file: string): string => `log/${chain}/${file}`

/** Of PostgreSQL. Each file is there as a whole or not at all, also when the machine is cut off. */
export function archiving(folder: string): Record<string, string | number> {
  if (/['"%\\\s$`]/.test(folder)) throw new Error('The folder of the volume has a name that a command cannot have')
  return {
    archive_mode: 'on', archive_timeout: EVERY_MS / 1000, wal_level: 'replica',
    archive_command: `mkdir -p ${folder} && cp "%p" "${folder}/%f.half" && sync "${folder}/%f.half" && mv "${folder}/%f.half" "${folder}/%f"`,
  }
}

export interface LogCopiesOf {
  /** Where PostgreSQL lays them. */
  folder: string
  adminUrl: string
  place: CopyPlace
  key: CopyKey
  chain: string
  log: Log
  everyMs?: number
  mostWaiting?: number
  /** The files that wait took too much, and were given up. */
  onBroken(): void
}

export class LogCopies {
  /** Everything until then is in the second place. Null: nothing yet. */
  until: Date | null = null
  waiting = { files: 0, bytes: 0, since: null as Date | null }
  /** Why the last one was not copied. */
  problem: unknown = null
  /** Moments, each with the last file that has to be there. */
  private marks: Array<{ at: Date; file: string }> = []
  private readonly sql: SQL
  private readonly stopped = new AbortController()
  private loop = Promise.resolve()
  private nextMarkAt = 0
  private tries = 0
  private isBroken = false

  constructor(private readonly o: LogCopiesOf) {
    this.sql = new SQL(o.adminUrl, { max: 2, idleTimeout: 60 })
  }

  start(): void {
    this.loop = this.run()
  }

  /** Everything until now is in the second place when this ends well. */
  async flush(signal?: AbortSignal): Promise<Date> {
    const mark = await this.mark()
    while (!this.until || this.until < mark.at) {
      if (signal?.aborted || this.isBroken) throw new Error('The log could not be copied until now', { cause: this.problem })
      await Bun.sleep(100)
    }
    return mark.at
  }

  /** It is copied as far as it goes within this time. What is left waits on the volume, for the next machine. */
  async stop(withinMs: number): Promise<void> {
    if (withinMs > 0) await this.flush(AbortSignal.timeout(withinMs)).catch((err: unknown) => this.o.log.warn('hosted_log_not_copied', errorWords(err)))
    this.stopped.abort()
    await this.loop
    await this.sql.close().catch(() => {})
  }

  private async run(): Promise<void> {
    const { signal } = this.stopped
    while (!signal.aborted) {
      try {
        if (performance.now() >= this.nextMarkAt) {
          this.nextMarkAt = performance.now() + (this.o.everyMs ?? EVERY_MS)
          await this.mark()
        }
        await this.round()
        this.tries = 0
        this.problem = null
      } catch (err) {
        if (signal.aborted) return
        if (this.tries === 0) this.o.log.warn('hosted_log_waits', { files: this.waiting.files, bytes: this.waiting.bytes, ...errorWords(err) })
        this.problem = err
        this.tries++
      }
      if (this.isBroken) return
      await Bun.sleep(this.tries === 0 ? Math.min(LOOK_MS, this.o.everyMs ?? LOOK_MS) : AGAIN_MS[Math.min(this.tries, AGAIN_MS.length) - 1]!)
    }
  }

  /** A moment of now, and the file that has to be copied for it. What is written here is there after that moment, so a restore to it always finds something at which it stops. */
  private async mark(): Promise<{ at: Date; file: string }> {
    const [now] = (await this.sql`select clock_timestamp() as at`) as [{ at: Date }]
    await this.sql`select pg_logical_emit_message(true, 'nexgile', '')`
    const [made] = (await this.sql`select pg_walfile_name(pg_switch_wal()) as file`) as [{ file: string }]
    // PostgreSQL knows more exactly than a Date when it was
    const mark = { at: new Date(now.at.getTime()), file: made.file }
    this.marks.push(mark)
    return mark
  }

  /** One look: everything that lies there is copied, in its order. */
  private async round(): Promise<void> {
    const { folder, place, key, chain, log } = this.o
    for (;;) {
      const names = (await readdir(folder).catch(() => [])).filter((name) => FILE.test(name)).sort()
      await this.measure(names)
      if (this.isBroken) return
      for (let i = 0; i < names.length && !this.stopped.signal.aborted; i += AT_ONCE) {
        await Promise.all(names.slice(i, i + AT_ONCE).map(async (name) => {
          const to = logName(chain, name)
          const bytes: Uint8Array[] = []
          for await (const piece of seal(to, key, once(await readFile(join(folder, name))))) bytes.push(piece)
          await place.put(to, Buffer.concat(bytes))
          await rm(join(folder, name), { force: true })
        }))
        await this.cover()
      }
      if (names.length === 0) break
      // the machine ends: what still lies here waits for the next one
      if (this.stopped.signal.aborted) return
      log.info('hosted_log_copied', { files: names.length })
    }
    await this.cover()
  }

  /** Which moments are behind everything that still waits: here, or with PostgreSQL. */
  private async cover(): Promise<void> {
    if (this.marks.length === 0) return
    // first what PostgreSQL still has: a file that it lays down in between is then seen here
    const ready = (await this.sql`select left(name, 24) as name from pg_ls_archive_statusdir() where name like '%.ready'`) as Array<{ name: string }>
    const here = (await readdir(this.o.folder).catch(() => [])).filter((name) => isPiece(name.slice(0, 24)))
    const first = [...here.map((name) => name.slice(0, 24)), ...ready.map(({ name }) => name)].sort()[0]
    const done = this.marks.filter(({ file }) => first === undefined || file < first)
    if (done.length === 0) return
    // two can be set at the same time, and the later one be written down first
    this.until = new Date(Math.max(...done.map(({ at }) => at.getTime())))
    // whoever waited for this moment is told that it is there, so they hear no more of what stood in its way
    this.problem = null
    this.marks = this.marks.filter((one) => !done.includes(one))
  }

  private async measure(names: readonly string[]): Promise<void> {
    const found = (await Promise.all(names.map((name) => stat(join(this.o.folder, name)).catch(() => null)))).filter((one) => one !== null)
    const bytes = found.reduce((sum, one) => sum + one.size, 0)
    this.waiting = { files: found.length, bytes, since: found.length === 0 ? null : new Date(Math.min(...found.map(({ mtimeMs }) => mtimeMs))) }
    if (bytes <= (this.o.mostWaiting ?? MOST_WAITING)) return
    this.isBroken = true
    this.o.log.error('hosted_log_given_up', { files: names.length, bytes })
    this.o.onBroken()
  }
}

/** What waits is not needed any more, because its chain is broken. */
export async function emptyFolder(folder: string): Promise<void> {
  await mkdir(folder, { recursive: true })
  for (const name of await readdir(folder)) await rm(join(folder, name), { recursive: true, force: true })
}
