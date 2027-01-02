/** A thing in three sources with its key rules, a search that knows a thing, and two lists without a common number, in TypeScript (./packages), say the same as in YAML (packages/agent-spec/fixtures/v1). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, link, number, match, object, read, role, text, thing, word } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import clientByName from './packages/client-by-name.ts'
import customerPapers from './packages/customer-papers.ts'
import oneCustomer from './packages/one-customer.ts'

const FIXTURES = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1')

test.each([['one-customer', oneCustomer], ['customer-papers', customerPapers], ['client-by-name', clientByName]] as const)('%s: the things, the words and what names them are the same in TypeScript and in YAML', (folder, written) => {
  const YAML = join(FIXTURES, folder)
  const built = build(written)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  for (const part of ['things', 'words', 'matches', 'links', 'numbers', 'objects', 'reads'] as const) expect(mine.package.model[part]).toEqual(theirs.package.model[part])
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
})

const LIVE = { state: 'draft', owner: role('sales-head'), valid: { from: '2027-01-01', until: null }, source: { kind: 'database', ref: 'crm' } } as const
const account = object('account', { table: 'accounts', key: ['no'], fields: { no: 'text', label: 'text' }, ...LIVE })
const kna1 = object('kna1', { table: 'KNA1', key: ['kunnr'], fields: { kunnr: 'text', name: 'text' }, ...LIVE })
const customer = thing('customer', { in: { crm: { object: account, key: 'no', fields: { name: 'label' } }, erp: { object: () => kna1, key: 'kunnr' } }, leading: 'crm', ...LIVE })
const of = (...contents: unknown[]) => build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), contents: contents as never }))
const said = (...contents: unknown[]) => { const built = of(...contents); return built.ok ? null : built.problems[0]!.message }

test('a thing brings its objects, and what names a thing brings the thing', () => {
  const built = of(word('customer', { title: 'Customer', description: 'Who buys from us.', standsFor: { thing: customer }, ...LIVE }))
  if (!built.ok) throw new Error(JSON.stringify(built.problems))
  expect(Object.keys(built.package.objects)).toEqual(['account', 'kna1'])
  expect(built.package.things.customer!.in).toEqual({ crm: { object: 'account', key: 'no', fields: { name: 'label' } }, erp: { object: 'kna1', key: 'kunnr' } })
})

test('a word can be the business year of the company, and stands for nothing else then (#2215)', () => {
  const year = (spec: object) => word('year', { title: 'Fiscal year', description: 'The twelve months by which we count.', ...LIVE, ...spec } as never)
  const built = of(year({ businessYear: { beginsIn: 10, calledAfter: 'end' } }))
  if (!built.ok) throw new Error(JSON.stringify(built.problems))
  expect(built.package.words.year!.business_year).toEqual({ begins_in: 10, called_after: 'end' })
  expect(said(year({ businessYear: { beginsIn: 10 } }))).toBeNull()
  expect(said(year({ businessYear: { begins_in: 10 } }))).toContain('"businessYear" has no field "begins_in". Write "beginsIn".')
  for (const wrong of [{ beginsIn: 13 }, { beginsIn: 10, calledAfter: 'both' }, {}]) expect([wrong, said(year({ businessYear: wrong }))]).toEqual([wrong, expect.any(String)])
  expect(said(year({ businessYear: { beginsIn: 10 }, standsFor: { thing: customer } }))).toEqual(expect.any(String))
})

test('a word can be the working days of the company, and stands for nothing else then (#2215)', () => {
  const days = (spec: object) => word('day', { title: 'Working day', description: 'A day on which we send goods out.', ...LIVE, ...spec } as never)
  const built = of(days({ workingDays: { week: ['mon', 'sat'], holidays: 'de-be', daysOff: ['2026-12-24'] } }))
  if (!built.ok) throw new Error(JSON.stringify(built.problems))
  expect(built.package.words.day!.working_days).toEqual({ week: ['mon', 'sat'], holidays: 'de-be', days_off: ['2026-12-24'] })
  expect(said(days({ workingDays: {} }))).toBeNull()
  expect(said(days({ workingDays: { days_off: ['2026-12-24'] } }))).toContain('"workingDays" has no field "days_off". Write "daysOff".')
  for (const wrong of [{ week: [] }, { week: ['monday'] }, { holidays: 'moon' }, { daysOff: ['24.12.2026'] }, { daysOff: ['2026-12-24', '2026-12-24'] }]) expect([wrong, said(days({ workingDays: wrong }))]).toEqual([wrong, expect.any(String)])
  expect(said(days({ workingDays: {}, standsFor: { thing: customer } }))).toEqual(expect.any(String))
  expect(said(days({ workingDays: {}, businessYear: { beginsIn: 10 } }))).toEqual(expect.any(String))
})

test('a part whose partners a match finds', () => {
  const built = of(thing('customer', { in: { crm: { object: account, key: 'no' }, erp: { object: kna1, key: 'kunnr', match: 'debtor-account' } }, leading: 'crm', ...LIVE }))
  if (!built.ok) throw new Error(JSON.stringify(built.problems))
  expect(built.package.things.customer!.in.erp).toEqual({ object: 'kna1', key: 'kunnr', match: 'debtor-account' })
  const both = of(thing('customer', { in: { crm: { object: account, key: 'no' }, erp: { object: kna1, key: 'kunnr', zeros: 'none', match: 'debtor-account' } }, leading: 'crm', ...LIVE }))
  expect(both.ok ? null : both.problems.map(({ message }) => message)).toEqual([expect.stringContaining('Take "zeros" out, or take "match" out.')])
})

test('a match brings its two objects, and the part that names it brings the match', () => {
  const same = match('debtor-account', { title: 'Debtors and accounts', from: { object: () => kna1 }, to: { object: account }, compare: [{ as: 'name', from: ['name'], to: ['label'] }], ...LIVE })
  for (const content of [same, thing('customer', { in: { crm: { object: account, key: 'no' }, erp: { object: kna1, key: 'kunnr', match: () => same } }, leading: 'crm', ...LIVE })]) {
    const built = of(content)
    if (!built.ok) throw new Error(JSON.stringify(built.problems))
    expect(Object.keys(built.package.objects).sort()).toEqual(['account', 'kna1'])
    expect(built.package.matches['debtor-account']).toMatchObject({ from: { object: 'kna1' }, to: { object: 'account' }, compare: [{ as: 'name', from: ['name'], to: ['label'] }] })
  }
  const wrong = (spec: object) => said(match('a', { title: 'A', from: { object: kna1 }, to: { object: account }, compare: [{ as: 'name', from: ['name'], to: ['label'] }], ...LIVE, ...spec } as never))
  expect(wrong({})).toBeNull()
  expect(wrong({ compare: { as: 'name' } })).toContain('"compare" is a list of what is compared')
  expect(wrong({ compare: [{ as: 'name', from: ['name'] }] })).toContain('"to" is missing')
  expect(wrong({ compare: [{ as: 'name', from: ['name'], to: ['label'], by: 'sound' }] })).toContain('compare[0] of a match has no field "by"')
  expect(wrong({ from: kna1 })).toContain('"from" of a match')
  expect(wrong({ from: { object: customer } })).toContain('"from.object" needs an object, and "customer" is a thing.')
  expect(wrong({ to: { object: () => kna1 } })).toContain('Both sides are the same object.')
  expect(said(thing('customer', { in: { crm: { object: account, key: 'no' }, erp: { object: kna1, key: 'kunnr', match: account as never } }, leading: 'crm', ...LIVE }))).toContain('"in.erp.match" needs a match, and "account" is an object.')
})

test('what is no thing, no word and no side of a link is refused with a sentence', () => {
  const aThing = (spec: object) => said(thing('customer', { ...LIVE, ...spec } as never))
  expect(aThing({})).toStartWith('The thing "customer": "in" is missing.')
  expect(aThing({ in: [account] })).toContain('"in" says for each source what the thing is there: { crm: { object: account, key: \'account_no\' } }. This is a list.')
  expect(aThing({ in: { crm: { object: account } } })).toContain('"key" is missing')
  expect(aThing({ in: { crm: { object: account, key: 'no', strip_end: '.0' } } })).toContain('The part "crm" of a thing has no field "strip_end". Write "stripEnd".')
  expect(aThing({ in: { crm: { object: account, key: ['no', 'label'], byField: { no: { join: '-' } } } } })).toContain('The rule for "no" of the part "crm" of a thing has no field "join".')
  expect(aThing({ in: { crm: { object: 'account', key: 'no' } } })).toContain('"in.crm.object" names an entry of the package, and this is the text "account".')
  expect(said(word('customer', { title: 'Customer', ...LIVE } as never))).toStartWith('The word "customer": "description" is missing.')
  expect(said(word('customer', { title: 'Customer', description: 'x', standsFor: { thing: account }, ...LIVE } as never))).toContain('"standsFor.thing" needs a thing, and "account" is an object.')
  const aLink = (from: object) => said(link('a', { from, to: { thing: customer }, many: 'from', ...LIVE } as never))
  expect(aLink({ object: account, thing: customer, fields: ['no'] })).toContain('The side "from" of a link names an object or a thing, and not both.')
  expect(aLink({ object: account })).toContain('"fields" is missing')
  expect(aLink({ object: account, fields: ['no'], keyRule: { zeroes: 'none' } })).toContain('"keyRule" of the side "from" has no field "zeroes". Did you mean "zeros"?')
  expect(said(number('a', { formula: 'count()', ...LIVE } as never))).toContain('"object" is missing: the business object over whose rows the number is worked out. Or write "thing"')
  expect(said(number('a', { object: account, thing: customer, formula: 'count()', ...LIVE } as never))).toContain('A number goes over the rows of an object or over a thing, and not both.')
  expect(said(number('a', { thing: customer, formula: ({ row, sum }) => sum(row.label), ...LIVE }))).toContain('"label"')
})

test('a number over a thing takes a field of another table with the name of this table in front', () => {
  const line = object('order-line', { table: 'lines', key: ['id'], fields: { id: 'text', order_no: 'text', pieces: 'integer', cost: 'decimal' }, ...LIVE })
  const order = thing('order', { in: { erp: { object: object('sale', { table: 'sales', key: ['no'], fields: { no: 'text', sold_on: 'date' }, ...LIVE }), key: 'no' } }, leading: 'erp', ...LIVE })
  const built = of(number('cost', {
    thing: customer, day: 'order.sold_on', ...LIVE, where: ({ row, rowOf }) => row.name.isNot('Test').and(rowOf(() => order).no.startsWith('9').not()),
    formula: ({ sum, rowOf }) => { const of = rowOf(line); return sum(of.pieces.times(of.cost)) },
  }))
  if (!built.ok) throw new Error(JSON.stringify(built.problems))
  expect(built.package.numbers.cost).toMatchObject({ formula: 'sum(order_line.pieces * order_line.cost)', where: 'name != "Test" and not starts_with(order.no, "9")', day: 'order.sold_on' })
  // what it names comes with it
  expect(Object.keys(built.package.objects)).toEqual(['account', 'kna1', 'order-line', 'sale'])
  const wrong = of(number('cost', { thing: customer, formula: ({ sum, rowOf }) => sum(rowOf(line).weight), ...LIVE }))
  expect(wrong.ok ? null : wrong.problems[0]!.message).toContain('"weight"')
})

test('a search for the documents of a customer brings the thing with it', () => {
  const find = (call: object) => read('find', { connection: 'contracts', call: call as never, input: { question: 'text', customer: text({ maxLength: 100 }) }, output: { text: 'text' }, ...LIVE })
  const built = of(find(({ input }: { input: Record<string, unknown> }) => ({ search: input.question, things: [customer], across: ['crm'], about: input.customer })))
  if (!built.ok) throw new Error(JSON.stringify(built.problems))
  expect(built.package.reads.find!.call).toEqual({ search: '${input.question}', things: ['customer'], across: ['crm'], about: '${input.customer}' })
  expect(Object.keys(built.package.things)).toEqual(['customer'])
  expect(Object.keys(built.package.objects)).toEqual(['account', 'kna1'])
  expect(said(find({ search: 'x', things: customer, across: ['crm'] }))).toContain('"things" is a list of things that lie in several sources, such as [customer].')
  expect(said(find({ search: 'x', things: [account], across: ['crm'] }))).toContain('needs a thing, and "account" is an object.')
})
