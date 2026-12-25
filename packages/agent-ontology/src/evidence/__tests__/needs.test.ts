/** Which sources an entry rests on, and how changes are named. */
import { expect, test } from 'bun:test'
import { changesFor, nameOfChange, nameOfChanges, needsOf, sumOf, type Change, type Evidence, type Facts } from '../index.ts'
import { needsFor, packageOf } from './entries.ts'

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
