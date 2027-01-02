/** The copies of the database of a hosted Runtime (RDY-7), on a PostgreSQL of its own: a whole copy, the log since then, and the way back to a moment. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SQL } from 'bun'
import type { Log } from '../../../log.ts'
import { type Server, startServer } from '../../../trial/database.ts'
import { aboutName, type BaseMade, dataName, makeBase, pointOf, readAbout } from '../base.ts'
import { countRows, differences } from '../counts.ts'
import { archiving, emptyFolder, LogCopies, logName } from '../log.ts'
import { type CopyPlace, FolderPlace } from '../place.ts'
import { after, NotRestored, restoreDatabase, type RestoreOf, type RestoreTo } from '../restore.ts'
import { HAS_POSTGRES, ownPostgres } from './own-postgres.ts'

const KEY = { id: 'c1', key: randomBytes(32).toString('base64') }
const PASSWORD = 'p'.repeat(40)
const CHAIN = Bun.randomUUIDv7()
const signal = new AbortController().signal
let own: Awaited<ReturnType<typeof ownPostgres>>
let server: Server
let sql: SQL
let place: CopyPlace
let copies: LogCopies
const lines: Array<{ level: string; event: string }> = []
const say = (level: string) => (event: string, more?: object) => void lines.push({ level, event, ...more })
const log = { info: say('info'), warn: say('warn'), error: say('error') } as Log
const freePort = (): number => {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const { port } = probe
  probe.stop(true)
  return port
}
const nothing = (): void => {}
const urlOf = (at: Server, name = 'hosted'): string => {
  const url = new URL(at.adminUrl)
  url.pathname = `/${name}`
  return url.toString()
}
const copy = (id: string, more: object = {}): Promise<BaseMade> => makeBase({ id, bin: own.bin, adminUrl: urlOf(server), place, key: KEY, chain: CHAIN, version: '1.0.0', signal, onBytes: nothing, flush: () => copies.flush(), ...more })
let n = 0
const back = async (base: string, to: RestoreTo, more: Partial<RestoreOf> = {}) => {
  const folder = join(own.folder, `back-${++n}`)
  await mkdir(folder)
  await chmod(folder, 0o777)
  const of = { folder, bin: own.bin, password: PASSWORD, admin: 'hosted_admin', port: freePort(), tuning: {} }
  await restoreDatabase({ ...of, place, keys: [KEY], base, pointOf: base, to, log, signal, onFar: nothing, ...more })
  const there = await startServer({ ...of, onTrouble: nothing })
  const other = new SQL(urlOf(there), { max: 1 })
  return {
    folder, url: urlOf(there), sql: other,
    async close() {
      await other.close()
      await there.stop()
      await rm(folder, { recursive: true, force: true })
    },
  }
}
const add = (note: string) => sql`insert into work (note) values (${note})`
const notes = async (from: SQL): Promise<string[]> => ((await from`select note from work where note not like 'row %' order by id`) as Array<{ note: string }>).map(({ note }) => note)
const time = async (): Promise<string> => ((await sql`select clock_timestamp() as at`) as [{ at: Date }])[0].at.toISOString()

beforeAll(async () => {
  if (!HAS_POSTGRES) return
  own = await ownPostgres()
  place = new FolderPlace(join(own.folder, 'second-place'))
  const out = join(own.folder, 'log.out')
  server = await startServer({ folder: own.folder, bin: own.bin, password: PASSWORD, admin: 'hosted_admin', port: freePort(), tuning: { ...archiving(out), max_connections: 80 }, onTrouble: nothing })
  const admin = new SQL(server.adminUrl, { max: 1 })
  await admin`create database hosted`
  await admin.close()
  sql = new SQL(urlOf(server), { max: 5 })
  await sql`create table work (id bigint generated always as identity primary key, note text not null, at timestamptz not null default now())`
  await sql`insert into work (note) select 'row ' || n || repeat('x', 200) from generate_series(1, 20000) n`
  copies = new LogCopies({ folder: out, adminUrl: urlOf(server), place, key: KEY, chain: CHAIN, log, everyMs: 500, onBroken: nothing })
  copies.start()
}, 60_000)
afterAll(async () => {
  if (!HAS_POSTGRES) return
  await copies.stop(5_000)
  await sql.close()
  await server.stop()
  await own.remove()
}, 30_000)

const [first, second] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
let made: BaseMade
let moment: string

test.skipIf(!HAS_POSTGRES)('a copy that is made while others write comes back to its point with the same rows, table by table', async () => {
  let isWriting = true
  let written = 0
  const writers = Array.from({ length: 4 }, async (_, who) => {
    for (; isWriting; written++) {
      await add(`row of ${who}`)
      await Bun.sleep(Math.random() * 10)
    }
  })
  await add('before the copy')
  const heard: number[] = []
  made = await copy(first, { onBytes: (bytes: number) => heard.push(bytes) })
  isWriting = false
  await Promise.all(writers)
  expect(written).toBeGreaterThan(20)
  await add('after the copy')
  expect(made.bytes).toBeGreaterThan(20_000_000)
  expect(heard.at(-1)).toBe(made.bytes)
  expect(made.rows).toBeGreaterThan(20_000)

  const about = (await readAbout(place, [KEY], first))!
  expect(about.point).toStartWith(pointOf(first))
  const there = await back(first, { kind: 'point' })
  const counted = await countRows(there.url)
  expect(differences(about.counts!, counted)).toEqual([])
  expect(counted['public.work']!.rows).toBe(made.rows!)
  expect(await notes(there.sql)).toContain('before the copy')
  expect(await notes(there.sql)).not.toContain('after the copy')
  // and a difference would be seen: a row more, and a changed value
  await there.sql`update work set note = 'before the Copy' where note = 'before the copy'`
  expect(differences(about.counts!, await countRows(there.url))).toEqual(['public.work'])
  await there.close()
}, 60_000)

test.skipIf(!HAS_POSTGRES)('it comes back to a moment after the copy, and as far as the log goes', async () => {
  await add('one')
  await Bun.sleep(20)
  moment = await time()
  await Bun.sleep(20)
  await add('two')
  await sql`delete from work where note = 'one'`
  const at = await copies.flush()
  expect(at.getTime()).toBeGreaterThan(Date.parse(moment))
  const [then, last] = await Promise.all([back(first, { kind: 'at', at: moment }), back(first, { kind: 'end' })])
  expect((await notes(then.sql)).slice(-2)).toEqual(['after the copy', 'one'])
  expect((await notes(last.sql)).slice(-2)).toEqual(['after the copy', 'two'])
  // it can be written again
  await then.sql`insert into work (note) values ('goes on')`
  await Promise.all([then.close(), last.close()])
}, 60_000)

test.skipIf(!HAS_POSTGRES)('from the copy of yesterday to the point of the one of today, through the log between them', async () => {
  for (let i = 0; i < 30; i++) {
    await add(`piece ${i}`)
    await sql`select pg_switch_wal()`
  }
  await copy(second)
  const about = (await readAbout(place, [KEY], second))!
  const far: string[] = []
  const there = await back(first, { kind: 'point' }, { pointOf: second, onFar: ({ phase }) => void far.push(phase) })
  expect(differences(about.counts!, await countRows(there.url))).toEqual([])
  expect(await notes(there.sql)).toContain('piece 29')
  expect(new Set(far)).toEqual(new Set(['copy', 'log']))
  await there.close()
}, 60_000)

test.skipIf(!HAS_POSTGRES)('a moment is copied only when the file of the log with it is there', async () => {
  for (let nth = 0; nth < 10; nth++) {
    await add('row of a moment')
    const [{ file }] = (await sql`select pg_walfile_name(pg_current_wal_insert_lsn()) as file`) as [{ file: string }]
    await copies.flush(AbortSignal.timeout(10_000))
    expect(await place.get(logName(CHAIN, file)), file).not.toBeNull()
  }
}, 30_000)

test.skipIf(!HAS_POSTGRES)('what waits here and cannot be copied stays, and nothing counts as copied until it is', async () => {
  let isAway = true
  const folder = join(own.folder, 'log.out')
  await copies.stop(5_000)
  const until = copies.until!
  const away: CopyPlace = { ...place, list: (prefix) => place.list(prefix), get: place.get, stream: place.stream, write: (...of) => place.write(...of), put: async (...of) => (isAway ? Promise.reject(new Error('away')) : place.put(...of)) }
  copies = new LogCopies({ folder, adminUrl: urlOf(server), place: away, key: KEY, chain: CHAIN, log, everyMs: 300, onBroken: nothing })
  copies.start()
  await add('while it was away')
  await expect(copies.flush(AbortSignal.timeout(1_500))).rejects.toThrow('could not be copied')
  expect(copies.until).toBeNull()
  expect(copies.problem).toBeInstanceOf(Error)
  expect(copies.waiting.files).toBeGreaterThan(0)
  expect(copies.waiting.since).toBeInstanceOf(Date)
  isAway = false
  expect((await copies.flush(AbortSignal.timeout(20_000))).getTime()).toBeGreaterThan(until.getTime())
  expect(copies.problem).toBeNull()
  const there = await back(second, { kind: 'end' })
  expect(await notes(there.sql)).toContain('while it was away')
  await there.close()
}, 60_000)

test.skipIf(!HAS_POSTGRES)('what waits too long is given up before it takes the disk from the database', async () => {
  const folder = join(own.folder, 'log.out')
  await copies.stop(5_000)
  let broken = 0
  const full: CopyPlace = { ...place, list: (prefix) => place.list(prefix), get: place.get, stream: place.stream, write: (...of) => place.write(...of), put: () => Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' })) }
  const other = new LogCopies({ folder, adminUrl: urlOf(server), place: full, key: KEY, chain: CHAIN, log, everyMs: 100, mostWaiting: 60_000_000, onBroken: () => void broken++ })
  other.start()
  for (let i = 0; i < 100 && broken === 0; i++) {
    await add('row more')
    await sql`select pg_switch_wal()`
    await Bun.sleep(100)
  }
  expect(broken).toBe(1)
  await expect(other.flush()).rejects.toThrow('could not be copied')
  await other.stop(0)
  await emptyFolder(folder)
  copies = new LogCopies({ folder, adminUrl: urlOf(server), place, key: KEY, chain: Bun.randomUUIDv7(), log, everyMs: 500, onBroken: nothing })
  copies.start()
}, 60_000)

test.skipIf(!HAS_POSTGRES)('copies that are not whole are refused, and nothing is left where the database would be', async () => {
  const why = async (base: string, more: Partial<RestoreOf> = {}): Promise<string> => {
    const said = await back(base, { kind: 'end' }, more).then(async (there) => (await there.close(), 'it came back'), (err: unknown) => (err instanceof NotRestored ? err.message : `another: ${String(err)}`))
    expect(await readdir(join(own.folder, `back-${n}`))).not.toContain('pg')
    return said
  }
  /** The file is another one for the time of `work`. */
  const changed = async (name: string, change: (bytes: Buffer) => Buffer | null, work: () => Promise<string>): Promise<string> => {
    const file = join(own.folder, 'second-place', name)
    const bytes = await readFile(file)
    const other = change(bytes)
    await (other ? writeFile(file, other) : rm(file))
    return work().finally(() => writeFile(file, bytes))
  }
  const data = dataName(first)
  expect(await why(Bun.randomUUIDv7())).toBe('The copy is not there')
  expect(await why(first, { keys: [{ id: 'c2', key: KEY.key }] })).toContain('its key is not here')
  expect(await changed(aboutName(first), () => null, () => why(first))).toBe('The copy is not there')
  expect(await changed(data, (bytes) => bytes.subarray(0, bytes.length - 100_000), () => why(first))).toContain('it was cut off')
  expect(await changed(data, (bytes) => Buffer.concat([bytes.subarray(0, 200_000), Buffer.from('x'), bytes.subarray(200_001)]), () => why(first))).toContain('it was changed')
  const piece = after(after(made.to))
  expect(await changed(logName(CHAIN, piece), () => null, () => why(first, { to: { kind: 'at', at: moment } }))).toBe('A file of the log is missing')
  expect(await why(first, { to: { kind: 'at', at: new Date(Date.now() + 60_000).toISOString() } })).toBe('The log ends before the moment')
  expect(await changed(logName(CHAIN, piece), () => null, () => why(first, { to: { kind: 'point' }, pointOf: second }))).toBe('A file of the log is missing')
  expect(await changed(logName(CHAIN, made.from), () => null, () => why(first))).toBe('The log does not begin with the copy')
  expect(await changed(logName(CHAIN, piece), (bytes) => bytes.subarray(0, 50), () => why(first, { to: { kind: 'point' }, pointOf: second }))).toContain('it was cut off')
}, 100_000)

test.skipIf(!HAS_POSTGRES)('whoever is told to stop before it begins copies nothing and brings nothing back', async () => {
  const stopped = { signal: AbortSignal.abort(new Error('told to stop')) }
  const id = Bun.randomUUIDv7()
  await expect(copy(id, stopped)).rejects.toThrow('told to stop')
  expect(await Array.fromAsync(place.list(`base/${id}/`))).toEqual([])
  await expect(back(first, { kind: 'end' }, stopped)).rejects.toThrow('told to stop')
  expect(await readdir(join(own.folder, `back-${n}`))).toEqual([])
}, 30_000)

test('the files of the log follow each other', () => {
  expect(after('000000010000000000000001')).toBe('000000010000000000000002')
  expect(after('0000000100000000000000FF')).toBe('000000010000000100000000')
  expect(after('00000003000000AF000000FF')).toBe('00000003000000B000000000')
})

test.skipIf(!HAS_POSTGRES)('a machine that ends while the second place is slow: what it sends now arrives, the rest waits for the next machine, and the end comes', async () => {
  const folder = join(own.folder, 'slow.out')
  await mkdir(folder)
  const names = Array.from({ length: 9 }, (_, index) => `0000000100000000000000${(0xa0 + index).toString(16).toUpperCase()}`)
  for (const name of names) await writeFile(join(folder, name), 'a piece of the log')
  const arrived: string[] = []
  const slow = { put: async (name: string) => { await Bun.sleep(300); arrived.push(name) } } as unknown as CopyPlace
  const said: string[] = []
  const write = (event: string) => void said.push(event)
  const ending = new LogCopies({ folder, adminUrl: urlOf(server), place: slow, key: KEY, chain: CHAIN, log: { info: write, warn: write, error: write } as Log, everyMs: 60_000, onBroken: nothing })
  ending.start()
  while (ending.waiting.files === 0) await Bun.sleep(5)
  // it looked at the folder again and again and never ended, so the machine did not either
  expect(await Promise.race([ending.stop(1).then(() => 'ended'), Bun.sleep(5_000).then(() => 'still there')])).toBe('ended')
  expect(arrived.sort()).toEqual(names.slice(0, 4).map((name) => logName(CHAIN, name)))
  expect((await readdir(folder)).sort()).toEqual(names.slice(4))
  expect(said).toEqual(['hosted_log_not_copied'])
}, 30_000)
