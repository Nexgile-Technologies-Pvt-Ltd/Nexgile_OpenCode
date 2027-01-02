/** A hosted Runtime whose machine keeps copies and begins with them (RDY-7), with the real program and a PostgreSQL of its own. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHmac, randomBytes } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { SQL } from 'bun'
import { DOOR, go, SEED, signIn, signInService, specOf } from '../../__tests__/world.ts'
import type { State } from '../../machine.ts'
import type { Spec } from '../../settings.ts'
import { aboutName, readAbout } from '../base.ts'
import { placeOf } from '../place.ts'
import { once, seal, whole } from '../sealed.ts'
import { HAS_POSTGRES, ownPostgres } from './own-postgres.ts'

let service: Awaited<ReturnType<typeof signInService>>
let folder: string
let own: Awaited<ReturnType<typeof ownPostgres>>
let lines: string[] = []

interface Machine {
  port: number
  child: Bun.Subprocess
  stop(): Promise<number>
}
const running: Machine[] = []

const start = async (volume: string, times: object = { logMs: 500, firstCompareMs: 300, compareMs: 700 }): Promise<Machine> => {
  const file = join(folder, 'given.json')
  await writeFile(file, JSON.stringify({ door: DOOR }))
  // as root, PostgreSQL runs as another user than the machine
  for (const one of [join(folder, volume), join(folder, volume, 'log.out')]) {
    await mkdir(one, { recursive: true })
    await chmod(one, 0o777)
  }
  const child = Bun.spawn([process.execPath, join(import.meta.dir, 'one-machine.ts')], {
    stdin: 'ignore', stdout: 'pipe', stderr: 'inherit',
    env: {
      ...process.env, NEXGILE_RUNNER_CREDENTIAL_FILE: file, NEXGILE_HOSTED_FOLDER: join(folder, volume), NEXGILE_HOSTED_POSTGRES: own.bin, NEXGILE_HOSTED_DATABASE_PORT: '0', NEXGILE_RPC_PORT: '0', TEST_COPY_TIMES: JSON.stringify(times),
    },
  })
  const port = Promise.withResolvers<number>()
  void (async () => {
    let rest = ''
    for await (const piece of child.stdout.pipeThrough(new TextDecoderStream())) {
      const all = (rest + piece).split('\n')
      rest = all.pop()!
      for (const line of all) {
        lines.push(`${volume} ${line}`)
        if (line.includes('"listens"')) port.resolve((JSON.parse(line) as { port: number }).port)
      }
    }
    port.reject(new Error(`It ended: ${lines.slice(-5).join('\n')}`))
  })()
  const machine = { port: await port.promise, child, stop: () => (child.kill('SIGTERM'), child.exited) }
  running.push(machine)
  return machine
}
const stateOf = async (machine: Machine): Promise<State> => (await (await go(machine.port, '/.nexgile/state')).json()) as State
const put = async (machine: Machine, spec: Spec) => {
  const res = await go(machine.port, '/.nexgile/spec', { method: 'PUT', body: JSON.stringify(spec), headers: { 'content-type': 'application/json' } })
  expect(await res.json()).toMatchObject({ problems: [] })
}
const until = async (machine: Machine, is: (state: State) => boolean, ms = 25_000): Promise<State> => {
  for (const end = performance.now() + ms; ; await Bun.sleep(100)) {
    const state = await stateOf(machine)
    if (is(state)) return state
    if (performance.now() > end) throw new Error(`It did not come to it: ${JSON.stringify(state)}\n${lines.slice(-10).join('\n')}`)
  }
}

describe.skipIf(!HAS_POSTGRES)('the machine and its copies', () => {
  let copies: NonNullable<Spec['copies']>
  beforeAll(async () => {
    service = await signInService()
  })
  beforeEach(async () => {
    own = await ownPostgres()
    folder = own.folder
    copies = { place: { folder: join(folder, 'second') }, keys: [{ id: 'c1', key: randomBytes(32).toString('base64') }] }
    lines = []
  })
  afterEach(async () => {
    for (const machine of running.splice(0)) await machine.stop()
    await own.remove()
  })
  afterAll(() => service.close())

  /** The database of a machine, beside its program. */
  const sqlOf = async (volume: string): Promise<SQL> => {
    const port = (await readFile(join(folder, volume, 'pg', 'postmaster.pid'), 'utf8')).split('\n')[3]
    const password = createHmac('sha256', SEED).update('nexgile hosted admin').digest('hex')
    return new SQL(`postgres://hosted_admin:${password}@127.0.0.1:${port}/hosted`, { max: 1 })
  }
  const inDatabase = async <T>(volume: string, work: (sql: SQL) => Promise<T>): Promise<T> => {
    const sql = await sqlOf(volume)
    try {
      return await work(sql)
    } finally {
      await sql.close()
    }
  }
  const note = (volume: string, text: string) => inDatabase(volume, (sql) => sql`insert into test_notes (text) values (${text})`)
  const notes = (volume: string) => inDatabase(volume, async (sql) => ((await sql`select text from test_notes order by id`) as Array<{ text: string }>).map(({ text }) => text))
  const file = (volume: string, name: string) => join(folder, volume, 'objects', 'values', 'service', name)
  const first = async (): Promise<Machine> => {
    const machine = await start('one')
    await put(machine, specOf(service.issuer, { copies }))
    await until(machine, ({ answers }) => answers)
    await inDatabase('one', (sql) => sql`create table test_notes (id bigint generated always as identity, text text)`)
    return machine
  }
  const copy = async (machine: Machine): Promise<string> => {
    const id = Bun.randomUUIDv7()
    expect((await go(machine.port, `/.nexgile/copies/${id}`, { method: 'POST' })).status).toBe(202)
    // the same one once more
    expect((await go(machine.port, `/.nexgile/copies/${id}`, { method: 'POST' })).status).toBe(202)
    expect((await go(machine.port, `/.nexgile/copies/${Bun.randomUUIDv7()}`, { method: 'POST' })).status).toBe(409)
    const made = await until(machine, (state) => state.copies?.base?.state !== 'making')
    expect(made).toMatchObject({ lost: null, tried: null, copies: { problem: null, base: { id, state: 'made', rows: expect.any(Number) } } })
    return id
  }
  /** A row of the small run, as one of the area of the people. */
  const copyOf = async (sql: SQL, table: string, other: object) => {
    const names = ((await sql`select column_name as name from information_schema.columns where table_schema = current_schema() and table_name = ${table} and is_generated = 'NEVER'`) as Array<{ name: string }>).map(({ name }) => `"${name}"`).join()
    await sql.unsafe(`insert into ${table} (${names}) select ${names} from (select (jsonb_populate_record(r, $1::text::jsonb)).* from ${table} r where area_id = 'nexgile-check' limit 1) as one`, [JSON.stringify({ area_id: 'service', ...other })])
  }
  /** Two things that were done before the moment and three that were done after it, or of which nobody knows it, in the area of the people. One that failed did nothing. */
  const didOutside = (volume: string, moment: string) =>
    inDatabase(volume, async (sql) => {
      const [at, before] = [new Date(Date.parse(moment) + 1_000), new Date(Date.parse(moment) - 1_000)]
      await copyOf(sql, 'releases', {})
      await copyOf(sql, 'cases', { id: 'made-up' })
      await copyOf(sql, 'runs', { id: 'made-up', case_id: 'made-up' })
      const all = [['0', 'done', before, before], ['1', 'done', before, at], ['2', 'sent', new Date(before.getTime() + 1), null], ['3', 'unknown', at, null], ['4', 'failed', at, at], ['5', 'claimed', null, null]] as const
      // the way of an attempt is guarded: these come as they were in the end
      await sql`set session_replication_role = replica`
      for (const [n, state, sent, ended] of all)
        await sql`insert into action_attempts (area_id, id, run_id, case_id, release_digest, request_key, action, key, key_fields, input, input_canonical, input_digest, state, claimed_at, sent_at, ended_at)
          select 'service', ${n}, id, case_id, 'x', ${n}, 'book', ${`claim-${n}`}, ${JSON.stringify([`claim-${n}`])}::text::jsonb, '{}', '{}', 'x', ${state}, ${before}, ${sent}, ${ended} from runs where area_id = 'service'`
    })
  /** They read, measure, and make indexes in their own database. */
  const ALWAYS = ['sign-in', 'whole', 'search_indexes']
  const partsOf = (volume: string): string[] => lines.filter((line) => line.startsWith(`${volume} `) && line.includes('"part_started"')).map((line) => (JSON.parse(line.slice(volume.length + 1)) as { part: string }).part)
  const begin = (base: string, to: Extract<Spec['begin'], { kind: 'copy' }>['to'], point = base): Spec['begin'] => ({ kind: 'copy', id: Bun.randomUUIDv7(), base, point, to })

  test('a copy is made while it runs, and another machine tries whether it is whole', async () => {
    const machine = await first()
    await note('one', 'before')
    const [id, later] = [await copy(machine), await copy(machine)]
    await note('one', 'after')

    const trying = await start('two')
    await put(trying, specOf(service.issuer, { copies, use: 'try', begin: begin(id, { kind: 'point' }, later) }))
    const { tried, brought, answers } = await until(trying, (state) => state.tried?.state === 'done')
    expect(tried).toEqual({
      state: 'done', step: 'run', failed: null, rows: { tables: expect.any(Number), rows: expect.any(Number), different: [] }, files: { named: 0, lost: 0 }, tablesMs: expect.any(Number), startMs: expect.any(Number), check: 'passed',
      record: { areas: 2, runs: expect.any(Number), events: expect.any(Number), lists: expect.any(Number), openRuns: 0, problems: 0, notInEngine: 0, keysMissing: 0 },
    })
    expect(brought).toMatchObject({ state: 'made', at: expect.any(String) })
    expect(answers).toBe(false)
    expect((await go(trying.port, '/')).status).toBe(503)
    // it had no area but that of the small run to work in, and was connected with nobody
    expect(partsOf('two')).toEqual(['area-settings', 'recovery', 'releases', 'engine', 'stops', 'starts', ...ALWAYS])
    expect(await notes('two')).toEqual(['before'])
    // and the Runtime goes on
    expect(await stateOf(machine)).toMatchObject({ answers: true })
  }, 180_000)

  test('a copy whose rows are other ones than were counted is not good, and nothing begins with it', async () => {
    const machine = await first()
    await note('one', 'before')
    const id = await copy(machine)
    const [there, keys] = [placeOf(copies.place), copies.keys]
    const about = (await readAbout(there, keys, id))!
    const [table] = Object.keys(about.counts!).filter((name) => name.endsWith('.test_notes'))
    // the same number of rows, and another content
    const other = JSON.stringify({ ...about, counts: { ...about.counts, [table!]: { ...about.counts![table!]!, sum: '1' } } })
    await there.put(aboutName(id), await whole(seal(aboutName(id), copies.keys[0]!, once(new TextEncoder().encode(other)))))

    const trying = await start('two')
    await put(trying, specOf(service.issuer, { copies, use: 'try', begin: begin(id, { kind: 'point' }) }))
    const { tried } = await until(trying, (state) => state.tried?.state === 'done')
    expect(tried).toMatchObject({ step: 'counts', failed: 'counts', rows: { different: [table!] }, startMs: null, check: null })
    expect(partsOf('two')).toEqual([])
  }, 180_000)

  test('people look into a copy in which nothing works or can be changed, and then it takes the place of the Runtime', async () => {
    const machine = await first()
    await mkdir(join(file('one', 'x'), '..'), { recursive: true })
    await writeFile(file('one', 'one.bin'), 'the first file')
    const id = await copy(machine)
    await note('one', 'one')
    await until(machine, ({ copies: of }) => (of?.compared?.files ?? 0) > 0)
    await until(machine, ({ copies: of }) => Date.parse(of?.until ?? '') > Date.now() - 1_000)
    const at = new Date().toISOString()
    await Bun.sleep(50)
    await note('one', 'deleted by mistake')
    await until(machine, ({ copies: of }) => (of?.until ?? '') > new Date(Date.parse(at) + 500).toISOString())

    const looking = await start('two')
    const spec = specOf(service.issuer, { copies, use: 'look', begin: begin(id, { kind: 'at', at }) })
    await put(looking, spec)
    expect(await until(looking, ({ answers }) => answers)).toMatchObject({ brought: { state: 'made', at }, copies: null, lost: null })
    expect(await notes('two')).toEqual(['one'])
    const ada = await signIn(looking.port, 'ada@acme.test')
    const me = (await (await go(looking.port, '/api/v1/me', { cookie: ada })).json()) as { areas: Array<{ id: string }> }
    expect(me.areas.map((area) => area.id)).toEqual(['service', 'nexgile-check'])
    const refused = await go(looking.port, '/api/v1/areas/service/recovery/open', { cookie: ada, method: 'POST', body: '{}' })
    expect([refused.status, await refused.json()]).toMatchObject([403, { error: { reason: 'only_look' } }])
    expect(partsOf('two')).toEqual(['area-settings', 'recovery', ...ALWAYS])
    expect(await (await go(looking.port, '/api/v1/areas/service/recovery', { cookie: ada })).json()).toMatchObject({ isLook: true, since: null })

    // what was done outside after that moment is in the database of before alone. While its Runtime works, more can come
    const id2 = (spec.begin as { id: string }).id
    const since = (of: Machine, query = `after=${encodeURIComponent(at)}`) => go(of.port, `/.nexgile/since/${id2}?${query}`, { method: 'POST' })
    expect((await (await go(machine.port, '/.nexgile/check')).json()) as object).toMatchObject({ check: 'passed' })
    await didOutside('one', at)
    expect((await since(machine)).status).toBe(409)
    await put(machine, specOf(service.issuer, { copies, generation: 2, isPaused: true }))
    await until(machine, ({ generation }) => generation === 2)
    expect((await since(machine, 'after=yesterday')).status).toBe(422)
    expect(await (await since(machine)).json()).toEqual({ count: 3 })
    // told once more, it is the same
    expect(await (await since(machine)).json()).toEqual({ count: 3 })
    // the names of cases lie there sealed
    for (const one of await readdir(join(folder, 'second', 'since'))) expect(await readFile(join(folder, 'second', 'since', one), 'latin1')).not.toContain('claim')
    // the one of before has ended, and the copy goes on in its place
    await machine.stop()
    await put(looking, { ...spec, generation: 2, use: 'work' })
    const works = await until(looking, ({ generation, answers }) => generation === 2 && answers)
    // the one of people, and one of the small run
    expect(works).toMatchObject({ brought: { files: 2, at }, copies: { chain: expect.any(String) } })
    expect(await readFile(file('two', 'one.bin'), 'utf8')).toBe('the first file')
    expect(await (await go(looking.port, '/.nexgile/check')).json()).toMatchObject({ check: 'passed' })
    // everybody signs in again, and the actions of each area wait for an operator, who finds what the database does not know
    expect((await go(looking.port, '/api/v1/me', { cookie: ada })).status).toBe(401)
    const again = await signIn(looking.port, 'ada@acme.test')
    const recovery = await (await go(looking.port, '/api/v1/areas/service/recovery', { cookie: again })).json()
    expect(recovery).toMatchObject({ isLook: false, since: { count: 3, actions: [{ action: 'book', about: ['claim-1'], isSure: true }, { action: 'book', about: ['claim-2'], isSure: false }, { action: 'book', about: ['claim-3'], isSure: false }] } })
    // it has copies of its own, and they come back too
    await note('two', 'two')
    const next = await copy(looking)
    await note('two', 'three')
    await looking.stop()
    const third = await start('three')
    await put(third, specOf(service.issuer, { copies, begin: begin(next, { kind: 'end' }) }))
    await until(third, ({ answers }) => answers)
    expect(await notes('three')).toEqual(['one', 'two', 'three'])
    // the next machine with this volume does nothing once more, and says what went over to it
    await go(third.port, '/.nexgile/check')
    await inDatabase('three', async (sql) => {
      await copyOf(sql, 'runs', { area_id: 'nexgile-check', id: 'open', ended_at: null, state: 'waiting' })
    })
    await third.stop()
    const left = JSON.parse(await readFile(join(folder, 'three', 'left.json'), 'utf8')) as { version: string; runs: string[]; answers: number; conversations: string[] }
    expect(left).toEqual({ version: '0.0.0', runs: ['open'], answers: 0, conversations: [] })
    await writeFile(join(folder, 'three', 'left.json'), JSON.stringify({ ...left, runs: ['open', 'not-there'] }))
    lines = []
    const fourth = await start('three')
    await put(fourth, specOf(service.issuer, { copies, begin: { kind: 'there' } }))
    expect(await until(fourth, ({ answers }) => answers)).toMatchObject({ brought: null, lost: null, takenOver: { from: '0.0.0', runs: 2, conversations: 0, lost: 1 } })
    expect(lines.some((line) => /hosted_copy_taken_up|hosted_brought_back/.test(line))).toBe(false)
  }, 180_000)

  test('a volume that has lost its database, or that PostgreSQL cannot read, makes no new one: the platform hears it', async () => {
    const gone = await start('gone')
    await put(gone, specOf(service.issuer, { copies, begin: { kind: 'there' } }))
    expect(await until(gone, ({ lost }) => lost !== null)).toMatchObject({ lost: 'gone', database: false, answers: false, generation: 0, refused: null })
    expect((await go(gone.port, '/')).status).toBe(503)
    expect(await readdir(join(folder, 'gone'))).not.toContain('pg')

    const machine = await first()
    await machine.stop()
    await writeFile(join(folder, 'one', 'pg', 'global', 'pg_control'), Buffer.alloc(8192))
    const broken = await start('one')
    await put(broken, specOf(service.issuer, { copies, begin: { kind: 'there' } }))
    expect(await until(broken, ({ lost }) => lost !== null)).toMatchObject({ lost: 'broken', database: false, answers: false })
    // what is there stays there, for whoever looks into it
    expect((await stat(join(folder, 'one', 'pg', 'global', 'pg_control'))).size).toBe(8192)
    await broken.stop()

    // with an empty one PostgreSQL ends itself with a signal and not with a code
    await writeFile(join(folder, 'one', 'pg', 'global', 'pg_control'), '')
    const empty = await start('one')
    await put(empty, specOf(service.issuer, { copies, begin: { kind: 'there' } }))
    expect(await until(empty, ({ lost }) => lost !== null)).toMatchObject({ lost: 'broken', database: false, answers: false })
  }, 120_000)

  test.if(process.platform === 'linux')('somebody kills the program alone, and its database works on without it: the next machine ends it and takes the same volume', async () => {
    const machine = await first()
    const pid = async (): Promise<number> => Number((await readFile(join(folder, 'one', 'pg', 'postmaster.pid'), 'utf8')).split('\n')[0])
    const last = await pid()
    machine.child.kill('SIGKILL')
    await machine.child.exited
    const words = (): Promise<string> => readFile(`/proc/${last}/cmdline`, 'utf8').catch(() => '')
    expect(await words()).toContain('postgres')
    const next = await start('one')
    await put(next, specOf(service.issuer, { copies, begin: { kind: 'there' } }))
    expect(await until(next, ({ answers }) => answers)).toMatchObject({ lost: null, database: true })
    expect(await words()).toBe('')
    // in a container the number of before is one of any program there: that one goes on
    await next.stop()
    const other = Bun.spawn(['sleep', '60'])
    await writeFile(join(folder, 'one', 'pg', 'postmaster.pid'), `${other.pid}\n${join(folder, 'one', 'pg')}\n`)
    const third = await start('one')
    await put(third, specOf(service.issuer, { copies, begin: { kind: 'there' } }))
    expect(await until(third, ({ answers }) => answers)).toMatchObject({ lost: null, database: true })
    expect(other.exitCode).toBeNull()
    other.kill()
    await third.stop()
  }, 120_000)

  test('the volume breaks in the middle of work: what was written until a moment before is there again, and a copy that was changed brings nothing', async () => {
    const machine = await first()
    const id = await copy(machine)
    const written: Array<{ n: number; at: number }> = []
    const sql = await sqlOf('one')
    for (const end = performance.now() + 4_000 + Math.random() * 2_000; performance.now() < end; ) {
      const n = written.length
      await sql`insert into test_notes (text) values (${String(n)})`
      written.push({ n, at: Date.now() })
      if (n % 50 === 0) await Bun.sleep(20)
    }
    machine.child.kill('SIGKILL')
    // PostgreSQL goes with its machine
    process.kill(Number((await readFile(join(folder, 'one', 'pg', 'postmaster.pid'), 'utf8')).split('\n')[0]), 'SIGKILL')
    const broke = Date.now()
    await sql.close().catch(() => {})
    await rm(join(folder, 'one'), { recursive: true, force: true })

    // the machine that brings it back is cut off too, more than once
    const spec = specOf(service.issuer, { copies, begin: begin(id, { kind: 'end' }) })
    for (const ms of [150, 600, 1_200]) {
      const cut = await start('two')
      await put(cut, spec)
      await Bun.sleep(ms)
      cut.child.kill('SIGKILL')
      await cut.child.exited
      const pid = Number((await readFile(join(folder, 'two', 'pg.half', 'postmaster.pid'), 'utf8').catch(() => '')).split('\n')[0])
      // it can have ended by itself in between
      if (pid > 0) try { process.kill(pid, 'SIGKILL') } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error }
    }
    const back = await start('two')
    await put(back, spec)
    await until(back, ({ answers }) => answers)
    const there = (await notes('two')).map(Number)
    expect(there).toEqual(written.slice(0, there.length).map(({ n }) => n))
    const lost = there.length === written.length ? 0 : broke - written[there.length]!.at
    // here it is copied twice a second, in a hosted Runtime once a minute
    expect(lost).toBeLessThan(2_500)

    const [data] = [join(folder, 'second', 'base', id, 'data')]
    const bytes = await readFile(data)
    bytes[Math.floor(bytes.length / 2)]! ^= 1
    await writeFile(data, bytes)
    const failed = await start('three')
    await put(failed, specOf(service.issuer, { copies, begin: begin(id, { kind: 'point' }) }))
    expect(await until(failed, ({ brought }) => brought?.state === 'failed')).toMatchObject({ database: false, answers: false, lost: null, refused: null })
    expect(await readdir(join(folder, 'three'))).not.toContain('pg')
  }, 180_000)
})
