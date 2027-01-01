/**
 * A whole copy of the database (RDY-7), as PostgreSQL makes it while everybody goes on working (`pg_basebackup`). It is pressed and sealed as it is made, and needs no room on the volume. With the log since then
 * (log.ts) it comes back to each moment. At its end a point is set in the log, and what the database has at that point is counted (counts.ts).
 */
import { SQL } from 'bun'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { type Counts, type Mark, markPoint, rowsOf } from './counts.ts'
import type { CopyPlace } from './place.ts'
import { type CopyKey, once, open, seal, whole } from './sealed.ts'

export const dataName = (id: string): string => `base/${id}/data`
export const aboutName = (id: string): string => `base/${id}/about`
export const pointOf = (id: string): string => `copy_${id.replaceAll('-', '')}`

/** What stands beside a copy. It is sealed too, so it can name tables. */
export interface About {
  v: 1
  id: string
  /** Of the Runtime. */
  version: string
  /** The version of the format of its files: only programs of the same one read them. */
  postgres: number
  /** Whose log follows it. */
  chain: string
  /** The first and the last file of the log without which it cannot come back. */
  from: string
  to: string
  /** The point in the log, and its time. The copy comes back to this moment and to each one after it. */
  point: string
  at: string
  /** Of the database before it was pressed. */
  bytes: number
  counts: Counts | null
}
/** What the platform hears of one: numbers, and the names of our own files. */
export interface BaseMade {
  chain: string
  from: string
  to: string
  point: string
  at: string
  bytes: number
  rows: number | null
}

export interface BaseOf {
  id: string
  bin: string
  adminUrl: string
  place: CopyPlace
  key: CopyKey
  chain: string
  version: string
  signal: AbortSignal
  /** How far it is. */
  onBytes(bytes: number): void
  /** The log until now is in its place. */
  flush(): Promise<unknown>
}

/** A program of PostgreSQL in its folder, else the one of the usual path. */
export const programIn = (bin: string, name: string): string => (existsSync(join(bin, name)) ? join(bin, name) : name)

export async function makeBase(of: BaseOf): Promise<BaseMade> {
  const { id, bin, adminUrl, place, key, chain, version, signal } = of
  const sql = new SQL(adminUrl, { max: 1 })
  try {
    // it begins with a checkpoint after this moment, so this file or a later one is the first that it needs
    const [now] = (await sql`select pg_walfile_name(pg_current_wal_lsn()) as file, current_setting('server_version_num')::int / 10000 as postgres`) as [{ file: string; postgres: number }]
    let bytes = 0
    const counted = async function* (pieces: AsyncIterable<Uint8Array>) {
      for await (const piece of pieces) {
        bytes += piece.byteLength
        of.onBytes(bytes)
        yield piece
      }
    }
    await place.write(dataName(id), seal(dataName(id), key, counted(streamOf(bin, adminUrl, signal))))
    const mark: Mark = await markPoint(adminUrl, pointOf(id))
    await of.flush()
    const about: About = { v: 1, id, version, postgres: now.postgres, chain, from: now.file, to: mark.file, point: mark.point, at: mark.at.toISOString(), bytes, counts: mark.counts }
    await place.put(aboutName(id), await whole(seal(aboutName(id), key, once(new TextEncoder().encode(JSON.stringify(about))))))
    return { chain, from: about.from, to: about.to, point: about.point, at: about.at, bytes, rows: mark.counts && rowsOf(mark.counts) }
  } finally {
    await sql.close().catch(() => {})
  }
}

async function* streamOf(bin: string, adminUrl: string, signal: AbortSignal): AsyncGenerator<Uint8Array> {
  signal.throwIfAborted()
  const { hostname, port, username, password } = new URL(adminUrl)
  // its log is not in it: the files of the log are copied already. It ends only when PostgreSQL has laid the last one down that it needs
  const child = Bun.spawn([programIn(bin, 'pg_basebackup'), '--host', hostname, '--port', port, '--username', username, '--no-password', '--pgdata', '-', '--format', 'tar', '--wal-method', 'none', '--checkpoint', 'fast', '--no-estimate-size'], {
    stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', env: { PATH: process.env.PATH ?? '', LANG: 'C.UTF-8', PGPASSWORD: decodeURIComponent(password) },
  })
  const said = new Response(child.stderr).text()
  const end = (): void => child.kill('SIGKILL')
  signal.addEventListener('abort', end, { once: true })
  try {
    yield* child.stdout as unknown as AsyncIterable<Uint8Array>
    const code = await child.exited
    // what it says can name a file of the database, and never a value
    if (code !== 0) throw new Error(`pg_basebackup ended with ${code}: ${(await said).split('\n')[0]?.slice(0, 300)}`)
  } finally {
    signal.removeEventListener('abort', end)
    if (child.exitCode === null) end()
  }
}

/** Null: there is no such copy, or it never came to its end. */
export async function readAbout(place: CopyPlace, keys: readonly CopyKey[], id: string): Promise<About | null> {
  const bytes = await place.get(aboutName(id))
  return bytes && (JSON.parse(new TextDecoder().decode(await whole(open(aboutName(id), keys, once(bytes))))) as About)
}
