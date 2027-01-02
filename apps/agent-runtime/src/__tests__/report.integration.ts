/** `report`: what whoever helps reads about an installation that works, and about one in which the database, its tables or the settings are what is broken. Nothing of the customer is in it. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addStop, addTrouble, putPerson } from '@nexgile/agent-runtime/store'
import { addTestRelease, addTestRun } from '@nexgile/agent-runtime/store/testing'
import { parse } from 'yaml'
import { main } from '../main.ts'
import type { Program } from '../program.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const port = (() => {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
  const free = server.port
  void server.stop(true)
  return free
})()
/** Everything that this company has named itself has its name in it. */
const ACME = SOUND.replace('127.0.0.1:0', `127.0.0.1:${port}`).replace('  finance:', '  acme-finance:').replace('name: Finance', 'name: Money of Acme').replace('  sales:', '  acme-sales:').replace('name: Sales', 'name: Shops of Acme')
  .replaceAll('finance-lead', 'acme-lead').replace('owner@acme.test', 'mia@acme.test').replace('sales-admins', 'acme-admins').replace('studio:\n  address: https://studio.example.com\n', '')
const AREA = 'acme-finance'
const RELEASES = 'releases:\n  keys:\n    - { name: Acme, publicKey: { file: release-key.pem } }\n'

let t: TestInstallation
let program: Program
type Facts = Record<string, any>
const said: string[] = []

/** The command as somebody gives it on the server, with a settings file of its own. */
async function report(change: (text: string) => string = (text) => text, { env = t.env, more = [] }: { env?: Record<string, string>; more?: string[] } = {}) {
  const [out, err] = [[] as string[], [] as string[]]
  const file = join(t.folder, 'runtime.yaml')
  writeFileSync(file, `${change(ACME)}${RELEASES}`)
  const code = await main(['report', '--settings', file, ...more], { out: (line) => out.push(line), err: (line) => err.push(line) }, env)
  said.push(out.join('\n'))
  return { code, text: out.join('\n'), facts: parse(out.join('\n')) as Facts, err: err.join('\n') }
}

beforeAll(async () => {
  t = await createInstallation(() => ACME)
})
afterAll(() => t.drop())

test('before the first start: the database answers, and has no tables yet', async () => {
  const { code, facts } = await report()
  expect(code).toBe(0)
  expect(facts.database).toMatchObject({ tables: { made: false }, engine: { made: false }, studio: { notRead: expect.any(String) }, login: { isSuperuser: false, ownsTables: false } })
  expect(facts.areas).toEqual({ notRead: 'older_database' })
  expect(facts.runningHere).toMatchObject({ answers: false })
})

describe('an installation that works', () => {
  let facts: Facts
  let err: string
  beforeAll(async () => {
    program = await t.start({})
    const { store } = program.runtime
    const now = new Date()
    const releaseId = await addTestRelease(store, AREA)
    const runs: string[] = []
    for (let at = 0; at < 4; at++) runs.push(await addTestRun(store, AREA, { releaseId, at: new Date(now.getTime() - 3_600_000), workflow: 'acme-refund' }))
    for (const [at, problem] of ['timeout', 'acme_desk_closed', 'acme_desk_open'].entries()) {
      await t.owner`update runs set state = 'failed', ended_at = ${now} where id = ${runs[at]!}`
      await t.owner`insert into run_steps (area_id, run_id, key, step, kind, state, error, started_at, ended_at) values (${AREA}, ${runs[at]!}, 'ask-acme', 'ask-acme', 'action', 'failed', ${JSON.stringify({ code: problem, message: 'Acme does not answer' })}::text::jsonb, ${now}, ${now})`
    }
    await store.asAdministrator((tx) => putPerson(tx, { id: 'mia', issuer: 'https://sign-in.example.com', subject: 's-1', email: 'mia@acme.test', name: 'Mia of Acme', at: now }))
    await store.inArea(AREA, async (tx) => {
      await addTrouble(tx, { code: 'model.gone', about: { connection: 'acme-models', model: 'acme-large' }, message: 'The model acme-large is gone.', at: now })
      await addTrouble(tx, { code: 'model.gone', about: { connection: 'acme-models', model: 'acme-small' }, message: 'The model acme-small is gone.', at: now })
      await addStop(tx, { id: Bun.randomUUIDv7(), covers: 'connection', target: 'acme-desk', form: 'pause', reason: 'Acme moves', by: 'mia', at: now })
    })
    await t.owner`create table acme_customers (name text)`
    ;({ facts, err } = await report())
  })

  test('says which versions there are and that they fit together', () => {
    expect(facts).toMatchObject({ report: 1, program: { version: expect.any(String), bun: Bun.version }, settings: { canBeUsed: true } })
    const { tables, server, login, extensions } = facts.database
    expect(tables).toMatchObject({ made: true, missing: [], inAnotherForm: [], ofANewerVersion: [] })
    expect(tables.newest).toBe(tables.newestOfThisVersion)
    expect(server).toMatchObject({ version: expect.stringMatching(/^\d+/), letters: 'UTF8', knowsSmallLetters: true, isCopy: false, takesNoChanges: false })
    expect(Math.abs(server.clockAheadMs)).toBeLessThan(5_000)
    expect(login).toEqual({ isSuperuser: false, ownsTables: false, mayWorkAsProgram: true })
    expect(extensions).toHaveProperty('plpgsql')
  })

  test('says how long the login may wait, and not how long the report itself does', async () => {
    const login = new URL(t.env.DB_URL!).username
    await t.owner.unsafe(`alter role ${login} set statement_timeout = '7s'`)
    try {
      expect((await report()).facts.database.settings.statement_timeout).toBe('7s')
    } finally {
      await t.owner.unsafe(`alter role ${login} reset statement_timeout`)
    }
  })

  test('says what works now: the program on this machine, its parts, the engine and the object store', () => {
    expect(facts.runningHere).toMatchObject({ answers: true, ready: true, stopping: false, parts: { database: 'ok', objects: 'ok', engine: 'ok' } })
    expect(facts.database.engine).toMatchObject({ made: true, programs: [{ version: expect.any(String), seenSecondsAgo: expect.any(Number) }], steps: { open: 0 } })
    expect(facts.database.studio).toEqual({ paired: false })
    expect(facts.objectStore).toMatchObject({ values: { kind: 'folder', works: true }, copiesOfTheRecord: null })
    expect(facts.encryptionKeys).toEqual({ first: 1 })
  })

  test('says of each area how much there is and what goes wrong, by codes. A code of somebody else is only counted', () => {
    expect(facts.areas.count).toBe(2)
    expect(facts.areas['1']).toMatchObject({
      closed: false, forTests: false, has: { releases: 1 }, runsOfLastDay: { running: 1, failed: 3 }, waitsAfterRestore: false,
      troubles: [{ code: 'model.gone', about: 2, times: 2, noted: false }], stops: [{ covers: 'connection', form: 'pause' }], now: { runs: { running: 1 }, troubles: { 'model.gone': 2 } },
    })
    expect(facts.areas['1'].failedSteps).toEqual([{ kind: 'action', code: '(a code of a package, a function or a system)', times: 2 }, { kind: 'action', code: 'timeout', times: 1 }])
    expect(facts.areas['2']).toMatchObject({ has: { releases: 0 }, runsOfLastDay: {}, troubles: [], stops: [] })
  })

  test('counts a table of the customer in the same database, and does not name it', () => {
    expect(facts.database.largestTables.others.tables).toBe(1)
    expect(facts.database.largestTables.tables.length).toBe(15)
  })

  test('the guide has a line for each part', () => {
    const guide = readFileSync(join(import.meta.dir, '../../../../docs/agents/report.md'), 'utf8')
    const parts = [...Object.keys(facts), ...Object.keys(facts.database)].filter((name) => !['report', 'at', 'answeredAfterMs'].includes(name))
    expect(parts.length).toBeGreaterThan(12)
    expect(parts.filter((name) => !guide.includes(`| \`${name}\` |`))).toEqual([])
  })

  test('which number is which area is said beside it', () => {
    expect(err).toBe('For you alone, and not in the report: 1 is the area acme-finance, 2 is the area acme-sales.')
  })

  test('an area that the settings do not name any more stands behind the others', async () => {
    const less = (text: string) => text.replace(/ {2}acme-finance:[\s\S]*?(?= {2}acme-sales:)/, '')
    const { facts: now, err: names } = await report(less)
    expect(now.areas['1']).toMatchObject({ forTests: false, has: { releases: 0 } })
    expect(now.areas['2']).toMatchObject({ has: { releases: 1 }, runsOfLastDay: { failed: 3 } })
    expect(now.areas['2']).not.toHaveProperty('partsOfTheSettings')
    expect(names).toContain('1 is the area acme-sales, 2 is the area acme-finance')
  })

  test('a proxy that gets every request does not stand between the report and the program on the same machine', async () => {
    const child = Bun.spawn([process.execPath, join(import.meta.dir, '../main.ts'), 'report', '--settings', join(t.folder, 'runtime.yaml')], {
      stdout: 'pipe', stderr: 'ignore', env: { PATH: process.env.PATH!, ...t.env, HTTP_PROXY: 'http://127.0.0.1:1', http_proxy: 'http://127.0.0.1:1', NO_PROXY: '', no_proxy: '' },
    })
    const text = await new Response(child.stdout).text()
    said.push(text)
    expect(await child.exited).toBe(0)
    expect(parse(text)).toMatchObject({ program: { variablesThatAreSet: ['HTTP_PROXY', 'http_proxy'] }, runningHere: { answers: true, ready: true } })
  })

  test('it goes into a file that only its owner reads, and never over one that is there', async () => {
    const to = join(t.folder, 'report.yaml')
    expect(await report(undefined, { more: ['--to', to] })).toMatchObject({ code: 0, text: '' })
    expect(statSync(to).mode & 0o777).toBe(0o600)
    const before = readFileSync(to, 'utf8')
    said.push(before)
    expect(parse(before)).toMatchObject({ report: 1 })
    expect(await report(undefined, { more: ['--to', to] })).toMatchObject({ code: 1, err: `${to} is there already. Name a new file.` })
    expect(readFileSync(to, 'utf8')).toBe(before)
  })
})

describe('something is broken, and the report says what', () => {
  const withUrl = (change: (url: URL) => void) => {
    const url = new URL(t.env.DB_URL!)
    change(url)
    return { env: { ...t.env, DB_URL: url.toString() } }
  }

  test('nothing answers at the address of the database', async () => {
    const { code, facts } = await report(undefined, withUrl((url) => (url.port = '1')))
    expect(code).toBe(0)
    expect(facts.database).toMatchObject({ notRead: 'unreachable' })
    expect(facts.settings.canBeUsed).toBe(true)
    expect(facts.objectStore).toMatchObject({ values: { works: true } })
    expect(facts.runningHere).toMatchObject({ answers: true })
  })

  test('the database takes no changes, as after the other machine has taken over', async () => {
    await t.owner.unsafe(`alter role ${new URL(t.env.DB_URL!).username} set default_transaction_read_only = on`)
    try {
      const { facts } = await report()
      expect(facts.database.server).toMatchObject({ takesNoChanges: true })
      expect(facts.database.tables).toMatchObject({ made: true, missing: [] })
    } finally {
      await t.owner.unsafe(`alter role ${new URL(t.env.DB_URL!).username} reset default_transaction_read_only`)
    }
  })

  test('the tables are older than the program', async () => {
    const [last] = (await t.owner`delete from schema_migrations where id = (select max(id) from schema_migrations) returning *`) as Facts[]
    try {
      const { facts } = await report()
      expect(facts.database.tables.missing).toHaveLength(1)
      expect(facts.areas).toEqual({ notRead: 'older_database' })
    } finally {
      await t.owner`insert into schema_migrations ${t.owner(last!)}`
    }
  })

  test('a setting is wrong: the database is asked all the same', async () => {
    const { code, facts } = await report((text) => text.replace('timeZone: America/New_York', 'timeZone: Acme/Town'))
    expect(code).toBe(0)
    expect(facts.settings).toMatchObject({ canBeUsed: false, problems: [{ field: 'areas.2.timeZone', message: 'is not a time zone such as Europe/Berlin or UTC' }] })
    expect(facts.database.tables).toMatchObject({ made: true })
    expect(facts.objectStore).toEqual({ notRead: 'the settings cannot be used' })
  })

  test('the file is no YAML, or is not there', async () => {
    const torn = await report((text) => `${text}acme: [1, 2\n`)
    expect(torn.facts.settings).toMatchObject({ canBeUsed: false, problems: [{ line: expect.any(Number), message: expect.stringContaining('is not valid YAML') }] })
    const out: string[] = []
    expect(await main(['report', '--settings', join(t.folder, 'acme-not-there.yaml')], { out: (line) => out.push(line), err: () => {} }, t.env)).toBe(0)
    said.push(out.join('\n'))
    expect(parse(out.join('\n'))).toMatchObject({ settings: { canBeUsed: false, why: 'ENOENT' }, database: { notRead: 'the settings do not say where it is' } })
  })

  test('the folder of the object store is gone', async () => {
    const { facts } = await report((text) => text.replace('folder: ./objects', 'folder: /proc/acme/objects'))
    expect(facts.objectStore.values).toMatchObject({ kind: 'folder', notRead: expect.any(String) })
    expect(existsSync('/proc/acme')).toBe(false)
  })

  test('a word too many is told how to write it', async () => {
    const err: string[] = []
    expect(await main(['report', 'acme'], { out: () => {}, err: (line) => err.push(line) }, t.env)).toBe(2)
    expect(err.join('\n')).toContain('Usage: report')
  })
})

test('nothing of the company is in any of them: no name, no address, no password', () => {
  expect(said.length).toBeGreaterThan(10)
  const { username, pathname } = new URL(t.env.DB_URL!)
  for (const text of said) expect(text).not.toMatch(new RegExp(`acme|mia\\b|made-up|hidden|example\\.com|${username}|${pathname.slice(1)}|${RegExp.escape(t.folder)}`, 'i'))
})
