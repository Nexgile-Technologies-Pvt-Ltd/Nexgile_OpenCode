/** Lumina Lamps (PRV-1, #2476): the same rows on every machine, every planted thing as often as it is written down, and nothing of it in a product. */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { leftOutBy, readImageList, ROOT } from '../../../image-rules.ts'
import { installInPostgres, markOf, SYSTEMS, tablesOf } from '../install.ts'
import { englishByGerman, erpTables } from '../erp.ts'
import { FRONT } from '../names.ts'
import { FIXED_NUMBER } from '../numbers.ts'
import { answersOf, readQuestions, readTraps, readUnanswerable } from '../questions.ts'
import { textOf } from '../tables.ts'
import { type Company, HOSTILE_NAMES, makeCompany, ONLY_IN, PLANTED, SIZES } from '../truth.ts'

const company = makeCompany()
/** Every value of every system, as the databases get it. */
const fingerprint = (one: Company): Record<string, string> => Object.fromEntries(SYSTEMS.map((system) => {
  const hash = createHash('sha256')
  for (const table of tablesOf(system, one)) { hash.update(table.name); for (const text of textOf(table, 'postgresql')) hash.update(text) }
  return [system, hash.digest('hex').slice(0, 16)]
}))

test('each German name of the ERP has its English one, so that a list is the same in both languages', () => {
  const names = englishByGerman(company)
  const both = (table: string, code: string, name: string): void => {
    const rows = erpTables(company).find((one) => one.name === table)!
    const [at, by, language] = [name, code, 'SPRAS'].map((column) => rows.columns.findIndex((one) => one.name === column)) as [number, number, number]
    const all: Array<Array<unknown>> = []
    rows.rows((...row: unknown[]) => { all.push(row) }, 0, rows.pieces ?? 0)
    const english = new Map(all.filter((row) => row[language] === 'E').map((row) => [row[by], row[at]]))
    expect(english.size).toBeGreaterThan(5)
    for (const row of all.filter((one) => one[language] === 'D')) expect([row[at], names.get(String(row[at]))]).toEqual([row[at], String(english.get(row[by]))])
  }
  both('MAKT', 'MATNR', 'MAKTX')
  both('T023T', 'MATKL', 'WGBEZ')
  expect(['Nord', 'Süd', 'Ost', 'West'].map((name) => names.get(name))).toEqual(['North', 'South', 'East', 'West'])
})
describe('the rows', () => {
  test('are the same on every machine, and others with another number', () => {
    const found = fingerprint(company)
    expect(fingerprint(makeCompany())).toEqual(found)
    // who changes the made-up company on purpose writes the new values here, and a new SHAPE in install.ts, so that every machine makes its databases again
    expect(found).toMatchInlineSnapshot(`
      {
        "crm": "b5e9c8f2acc1e279",
        "erp": "ec67c17379a4107d",
        "salesforce": "17b1af17c45920fb",
        "support": "6693c635f6ff8361",
        "warehouse": "662dbfe02faa8cea",
      }
    `)
    const other = fingerprint(makeCompany({ seed: 7 }))
    for (const system of SYSTEMS) expect(other[system]).not.toBe(found[system]!)
  }, 30_000)

  test('hold what was planted, as often as it is written down, also with other numbers', () => {
    for (const one of [company, makeCompany({ seed: 7 }), makeCompany({ seed: 0 })]) {
      const count = <T>(all: readonly T[], is: (one: T) => boolean): number => all.reduce((sum, each) => sum + (is(each) ? 1 : 0), 0)
      const { customers, clients, contracts } = one
      const is: Partial<Record<keyof typeof PLANTED, number>> = {
        customersInBoth: count(customers, ({ known }) => known === 'both'), customersOnlyInCrm: count(customers, ({ known }) => known === 'crm'), customersOnlyInErp: count(customers, ({ known }) => known === 'erp'),
        tests: count(customers, ({ isTest }) => isTest), doublesInCrm: one.doubles.length, oldNumbersInErp: count(customers, ({ erpOldNo }) => erpOldNo !== null),
        namesDiffer: count(customers, ({ erpSaysName }) => erpSaysName !== null), countriesDiffer: count(customers, ({ crmSaysCountry }) => crmSaysCountry !== null && crmSaysCountry !== 'nothing'), countriesMissing: count(customers, ({ crmSaysCountry }) => crmSaysCountry === 'nothing'),
        inChargeDiffers: count(customers, ({ erpInCharge }) => erpInCharge !== null), products: one.products.length,
        clients: clients.length, clientsWithoutNumber: count(clients, ({ number }) => number === 'missing'), ofThemSure: count(clients, ({ match }) => match === 'sure'), ofThemDoubtful: count(clients, ({ match }) => match === 'doubtful'), ofThemStrangers: count(clients, ({ match }) => match === 'stranger'),
        clientsWithUnknownNumber: count(clients, ({ number }) => number === 'unknown'), clientsWithWrongNumber: count(clients, ({ number }) => number === 'wrong'),
        secondClients: clients.length - PLANTED.ofThemStrangers - new Set(clients.flatMap(({ customer }) => (customer === null ? [] : [customer]))).size,
        contracts: contracts.length, contractsWithUnknownAccount: count(contracts, ({ customer }) => customer === null),
        salesforceAccounts: one.salesforce.length, salesforceWithoutNumber: count(one.salesforce, ({ hasNumber }) => !hasNumber), opportunities: one.opportunities.length,
      }
      expect({ seed: one.seed, ...is }).toEqual({ seed: one.seed, ...PLANTED })
      expect(one.orders.length).toBe(SIZES.small.orders)
      for (const name of HOSTILE_NAMES) expect(customers.filter((customer) => customer.name.word === name && customer.known === 'both' && !customer.isTest)).toHaveLength(1)
    }
  })

  test('have no value that breaks the text in which they are written', () => {
    for (const system of SYSTEMS) for (const table of tablesOf(system, company)) table.rows((...values) => {
      for (const [at, value] of values.entries()) if (typeof value === 'string' && /[\t\n\r\\]|^$/.test(value)) throw new Error(`${system}.${table.name}.${table.columns[at]!.name}: ${JSON.stringify(value)}`)
      if (values.length !== table.columns.length) throw new Error(`${system}.${table.name} has ${table.columns.length} columns and got ${values.length} values`)
    }, 0, table.pieces ?? 1)
  }, 30_000)

  test('name one customer with a word that no other system has, so that a row that was kept is found', () => {
    for (const system of SYSTEMS) {
      const text = tablesOf(system, company).filter(({ pieces }) => pieces === undefined).flatMap((table) => [...textOf(table, 'postgresql')]).join('')
      for (const [owner, word] of Object.entries(ONLY_IN)) expect({ system, word, there: text.includes(word) }).toEqual({ system, word, there: owner === system })
    }
  })

  test('use no real company, address or number where somebody could call or write', () => {
    expect(new Set(company.customers.map(({ name }) => name.full)).size).toBe(company.customers.length)
    expect(new Set(FRONT).size).toBe(50)
    for (const { name, phone } of company.customers) expect({ name: name.full, phone }).toEqual({ name: name.full, phone: expect.stringMatching(/^\+(49 (40 66969|89 99998|30 23125|221 4710|69 90009)|33 (3 53 01|4 65 71|2 61 91|1 99 00)|31 \d\d 0|48 \d\d 0|44 (113|117) 496|1 \d{3} 555 01)/) })
    for (const system of SYSTEMS) for (const table of tablesOf(system, company)) {
      const mails = table.columns.flatMap(({ name }, at) => (/mail/i.test(name) ? [at] : []))
      if (mails.length > 0) table.rows((...values) => { for (const at of mails) if (values[at] !== null) expect(values[at]).toMatch(/^[a-z0-9.-]+@([a-z0-9-]+\.)+test$/) }, 0, 1)
    }
  })
})

describe('the questions', () => {
  const [questions, unanswerable, traps] = [readQuestions(), readUnanswerable(), readTraps()]
  test('are 120: 70 over two sources, 20 over three, 10 over one, and 20 that nobody can answer', () => {
    const over = (many: number): number => questions.filter(({ sources }) => sources.length === many).length
    expect([over(2), over(3), over(1), questions.length, unanswerable.length]).toEqual([70, 20, 10, 100, 20])
    expect(questions.filter(({ de }) => de !== undefined).length).toBeGreaterThanOrEqual(10)
  })
  test('step into every trap, and into none that nobody has written down', () => {
    const used = new Set([...questions.flatMap(({ wrong }) => Object.keys(wrong)), ...unanswerable.map(({ trap }) => trap)])
    expect([...used].sort()).toEqual(traps.map(({ name }) => name).sort())
    const guide = readFileSync(join(ROOT, 'docs/agents/made-up-company.md'), 'utf8')
    for (const { name, says } of traps) expect(guide).toContain(`| \`${name}\` | ${says} |\n`)
  })
  test('have an id of their own, both sides of a trap, and an answer that says something', () => {
    expect(new Set(questions.map(({ id }) => id)).size).toBe(questions.length)
    for (const { id, question, unit, sql, sources } of questions) expect({ id, ok: Boolean(question && unit && sql && sources.length > 0) }).toEqual({ id, ok: true })
    for (const [id, answer] of answersOf(company, questions)) expect({ id, answer }).toEqual({ id, answer: { rows: expect.arrayContaining([expect.anything()]) } })
  })
  test('have no answer for somebody who may not ask one of the sources', () => {
    const [forEditor, forHelper] = [answersOf(company, questions, 'editor@acme.test'), answersOf(company, questions, 'helper@lumina.test')]
    for (const { id, sources, partly } of questions) {
      expect(forEditor.get(id)).toEqual(sources.includes('erp') ? { refused: ['erp'] } : partly ? { partly: true } : { rows: expect.any(Array) })
      if (sources.some((source) => source !== 'support')) expect(forHelper.get(id)).toHaveProperty('refused')
    }
    expect(() => answersOf(company, questions, 'nobody@acme.test')).toThrow('nobody of Lumina Lamps')
  })
  test('give no row to somebody who sees none', () => { expect(answersOf(company, questions, 'viewer@acme.test').get('turnover-november')).toEqual({ rows: [[null, 0]] }) })
})

describe('a list that somebody has written wrongly is refused in a sentence with the file and the line', () => {
  const read = (text: string): (() => unknown) => () => {
    const folder = mkdtempSync(join(tmpdir(), 'company-lists-'))
    try { writeFileSync(join(folder, 'traps.yaml'), text); return readTraps(folder) } finally { rmSync(folder, { recursive: true, force: true }) }
  }
  const good = '- name: one\n  says: Something\n  shows: null\n'
  test('a right one is read, also with the line ends of Windows', () => { expect(read(good)()).toEqual([{ name: 'one', says: 'Something', shows: null }]); expect(read(good.replaceAll('\n', '\r\n'))()).toEqual(read(good)()) })
  test.each([
    ['no list', 'name: one', 'traps.yaml, line 1: the file is a list'], ['nothing', '', 'traps.yaml, line 1: the file is a list'], ['an entry without fields', `${good}- two\n`, 'traps.yaml, line 4: an entry has fields'],
    ['a field that is missing', `${good}- name: two\n  shows: null\n`, 'traps.yaml, line 4: the field “says” is missing. It is a text'], ['one that nobody knows', `${good}- name: two\n  say: x\n`, 'traps.yaml, line 5: there is no field “say”. There are name, says, shows'],
    ['a value of another kind', '- name: one\n  says: 7\n  shows: null\n', 'traps.yaml, line 2: “says” has to be a text'], ['a name twice', good + good, 'traps.yaml, line 4: “one” stands here a second time'],
    ['broken YAML', '- name: "one\n  says: x\n', 'this is no YAML'], ['entries that point at each other', '- &a\n  name: one\n  says: x\n  shows: null\n- *a\n', 'line 5: an entry has fields'],
    ['a value that points at another one', '- name: &a one\n  says: *a\n  shows: null\n', 'does not point at another one'], ['an endless file', `# ${'x'.repeat(1_000_001)}`, 'longer than one million bytes'],
  ])('%s', (_, text, says) => { expect(read(text)).toThrow(says) })
})

describe('the databases', () => {
  const given = { database: 'lumina_crm', company }
  test('are only written on this machine', async () => {
    for (const host of ['nexgile-staging-db.fly.dev', '10.0.0.5', 'db.example.test']) await expect(installInPostgres({ ...given, adminUrl: `postgres://postgres@${host}:5432/postgres` })).rejects.toThrow(/this machine/)
  })
  test('carry a mark that names their size, number and shape', () => { expect(markOf({ size: 'full', seed: FIXED_NUMBER })).toBe('Lumina Lamps, a made-up company (infra/dev/company): full, number 20270101, shape 4') })
})

describe('no product holds it', () => {
  const FILES = [...new Bun.Glob('infra/dev/company/**/*').scanSync({ cwd: ROOT, onlyFiles: true })].map((file) => file.replaceAll('\\', '/'))
  test('no image gets a file of it', () => {
    expect(FILES.length).toBeGreaterThan(10)
    for (const { dockerfile } of readImageList()) {
      const own = join(ROOT, `${dockerfile}.dockerignore`)
      const isOut = leftOutBy(readFileSync(existsSync(own) ? own : join(ROOT, '.dockerignore'), 'utf8'))
      expect({ dockerfile, files: FILES.filter((file) => !isOut(file)) }).toEqual({ dockerfile, files: [] })
    }
  })
  test('no program of the product imports it', () => {
    const found: string[] = []
    for (const folder of ['apps', 'packages']) for (const one of new Bun.Glob('*/src/**/*.{ts,tsx,js,mjs}').scanSync({ cwd: join(ROOT, folder), onlyFiles: true })) {
      const file = one.replaceAll('\\', '/')
      if (/__tests__|\.(test|spec|integration)\.|\/testing\//.test(file)) continue
      // a list of which tests walk through the map. It says where they are, and opens none
      if (folder === 'apps' && file === 'web/src/company-map/walks.ts') continue
      if (/infra\/dev\/company\//.test(readFileSync(join(ROOT, folder, file), 'utf8'))) found.push(`${folder}/${file}`)
    }
    expect(found).toEqual([])
  })
})
