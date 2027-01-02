/** The page about the data of a process, for a person who has never seen a database. */
import { describe, expect, test } from 'bun:test'
import type { Agent, Workflow } from '@nexgile/agent-spec/schema'
import type { BusinessMap, EntryContent, MapEntry } from '../../entry/index.ts'
import { processOf, reportOn, sayReport, type Checked, type EntryLook, type Finding, type Looks } from '../index.ts'
import type { LinkNumbers } from '../links.ts'
import type { ObjectNumbers } from '../objects.ts'

const TODAY = '2026-12-25'
const entry = (kind: MapEntry['kind'], content: object): MapEntry => ({ kind, content: { source: { kind: 'service', ref: 'ledgerly' }, owner: 'role:finance-head', ...content } as EntryContent, state: 'draft', writtenBy: { kind: 'program', name: 'test' }, writtenAt: '2026-12-25T00:00:00Z' })
const invoice = entry('object', { id: 'invoice', title: 'Invoice', key: ['id'], fields: { id: { type: 'string' } } })
const customer = entry('object', { id: 'customer', title: 'Customer', key: ['id'], fields: { id: { type: 'string' } } })
const link = entry('link', { id: 'customer-of-invoice', title: 'Customer of the invoice', from: { object: 'invoice', fields: ['customer'] }, to: { object: 'customer', fields: ['id'] }, many: 'from' })
const read = entry('read', { id: 'get-invoice', title: 'Read an invoice', object: 'invoice' })
const action = entry('action', { id: 'book-refund', title: 'Book a refund', object: 'invoice', check: { read: 'get-invoice', expect: 'true' } })
const rule = entry('rule', { id: 'refund-allowed', title: 'When a refund is allowed' })
const byPerson = entry('rule', { id: 'goodwill', title: 'Goodwill', decided_by: 'role:finance-head' })
const mapOf = (...entries: MapEntry[]): BusinessMap => ({ entries, removed: [] })
const ALL = mapOf(invoice, customer, link, read, action, rule, byPerson)

const passed = (name: string, findings: Finding[] = [], note?: string): Checked => ({ name, outcome: 'passed', findings, ...(note === undefined ? {} : { note }) })
const failed = (name: string, findings: Finding[] = [], note?: string): Checked => ({ ...passed(name, findings, note), outcome: 'failed' })
const notRun = (name: string, note?: string): Checked => ({ ...passed(name, [], note), outcome: 'not_run' })
const about = (code: Finding['code'], count: number, of: number, fields = ['id']) => ({ code, count, of, fields }) as Finding
const numbers = (more: Partial<ObjectNumbers> = {}): ObjectNumbers => ({ rows: 100, all: true, empty: { id: 0 }, newest: { day: '2026-12-24', in: 'changedAt' }, ...more }) as ObjectNumbers
const ways = (more: Partial<LinkNumbers> = {}): LinkNumbers => ({ rows: 100, all: true, found: 100, several: 0, ...more }) as LinkNumbers
const looksOf = (all: Record<string, Partial<EntryLook>>): Looks => new Map(Object.entries(all).map(([key, one]) => [key, { digest: 'd', results: [], ...one }]))
const GOOD = { 'object/invoice': { results: [passed('key')], object: numbers() }, 'read/get-invoice': { results: [passed('answer')] }, 'action/book-refund': { results: [passed('call'), passed('check')] }, 'rule/refund-allowed': { results: [passed('cases')] } }
const REFUND = { title: 'Refund a customer', objects: ['invoice'], tools: ['read/get-invoice', 'action/book-refund', 'rule/refund-allowed', 'rule/goodwill'] }

describe('what a process uses', () => {
  const workflow = (id: string, steps: object[]): Workflow => ({ id, title: `The process ${id}`, steps }) as unknown as Workflow
  const agent = (id: string, more: object): Agent => ({ id, tools: [], ...more }) as unknown as Agent
  test('its steps, also inside of others, those of a workflow that it starts, and the tools and the knowledge of its agents', () => {
    const workflows = {
      refund: workflow('refund', [
        { id: 'a', kind: 'choose', branches: [{ id: 'x', when: 'true', steps: [{ id: 'b', kind: 'action', action: 'book-refund' }] }], otherwise: { steps: [{ id: 'c', kind: 'rule', rule: 'refund-allowed' }] } },
        { id: 'd', kind: 'agent', agent: 'reader' }, { id: 'e', kind: 'workflow', workflow: 'more' },
      ]),
      more: workflow('more', [{ id: 'f', kind: 'read', read: 'list-refunds' }, { id: 'g', kind: 'workflow', workflow: 'refund' }]),
    }
    const agents = { reader: agent('reader', { tools: ['read:get-order'], knows: ['object:customer', 'rule:goodwill'] }) }
    expect(processOf('refund', { workflows, agents }, ALL)).toEqual({
      title: 'The process refund', objects: ['invoice', 'customer'],
      // the read of the check comes with its action
      tools: ['action/book-refund', 'read/get-invoice', 'rule/refund-allowed', 'read/get-order', 'rule/goodwill', 'read/list-refunds'], unknown: [],
    })
  })
  test('names that the objects of every record have are no steps', () => {
    expect(processOf('constructor', { workflows: {}, agents: {} }, ALL)).toEqual({ title: 'constructor', objects: [], tools: [], unknown: ['workflow "constructor"'] })
    expect(processOf('w', { workflows: { w: workflow('w', [{ id: 'a', kind: 'agent', agent: 'constructor' }]) }, agents: {} }, ALL)).toMatchObject({ tools: [], unknown: ['agent "constructor"'] })
  })
})

describe('ready, ready with limits, not ready', () => {
  const at = (looks: Record<string, Partial<EntryLook>>, process = REFUND, map = ALL) => reportOn(process, map, looksOf({ ...GOOD, ...looks }), TODAY)
  const reasons = (looks: Record<string, Partial<EntryLook>>, map = ALL) => { const { ready, objects: [one] } = at(looks, { title: 'x', objects: ['invoice'], tools: [] }, map); return [ready, ...one!.reasons.map(({ text }) => text)] }
  const data = (results: Checked[], object: Partial<ObjectNumbers> = {}) => reasons({ 'object/invoice': { results, object: numbers(object) } })

  test('ready: nothing was found, and a rule that a person decides needs no past case', () => {
    const report = at({})
    expect([report.ready, ...report.objects.map(({ ready }) => ready), ...report.tools.map(({ ready }) => ready)]).toEqual(Array.from({ length: 6 }, () => 'ready'))
    expect(report.objects[0]).toMatchObject({ owner: 'role:finance-head', records: 100, all: true, newest: { day: '2026-12-24', days: 1 }, empty: 0, leads: null })
  })
  test('the worst part decides about the whole', () => {
    expect(at({ 'read/get-invoice': { results: [notRun('answer', 'Nobody gave an input for it.')] } }).ready).toBe('ready with limits')
    expect(at({ 'read/get-invoice': { results: [notRun('answer')] }, 'action/book-refund': { results: [failed('call', [], 'It fails.')] } }).ready).toBe('not ready')
  })
  test('an agent would take the wrong record, or find none: not ready', () => {
    expect(data([failed('key', [about('key_twice', 12, 100)])])).toEqual(['not ready', '12 of 100 records cannot be told apart from another one: the same "id" is there more than once. An agent could take the wrong one.'])
    expect(data([failed('key', [about('key_twice', 2, 100, ['id', 'line'])])])[1]).toContain('the same "id" and "line" are there more than once')
    expect(data([failed('key', [about('key_empty', 1, 100)])])).toEqual(['not ready', '1 of 100 records has no "id", and without it nobody finds the right one.'])
    expect(data([failed('key', [about('key_empty', 100, 100, ['id', 'line'])])])[1]).toBe('All 100 records have no "id" or "line", and without it nobody finds the right one.')
    expect(data([failed('key', [about('no_key', 0, 0)])])).toEqual(['not ready', 'Nobody has said how to tell two of them apart.'])
    expect(data([failed('key', [], '"number" is a part of the key and no field of the object.')])).toEqual(['not ready', '"number" is a part of the key and no field of the object.'])
    expect(data([failed('table', [about('masked', 0, 0, ['pay', 'bonus'])])])).toEqual(['not ready', 'The database does not show this account what stands in "pay" and "bonus", and gives something else in its place, such as 0. An agent would take that for the real value.'])
    expect(data([passed('key')], { rows: 0 })).toEqual(['not ready', 'There is no record of it.'])
    expect(data([notRun('table', 'Nobody said where its database is.')], { rows: null })).toEqual(['not ready', 'Nobody could look at its data. Nobody said where its database is.'])
  })
  test('somebody should know this, and an agent can work: ready with limits', () => {
    expect(data([failed('fields', [about('field_empty', 3, 100, ['mail'])])])).toEqual(['ready with limits', '"mail" should always be there, and it is empty in 3 of 100 records.'])
    expect(data([passed('fields', [about('mostly_empty', 100, 100, ['fax'])])])).toEqual(['ready with limits', '"fax" is empty in all 100 records.'])
    expect(data([passed('fields', [about('mostly_empty', 1, 1, ['fax'])])])[1]).toBe('"fax" is empty in the only record.')
    expect(data([passed('age', [about('stale', 0, 0, [])])])[1]).toBe('Nobody has added or changed a record for more than a year.')
    expect(data([passed('table', [about('some_rows', 0, 0, [])])])).toEqual(['ready with limits', 'The database has rules for its records, and shows this account only those that they let through. Nobody has looked at the others.'])
    expect(data([passed('table', [about('mask_there', 0, 0, ['mail'])])])).toEqual(['ready with limits', 'The database has a mask for "mail", so something else can stand in the place of the real value.'])
    expect(data([notRun('key')])).toEqual(['ready with limits', 'Nobody knows whether two of them can be told apart.'])
    expect(data([notRun('fields', 'The view is slow.')])).toEqual(['ready with limits', 'The view is slow.'])
  })
  test('nobody has looked, nobody is the owner, or it is not in the map', () => {
    expect(at({}, { ...REFUND, objects: ['customer'] }).objects[0]!.reasons).toEqual([{ stops: true, text: 'Nobody has looked at its data yet.' }])
    const missing = at({}, { title: 'x', objects: ['order'], tools: ['read/get-order'] })
    expect([missing.objects[0]!, missing.tools[0]!].map(({ title, ready, reasons: all }) => [title, ready, all[0]!.text])).toEqual([['order', 'not ready', 'It is not in the business map.'], ['read/get-order', 'not ready', 'It is not in the business map.']])
    const nobodys = { ...invoice, content: { ...invoice.content, owner: undefined } } as unknown as MapEntry
    expect(reasons({}, mapOf(nobodys))).toEqual(['ready with limits', 'Nobody is named as its owner, so nobody can answer a question about it.'])
  })

  describe('ways to other objects', () => {
    const lead = (numbersOf: LinkNumbers | undefined, results: Checked[], objects = ['invoice', 'customer']) => reportOn({ title: 'x', objects, tools: [] }, ALL, looksOf({ ...GOOD, 'object/customer': GOOD['object/invoice'], ...(numbersOf ? { 'link/customer-of-invoice': { results, link: numbersOf } } : {}) }), TODAY).objects[0]!
    test('that lead to nothing are counted, and they stop an agent when too many do', () => {
      const few = lead(ways({ found: 97 }), [passed('partner')])
      expect([few.ready, few.leads, few.reasons[0]!.text]).toEqual(['ready with limits', { of: 100, toNothing: 3 }, '3 of 100 records name a "Customer" that does not exist.'])
      const many = lead(ways({ found: 0 }), [failed('partner')])
      expect([many.ready, many.reasons[0]!.text]).toEqual(['not ready', 'All 100 records name a "Customer" that does not exist.'])
      expect(lead(ways({ found: 99 }), [passed('partner')]).reasons[0]!.text).toBe('1 of 100 records names a "Customer" that does not exist.')
    })
    test('to more than one are told when there should be one', () => {
      expect(lead(ways({ several: 4 }), [failed('several', [about('several_partners', 4, 100)])]).reasons[0]!.text).toBe('4 of 100 records lead to more than one "Customer", and nobody can say to which.')
      expect(lead(ways({ several: 4 }), [passed('several')]).ready).toBe('ready')
    })
    test('that nobody checked are told when the process uses both sides', () => {
      expect(lead(undefined, []).reasons[0]!.text).toBe('Nobody has checked the way from it to "Customer".')
      expect(lead(undefined, [], ['invoice']).reasons).toEqual([])
      expect(lead(ways({ rows: null } as never), [notRun('partner')], ['invoice']).reasons[0]!.text).toBe('Nobody has checked the way from it to "Customer".')
    })
  })
  test('reads, rules and actions', () => {
    const tool = (key: string, results?: Checked[]) => { const looks = looksOf({ ...GOOD, ...(results ? { [key]: { results } } : {}) }); if (!results) looks.delete(key); return reportOn({ title: 'x', objects: [], tools: [key] }, ALL, looks, TODAY).tools[0]! }
    expect(['read/get-invoice', 'action/book-refund', 'rule/refund-allowed'].map((key) => tool(key)).map(({ ready, reasons: [one] }) => [ready, one!.text])).toEqual([
      ['ready with limits', 'Nobody has tried it on the system.'], ['ready with limits', 'Nobody has tried it on a test system.'], ['ready with limits', 'Nobody has tried it on past cases.'],
    ])
    expect(tool('read/get-invoice', [notRun('answer', 'The answer was empty.')]).reasons[0]!.text).toBe('Nobody has tried it on the system. The answer was empty.')
    expect(tool('read/get-invoice', [failed('answer', [], 'The system refuses the call (not_found).')])).toMatchObject({ ready: 'not ready', reasons: [{ stops: true, text: 'The system refuses the call (not_found).' }] })
    expect(tool('read/get-invoice', [failed('answer')]).reasons[0]!.text).toBe('It does not work.')
    expect(tool('rule/refund-allowed', [passed('decisions', [about('other_decision', 3, 100, [])])])).toMatchObject({ ready: 'ready with limits', reasons: [{ text: 'In 3% of the past cases, a person decided something else.' }] })
    expect(tool('rule/refund-allowed', [passed('cases', [about('stale', 1, 2)], 'You can look at this.')]).ready).toBe('ready')
  })
})

describe('as a page', () => {
  const page = (looks: Record<string, Partial<EntryLook>>, process = REFUND) => sayReport(reportOn(process, ALL, looksOf({ ...GOOD, ...looks }), TODAY)).join('\n')
  test('a process that is ready', () => {
    expect(page({})).toBe(`Refund a customer: ready

The data

Invoice: ready
  Owner: finance-head
  Records looked at: 100, which is all of them
  Newest record: 2026-12-24, 1 day ago
  Empty: no value
  Leading to nothing: no way to another object was checked

What the process does with it

Read an invoice: ready

Book a refund: ready

When a refund is allowed: ready

Goodwill: ready

This is about the data and the systems. It approves nothing: each entry of the business map still needs the yes of its owner.`)
  })
  test('a process with limits, and one whose data nobody could see', () => {
    const limited = page({ 'object/invoice': { results: [passed('key'), failed('fields', [about('field_empty', 1_250, 5_000, ['mail'])])], object: numbers({ rows: 5_000, all: false, empty: { id: 0, mail: 0.25 }, newest: { day: TODAY, in: 'changedAt' } as never }) }, 'link/customer-of-invoice': { results: [passed('partner')], link: ways({ rows: 5_000, found: 4_990 }) } }, { ...REFUND, tools: [] })
    expect(limited).toContain(`Invoice: ready with limits
  Owner: finance-head
  Records looked at: 5,000
  Newest record: ${TODAY}, today
  Empty: 13% of the values
  Leading to nothing: 10 of 5,000 ways to another object
  - "mail" should always be there, and it is empty in 1,250 of 5,000 records.
  - 10 of 5,000 records name a "Customer" that does not exist.`)
    expect(limited).not.toContain('What the process does')
    expect(page({}, { ...REFUND, objects: [] })).not.toContain('The data\n')
    // where the system stands, it is tomorrow already
    expect(page({ 'object/invoice': { results: [passed('key')], object: numbers({ newest: { day: '2026-12-26', in: 'changedAt' } }) } })).toContain('Newest record: 2026-12-26, today\n')
    const unseen = page({}, { title: 'New', objects: ['customer'], tools: [] })
    expect(unseen).toContain('Customer: not ready\n  Owner: finance-head\n  Records looked at: none\n  - Nobody has looked at its data yet.')
  })
  test('speaks no word of a database, and shows no value of a record', () => {
    const everything = page({ 'object/invoice': { results: [failed('key', [{ ...about('key_twice', 2, 100), examples: [['i-77', 'Kim Example']] } as Finding], 'id "i-77" is there twice')], object: numbers({ newest: null }) } })
    expect(everything).not.toMatch(/\b(rows?|tables?|columns?|primary key|null|SQL|schema|JSON)\b/i)
    expect(everything).not.toContain('i-77')
    expect(everything).toContain('Newest record: nobody can tell, because no field says when a record was made')
  })
})
