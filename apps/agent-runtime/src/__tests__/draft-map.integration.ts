/** The command `draft-map` on a real PostgreSQL and with made-up vendors of models. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BusinessMap } from '@nexgile/agent-ontology/entry'
import type { DraftProgress } from '@nexgile/agent-ontology/from-sql'
import { startVendors, type MadeUpVendors } from '@nexgile/agent-runtime/testing'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { main } from '../main.ts'

const COMPANY = join(import.meta.dir, '../../../../packages/agent-runtime/src/sql-reader/__tests__/odd-company.sql')
const role = `drafts_${Bun.randomUUIDv7().slice(-10).replaceAll('-', '')}`
const password = Bun.randomUUIDv7()
let database: TestDatabase
let admin: SQL
let vendors: MadeUpVendors
let env: Record<string, string>
let folder: string
let out: string

beforeAll(async () => {
  database = await createTestDatabase({ migrate: false, report: false })
  admin = new SQL(database.url, { max: 1 })
  await admin.unsafe(await Bun.file(COMPANY).text())
  await admin.unsafe(`create role ${role} login password '${password}'; grant usage on schema sales, archive, "Lager 2" to ${role}; grant select on all tables in schema sales, archive, "Lager 2" to ${role}`)
  vendors = await startVendors()
  const url = new URL(database.url)
  url.username = role
  url.password = password
  env = { ORDERS: url.href, OWNER: database.url, MODEL_KEY: 'made-up-key-of-a-model' }
}, 60_000)
afterAll(async () => {
  await vendors.close()
  await admin.unsafe(`drop owned by ${role}; drop role ${role}`)
  await admin.close()
  await database.drop()
})
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'draft-map-'))
  out = join(folder, 'map.json')
  vendors.reset()
})

async function run(args: string[], more: Record<string, string> = {}) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(['draft-map', ...args], { out: (text) => out.push(text), err: (text) => err.push(text) }, { ...env, ...more })
  const all = [...out, ...err].join('\n')
  expect(all).not.toContain(password)
  expect(all).not.toContain('made-up-key-of-a-model')
  return { code, out, err, all }
}
const map = (): BusinessMap => JSON.parse(readFileSync(out, 'utf8')) as BusinessMap
const ALL = ['--database', 'ORDERS', '--name', 'orders', '--tables', 'sales.*', '--tables', 'Lager 2.*,archive.customers', '--out']

test('without --tables, it lists what the account sees and reads nothing else', async () => {
  const { code, out: said, err } = await run(['--database', 'ORDERS'])
  expect({ code, err }).toEqual({ code: 0, err: [] })
  expect(said).toContain(`The account "${role}" can only read.`)
  expect(said).toContain('sales.customers  7 columns, about 200 rows')
  expect(said).toContain('sales.open_orders  view, 3 columns')
  expect(said.at(-1)).toBe("13 tables. Choose some with --tables, such as --tables 'Lager 2.*', and say where to write the map with --out.")
})

describe('without a model', () => {
  test('it writes the drafts, says how they were found and what is open, and leaves nothing beside the map', async () => {
    const { code, out: said, err } = await run([...ALL, out])
    expect({ code, err }).toEqual({ code: 0, err: [] })
    expect(said).toContain('Found: 12 objects and 14 links. The database declares 1 of the links, and 13 are guesses.')
    expect(said).toContain('Objects: 12 new, 0 changed, 0 as before, 0 proposed beside what a person wrote, 0 stay removed.')
    expect(said).toContain('Left out: sales.customers_bak_2019 (a copy).')
    expect(said.at(-1)).toBe(`Written: ${out}`)
    expect(map().entries).toHaveLength(26)
    expect(map().entries.every((entry) => entry.state === 'draft' && (entry.content.source as { ref: string }).ref === 'orders')).toBe(true)
    expect(existsSync(`${out}.reading`)).toBe(false)
    if (process.platform !== 'win32') expect(statSync(out).mode & 0o777).toBe(0o600)
  })

  test('the same command again changes nothing, and a word of a person stays', async () => {
    await run([...ALL, out])
    const first = readFileSync(out, 'utf8')
    expect((await run([...ALL, out])).out).toContain('Objects: 0 new, 0 changed, 12 as before, 0 proposed beside what a person wrote, 0 stay removed.')
    expect(readFileSync(out, 'utf8')).toBe(first)
    const mine = map()
    const order = mine.entries.find((entry) => entry.content.table === 'sales.order')!
    order.content.title = 'Sales order'
    order.writtenBy = { kind: 'person', id: 'person:tom', roles: [] }
    writeFileSync(out, JSON.stringify(mine))
    await admin.unsafe('alter table sales."order" add column shipped_on date')
    try {
      expect((await run([...ALL, out])).out).toContain('Objects: 0 new, 0 changed, 11 as before, 1 proposed beside what a person wrote, 0 stay removed.')
      expect(map().entries.find((entry) => entry.content.table === 'sales.order')).toMatchObject({ content: { title: 'Sales order' }, proposals: [{ content: { fields: { shipped_on: { type: 'string', format: 'date' } } } }] })
    } finally {
      await admin.unsafe('alter table sales."order" drop column shipped_on')
    }
  })

  test('no value of a row stands in what it writes or says; with --example-values, only choices are read and kept beside until it is done', async () => {
    const { all } = await run([...ALL, out])
    expect(all + readFileSync(out, 'utf8')).not.toMatch(/C-1\d{3}|@acme\.test|Company \d|Person \d|Artikel \d/)
    const seen = await run([...ALL, join(folder, 'other.json'), '--example-values'])
    expect(seen.code).toBe(0)
    expect(seen.out).toContain('Reading example values: 0 of 35')
  })

  test('it says when the account may do too much, and goes on', async () => {
    const { code, err } = await run(['--database', 'OWNER', '--tables', 'sales.persons', '--out', out])
    expect(code).toBe(0)
    expect(err).toEqual([expect.stringContaining('has more rights than this needs'), '- The account is a superuser: it may read, change and delete everything, also in other databases of this server.'])
  })
})

test('--ask names the connection: each column says what may be done with it, no role sees a row yet, and an object of before keeps the words of a person', async () => {
  await run([...ALL, out])
  expect(map().entries.some(({ content }) => 'questions' in content)).toBe(false)
  const { code, out: said, err } = await run([...ALL, out, '--ask', 'warehouse'])
  expect({ code, err }).toEqual({ code: 0, err: [] })
  expect(said).toContain('Objects: 0 new, 12 changed, 0 as before, 0 proposed beside what a person wrote, 0 stay removed.')
  expect(said).toContain('Numbers: 0 new, 0 changed, 0 as before, 0 proposed beside what a person wrote, 0 stay removed.')
  const customers = map().entries.find(({ content }) => content.table === 'sales.customers')!.content as unknown as { questions: unknown; fields: Record<string, { agents_may?: unknown }> }
  expect(customers.questions).toEqual({ connection: 'warehouse', rows: [] })
  expect(Object.values(customers.fields).every(({ agents_may: may }) => may !== undefined)).toBe(true)
  expect((await run([...ALL, out, '--ask', 'warehouse'])).out).toContain('Objects: 0 new, 0 changed, 12 as before, 0 proposed beside what a person wrote, 0 stay removed.')
})

describe('after a break', () => {
  test('the same command goes on from what was read, and another setting begins anew', async () => {
    await admin.unsafe(`create view sales.breaks as select n as order_no, pg_sleep(0.02)::text as nap from generate_series(1, 400) n; grant select on sales.breaks to ${role}`)
    try {
      const running = run([...ALL, out])
      let ended = 0
      for (let wait = 0; wait < 200 && ended === 0; wait++) {
        await Bun.sleep(20)
        ended = Number((await admin.unsafe(`select count(pg_terminate_backend(pid))::int as n from pg_stat_activity where usename = '${role}' and query like '%breaks%' and query like '%part%' and state = 'active'`))[0].n)
      }
      const { code, err } = await running
      expect(ended).toBeGreaterThan(0)
      expect({ code, err }).toEqual({ code: 1, err: [`What was read so far is in ${out}.reading. The same command goes on from there.`, 'The database does not answer any more.'] })
      expect(existsSync(out)).toBe(false)
      if (process.platform !== 'win32') expect(statSync(`${out}.reading`).mode & 0o777).toBe(0o600)
      const { progress } = JSON.parse(readFileSync(`${out}.reading`, 'utf8')) as { progress: DraftProgress }
      expect(progress.tables.length).toBe(14)
    } finally {
      await admin.unsafe('drop view sales.breaks')
    }
    writeFileSync(`${folder}/kept`, readFileSync(`${out}.reading`))
    const again = await run([...ALL, out])
    expect(again.code).toBe(0)
    expect(again.out).toContainEqual(expect.stringMatching(/^Going on from what was read at /))
    expect(map().entries.length).toBeGreaterThan(20)
    writeFileSync(`${out}.reading`, readFileSync(`${folder}/kept`))
    expect((await run([...ALL, out, '--example-values'])).out).not.toContainEqual(expect.stringMatching(/^Going on/))
    // One that was cut in the middle, and one of yesterday
    for (const text of ['{"at":', JSON.stringify({ ...(JSON.parse(readFileSync(`${folder}/kept`, 'utf8')) as object), at: '2026-01-01T00:00:00Z' })]) {
      writeFileSync(`${out}.reading`, text)
      const fresh = await run([...ALL, out])
      expect([fresh.code, fresh.out.some((line) => line.startsWith('Going on'))]).toEqual([0, false])
    }
  }, 30_000)
})

describe('with a model', () => {
  const settings = (more = '', prices = 'prices: { input: "3.00", output: "15.00" }') => {
    const path = join(folder, 'models.yaml')
    writeFileSync(path, `models:\n  connections:\n    own:\n      kind: openai-compatible\n      address: ${vendors.address}/v1\n      key: { env: MODEL_KEY }\n${more}  areas:\n    sales:\n      main: { connection: own, model: made-up-1, ${prices} }\n`)
    return ['--models', path, '--area', 'sales']
  }

  test('it says what the model would cost and sends nothing before --yes', async () => {
    const { code, out: said, err } = await run([...ALL, out, ...settings()])
    expect({ code, err }).toEqual({ code: 0, err: [] })
    expect(said).toContainEqual(expect.stringMatching(/^The model "made-up-1" would get 1 question: about [\d,]+ tokens in and [\d,]+ out, about 0\.\d\d USD\.$/))
    expect(said.at(-1)).toBe('Nothing was sent. Add --yes to start.')
    expect(vendors.seen).toEqual([])
    expect(existsSync(out)).toBe(false)
    expect((await run([...ALL, out, ...settings('', 'thinking: "off"')])).out).toContainEqual(expect.stringContaining('Nobody set a price for it.'))
  })

  test('with --yes, its titles are in the drafts with its name, and what it invented is counted and nowhere else', async () => {
    vendors.plan({ kind: 'text', text: [JSON.stringify({ tables: [{ table: 'sales.order', title: 'Sales order', meaning: 'What a customer wants.', columns: [{ column: 'discount', title: 'x' }], currencies: [] }, { table: 'sales.invoices', title: 'Invoice', meaning: '', columns: [], currencies: [] }], links: [] })] })
    const { code, out: said, all } = await run([...ALL, out, ...settings(), '--yes'])
    expect(code).toBe(0)
    expect(vendors.seen).toHaveLength(1)
    expect(JSON.stringify(vendors.seen[0]!.body)).not.toMatch(/C-1\d{3}|@acme\.test|Person \d/)
    expect(said).toContainEqual(expect.stringContaining('Thrown away: 2 names that do not exist'))
    const order = map().entries.find((entry) => entry.content.table === 'sales.order')!
    expect(order.content).toMatchObject({ title: 'Sales order', description: 'What a customer wants.', source: { found_by: { method: 'model', prompt: 'from-sql/2' } } })
    expect(readFileSync(out, 'utf8') + all).not.toMatch(/sales\.invoices|discount/)
  })

  test('with --ask it proposes numbers too, and says how many of them nobody could work out', async () => {
    const columns = [{ column: 'id', title: 'Order number' }]
    vendors.plan({ kind: 'text', text: [JSON.stringify({
      tables: [{ table: 'sales.order', title: 'Orders', meaning: 'What a customer wants.', also: ['purchase'], columns, currencies: [] }],
      numbers: [{ table: 'sales.order', title: 'Orders', formula: 'count()', meaning: 'How many orders there are.', also: [] }, { table: 'sales.order', title: 'Made up', formula: 'sum(nothing_such)', meaning: 'x', also: [] }],
      links: [],
    })] })
    const { code, out: said } = await run([...ALL, out, ...settings(), '--ask', 'warehouse', '--yes'])
    expect(code).toBe(0)
    expect(said).toContain('Numbers: 1 new, 0 changed, 0 as before, 0 proposed beside what a person wrote, 0 stay removed.')
    const numbers = map().entries.filter(({ kind }) => kind === 'number')
    expect(numbers.map(({ content }) => [content.title, content.formula, (content.source as { found_by: { prompt: string } }).found_by.prompt])).toEqual([['Orders', 'count()', 'from-sql-questions/1']])
  })

  test('a model that refuses ends it with 1, and the next try reads nothing twice', async () => {
    vendors.plan({ kind: 'error', status: 401, message: `wrong key made-up-key-of-a-model` })
    const { code, err } = await run([...ALL, out, ...settings(), '--yes'])
    expect(code).toBe(1)
    expect(err.at(-1)).toContain('(not_allowed)')
    expect(existsSync(`${out}.reading`)).toBe(true)
    vendors.plan({ kind: 'text', text: ['{"tables":[],"links":[]}'] })
    const again = await run([...ALL, out, ...settings(), '--yes'])
    expect([again.code, again.out.some((line) => line.startsWith('Going on'))]).toEqual([0, true])
    expect(again.out).not.toContainEqual(expect.stringMatching(/^Reading the tables/))
  })
})

describe('a wrong call', () => {
  const wrong = async (args: string[], more: Record<string, string> = {}) => { const { code, out: said, err } = await run(args, more); return { code, said: said.filter((line) => !line.startsWith('The account')), err: err.join('\n') } }

  test('ends with 2 and one sentence, and changes nothing', async () => {
    expect(await wrong([])).toMatchObject({ code: 2, err: expect.stringMatching(/^Usage: draft-map/) })
    for (const args of [['--database', env.ORDERS!], ['--database', 'ORDERS', '--name', env.ORDERS!], [env.ORDERS!], ['--password', password]]) expect(await wrong(args)).toMatchObject({ code: 2, said: [] })
    expect((await wrong(['--database', env.ORDERS!])).err).toStartWith('An address stays in the history of the shell')
    expect(await wrong(['--database', 'NOT_THERE'])).toMatchObject({ code: 2, err: 'The variable NOT_THERE is empty or not set.' })
    expect(await wrong(['--database', 'X'], { X: 'my secret address' })).toMatchObject({ code: 2, err: 'X holds no address, such as postgres://name:password@host/database, and in the same way sqlserver://, oracle:// (with the service in place of the database), mysql://, mariadb:// or mongodb://.' })
    expect(await wrong(['--database', 'ORDERS', '--tables', 'sales.*', '--out', out, '--ask', 'My warehouse'])).toMatchObject({ code: 2, err: expect.stringContaining('--ask: ') })
    expect((await wrong(['--database', 'X'], { X: 'redis://a:b@127.0.0.1/0' })).err).toStartWith('X is the address of something else.')
    expect((await wrong(['--database', 'X'], { X: 'sqlserver://a:b@127.0.0.1/x?trust=yes' })).err).toStartWith('X: Nobody knows "trust" in the address of the database.')
    expect((await wrong(['--database', 'ORDERS', '--tables', '*'])).err).toBe('Say where to write the map: --out <file>')
    expect((await wrong(['--database', 'ORDERS', '--tables', 'sale.*', '--out', out])).err).toBe('No table fits "sale.*". Without --tables, this command lists them all.')
    expect((await wrong([...ALL, out, '--models', 'x'])).err).toStartWith('--models and --area belong together')
    expect((await wrong([...ALL, out, '--models', join(folder, 'none.yaml'), '--area', 'sales'])).err).toEndWith('cannot be read (ENOENT).')
    expect(existsSync(out)).toBe(false)
  })

  test('a file that is no map is not overwritten, and neither is one in a folder that nobody may write to', async () => {
    for (const text of ['', '{}', '[1]', '{"entries":[{"kind":"thing"}],"removed":[]}', 'my notes']) {
      writeFileSync(out, text)
      expect(await wrong([...ALL, out])).toMatchObject({ code: 2, err: `${out} is there and is no business map. It was not changed. Name another file with --out.` })
      expect(readFileSync(out, 'utf8')).toBe(text)
    }
    expect((await wrong([...ALL, join(folder, 'none', 'map.json')])).err).toEndWith('cannot be written (ENOENT).')
  })

  test('a server that nobody answers at', async () => {
    const url = new URL(env.ORDERS!)
    url.port = '1'
    expect(await wrong(['--database', 'X'], { X: url.href })).toEqual({ code: 1, said: [], err: 'The database does not answer any more.' })
    const other = new URL(env.ORDERS!)
    other.username = 'nobody_of_this_server'
    // A server that asks for a password doesn't say that it has no such login, so that nobody can guess names
    const refused = await wrong(['--database', 'X'], { X: other.href })
    expect(refused).toMatchObject({ code: 1, said: [] })
    expect(['role "nobody_of_this_server" does not exist', 'password authentication failed for user "nobody_of_this_server"']).toContain(refused.err)
  })
})
