/** The start, the health and the stop of the program, on a real database. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { renameSync, rmSync, writeFileSync } from 'node:fs'
import * as fs from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { listAreas, usedBy } from '@nexgile/agent-runtime/store'
import { startTransactionPooler } from '@nexgile/agent-runtime/testing'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { route } from '../http/routes.ts'
import { main } from '../main.ts'
import type { Part } from '../parts.ts'
import { CALL_INSIDE, migrateDatabase } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addPerson, call } from './callers.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, settingsError, type TestInstallation } from './test-program.ts'

let t: TestInstallation
beforeAll(async () => {
  t = await createInstallation()
})
afterAll(() => t.drop())

const ready = async (url: string) => {
  const response = await fetch(`${url}/health/ready`)
  return { status: response.status, ...((await response.json()) as { ready: boolean; stopping: boolean; parts: Record<string, string> }) }
}
/** The next answer that is not the kept one of a moment before. */
async function readyUntil(url: string, wanted: (state: Awaited<ReturnType<typeof ready>>) => boolean) {
  const end = Date.now() + 15_000
  for (;;) {
    const state = await ready(url)
    if (wanted(state) || Date.now() > end) return state
    await Bun.sleep(100)
  }
}

describe('the start', () => {
  test('on an empty database: makes the tables, gives the program its role, puts the areas, and is ready', async () => {
    const program = await t.start()
    expect(await ready(program.url)).toEqual({ status: 200, ready: true, stopping: false, parts: { database: 'ok', objects: 'ok', engine: 'ok' } })
    expect((await program.runtime.store.asAdministrator((tx) => listAreas(tx))).map(({ id, name, timeZone, closedAt }) => [id, name, timeZone, closedAt])).toEqual([
      ['finance', 'Finance', 'Europe/Berlin', null],
      ['sales', 'Sales', 'America/New_York', null],
    ])
    expect(t.lines.map((line) => line.event)).toContain('database_migrated')
    expect(t.lines.filter((line) => line.event === 'part_started').map((line) => line.part)).toEqual(['telemetry', 'studio-trust', 'organization-rules', 'area-settings', 'recovery', 'outside-places', 'releases', 'gateway', 'workers', 'door', 'engine', 'keys', 'inbox', 'stops', 'other_agents', 'connection_repairs', 'files', 'starts', 'budgets', 'night_rest', 'usage', 'reports', 'guard', 'classes', 'conversations', 'public-agents', 'programs', 'alerts', 'run_questions', 'run_files', 'page_reading', 'page_reading_tests', 'channels', 'record', 'tries', 'connection checks', 'connection proofs', 'studio', 'watch', 'quality', 'case-sets', 'start-lists', 'letters-out', 'knowledge', 'document_records', 'search', 'memory-services', 'memory-health', 'person-requests', 'counting', 'memory', 'cleaning', 'sign-in', 'search_indexes'])
    expect(t.lines.find((line) => line.event === 'listening')).toMatchObject({ level: 'info', areas: 2 })
    await program.stop()
  })

  test('with an address of Studio that nobody answers: it starts and is ready', async () => {
    const program = await t.start({}, t.settings((text) => text.replace('https://studio.example.com', 'http://127.0.0.1:1')))
    expect(await ready(program.url)).toMatchObject({ status: 200, ready: true })
    await program.stop()
  })

  test('an area that left the settings is closed, and comes back with them', async () => {
    const one = await t.start({}, t.settings((text) => text.slice(0, text.indexOf('  sales:'))))
    const closed = async (program: typeof one) => (await program.runtime.store.asAdministrator((tx) => listAreas(tx))).filter((area) => area.closedAt).map((area) => area.id)
    expect(await closed(one)).toEqual(['sales'])
    await one.stop()
    const two = await t.start()
    expect(await closed(two)).toEqual([])
    await two.stop()
  })

  test('two programs on an empty database at the same moment: both are ready', async () => {
    const fresh = await createInstallation()
    try {
      // Without the engine, of which a process can have one: the test of its tables is in the package, and the test below has two processes
      const programs = await Promise.all([1, 2].map(() => fresh.start({ parts: () => [] })))
      for (const program of programs) expect(await ready(program.url)).toMatchObject({ status: 200, ready: true })
      expect(fresh.lines.filter((line) => line.event === 'database_migrated')).toHaveLength(1)
    } finally {
      await fresh.drop()
    }
  })

  test('each area has its own rules for texts, and a hidden value is known after a restart', async () => {
    const own = t.settings((text) => text.replace('areas:\n  finance:\n', 'areas:\n  finance:\n    content: { places: { to_model: { email: hide } } }\n'))
    const one = await t.start({}, own)
    const read = async (areaId: string) => (await one.runtime.content.check({ areaId, caseId: 'case-1', place: 'to_model', value: 'Write to kim@example.com, card 4111 1111 1111 1111' })).value
    expect(await read('sales')).toMatch(/^Write to kim@example\.com, card \[card 1 \w+\]$/)
    const hidden = await read('finance')
    expect(hidden).toMatch(/^Write to \[email 1 \w+\], card \[card 1 \w+\]$/)
    await one.stop()
    const two = await t.start({}, own)
    expect((await two.runtime.content.reveal({ areaId: 'finance', caseId: 'case-1', value: hidden })).value).toBe('Write to kim@example.com, card 4111111111111111')
    await two.stop()
    // the lines of the log hold neither the value nor the text
    expect(JSON.stringify(t.lines)).not.toContain('kim@example.com')
  })

  test('behind a pooler that shares the connections of the server: says so before it changes anything, for each of the two addresses', async () => {
    const fresh = await createInstallation()
    const pooler = await startTransactionPooler(fresh.env.DB_OWNER_URL!)
    try {
      const settings = fresh.settings()
      const { database } = settings
      expect(await settingsError(fresh.start({}, { ...settings, database: { ...database, ownerUrl: pooler.url } }))).toStartWith('SettingsError: database.ownerUrl: The address of the database leads to a pooler that gives each transaction another connection')
      expect(await usedBy(fresh.env.DB_OWNER_URL!)).toEqual({ others: false, areas: [] })
      const program = await fresh.start()
      await program.stop()
      expect(await settingsError(fresh.start({}, { ...settings, database: { ...database, ownerUrl: null, url: pooler.url } }))).toStartWith('SettingsError: database.url: The address of the database leads to a pooler')
    } finally {
      pooler.close()
      await fresh.drop()
    }
  })

  test('the lock of an update is held by somebody else: it waits, says so again and again, and goes on', async () => {
    const holder = new SQL(t.env.DB_OWNER_URL!, { max: 1 })
    await holder`select pg_advisory_lock(727001)`
    let told = 0
    const migrating = migrateDatabase(t.env.DB_OWNER_URL!, t.env.DB_URL!, { onWait: () => told++, everyMs: 50 })
    try {
      while (told < 3) await Bun.sleep(10)
    } finally {
      await holder.close()
    }
    expect(await migrating).toEqual([])
    const before = told
    await Bun.sleep(150)
    expect(told).toBe(before)
  })

  test('a database of which PostgreSQL knows nothing, as after a move to a newer version: the update has it look at the tables, and so does a start', async () => {
    const fresh = await createInstallation()
    try {
      const path = join(fresh.folder, 'runtime.yaml')
      writeFileSync(path, SOUND)
      const said = async () => {
        const lines: string[] = []
        const code = await main(['migrate', '--settings', path], { out: (line) => lines.push(line), err: (line) => lines.push(`problem: ${line}`) }, fresh.env)
        return { code, lines }
      }
      // a new database has no large table
      expect(await said()).toEqual({ code: 0, lines: [expect.stringMatching(/^Brought up to date: /)] })
      const fill = async (table: string, from: number) => {
        await fresh.owner.unsafe(`alter table ${table} set (autovacuum_enabled = false)`)
        await fresh.owner.unsafe(`insert into ${table} (id, issuer, subject, created_at) select 'many-' || i, 'https://sign-in.example.com', 'many-' || i, now() from generate_series(${from}, ${from + 4999}) i`)
      }
      await fill('people', 1)
      expect(await said()).toEqual({ code: 0, lines: ['PostgreSQL has looked at 1 table of which it knew nothing, as after a move to a newer version. Now it finds rows there quickly.', 'The tables are up to date.'] })
      expect(await said()).toEqual({ code: 0, lines: ['The tables are up to date.'] })
      await fresh.owner`create table more_people (like people including all)`
      await fill('more_people', 1)
      const program = await fresh.start()
      await program.stop()
      // with every part on, a line about the search by meaning stands there too
      expect(fresh.lines.filter(({ event }) => event.startsWith('database_') && event !== 'database_search')).toMatchObject([{ level: 'info', event: 'database_counted', tables: 1 }])
    } finally {
      await fresh.drop()
    }
  })

  test('waits for a database that comes later', async () => {
    const target = new URL(t.env.DB_URL!)
    const free = startTcpProxy({ host: target.hostname, port: Number(target.port) })
    const { port } = free
    free.stop()
    const through = (url: string) => Object.assign(new URL(url), { host: `127.0.0.1:${port}` }).toString()
    const settings = { ...t.settings(), database: { url: through(t.env.DB_URL!), ownerUrl: through(t.env.DB_OWNER_URL!), connections: 5 } }
    const starting = t.start({ waitForDatabaseMs: 20_000 }, settings)
    while (!t.lines.some((line) => line.event === 'database_does_not_answer')) await Bun.sleep(20)
    expect(t.lines.find((line) => line.event === 'database_does_not_answer')).toMatchObject({ host: '127.0.0.1', port, says: 'The machine is there, and nothing listens at this port.' })
    const proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) }, port)
    try {
      const program = await starting
      expect(await ready(program.url)).toMatchObject({ status: 200 })
      await program.stop()
    } finally {
      proxy.stop()
    }
  })

  test('an address that leads nowhere, and two addresses that lead to two databases: it ends with the field, the machine and what to look at', async () => {
    const database = (url: string, ownerUrl: string) => ({ ...t.settings(), database: { url, ownerUrl, connections: 5 } })
    const other = (url: string, change: Partial<URL>) => Object.assign(new URL(url), change).toString()
    const gone = { hostname: 'db.agents.invalid', port: '5433' }
    await expect(t.start({ waitForDatabaseMs: 0 }, database(other(t.env.DB_URL!, gone), other(t.env.DB_OWNER_URL!, gone)))).rejects.toMatchObject({
      problems: [{ field: 'database.ownerUrl', message: 'The database does not answer at db.agents.invalid:5433. No machine has this name in the network of this program.' }],
    })
    // the database of the server itself has no tables of the Runtime
    await expect(t.start({ waitForDatabaseMs: 0 }, database(other(t.env.DB_URL!, { pathname: '/postgres' }), t.env.DB_OWNER_URL!))).rejects.toMatchObject({
      problems: [{ field: 'database.url', message: 'leads to another database than "ownerUrl": that one has the tables of the Runtime, and this one has none' }],
    })
  })

  test('waits for a database that has no free connection, and the log says so', async () => {
    const before = t.lines.length
    const admin = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
    const database = new URL(t.env.DB_URL!).pathname.slice(1)
    const mayHave = (connections: number) => admin.unsafe(`alter database "${database}" connection limit ${connections}`)
    try {
      await mayHave(0)
      const starting = t.start({ waitForDatabaseMs: 20_000 })
      const line = () => t.lines.slice(before).find(({ event }) => event === 'database_does_not_answer')
      while (!line()) await Bun.sleep(20)
      expect(line()).toMatchObject({ level: 'warn', waits: true, code: 'busy' })
      await mayHave(-1)
      const program = await starting
      expect(await ready(program.url)).toMatchObject({ status: 200 })
      await program.stop()
    } finally {
      await mayHave(-1)
      await admin.end()
    }
  })

  test('a database that has room for the tables and not for the engine: it ends with a sentence and no lines of code', async () => {
    const path = join(t.folder, 'few-connections.yaml')
    writeFileSync(path, SOUND)
    const admin = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
    const database = new URL(t.env.DB_URL!).pathname.slice(1)
    const err: string[] = []
    try {
      const [{ open }] = await admin`select count(*)::int as open from pg_stat_activity where datname = ${database}`
      await admin.unsafe(`alter database "${database}" connection limit ${open + 3}`)
      expect(await main(['run', '--settings', path], { out: () => {}, err: (line) => err.push(line) }, t.env)).toBe(1)
      // which part of the start asks for the connection that is one too many depends on the machine, and the sentence names it
      expect(err).toEqual([expect.stringMatching(/^The database server takes no more connections \((the start of the program|[a-z_]+(\.[a-z_]+)+)\)\.$/)])
    } finally {
      await admin.unsafe(`alter database "${database}" connection limit -1`)
      await admin.end()
    }
  })
})

test('work that asks for a second connection to the database while it holds one: the log names both, and a test that did it fails at its end', async () => {
  const own = await createInstallation()
  const { store } = (await own.start()).runtime
  const nested = () => store.inArea('finance', () => store.inArea('sales', async () => 'read', 'inner').catch(() => 'the code goes on'), 'outer')
  expect(await nested()).toBe('the code goes on')
  // in a real installation it is no error: the work gets its second connection
  const before = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    expect(await nested()).toBe('read')
  } finally {
    process.env.NODE_ENV = before
  }
  const said = own.lines.filter(({ event }) => event === CALL_INSIDE)
  expect(said.map(({ level, outer, inner }) => [level, outer, inner])).toEqual([['warn', 'outer', 'inner'], ['warn', 'outer', 'inner']])
  await expect(own.drop()).rejects.toThrow('The program asked for a second connection to the database while it held one: {')
})

describe('a setting that shows its mistake only when it is used', () => {
  test('names the field', async () => {
    const base = t.settings()
    const nobody = Object.assign(new URL(t.env.DB_URL!), { username: 'nobody_here', password: 'hidden-word' }).toString()
    const nowhere = 'postgres://a:hidden-word@127.0.0.1:1/agents'
    writeFileSync(join(t.folder, 'a-file'), '')
    const busy = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
    const cases: Array<[string, typeof base]> = [
      ['SettingsError: database.url: The database refuses the login', { ...base, database: { ...base.database, ownerUrl: null, url: nobody } }],
      ['SettingsError: database.ownerUrl: ', { ...base, database: { ...base.database, ownerUrl: nobody } }],
      [`SettingsError: database.url: The login "${new URL(t.env.DB_OWNER_URL!).username}" is a superuser`, { ...base, database: { ...base.database, ownerUrl: null, url: t.env.DB_OWNER_URL! } }],
      ['SettingsError: database.url: The database does not answer', { ...base, database: { ...base.database, ownerUrl: null, url: nowhere } }],
      ['SettingsError: objects.folder: ', { ...base, objects: { kind: 'folder', folder: join(t.folder, 'a-file', 'objects') } }],
      ['SettingsError: objects.s3: ', { ...base, objects: { kind: 's3', bucket: 'b', endpoint: 'http://127.0.0.1:1', access: { accessKeyId: 'a', secretAccessKey: 'hidden-word' } } }],
      [`SettingsError: listen: the port ${busy.port} is taken`, { ...base, listen: { host: '127.0.0.1', port: busy.port! } }],
    ]
    try {
      for (const [says, settings] of cases) {
        const message = await settingsError(t.start({}, settings))
        expect(message).toStartWith(says)
        expect(message).not.toContain('hidden-word')
      }
    } finally {
      await busy.stop(true)
    }
    expect(JSON.stringify(t.lines)).not.toContain('hidden-word')
  }, 60_000)
})

describe('/health/ready', () => {
  test('says no while the database does not answer, and yes again after it; /health/live goes on to say yes', async () => {
    const target = new URL(t.env.DB_URL!)
    const proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
    const url = Object.assign(new URL(t.env.DB_URL!), { host: `127.0.0.1:${proxy.port}` }).toString()
    const program = await t.start({}, { ...t.settings(), database: { url, ownerUrl: null, connections: 5 } })
    expect(await ready(program.url)).toMatchObject({ status: 200 })
    proxy.stop()
    expect(await readyUntil(program.url, (state) => !state.ready)).toMatchObject({ status: 503, ready: false, parts: { database: 'down', objects: 'ok' } })
    expect(await (await fetch(`${program.url}/health/live`)).json()).toEqual({ live: true })
    const again = startTcpProxy({ host: target.hostname, port: Number(target.port) }, proxy.port)
    try {
      expect(await readyUntil(program.url, (state) => state.ready)).toMatchObject({ status: 200, parts: { database: 'ok' } })
      await program.stop()
    } finally {
      again.stop()
    }
  }, 60_000)

  test('says no when the object store cannot be written, or a part has a problem, or a part does not answer', async () => {
    let engine: () => Promise<void> = async () => {}
    const part: Part = { name: 'engine', start: async () => {}, check: () => engine(), stop: async () => {} }
    const program = await t.start({ parts: () => [part] })
    expect(await ready(program.url)).toMatchObject({ status: 200, parts: { database: 'ok', objects: 'ok', engine: 'ok' } })
    engine = () => Promise.reject(new Error('hidden-word'))
    expect(await readyUntil(program.url, (state) => !state.ready)).toMatchObject({ status: 503, parts: { engine: 'down', database: 'ok' } })
    engine = () => new Promise(() => {})
    const silent = () => t.lines.some((line) => line.event === 'part_is_down' && line.part === 'engine' && line.code === 'timeout')
    expect(await readyUntil(program.url, silent)).toMatchObject({ status: 503, parts: { engine: 'down', database: 'ok' } })
    engine = async () => {}
    expect(await readyUntil(program.url, (state) => state.ready)).toMatchObject({ status: 200 })
    // root may write everywhere, so the folder becomes something that is no folder
    const objects = join(t.folder, 'objects')
    renameSync(objects, `${objects}.away`)
    writeFileSync(objects, '')
    expect(await readyUntil(program.url, (state) => !state.ready)).toMatchObject({ status: 503, parts: { objects: 'down', engine: 'ok' } })
    expect(t.lines.findLast((line) => line.event === 'part_is_down')).toMatchObject({ part: 'objects', code: 'unreachable', objectStore: expect.stringMatching(/^E[A-Z]+$/) })
    rmSync(objects)
    renameSync(`${objects}.away`, objects)
    expect(await readyUntil(program.url, (state) => state.ready)).toMatchObject({ status: 200 })
    await program.stop()
    expect(JSON.stringify(t.lines)).not.toContain('hidden-word')
  }, 60_000)

  test('a full object store takes no program away from the people: one that runs stays ready, one that starts comes up, and what is there can be read', async () => {
    const first = await t.start()
    const person = await addPerson(first, 'reader', { finance: ['operator'] })
    const objects = join(t.folder, 'objects')
    const real = fs.open
    const disk = spyOn(fs, 'open').mockImplementation((path, flags, mode) =>
      String(path).startsWith(objects) && flags === 'wx' ? Promise.reject(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })) : real(path, flags, mode),
    )
    try {
      expect(await readyUntil(first.url, ({ parts }) => parts.objects === 'full')).toMatchObject({ status: 200, ready: true, parts: { database: 'ok', objects: 'full' } })
      expect(t.lines.findLast((line) => line.event === 'part_is_full')).toMatchObject({ level: 'warn', part: 'objects', objectStore: 'ENOSPC' })
      await first.stop()

      const from = t.lines.length
      const second = await t.start()
      expect(await ready(second.url)).toMatchObject({ status: 200, ready: true, parts: { objects: 'full' } })
      expect(t.lines.slice(from).find((line) => line.event === 'object_store_is_full')).toMatchObject({ level: 'warn', objectStore: 'ENOSPC' })
      expect((await call(second, person, 'GET', '/api/v1/areas/finance/runs')).status).toBe(200)
      disk.mockRestore()
      expect(await readyUntil(second.url, ({ parts }) => parts.objects === 'ok')).toMatchObject({ status: 200 })
      await second.stop()
    } finally {
      disk.mockRestore()
    }
  }, 60_000)

  test('many who ask at once are one question to the parts', async () => {
    let asked = 0
    const program = await t.start({ parts: () => [{ name: 'engine', start: async () => {}, check: async () => void asked++, stop: async () => {} }] })
    await Promise.all(Array.from({ length: 50 }, () => ready(program.url)))
    expect(asked).toBe(1)
    await program.stop()
  })
})

describe('the stop', () => {
  test('takes no new work, lets what runs come to its end, and answers in the meantime', async () => {
    const events: string[] = []
    let finish = () => {}
    const work = new Promise<void>((resolve) => (finish = resolve))
    const part: Part = {
      name: 'engine',
      start: async () => void events.push('started'),
      stop: async () => {
        events.push('takes no new work')
        await work
        events.push('work is done')
      },
    }
    const program = await t.start({ parts: () => [part] })
    const stopping = program.stop()
    // it is not ready any more, and it still answers
    expect(await ready(program.url)).toMatchObject({ status: 503, ready: false, stopping: true })
    expect((await fetch(`${program.url}/health/live`)).status).toBe(200)
    expect(events).toEqual(['started', 'takes no new work'])
    finish()
    expect(await stopping).toEqual([])
    expect(events).toEqual(['started', 'takes no new work', 'work is done'])
    expect(await fetch(`${program.url}/health/live`).then(() => 'answers', () => 'closed')).toBe('closed')
  })

  test('ends at the deadline when a part does not, and says which', async () => {
    const program = await t.start({ stopMs: 200, parts: () => [{ name: 'slow', start: async () => {}, stop: () => new Promise(() => {}) }, { name: 'quick', start: async () => {}, stop: async () => {} }] })
    const began = performance.now()
    expect(await program.stop()).toEqual(['slow'])
    expect(performance.now() - began).toBeLessThan(6000)
    expect(await program.stop()).toEqual(['slow'])
  }, 15_000)

  test('its last answers end their connections, so that a proxy sends the next request to another program (#1844)', async () => {
    const program = await t.start({ parts: () => [], goodbyeMs: 400 })
    const live = () => fetch(`${program.url}/health/live`)
    expect((await live()).headers.get('connection')).not.toBe('close')
    const began = performance.now()
    const stopping = program.stop()
    // nothing is left to stop, and it still answers for a moment
    for (let i = 0; i < 5; i++) {
      const answer = await live()
      expect({ status: answer.status, connection: answer.headers.get('connection'), said: await answer.json() }).toEqual({ status: 200, connection: 'close', said: expect.any(Object) })
      await Bun.sleep(20)
    }
    await stopping
    expect(performance.now() - began).toBeGreaterThanOrEqual(395)
    expect(await live().then(() => 'answers', () => 'closed')).toBe('closed')
  })

  test('a request that is being answered gets its answer', async () => {
    let go = () => {}
    const wait = new Promise<void>((resolve) => (go = resolve))
    let began = () => {}
    const begun = new Promise<void>((resolve) => (began = resolve))
    const slow = route({ id: 'test.slow', method: 'GET', path: '/slow', who: { kind: 'anyone', why: 'a test' }, summary: 'Slow', answer: z.object({ done: z.boolean() }), handle: async () => { began(); await wait; return { done: true } } })
    const program = await t.start({ routes: [...ROUTES, slow] })
    const answer = fetch(`${program.url}/slow`)
    await begun
    const stopping = program.stop()
    go()
    expect(await (await answer).json()).toEqual({ done: true })
    await stopping
  })

  test('a part that fails to start stops those before it, and the program does not start', async () => {
    const events: string[] = []
    const good: Part = { name: 'good', start: async () => void events.push('started'), stop: async () => void events.push('stopped') }
    const bad: Part = { name: 'bad', start: () => Promise.reject(new Error('it does not start')), stop: async () => void events.push('never') }
    expect(await settingsError(t.start({ parts: () => [good, bad] }))).toBe('Error: it does not start')
    expect(events).toEqual(['started', 'stopped'])
  })
})

/** The program as somebody starts it, from its command and a file with settings, until it listens. */
async function startAlone(path: string): Promise<{ url: string; signal(name: 'SIGSTOP' | 'SIGCONT'): void; stop(): Promise<{ code: number; log: string; errors: string }> }> {
  const child = Bun.spawn(['bun', resolve(import.meta.dir, '../main.ts'), 'run', '--settings', path], { env: { ...process.env, ...t.env }, stdout: 'pipe', stderr: 'pipe' })
  const reader = child.stdout.getReader()
  let log = ''
  const more = async (): Promise<boolean> => {
    const { value, done } = await reader.read()
    if (!done) log += new TextDecoder().decode(value)
    return !done
  }
  while (!log.includes('"listening"')) if (!(await more())) throw new Error(`it ended: ${await new Response(child.stderr).text()}`)
  const { port } = JSON.parse(log.split('\n').find((line) => line.includes('"listening"'))!) as { port: number }
  return {
    url: `http://127.0.0.1:${port}`,
    signal: (name) => child.kill(name),
    async stop() {
      child.kill('SIGTERM')
      const code = await child.exited
      while (await more());
      return { code, log, errors: await new Response(child.stderr).text() }
    },
  }
}

describe('as a program of its own', () => {
  test('starts, is ready, and ends with 0 at SIGTERM; the log is JSON without a secret', async () => {
    const path = join(t.folder, 'runtime.yaml')
    writeFileSync(path, SOUND)
    const alone = await startAlone(path)
    expect(await ready(alone.url)).toMatchObject({ status: 200, ready: true })
    const { code, log, errors } = await alone.stop()
    expect(code).toBe(0)
    expect(log.trim().split('\n').map((line) => (JSON.parse(line) as { event: string }).event).at(-1)).toBe('stopped')
    expect(log).not.toContain('made-up-password')
    expect(errors).toBe('')
  }, 30_000)

  // Windows has no such signal
  test.skipIf(process.platform === 'win32')('when it got no processor for some time its log says so, and not that the database was busy', async () => {
    const path = join(t.folder, 'still.yaml')
    writeFileSync(path, SOUND)
    const alone = await startAlone(path)
    await Bun.sleep(1_000)
    alone.signal('SIGSTOP')
    await Bun.sleep(4_000)
    alone.signal('SIGCONT')
    expect(await ready(alone.url)).toMatchObject({ status: 200, ready: true })
    await Bun.sleep(1_000)
    const { code, log } = await alone.stop()
    const lines = log.trim().split('\n').map((line) => JSON.parse(line) as { event: string; ms: number })
    expect(lines.filter(({ event }) => event === 'stood_still')).toMatchObject([{ level: 'warn', why: 'no_processor', times: 1 }])
    expect(lines.find(({ event }) => event === 'stood_still')!.ms).toBeWithin(2_000, 20_000)
    expect(code).toBe(0)
  }, 60_000)

  test('a second one at the same port says so and ends: else each would get a part of the requests', async () => {
    const path = join(t.folder, 'first.yaml')
    writeFileSync(path, SOUND)
    const alone = await startAlone(path)
    const second = join(t.folder, 'second.yaml')
    const { host } = new URL(alone.url)
    writeFileSync(second, SOUND.replace('listen: 127.0.0.1:0', `listen: ${host}`))
    const child = Bun.spawn(['bun', resolve(import.meta.dir, '../main.ts'), 'run', '--settings', second], { env: { ...process.env, ...t.env }, stdout: 'ignore', stderr: 'pipe' })
    expect({ exit: await child.exited, error: await new Response(child.stderr).text() }).toEqual({ exit: 2, error: `${second}: a setting is wrong.\nlisten: the port ${host.split(':')[1]} is taken by another program\n` })
    expect((await alone.stop()).code).toBe(0)
  }, 30_000)

  test('two on one database: both are ready and know the same session, and one goes on when the other stops', async () => {
    const path = join(t.folder, 'two.yaml')
    writeFileSync(path, SOUND)
    const programs = await Promise.all([startAlone(path), startAlone(path)])
    const person = await addPerson(await t.start({ parts: () => [] }), 'Ada', { finance: ['auditor'] })
    const name = async (url: string) => ((await (await fetch(`${url}/api/v1/me`, { headers: person.headers })).json()) as { name: string }).name
    for (const { url } of programs) {
      expect(await ready(url)).toMatchObject({ status: 200, ready: true, parts: { engine: 'ok' } })
      expect(await name(url)).toBe('Ada')
    }
    expect((await programs[0]!.stop()).code).toBe(0)
    expect(await name(programs[1]!.url)).toBe('Ada')
    expect(await ready(programs[1]!.url)).toMatchObject({ status: 200, ready: true })
    expect((await programs[1]!.stop()).code).toBe(0)
  }, 30_000)

  test('ends with 2 at a wrong setting, and names it', async () => {
    const path = join(t.folder, 'wrong.yaml')
    writeFileSync(path, SOUND.replace('Europe/Berlin', 'Berlin').replace('listen: 127.0.0.1:0', 'listen: nowhere'))
    const child = Bun.spawn(['bun', resolve(import.meta.dir, '../main.ts'), 'run', '--settings', path], { env: { ...process.env, ...t.env }, stdout: 'pipe', stderr: 'pipe' })
    expect(await child.exited).toBe(2)
    const text = await new Response(child.stderr).text()
    expect(text).toContain('listen (line 3): is not an address with a port')
    expect(text).toContain('areas.finance.timeZone (line 22): is not a time zone')
  }, 30_000)
})
