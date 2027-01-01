/** What a newer text of the company map changes in a project, worked out without a database and without a model (CMP-5). */
import { expect, test } from 'bun:test'
import { bytesOfWords, valueOfFile } from '@nexgile/agent-spec/files'
import type { SharedEntry } from '@nexgile/agent-spec/library'
import { example } from '../../ontology/__tests__/map-world.ts'
import { mapEffect, takeFromMap, type MapEffectTask } from '../reading.ts'

const [FIRST, SECOND] = ['2027-01-01T08:00:00.000Z', '2027-01-02T08:00:00.000Z']
const TURNOVER = 'ontology/numbers/turnover.yaml'
const ask = (id: string, says: string, rows: string, at = '') => [`tests/${id}.yaml`, `id: ${id}\ntitle: ${id.replaceAll('-', ' ')}\nagent: figures\n${at}person: { account: mia, roles: [role:finance-lead] }\nstart:\n  warehouse:\n${rows}input: {}\ntalk:\n  - says: ${says}\n    answer: { rows: [] }\nexpect: { state: done }\n`] as [string, string]
const ORDERS = `    order:
      - { order_no: O-1, region: DE, net_amount: "100.50", pieces: 1, state: shipped, order_day: "2026-03-02T10:00:00Z", promised_day: 2026-03-04, shipped_day: 2026-03-04 }
      - { order_no: O-2, region: DE, net_amount: 200, pieces: 2, state: open, order_day: "2026-03-03T10:00:00Z", promised_day: 2026-03-04 }
      - { order_no: O-3, region: AT, net_amount: 50, pieces: 4, state: cancelled, order_day: "2026-03-03T10:00:00Z", promised_day: 2026-03-04 }
`
const SAYS: Array<[string, string]> = [
  ask('by-country', 'What was the turnover of each country in March 2026?', ORDERS),
  ask('by-other-word', 'How high was our revenue?', ORDERS),
  ask('on-time', 'Orders on time in March?', ORDERS),
  ask('no-number', 'Is there anything to tell about last week?', ORDERS),
  ask('customers', 'Who are our key customers?', '    customer:\n      - { customer_no: C-1, name: Miller, segment: key, since: 2025-01-01, blocked: false }\n'),
]
/** The package of sales, in which everything is a copy of the map. */
const files = (edit: (path: string, text: string) => string = (_path, text) => text): Array<[string, string]> => [
  ...example('sales').map(({ path, content }): [string, string] => [path, path.startsWith('ontology/') && !path.includes('/examples/') ? edit(path, `${content}company_map: ${FIRST}\n`) : content]), ...SAYS,
]
const said = (path: string): SharedEntry => valueOfFile(path, bytesOfWords(example('sales').find((one) => one.path === path)!.content)) as SharedEntry
type Change = (entry: any) => void
const task = (path: string, change: Change, all = files()): MapEffectTask => {
  const [, kind, id] = /^ontology\/(\w+)s\/([^/]+)\.yaml$/.exec(path)! as unknown as [string, 'number', string]
  const old = said(path)
  const newest = structuredClone(old)
  change(newest)
  return { entries: [{ kind, id, newest, at: SECOND, old }], names: {}, decisions: [], add: [], files: all, today: '2027-01-03', named: 20, changes: 20 }
}
const numbers = async (path: string, change: Change, all?: Array<[string, string]>) => {
  const { tests } = await mapEffect(task(path, change, all))
  expect([tests.count, tests.otherCount, tests.unsureCount]).toEqual([5, tests.other.length, tests.unsure.length])
  return { other: tests.other.map(({ id, numbers: all }) => [id, ...all.map((one) => `${one.title} ${one.by ?? ''} ${one.before}>${one.after}`)]), unsure: tests.unsure.map(({ id }) => id) }
}

test('a formula that gives another sum names the tests that ask for the number, by every word that it has, with both sums', async () => {
  expect(await numbers(TURNOVER, (entry) => { delete entry.where })).toEqual({
    other: [['by-country', 'Turnover  300.5>350.5'], ['by-other-word', 'Turnover  300.5>350.5']],
    // it has rows of the table, and its words name no number: somebody has to run it
    unsure: ['no-number'],
  })
})

test('the same total that is parted otherwise is another result, and says by what', async () => {
  expect((await numbers(TURNOVER, (entry) => { entry.where = 'state != "open"'; entry.formula = 'sum(net_amount) + 150' })).other).toEqual([['by-country', 'Turnover Region: DE 300.5>250.5'], ['by-other-word', 'Turnover Region: DE 300.5>250.5']])
})

test('another word for it, another owner and a better description give the same result everywhere', async () => {
  expect(await numbers(TURNOVER, (entry) => { entry.also = ['sales']; entry.description = 'What customers pay.'; entry.owner = 'role:other' })).toEqual({ other: [], unsure: ['no-number'] })
  const same = await mapEffect(task(TURNOVER, (entry) => { entry.owner = 'role:other' }))
  expect([same.tests.count, same.taken[0]!.changes]).toEqual([0, []])
})

test('a changed table reaches the numbers over it, and a changed table under no number is for a person to run', async () => {
  const order = 'ontology/objects/order.yaml'
  expect((await numbers(order, (entry) => { entry.fields.region.title = 'Country' })).other).toEqual([])
  expect(await numbers('ontology/objects/customer.yaml', (entry) => { entry.fields.segment.enum = ['key', 'trade'] })).toEqual({ other: [], unsure: ['customers'] })
})

test('a formula that nobody can work out is not said to be the same', async () => {
  const { other, unsure } = await numbers(TURNOVER, (entry) => { entry.formula = 'sum(nothing)' })
  expect([other, unsure]).toEqual([[], ['by-country', 'by-other-word', 'no-number']])
  const { findings } = await mapEffect(task(TURNOVER, (entry) => { entry.formula = 'sum(nothing)' }))
  // and the check of the package says why, before anybody takes it
  expect(findings.some(({ file }) => file === TURNOVER)).toBe(true)
})

test('a mistake in another file hides no test, and a test that nobody can read is no test', async () => {
  const without = (entry: { where?: string }) => { delete entry.where }
  const all = [...files(), ['ontology/words/odd.yaml', 'id: odd\ntitle: [\n'], ['tests/broken.yaml', 'id: broken\ntitle: What was the turnover?\n'], ['agents/other.yaml', 'id: other\n']] as Array<[string, string]>
  expect((await numbers(TURNOVER, without, all)).other.map(([id]) => id)).toEqual(['by-country', 'by-other-word'])
  // nobody knows what package it is, and nothing is said about its tests
  expect((await mapEffect(task(TURNOVER, without, files().map(([path, text]) => [path, path === 'agent-package.yaml' ? 'format: nexgile.agents/v9\n' : text])))).tests.count).toBe(0)
})

test('nothing of a conflict is compared, and it says both texts', async () => {
  const all = files((path, text) => (path === TURNOVER ? text.replace('formula: sum(net_amount)', 'formula: sum(net_amount) / 2') : text))
  const { conflicts, taken, tests } = await mapEffect(task(TURNOVER, (entry) => { entry.formula = 'sum(net_amount) * 2' }, all))
  expect([taken.map(({ becomes }) => becomes), tests.count]).toEqual([['conflict'], 0])
  expect(conflicts).toMatchObject([{ file: TURNOVER, path: ['formula'], theirs: 'sum(net_amount) / 2', mine: 'sum(net_amount) * 2' }])
})

test('of an entry of the project with the same name it says what would be different, and no test gives another result before somebody decides', async () => {
  const own = task(TURNOVER, (entry) => { entry.formula = 'sum(net_amount) * 2' }, files((path, text) => (path === TURNOVER ? text.replace(/company_map: .*\n/, '').replace('formula: sum(net_amount)', 'formula: sum(net_amount) / 2') : text)))
  const { conflicts, taken, tests } = await mapEffect({ ...own, entries: own.entries.map((one) => ({ ...one, old: null })) })
  expect(conflicts).toEqual([{ file: TURNOVER, path: [], what: 'file' }])
  expect(taken).toEqual([expect.objectContaining({ becomes: 'conflict', changes: [{ path: ['formula'], before: 'sum(net_amount) / 2', after: 'sum(net_amount) * 2' }], moreChanges: 0 })])
  expect(taken[0]).not.toHaveProperty('instead')
  expect(tests.count).toBe(0)
})

test('connections.yaml gets only what is missing, and keeps its words', () => {
  const thing = task(TURNOVER, () => {})
  const before = '# ours\nconnections:\n  warehouse: { kind: sql, title: The data warehouse, access: itself } # the old one\n'
  const order = { kind: 'object' as const, id: 'order', newest: { ...said('ontology/objects/order.yaml'), questions: { connection: 'erp', rows: [] } }, at: SECOND, old: null }
  const taken = takeFromMap({ ...thing, entries: [order], files: [['connections.yaml', before]], add: [{ name: 'erp', title: 'ERP' }, { name: 'warehouse', title: 'x' }, { name: 'crm', title: 'CRM' }] })
  expect(taken.added).toEqual(['erp'])
  const text = taken.files.find(([path]) => path === 'connections.yaml')![1]
  expect(text).toStartWith(before.trimEnd())
  expect(valueOfFile('connections.yaml', bytesOfWords(text))).toEqual({ connections: { warehouse: { kind: 'sql', title: 'The data warehouse', access: 'itself' }, erp: { kind: 'sql', title: 'ERP', access: 'person' } } })
})
