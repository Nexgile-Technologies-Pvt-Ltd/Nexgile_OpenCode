/** The command `check-map` with the refund example and the finance system of the development stack. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness, type World } from '../../../../infra/dev/fake-business.ts'
import { main } from '../main.ts'

const KEY = DEV_LEDGERLY.apiKeys.clerk
const root = mkdtempSync(join(tmpdir(), 'check map '))
const folder = join(root, 'refund')
let business: FakeBusiness
let world: World

beforeAll(async () => { business = await startFakeBusiness({ port: 0 }) })
afterAll(async () => { await business.stop(); rmSync(root, { recursive: true, force: true }) })
beforeEach(() => {
  world = business.openWorld()
  rmSync(folder, { recursive: true, force: true })
  cpSync(join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund'), folder, { recursive: true })
  // as if a program had just proposed it
  for (const path of entries()) edit(path, /^state: approved$/m, 'state: draft')
  file('ledgerly.yaml', `kind: http\nsettings: { url: "${world.urls.ledgerly}", sign_in: { header: X-Api-Key } }\nsecret: { env: KEY }\n`)
  file('inputs.yaml', 'read/list-invoices: [{ customerId: cus-1001 }, { customerId: cus-1002 }]\nread/list-refunds: { invoiceId: inv-1001 }\naction/book-refund: { invoiceId: inv-1001, amount: "12.50", reason: broken }\n')
  file('past.csv', `customerId,paidBy,amount,total,refunded,currency,status,allowed\n${'c1,c1,20.00,20.00,0.00,EUR,paid,yes\nc1,c2,20.00,20.00,0.00,EUR,paid,no\n'.repeat(6)}`)
})
const entries = () => readdirSync(join(folder, 'ontology'), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.yaml')).map((name) => join('refund/ontology', name)).sort()
const file = (name: string, text: string) => { writeFileSync(join(root, name), text); return join(root, name) }
const read = (name: string) => readFileSync(join(root, name), 'utf8')
const edit = (name: string, from: string | RegExp, to: string) => { const next = read(name).replace(from, to); expect(next).not.toBe(read(name)); file(name, next) }
const stateOf = (path: string) => /^state: (\w+)$/m.exec(read(`refund/ontology/${path}.yaml`))?.[1]

async function check(...args: string[]) {
  const [out, err]: [string[], string[]] = [[], []]
  const code = await main(['check-map', folder, ...args], { out: (text) => out.push(text), err: (text) => err.push(text) }, { KEY })
  // on Windows a file is named with "/" in some places and with "\" in others
  const short = (lines: string[]) => lines.join('\n').replaceAll(`${root}${sep}`, '').replaceAll(`${root.replaceAll(sep, '/')}/`, '')
  const result = { code, out: short(out), err: short(err) }
  expect(JSON.stringify(result)).not.toContain(KEY)
  return result
}
const LEDGERLY = ['--connection', `ledgerly=${join(root, 'ledgerly.yaml')}`]
const INPUTS = ['--inputs', join(root, 'inputs.yaml')]
const CASES = ['--cases', join(root, 'past.csv')]

test('the example is right about the system: it is tested, but for the action, which nobody calls here', async () => {
  const before = world.state()
  const { code, out, err } = await check(...LEDGERLY, ...INPUTS, ...CASES)
  expect({ code, err }).toEqual({ code: 0, err: '6 entries checked: 4 passed, 0 failed, 2 not known.\nWhat is not known is not tested. It stays a draft.' })
  // nobody has given money back for this invoice, so its list is empty
  expect(out).toContain('refund/ontology/reads/list-refunds.yaml not known List the refunds of an invoice\n    answer, not known: The answer was empty')
  expect(out).toContain('refund/ontology/reads/get-invoice.yaml passed Read an invoice\n    answer: Called ')
  expect(out).toContain('refund/ontology/actions/book-refund.yaml not known Book a refund\n    call, not known: It changes something, and only the gateway of a Runtime does that.')
  expect(['objects/invoice', 'reads/get-invoice', 'reads/list-invoices', 'reads/list-refunds', 'actions/book-refund', 'rules/refund-allowed'].map(stateOf)).toEqual(['tested', 'tested', 'tested', 'draft', 'draft', 'tested'])
  expect(world.state().ledgerly).toEqual(before.ledgerly)
  expect(world.calls.every(({ method }) => method === 'GET')).toBe(true)
  // what the machine saw is written down, and nothing that a customer would not want to read there
  const state = read('refund/.nexgile-map.json')
  expect(state).toContain('"outcome": "passed"')
  for (const word of ['cus-1001', 'inv-1001', '480.00']) expect(state).not.toContain(word)
})

test('a map that is wrong about the system: the file stays a draft and the command ends with 1', async () => {
  edit('refund/ontology/reads/get-invoice.yaml', 'path: "/invoices/{invoiceId}"', 'path: "/bills/{invoiceId}"')
  const { code, out, err } = await check(...LEDGERLY, ...INPUTS, '--entry', 'read/get-invoice')
  expect({ code, out, err }).toEqual({ code: 1, out: 'refund/ontology/reads/get-invoice.yaml failed Read an invoice\n    answer, failed: Input 1: The system refuses the call (not_found). "try-read" shows its words.', err: '1 entry checked: 0 passed, 1 failed, 0 not known.' })
  expect(stateOf('reads/get-invoice')).toBe('draft')
})

test('--results writes what the reads and the action say too, for a project of Studio, and no value of a record', async () => {
  edit('refund/ontology/reads/get-invoice.yaml', 'path: "/invoices/{invoiceId}"', 'path: "/bills/{invoiceId}"')
  const { code } = await check(...LEDGERLY, ...INPUTS, ...CASES, '--results', join(root, 'results.json'))
  expect(code).toBe(1)
  const { format, entries } = JSON.parse(read('results.json')) as { format: string; entries: { kind: string; id: string; results: { name: string; outcome: string }[] }[] }
  expect(format).toBe('nexgile.map-checks/1')
  expect(Object.fromEntries(entries.map(({ kind, id, results }) => [`${kind}/${id}`, results.map(({ name, outcome }) => `${name} ${outcome}`).at(kind === 'object' ? 0 : -1)]))).toMatchObject({
    'read/get-invoice': 'answer failed', 'read/list-invoices': 'answer passed', 'action/book-refund': 'call not_run', 'rule/refund-allowed': 'other rules passed', 'object/invoice': expect.any(String),
  })
  for (const word of ['cus-1001', 'inv-1001', '480.00', '20.00', KEY, world.urls.ledgerly]) expect(read('results.json')).not.toContain(word)
})

test('the report about the process is a page for a person, and nothing else is printed', async () => {
  const { code, out } = await check(...LEDGERLY, ...INPUTS, ...CASES, '--report', 'refund')
  expect(code).toBe(0)
  expect(out).toStartWith('Refund a customer: ready with limits\n\nThe data\n\nInvoice: ready\n  Owner: finance-head\n  Records looked at: ')
  expect(out).toEndWith('each entry of the business map still needs the yes of its owner.')
  expect(out).not.toMatch(/ontology\/|\.yaml|\brows?\b/)
  for (const title of ['Read an invoice', 'When a refund is allowed']) expect(out).toContain(`\n${title}: ready\n`)
  expect(out).toContain('\nBook a refund: ready with limits\n  - Nobody has tried it on a test system. It changes something')

  edit('refund/ontology/reads/get-invoice.yaml', 'path: "/invoices/{invoiceId}"', 'path: "/bills/{invoiceId}"')
  const broken = await check(...LEDGERLY, ...INPUTS, '--report', 'refund', '--json')
  expect(broken.code).toBe(1)
  const { reports: [report] } = JSON.parse(broken.out) as { reports: { ready: string; tools: { entry: string; ready: string }[] }[] }
  expect(report!.ready).toBe('not ready')
  expect(report!.tools.find(({ entry }) => entry === 'read/get-invoice')!.ready).toBe('not ready')
  // two pages, one below the other
  const both = await check(...CASES, '--report', 'refund', '--report', 'object/invoice')
  expect(both.out).toMatch(/^Refund a customer: not ready\n[^]*\n\nThe other objects: not ready\n/)
})

test('a system that is not there is no mistake of the map', async () => {
  edit('ledgerly.yaml', world.urls.ledgerly, 'http://127.0.0.1:9/ledgerly')
  const { code, out, err } = await check(...LEDGERLY, ...INPUTS)
  expect(code).toBe(0)
  expect(out).toContain('answer, not known: No answer came (not_reachable).')
  expect(err).toStartWith('5 entries checked: 0 passed, 0 failed, 5 not known.')
})

test('wrong use ends with 2 and says what to write, before anything is called', async () => {
  let written = 0
  const wrong = (text: string) => ['--inputs', file(`wrong-${++written}.yaml`, text)]
  const cases: [string[], string][] = [
    [[], '--connection <name>=<file> for reads and actions'],
    [INPUTS, '--inputs belongs to --connection.'],
    [['--connection', join(root, 'ledgerly.yaml')], '--connection takes a name of connections.yaml and a file: --connection ledgerly=ledgerly.yaml'],
    [[...LEDGERLY, ...LEDGERLY], '--connection names "ledgerly" twice.'],
    [['--connection', `ledger=${join(root, 'ledgerly.yaml')}`], 'No read and no action of this map uses "ledger".'],
    [['--connection', 'ledgerly=gone.yaml'], 'gone.yaml cannot be read.'],
    [[...LEDGERLY, '--connection', `archive=${join(root, 'ledgerly.yaml')}`], 'connections.yaml has no "archive".'],
    [[...LEDGERLY, ...wrong('7')], '.yaml: it needs a name and an input for each entry'],
    [[...LEDGERLY, ...wrong('get-invoice: { invoiceId: a }')], '.yaml: "get-invoice" is no read and no action.'],
    [[...LEDGERLY, ...wrong('read/get-invoice: 7')], 'the input for read/get-invoice is a group of fields'],
    [[...LEDGERLY, ...wrong('read/get-invoice: []')], 'the input for read/get-invoice is a group of fields'],
    [[...LEDGERLY, ...wrong(`read/get-invoice: [${'{ invoiceId: a }, '.repeat(21)}]`)], 'read/get-invoice has 21 inputs, and 20 are possible.'],
    [[...LEDGERLY, ...wrong('action/book-refund: [{ a: 1 }, { a: 2 }]')], 'Its check is asked once, so give it one.'],
    [[...LEDGERLY, ...wrong('read/get-order: { orderId: a }')], 'has an input for read/get-order, and that is not in the package.'],
    [[...LEDGERLY, '--report', 'returns'], 'There is no workflow "returns" in the package. There are: letters-of-a-day, refund.'],
    [[...LEDGERLY, '--report', 'object/order'], 'There is no object/order in the package.'],
    [[...LEDGERLY, '--entry', 'rule/refund-allowed'], 'rule/refund-allowed cannot be checked with this'],
  ]
  for (const [args, message] of cases) expect({ message, ...(await check(...args)) }).toEqual({ message, code: 2, out: '', err: expect.stringContaining(message) })
  edit('refund/connections.yaml', 'kind: http', 'kind: mcp')
  expect((await check(...LEDGERLY)).err).toContain('is for a connection of the kind "http", and connections.yaml says that "ledgerly" is of the kind "mcp".')
  expect(world.calls).toHaveLength(0)
})

test('--help tells both programs apart, and an option that is not there is named', async () => {
  const { code, out } = await check('--help')
  expect(code).toBe(0)
  expect(out).toContain('Use: check-map [folder] [options]')
  for (const option of ['--connection <name>=<file>', '--inputs <file>', '--from-sql <variable>', '--report <workflow>']) expect(out).toContain(option)
  expect(out).not.toContain('nexgile-agents map check')
  expect((await check('--conection', 'x')).code).toBe(2)
})
