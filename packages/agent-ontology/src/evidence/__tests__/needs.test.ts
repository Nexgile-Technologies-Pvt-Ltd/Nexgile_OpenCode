/** Which sources an entry rests on, and how changes are named. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { changesFor, nameOfChange, nameOfChanges, needsOf, sumOf, type Change, type DatabaseNeed, type Evidence, type Facts } from '../index.ts'
import { column, lookAt, needsFor, packageOf, table, told } from './entries.ts'

const read = (connection: string, call: object) => ({ connection, call, input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } })

test('says for each entry who owns it and which content was approved', () => {
  const digest = `sha256:${'a'.repeat(64)}`
  expect(needsOf(packageOf({ rules: { approved: { source: { kind: 'document', ref: 'a.md' }, approved: { digest } }, draft: { source: { kind: 'document', ref: 'a.md' } } } }))).toEqual([
    { part: 'rules', id: 'approved', title: 'An entry', owner: 'role:finance-head', digest, needs: [{ kind: 'document', ref: 'a.md', sentences: [{}] }] },
    { part: 'rules', id: 'draft', title: 'An entry', owner: 'role:finance-head', digest: '', needs: [{ kind: 'document', ref: 'a.md', sentences: [{}] }] },
  ])
})

test('leaves out what no look can see: people, code, tools, and a source that is no connection of the package or of another kind', () => {
  for (const source of [{ kind: 'person', ref: 'Mia' }, { kind: 'code', ref: 'app/x.ts' }, { kind: 'tool', ref: 'desk' }, { kind: 'database', ref: 'nowhere', place: 'a.b' }, { kind: 'database', ref: 'ledgerly', place: 'a.b' }, { kind: 'service', ref: 'erp', place: 'GET /x' }, { kind: 'service', ref: 'constructor', place: 'GET /x' }, { kind: 'service', ref: 'ledgerly', place: 'the page about refunds' }, { kind: 'service', ref: 'ledgerly' }]) {
    expect(needsFor({ rules: { r: { source } } })).toEqual([])
  }
  expect(needsOf(packageOf({ reads: { tool: read('desk', { tool: 'x', digest: 'y' }), worker: read('jobs', { function: 'f', version: '1' }), wrong: read('erp', { method: 'GET', path: '/x' }) } }))).toEqual([])
  expect(needsOf({ ...packageOf({ rules: { r: { source: { kind: 'database', ref: 'erp', place: 'a.b' } } } }), connections: undefined } as never)).toEqual([])
})

const oneCustomer = (): AgentPackage => {
  const folder = join(import.meta.dir, '../../../../agent-spec/fixtures/v1/one-customer')
  return readPackage(new Map([...new Bun.Glob('**/*.yaml').scanSync(folder)].map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, path)))]))).package.model as AgentPackage
}

test('a number over a thing rests on each table that it adds up in, and on the rates with which it changes amounts', async () => {
  const needs = needsOf(oneCustomer())
  const of = (id: string) => Object.fromEntries((needs.find((one) => one.part === 'numbers' && one.id === id)?.needs ?? []).flatMap((need) => (need.kind === 'database' ? need.tables.map(({ table: name, columns }) => [`${need.ref} ${name}`, columns.map((one) => one.name).sort()]) : [])))
  expect(of('freight-cost')).toEqual({ 'freight parcels': ['cost', 'currency', 'sent_on'], 'erp dbo.TCURR': ['FCURR', 'GDATU', 'KURST', 'UKURS'] })
  // with those of the numbers in its formula
  expect(Object.keys(of('freight-share')).sort()).toEqual(['erp dbo.INVOICES', 'erp dbo.TCURR', 'freight parcels'])
})

test('the ways between the tables of a map are read once for all of its numbers, so that a large one does not take longer with each of them', () => {
  const linksRead = (numbers: number): number => {
    const pkg = oneCustomer()
    let count = 0
    const more = Object.fromEntries(Array.from({ length: numbers }, (_, n) => [`freight-${n}`, { ...pkg.numbers['freight-cost']!, id: `freight-${n}` }]))
    needsOf({ ...pkg, numbers: { ...pkg.numbers, ...more }, links: new Proxy({ ...pkg.links }, { ownKeys: (links) => { count++; return Reflect.ownKeys(links) } }) })
    expect(count).toBeGreaterThan(0)
    return count
  }
  expect(linksRead(100)).toBe(linksRead(0))
})

test('an entry can rest on several sources, and the same operation is not named twice', () => {
  const needs = needsFor({ reads: { r: { ...read('ledgerly', { method: 'GET', path: '/x/{id}' }), source: [{ kind: 'service', ref: 'ledgerly', place: 'GET /x/{number}' }, { kind: 'service', ref: 'ledgerly', place: 'GET /y' }, { kind: 'document', ref: 'a.md', quote: 'q' }, { kind: 'database', ref: 'erp', place: 'a.b' }] } } })
  expect(needs.map((need) => [need.kind, need.ref])).toEqual([['service', 'ledgerly'], ['document', 'a.md'], ['database', 'erp']])
  expect(needs[0]).toMatchObject({ operations: [{ method: 'GET', path: '/x/{id}' }, { method: 'GET', path: '/y', sends: null, fields: [] }] })
  expect((needs[0] as { operations: unknown[] }).operations).toHaveLength(2)
})

const change = (more: Partial<Change> = {}): Change => ({ effect: 'maybe', code: 'words', place: 'a.b', text: 'x', ...more })
test('the name of a change is the same for the same change, and the name of all of them does not follow their order', () => {
  expect(nameOfChange(change())).toBe(nameOfChange(change()))
  for (const other of [change({ effect: 'broken' }), change({ code: 'gone' }), change({ place: 'a.c' }), change({ text: 'y' })]) expect(nameOfChange(other)).not.toBe(nameOfChange(change()))
  expect(nameOfChanges([change(), change({ text: 'y' })])).toBe(nameOfChanges([change({ text: 'y' }), change()]))
  expect(nameOfChanges([change()])).not.toBe(nameOfChanges([change(), change({ text: 'y' })]))
  expect(nameOfChanges([])).toBeNull()
  expect(sumOf('')).toMatch(/^[0-9a-f]{16}$/)
  expect(sumOf('ab')).not.toBe(sumOf('ba'))
})

test('an entry whose source is another one now gives at most a hundred changes, and a part that a later version of this program looks at is no change', () => {
  const fact = (sort: string): Facts => Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`t.${index}`, { what: `the column "${index}"`, sort }]))
  const now = (facts: Facts): Evidence => ({ facts, missing: [], wrong: [] })
  expect(changesFor(fact('text'), now(fact('decimal')))).toHaveLength(100)
  expect(changesFor({}, now(fact('decimal')))).toEqual([])
  expect(changesFor(fact('text'), now({}))).toEqual([])
})

test('a read that answers questions rests on the columns that agents may use, and on those that say whose rows they are', () => {
  const text = { type: 'string', agents_may: ['show'] }
  const customer = { table: 'public.customers', key: ['no'], questions: { connection: 'erp', rows: [{ roles: ['sales'], where: 'area == person.region' }] }, fields: { no: text, name: { ...text, column: 'nm' }, area: { type: 'string', agents_may: [] }, bank: { type: 'string', agents_may: [] }, no_word: { type: 'string' } } }
  const needs = needsFor({ objects: { customer }, reads: { ask: { ...read('erp', { question: ['customer', 'nobody'] }) } } }, 'ask')
  expect(needs).toMatchObject([{ kind: 'database', ref: 'erp', query: null, tables: [{ table: 'public.customers', isRead: true }] }])
  expect((needs[0] as DatabaseNeed).tables[0]!.columns.map(({ name }) => name)).toEqual(['no', 'nm', 'area'])
  // a table that came as a file with the package: no system can have changed it
  expect(needsFor({ objects: { customer }, reads: { ask: read('files', { question: ['customer'] }) } }, 'ask')).toEqual([])
  const before = table('public.customers', ['no', 'nm', 'area', 'bank'].map((name) => column(name)))
  const without = (gone: string) => ({ ...before, columns: before.columns.filter(({ name }) => name !== gone) })
  expect(told(needs, [before], [without('bank')])).toEqual([])
  expect(told(needs, [before], [without('area')])).toEqual(['broken: The column "area" of the table "public.customers" is gone.'])
})

describe('a number with one meaning', () => {
  const field = { type: 'string', agents_may: ['show', 'add_up'] }
  const order = { table: 'public.orders', key: [], questions: { connection: 'erp', rows: [] }, fields: { net: { ...field, format: 'decimal', column: 'net_amt' }, state: { ...field, column: 'st' }, day: { ...field, format: 'date', column: 'ord_dt' }, region: { ...field, column: 'ctry' }, note: field } }
  const turnover = { object: 'order', formula: 'sum(net, region == "DE")', where: 'state != "x"', day: 'day', source: { kind: 'person', ref: 'Mia' } }

  test('rests on the columns that its formula, its conditions and its day name', () => {
    const [need] = needsFor({ objects: { order }, numbers: { turnover } }, 'turnover')
    expect(need).toMatchObject({ kind: 'database', ref: 'erp', tables: [{ table: 'public.orders' }] })
    expect((need as DatabaseNeed).tables[0]!.columns.map(({ name }) => name).sort()).toEqual(['ctry', 'net_amt', 'ord_dt', 'st'])
    expect(needsFor({ numbers: { turnover } })).toEqual([])
  })

  test('its owner hears when somebody gives one of them another name, and nobody asks for a key that the table does not have', () => {
    const before = table('public.orders', [column('net_amt', 'decimal'), column('st'), column('ord_dt', 'date'), column('ctry'), column('note')])
    const after = { ...before, columns: before.columns.map((one) => (one.name === 'net_amt' ? { ...one, name: 'net_amount' } : one)) }
    const needs = (id: string) => needsFor({ objects: { order }, numbers: { turnover } }, id)
    expect(told(needs('turnover'), [before], [after])).toEqual(['broken: The column "net_amt" of the table "public.orders" is gone. Perhaps it is "net_amount" now: that is new, and also "decimal".'])
    expect(told(needs('turnover'), [before], [{ ...before, columns: before.columns.filter(({ name }) => name !== 'note') }])).toEqual([])
    expect(JSON.stringify(lookAt(needs('order'), [before]).facts)).not.toContain('()')
  })
})
