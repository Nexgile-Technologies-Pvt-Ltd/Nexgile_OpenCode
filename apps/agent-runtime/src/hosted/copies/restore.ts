/**
 * Brings the database back from its copies onto an empty volume (RDY-7): the whole copy, and then the log until the moment that is wanted.
 *
 * PostgreSQL asks for one file of the log after the other. They are fetched and opened a few ahead, so that the volume never needs room for the log of a day. What comes back lies beside the place where the database
 * will be, and gets there only when PostgreSQL has come to the moment: a machine that ends in the middle begins once more.
 */
import { existsSync } from 'node:fs'
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SQL } from 'bun'
import { errorWords, type Log } from '../../log.ts'
import { startServer } from '../../trial/database.ts'
import { type About, dataName, programIn, readAbout } from './base.ts'
import { isPiece, logName } from './log.ts'
import type { CopyPlace } from './place.ts'
import { type CopyKey, CopyBroken, open, whole } from './sealed.ts'

/** To the point of the copy itself, to a moment after it, or as far as the log goes. */
export type RestoreTo = { kind: 'point' } | { kind: 'at'; at: string } | { kind: 'end' }

export interface RestoreOf {
  folder: string
  bin: string
  password: string
  admin: string
  port: number
  tuning: Readonly<Record<string, string | number>>
  place: CopyPlace
  keys: readonly CopyKey[]
  /** The copy from which it begins. */
  base: string
  /** Of which copy the point is, when it is a later one. */
  pointOf: string
  to: RestoreTo
  log: Log
  signal: AbortSignal
  onFar(far: RestoreFar): void
  /** The database is whole, and gets to its place after this. */
  isHere?(at: Date): Promise<void>
}
export interface RestoreFar {
  phase: 'copy' | 'log'
  /** Of the whole copy, or of the log. */
  done: number
  all: number
}

/** What cannot be repaired by another try: the copies are not what they should be. */
export class NotRestored extends Error {
  override readonly name = 'NotRestored'
}

const sayBroken = (err: unknown): never => {
  throw err instanceof CopyBroken ? new NotRestored(err.message, { cause: err }) : err
}

const HALF = 'pg.half'
const IN = 'log.in'
const AHEAD = 6
/** As long as PostgreSQL works on it. A day of the log can take an hour. */
const LONGEST_MS = 12 * 60 * 60_000

export async function restoreDatabase(of: RestoreOf): Promise<{ about: About; point: About; at: Date }> {
  const { folder, bin, place, keys, signal, log } = of
  const read = (id: string): Promise<About | null> => readAbout(place, keys, id).catch(sayBroken)
  const about = await read(of.base)
  const point = of.pointOf === of.base ? about : await read(of.pointOf)
  if (!about || !point) throw new NotRestored('The copy is not there')
  if (point.chain !== about.chain || point.to < about.to) throw new NotRestored('The point does not follow the copy')
  const files = (await Array.fromAsync(place.list(`log/${about.chain}/`))).map(({ key }) => key.slice(`log/${about.chain}/`.length)).filter((name) => isPiece(name) && name >= about.from).sort()
  assertWhole(files, about.from, of.to.kind === 'point' ? point.to : [about.to, files.at(-1) ?? ''].sort()[1]!)

  const incoming = join(folder, IN)
  await dropHalf(folder)
  await unpack(of, about)
  const feeding = new AbortController()
  const feeder = new Feeder(of, about.chain, files, incoming, AbortSignal.any([signal, feeding.signal]))
  const fed = feeder.run().catch((err: unknown) => {
    if (!feeding.signal.aborted) log.error('hosted_log_not_fetched', errorWords(err))
    feeder.broken = err
    feeding.abort()
  })
  const start = (to: RestoreTo) => startServer({
    folder, bin, password: of.password, admin: of.admin, port: of.port, cluster: HALF, answersMs: LONGEST_MS, signal: AbortSignal.any([signal, feeding.signal]),
    onTrouble: (code, says) => log.warn('hosted_database_said', { code, says }),
    tuning: {
      // nobody asks it anything before it is there. So it also works on a smaller machine than the one of the copy
      ...of.tuning, archive_mode: 'off', hot_standby: 'off', recovery_target_action: 'promote', recovery_target_timeline: 'current',
      restore_command: `while [ ! -e "${incoming}/%f" ] && [ ! -e "${incoming}/%f.none" ]; do : > "${incoming}/%f.ask"; sleep 0.05; done; rm -f "${incoming}/%f.ask"; [ -e "${incoming}/%f" ] && cp "${incoming}/%f" "%p" && rm -f "${incoming}/%f"`,
      ...(to.kind === 'point' && { recovery_target_name: point.point }), ...(to.kind === 'at' && { recovery_target_time: new Date(to.at).toISOString().replace('T', ' ').replace('Z', '+00') }),
    },
  })
  let last: Date | null = null
  try {
    const server = await start(of.to)
    const sql = new SQL(server.adminUrl, { max: 1 })
    try {
      const [row] = (await sql`select pg_is_in_recovery() as is_on, pg_last_xact_replay_timestamp() as last`) as [{ is_on: boolean; last: Date | null }]
      last = row.last
      if (row.is_on) throw new NotRestored('PostgreSQL did not come to its end')
    } finally {
      await sql.close().catch(() => {})
      await server.stop()
    }
  } catch (err) {
    // with every file there, PostgreSQL ends by itself only when it did not find the moment
    if (!feeder.broken && !signal.aborted && of.to.kind !== 'end' && /ended with 1 /.test(String(err))) throw new NotRestored('The log ends before the moment', { cause: err })
    sayBroken(feeder.broken ?? err)
  } finally {
    feeding.abort()
    await fed
  }
  const at = of.to.kind === 'at' ? new Date(of.to.at) : of.to.kind === 'point' ? new Date(point.at) : (last ?? new Date(point.at))
  await rm(incoming, { recursive: true, force: true })
  await of.isHere?.(at)
  await rename(join(folder, HALF), join(folder, 'pg'))
  return { about, point, at }
}

/** PostgreSQL stops at the first file that is missing, and would take that for the end. */
function assertWhole(files: readonly string[], from: string, to: string): void {
  if (files[0] !== from) throw new NotRestored('The log does not begin with the copy')
  if (files.at(-1)! < to) throw new NotRestored('The log ends before the moment')
  for (let i = 1; i < files.length && files[i - 1]! < to; i++) if (files[i] !== after(files[i - 1]!)) throw new NotRestored('A file of the log is missing')
}

/** The name of the next file of 16 MB on the same line of time. */
export function after(name: string): string {
  const [line, log, piece] = [name.slice(0, 8), Number.parseInt(name.slice(8, 16), 16), Number.parseInt(name.slice(16), 16)]
  const hex = (value: number): string => value.toString(16).toUpperCase().padStart(8, '0')
  return piece === 0xff ? `${line}${hex(log + 1)}${hex(0)}` : `${line}${hex(log)}${hex(piece + 1)}`
}

async function unpack({ folder, bin, place, keys, base, signal, onFar }: RestoreOf, { bytes }: About): Promise<void> {
  signal.throwIfAborted()
  const child = Bun.spawn([programIn(bin, 'sh'), '-c', 'umask 077 && mkdir "$1" "$2" && tar -x -f - -C "$1" && : > "$1/recovery.signal"', 'sh', join(folder, HALF), join(folder, IN)], {
    stdin: 'pipe', stdout: 'ignore', stderr: 'pipe', env: { PATH: process.env.PATH ?? '', LANG: 'C.UTF-8' },
  })
  const said = new Response(child.stderr).text()
  const end = (): void => child.kill('SIGKILL')
  signal.addEventListener('abort', end, { once: true })
  try {
    let done = 0
    for await (const piece of open(dataName(base), keys, place.stream(dataName(base)))) {
      child.stdin.write(piece)
      await child.stdin.flush()
      done += piece.byteLength
      onFar({ phase: 'copy', done, all: bytes })
    }
    await child.stdin.end()
    const code = await child.exited
    if (code !== 0) throw new Error(`tar ended with ${code}: ${(await said).split('\n')[0]?.slice(0, 200)}`)
  } catch (err) {
    end()
    return sayBroken(err)
  } finally {
    signal.removeEventListener('abort', end)
  }
}

/** Lays down each file of the log for which PostgreSQL asks, and the next ones. */
class Feeder {
  broken: unknown = null

  constructor(private readonly of: RestoreOf, private readonly chain: string, private readonly files: readonly string[], private readonly folder: string, private readonly signal: AbortSignal) {}

  async run(): Promise<void> {
    const fetched = new Map<string, Promise<void>>()
    while (!this.signal.aborted) {
      const asked = (await readdir(this.folder)).filter((name) => name.endsWith('.ask')).map((name) => name.slice(0, -4))
      for (const name of asked) {
        const at = this.files.indexOf(name)
        // it asks for more than there is, to see whether that was the end
        if (at < 0) await writeFile(join(this.folder, `${name}.none`), '', { mode: 0o644 })
        else {
          // one that it had already, and wants once more
          if (!existsSync(join(this.folder, name)) && this.isDone.has(name)) fetched.delete(name)
          this.of.onFar({ phase: 'log', done: at, all: this.files.length })
          for (const next of this.files.slice(at, at + AHEAD)) {
            if (fetched.has(next)) continue
            const work = this.fetch(next)
            // one that is fetched ahead fails when it is its turn
            work.catch(() => {})
            fetched.set(next, work)
          }
          await fetched.get(name)
        }
      }
      await Bun.sleep(asked.length > 0 ? 5 : 20)
    }
    await Promise.allSettled(fetched.values())
  }

  private readonly isDone = new Set<string>()

  private async fetch(name: string): Promise<void> {
    this.isDone.delete(name)
    const from = logName(this.chain, name)
    const sealed = await this.of.place.get(from)
    if (!sealed) throw new CopyBroken(from, 'it is gone')
    const bytes = await whole(open(from, this.of.keys, (async function* () {
      yield sealed
    })()))
    const half = join(this.folder, `${name}.half`)
    await writeFile(half, bytes, { mode: 0o644 })
    await rename(half, join(this.folder, name))
    this.isDone.add(name)
  }
}

/** The files of a restore that was cut off. */
export async function dropHalf(folder: string): Promise<void> {
  for (const name of [HALF, IN]) await rm(join(folder, name), { recursive: true, force: true })
  await mkdir(folder, { recursive: true })
}
