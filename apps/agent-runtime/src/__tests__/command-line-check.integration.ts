/** `nexgile-agents map check` on a real PostgreSQL, with the made-up company Stockly. On a real SQL Server: `command-line-map.container.ts`. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { SQL } from 'bun'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { entryDigest, keyOf, type MapEntry } from '@nexgile/agent-ontology/entry'
import { createTestDatabase, type TestDatabase } from '@nexgile/db/src/testing.ts'
import { installStockly, STOCKLY_WRONG, stocklyUrl } from '../../../../infra/dev/fake-business/stockly.ts'
import { main } from '../main.ts'
import { buildMapCommand, type MapCommand } from './map-command.ts'

// each call starts the program in Node.js, and a test makes up to seven of them
setDefaultTimeout(60_000)
let database: TestDatabase
let command: MapCommand
let url: string
let linesKey: string
beforeAll(async () => {
  ;[database, command] = await Promise.all([createTestDatabase({ migrate: false, report: false }), buildMapCommand()])
  await installStockly(database.url)
  url = stocklyUrl(database.url, 'reader', true)
  const { exit } = await command.call(['map', 'draft', command.folder, '--from-sql', 'STOCKLY', '--name', 'stockly', '--choose', '*'], { STOCKLY: url })
  expect(exit).toBe(0)
  // a table without a key in the database, and what somebody says who knows the company
  const [lines, text] = Object.entries(command.files()).find(([, one]) => one.includes('\ntable: public.shipment_lines\n'))!
  linesKey = lines.replace(/^ontology\/objects\/(.*)\.yaml$/, 'object/$1')
  writeFileSync(join(command.folder, lines), text.replace(/^table: .*$/m, '$&\nkey: [shipment_id, line_no]'))
})
afterAll(async () => {
  command?.remove()
  await database?.drop()
})
const check = (...args: string[]) => command.call(['map', 'check', command.folder, ...args], { STOCKLY: url })
const STOCKLY = ['--from-sql', 'STOCKLY', '--name', 'stockly']
const stateOf = (path: string) => /^state: (\w+)$/m.exec(command.files()[path]!)?.[1]

test('Stockly: what is wrong is named, what passed is tested, and the rest of each file stays as it was', async () => {
  const before = command.files()
  const { exit, out, error } = await check(...STOCKLY)
  expect(exit).toBe(1)
  expect(error).toMatch(/^(?:\d+ of \d+ entries checked\.\n)*\d+ entries checked: \d+ passed, \d+ failed, \d+ not known\.\nWhat is not known is not tested\. It stays a draft\.\n$/)
  // one sentence for each thing that was planted, in the order of STOCKLY_WRONG
  const sentences = [
    // which of the three stands first is a matter of how the database sorts capital letters
    /3 of 300 rows \(1%\) find no partner, such as .*shipment_id "sh-/, /3 of 300 rows \(1%\) find no partner, such as shipment_id "SH-\d+", line_no "\d+", sku "/, '2 of 29 rows (7%) find no partner, such as id "19", shipment_id "SH-', '"shipment_id" and "line_no" together are not different in each row: 2 of 300 rows share theirs',
    '6 of 54 rows find more than one partner', '"ean" is empty in 38 of 40 rows.', '"name" and "description" say the same in all 40 rows', 'The newest row is of 2023-11-30 ("AEDAT")',
  ]
  expect(sentences).toHaveLength(STOCKLY_WRONG.length)
  for (const sentence of sentences) expect(out).toEqual(typeof sentence === 'string' ? expect.stringContaining(sentence) : expect.stringMatching(sentence))
  expect(out).not.toMatch(/@[a-z.-]+\.test/)

  const after = command.files()
  const files = Object.keys(after).filter((path) => path.startsWith('ontology/'))
  expect(Object.keys(after)).toEqual(Object.keys(before))
  const map = JSON.parse(after['.nexgile-map.json']!) as { entries: { kind: string; state: string; content: { id: string }; checks: { results: { outcome: string }[] } }[] }
  for (const { kind, content, state, checks } of map.entries) {
    const path = `ontology/${kind}s/${content.id}.yaml`
    expect([path, stateOf(path)]).toEqual([path, checks.results.every(({ outcome }) => outcome === 'passed') ? 'tested' : 'draft'])
    expect(state).toBe(stateOf(path)!)
  }
  for (const path of files) expect(after[path]!.replace(/^state: tested$/m, 'state: draft')).toBe(before[path]!)
  expect(files.filter((path) => stateOf(path) === 'tested').length).toBeGreaterThan(20)

  // the same again: the results have another time, and no file of an entry changes
  await check(...STOCKLY)
  for (const path of files) expect(command.files()[path]).toBe(after[path]!)
  // a new draft of the same database takes nothing back
  await command.call(['map', 'draft', command.folder, '--from-sql', 'STOCKLY', '--name', 'stockly', '--choose', '*'], { STOCKLY: url })
  for (const path of files) expect(command.files()[path]).toBe(after[path]!)
  // and it still knows which ones no person has touched
  const mine = (JSON.parse(command.files()['.nexgile-map.json']!) as { entries: { kind: string; content: { id: string }; writtenBy: { kind: string } }[] }).entries.filter(({ writtenBy }) => writtenBy.kind === 'person')
  expect(mine.map(({ kind, content }) => `${kind}/${content.id}`)).toEqual([linesKey])
})

test('a change by hand makes a draft again, and what was changed while the check ran gets no result', async () => {
  const path = 'ontology/objects/warehouse.yaml'
  expect(stateOf(path)).toBe('tested')
  const file = join(command.folder, path)
  const mine = command.files()[path]!.replace(/^title: .*$/m, 'title: Halls # Mia')
  writeFileSync(file, mine)
  const one = await check(...STOCKLY, '--entry', path, '--json')
  expect(JSON.parse(one.out)).toMatchObject({ ok: true, passed: 1, failed: 0, not_known: 0, entries: [{ entry: 'object/warehouse', title: 'Halls', outcome: 'passed', state: 'tested', object: { rows: expect.any(Number), all: true } }] })
  expect(command.files()[path]).toBe(mine.replace(/^state: \w+$/m, 'state: tested'))

  // somebody holds a table, so the command waits in the middle of its work
  const admin = new SQL(database.url, { max: 1 })
  try {
    await admin.unsafe('begin; lock table public.warehouses in access exclusive mode')
    const results = join(command.folder, '../meanwhile.json')
    const running = check(...STOCKLY, '--entry', path, '--entry', 'object/product', '--results', results)
    const waits = async () => (await admin`select count(*)::int as n from pg_locks l join pg_class c on c.oid = l.relation where c.relname = 'warehouses' and not l.granted`) as { n: number }[]
    while ((await waits())[0]!.n === 0) await Bun.sleep(20)
    writeFileSync(file, mine.replace('Halls', 'Our halls'))
    await admin.unsafe('commit')
    expect((await running).error).toContain('1 entry checked: 1 passed, 0 failed, 0 not known.\n1 entry was changed meanwhile. Check it again.\n')
    expect(command.files()[path]).toContain('title: Our halls # Mia\n')
    // and Studio does not hear of it either
    expect((JSON.parse(readFileSync(results, 'utf8')) as { entries: { id: string }[] }).entries.map(({ id }) => id)).toEqual(['product'])

    await admin.unsafe('begin; lock table public.warehouses in access exclusive mode')
    const other = check(...STOCKLY, '--entry', path)
    while ((await waits())[0]!.n === 0) await Bun.sleep(20)
    writeFileSync(file, 'id: [')
    const broken = command.files()
    await admin.unsafe('commit')
    expect(await other).toMatchObject({ exit: 1, out: '', error: expect.stringContaining('A file was changed while the map was checked, and it cannot be read now. Nothing was written.') })
    expect(command.files()).toEqual(broken)
    writeFileSync(file, mine)
  } finally {
    await admin.close()
  }

  // what a person left out of a file stays out, as long as nothing has passed
  const failing = 'ontology/objects/low-stock.yaml'
  const short = command.files()[failing]!.replace(/^state: draft\n/m, '')
  writeFileSync(join(command.folder, failing), short)
  expect((await check(...STOCKLY, '--entry', failing)).exit).toBe(1)
  expect(command.files()[failing]).toBe(short)
})

test('--without-examples writes how many rows are wrong, and not which', async () => {
  const { out } = await check(...STOCKLY, '--without-examples')
  expect(out).toMatch(/find no partner\./)
  expect(out).not.toContain('such as')
  expect(command.files()['.nexgile-map.json']).not.toMatch(/rows[^"]*such as/)
})

test('--results writes them for Studio: how many rows are wrong, and neither which nor the day of the newest one', async () => {
  const place = join(command.folder, '../results.json')
  const { exit, out } = await check(...STOCKLY, '--results', place)
  expect(exit).toBe(1)
  const text = readFileSync(place, 'utf8')
  const { entries } = JSON.parse(text) as { entries: { kind: string; id: string; digest: string; results: { name: string; outcome: string; note?: string }[] }[] }
  const map = JSON.parse(command.files()['.nexgile-map.json']!) as { entries: { kind: string; content: { id: string }; checks?: { digest: string } }[] }
  expect(entries.map(({ kind, id, digest }) => `${kind}/${id} ${digest}`).toSorted()).toEqual(map.entries.map(({ kind, content, checks }) => `${kind}/${content.id} ${checks!.digest}`).toSorted())
  expect(text).toContain('3 of 300 rows (1%) find no partner.')
  expect(text).toMatch(/The newest row is more than \d years old \(\\"AEDAT\\"\)/)
  for (const word of [/such as/, /SH-\d/i, /2023-11-30/, /@[a-z.-]+\.test/]) expect(text + out).not.toMatch(word)
})

test('what draft-map gave to Studio is what map draft writes into the folder, so the results fit there', async () => {
  const place = join(command.folder, '../map.json')
  expect(await main(['draft-map', '--database', 'STOCKLY', '--name', 'stockly', '--tables', '*', '--out', place], { out: () => {}, err: () => {} }, { STOCKLY: url })).toBe(0)
  const drafts = (JSON.parse(readFileSync(place, 'utf8')) as { entries: MapEntry[] }).entries
  const { entries } = JSON.parse(readFileSync(join(command.folder, '../results.json'), 'utf8')) as { entries: { kind: string; id: string; digest: string }[] }
  const checked = new Map(entries.map(({ kind, id, digest }) => [`${kind}/${id}`, digest]))
  const differs = await Promise.all(drafts.map(async (draft) => (checked.get(keyOf(draft)) === (await entryDigest(draft)) ? [] : [keyOf(draft)])))
  expect(drafts.length).toBeGreaterThan(50)
  // the two that the tests above have changed by hand
  expect(differs.flat().toSorted()).toEqual([linesKey, 'object/warehouse'].toSorted())
})

test('rules are tried on past cases, in the same call or alone', async () => {
  const rule = (id: string, most: string) => writeFileSync(join(command.folder, `ontology/rules/${id}.yaml`), [
    `id: ${id}`, `title: ${id}`, 'input: { type: object, properties: { amount: { type: string, format: decimal } }, required: [amount] }', 'output: { type: object, properties: { allowed: { type: boolean } }, required: [allowed] }',
    `expressions: { allowed: "\${input.amount} <= ${most}" }`, 'state: draft', 'source: { kind: document, ref: refunds.txt, quote: Up to 500 euros. }', '',
  ].join('\n'))
  mkdirSync(join(command.folder, 'ontology/rules'), { recursive: true })
  rule('small', '500')
  const cases = join(command.folder, '../cases.csv')
  writeFileSync(cases, `Case;Amount;Allowed\n${Array.from({ length: 30 }, (_, n) => `${n};${n * 40},50;${n < 13 ? 'ja' : 'nein'}`).join('\n')}\n`)
  const alone = await check('--cases', cases)
  expect(alone).toEqual({ exit: 0, out: expect.stringMatching(/small\.yaml passed small\n {4}cases: 30 past cases\. "allowed" is yes in 13 \(43%\), no in 17 \(57%\)\.\n$/), error: '1 entry checked: 1 passed, 0 failed, 0 not known.\n' })
  expect(stateOf('ontology/rules/small.yaml')).toBe('tested')

  // a database says nothing about a rule
  expect(await check(...STOCKLY, '--entry', 'object/product', '--entry', 'rule/small')).toEqual({ exit: 2, out: '', error: 'rule/small cannot be checked with this: a database is for objects, links, numbers and things, --cases is for rules, and reads and actions are checked in a Runtime.\n' })

  rule('smaller', '200')
  const both = await check('--cases', cases, ...STOCKLY)
  expect(both.exit).toBe(1)
  // rules come before links and objects: a wrong one does more harm
  expect(both.out.split('\n')[0]).toMatch(/ontology\/rules\/small\.yaml failed small$/)
  expect(both.out).toContain('other rules, failed: In 8 of 30 past cases the rule "smaller" (rule/smaller) says something else, such as row 7 ("allowed" is yes here and no there)')
  expect([stateOf('ontology/rules/small.yaml'), stateOf('ontology/rules/smaller.yaml')]).toEqual(['draft', 'draft'])
  for (const path of ['small', 'smaller']) rmSync(join(command.folder, `ontology/rules/${path}.yaml`))
})

test('what cannot be meant is wrong use, and nothing is written', async () => {
  const before = command.files()
  const says = async (...args: string[]) => { const { exit, out, error } = await check(...args); return [exit, out, error.split('\n')[0]] }
  expect(await says()).toEqual([2, '', 'Say what to check with: --from-sql <variable> for objects, links and numbers, --cases <file> for rules, or both.'])
  expect(await says('--name', 'x', '--cases', 'y')).toEqual([2, '', '--name belongs to --from-sql.'])
  expect(await says('--from-sql', 'STOCKLY', '--name', 'shop')).toEqual([2, '', 'No object and no link of this map is from "shop". Say with --name which one it is: stockly.'])
  expect(await says(...STOCKLY, '--entry', 'object/gone')).toEqual([2, '', 'There is no object/gone in the package.'])
  expect(await says('--cases', 'nowhere.csv')).toEqual([2, '', 'There is no file nowhere.csv. Give a table of past cases, as CSV or JSON.'])
  const empty = join(command.folder, '../empty.csv')
  writeFileSync(empty, 'amount\n')
  expect(await says('--cases', empty)).toEqual([1, '', expect.stringMatching(/empty\.csv: The table has a head and no rows\.$/)])
  writeFileSync(empty, 'amount\n1\n')
  expect(await says('--cases', empty)).toEqual([2, '', '--cases is for rules, and this map has none.'])
  expect(command.files()).toEqual(before)
})

test('a number with one meaning: its known answer is compared with what the database gives, by the clock that somebody names', async () => {
  const path = 'ontology/objects/purchase-order.yaml'
  const table = command.files()[path]!
  const asked = (text: string, name: string, more: string) => text.replace(new RegExp(`^  ${name}: \\{ (.*) \\}$`, 'm'), `  ${name}: { $1, ${more} }`)
  let file = asked(asked(asked(table, 'ordered_at', 'agents_may: [show, group]'), 'total', 'currency: EUR, agents_may: [show, add_up]'), 'supplier_id', 'agents_may: [show, join]')
  file = file.replace(/^ {4}enum: .*$/m, '$&\n    agents_may: [show, group]').replace(/^state: \w+$/m, 'questions: { connection: stockly, time_zone: Europe/Berlin, rows: [{ who: role:buyer, all: true }] }\n$&')
  writeFileSync(join(command.folder, path), file)
  mkdirSync(join(command.folder, 'ontology/numbers'), { recursive: true })
  const number = (known: string, formula = 'sum(total)') => writeFileSync(join(command.folder, 'ontology/numbers/bought.yaml'), [
    'id: bought', 'title: Bought', 'object: purchase-order', `formula: ${formula}`, 'where: status != "cancelled"', 'unit: EUR', 'day: ordered_at', `known: { from: 2026-07-01, to: 2026-09-30, is: "${known}" }`,
    'state: draft', 'source: { kind: person, ref: The head of purchasing }', '',
  ].join('\n'))
  const admin = new SQL(database.url, { max: 1 })
  const [{ right }] = (await admin`select sum(total)::text as right from purchase_orders where status <> 'cancelled' and (ordered_at at time zone 'Europe/Berlin')::date between '2026-07-01' and '2026-09-30'`) as unknown as [{ right: string }]
  await admin.close()
  const only = [...STOCKLY, '--entry', 'number/bought']
  const said = right.replace(/\B(?=(\d{3})+\.)/g, ',')

  number(right)
  expect(await check(...only)).toEqual({ exit: 0, out: '', error: '1 entry checked: 1 passed, 0 failed, 0 not known.\n' })
  expect(stateOf('ontology/numbers/bought.yaml')).toBe('tested')

  // somebody has changed what counts, or what is booked
  number('1.00')
  const wrong = await check(...only, '--results', join(command.folder, '../numbers.json'), '--with-examples')
  expect(wrong.exit).toBe(1)
  expect(wrong.out).toContain(`known answer, failed: The known answer is 1.00 EUR, and it comes out at ${said} EUR.`)
  await check(...only, '--results', join(command.folder, '../numbers.json'))
  const results = readFileSync(join(command.folder, '../numbers.json'), 'utf8')
  expect(results).toContain('"known answer"')
  expect(results).not.toContain(said)

  // a column that no question may touch: what it adds up to is not said either
  writeFileSync(join(command.folder, path), file.replace('    agents_may: [show, group]\n', '    agents_may: never\n'))
  expect((await check(...only)).out).toContain('it comes out differently, by more than 10%.')
  writeFileSync(join(command.folder, path), file)

  // a column that is not there is said before anybody asks the database
  number(right, 'sum(totl)')
  expect((await check(...only)).out).toContain('This table has no column "totl". Did you mean "total"?')
  expect(await check(...only, '--time-zone', 'Europe/Nowhere')).toMatchObject({ exit: 2, out: '' })
  expect(await check('--time-zone', 'Europe/Berlin', '--cases', 'x.csv')).toMatchObject({ exit: 2, error: expect.stringContaining('--time-zone belongs to --from-sql.') })

  rmSync(join(command.folder, 'ontology/numbers'), { recursive: true })
  writeFileSync(join(command.folder, path), table)
})

test('a customer that lies in three databases: no rule, a wrong one, the right one', async () => {
  const places = { crm: 'accounts', erp: 'kna1', support: 'clients' }
  const databases = Object.fromEntries(await Promise.all(Object.keys(places).map(async (name) => [name, await createTestDatabase({ migrate: false, report: false })] as const)))
  const map = await buildMapCommand()
  try {
    const fill = async (name: string, statement: string) => { const sql = new SQL(databases[name]!.url, { max: 1 }); await sql.unsafe(statement).simple(); await sql.close() }
    await Promise.all([
      fill('crm', "create table accounts (account_no text primary key, country text); insert into accounts select 'C-' || lpad(n::text, 6, '0'), 'AT' from generate_series(4700, 4799) n"),
      fill('erp', "create table kna1 (kunnr text primary key, land1 text); insert into kna1 select lpad(n::text, 10, '0'), 'AT' from generate_series(4710, 4809) n"),
      fill('support', "create table clients (ref text primary key, happy int); insert into clients select (array['c', 'C ', '#'])[n % 3 + 1] || n, 3 from generate_series(4750, 4790) n; insert into clients values ('47 50', 1), ('unknown', 2)"),
    ])
    const env = { CRM: databases.crm!.url, ERP: databases.erp!.url, SUPPORT: databases.support!.url }
    for (const [name, table] of Object.entries(places)) expect((await map.call(['map', 'draft', map.folder, '--from-sql', name.toUpperCase(), '--name', name, '--choose', `public.${table}`], env)).exit).toBe(0)
    const objects = Object.fromEntries(Object.entries(map.files()).flatMap(([path, text]) => { const table = /^table: public\.(\w+)$/m.exec(text)?.[1]; return table ? [[table, /objects\/(.*)\.yaml/.exec(path)![1]!]] : [] }))
    mkdirSync(join(map.folder, 'ontology/things'), { recursive: true })
    const write = (crm: string, erp: string, support: string) => writeFileSync(join(map.folder, 'ontology/things/customer.yaml'), `id: customer
title: Customer
description: A company that buys from us.
in:
  crm: { object: ${objects.accounts}, key: account_no${crm} }
  erp: { object: ${objects.kna1}, key: kunnr${erp} }
  support: { object: ${objects.clients}, key: ref${support} }
leading: crm
state: draft
source: { kind: person, ref: person:mia@acme.test }
owner: role:sales-head
valid: { from: 2027-01-01, until: null }
`)
    const all = ['--from-sql', 'crm=CRM', '--from-sql', 'erp=ERP', '--from-sql', 'support=SUPPORT']
    const look = (...args: string[]) => map.call(['map', 'check', map.folder, '--entry', 'thing/customer', ...args], env)
    const state = () => /^state: (\w+)$/m.exec(map.files()['ontology/things/customer.yaml']!)?.[1]

    write('', '', '')
    const none = await look(...all)
    expect([none.exit, state()]).toEqual([1, 'draft'])
    expect(none.out).toContain('100 of 100 keys (100%) of "erp" are not in "crm", such as "0000004710"')
    expect(none.out).toContain('Not one key is the same, so the rule or the key is the wrong one.')

    write(', strip: "C-", zeros: none', ', zeros: none', ', only: digits, after: "#"')
    const right = await look(...all)
    expect([right.exit, state()]).toEqual([0, 'tested'])
    expect(right.out).toContain('10 of 100 keys (10%) of "erp" are not in "crm", such as "4800"')
    expect(right.out).toContain('"47 50" and "C 4750" both become "4750"')
    expect(right.out).toContain('the rule leaves nothing of 1 of 43 keys, such as "unknown"')

    // the file of the results is for others: how many, and no key
    const quiet = await look(...all, '--results', 'results.json')
    expect(quiet.exit).toBe(0)
    const results = readFileSync(join(map.folder, '..', 'results.json'), 'utf8')
    expect(results).toContain('10 of 100 keys')
    expect(results).not.toMatch(/48\d\d|4750|unknown/)

    // one of the three databases is not there today: nobody knows, and it is a draft again
    const part = await look(...all.slice(0, 4))
    expect([part.exit, state()]).toEqual([0, 'draft'])
    expect(part.out).toContain('"support": Nobody said where its database is.')
    // or it does not answer: the others are looked at all the same, and the command says why nobody looked at this one
    const away = await map.call(['map', 'check', map.folder, ...all, '--entry', 'thing/customer'], { ...env, SUPPORT: 'postgres://nobody@127.0.0.1:1/none' })
    expect([away.exit, state()]).toEqual([0, 'draft'])
    expect(away.out).toContain('10 of 100 keys (10%) of "erp" are not in "crm"')
    expect(away.error).toMatch(/support: Cannot reach the database: .+ \(ECONNREFUSED\)\./)
  } finally {
    map.remove()
    await Promise.all(Object.values(databases).map((one) => one!.drop()))
  }
})
