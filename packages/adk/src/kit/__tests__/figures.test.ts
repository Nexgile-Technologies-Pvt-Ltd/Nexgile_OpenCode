/** Questions about tables, in TypeScript (./packages/figures.ts), say the same as in YAML (packages/agent-spec/fixtures/v1/figures). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, askTables, build, list, object, read, role, text } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import { QUESTION_INPUT, QUESTION_OUTPUT } from '@nexgile/agent-spec/schema'
import figures from './packages/figures.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/figures')

test('the agent, its question and its tables are the same in TypeScript and in YAML', () => {
  const built = build(figures)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings.filter(({ severity }) => severity === 'error')).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(mine.package.model.reads).toEqual(theirs.package.model.reads)
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
})

const LIVE = { state: 'draft', owner: role('sales-head'), valid: { from: '2027-01-01', until: null }, source: { kind: 'database', ref: 'warehouse' } } as const
const order = object('order', { table: 'orders', key: ['id'], fields: { id: 'text' }, questions: { connection: 'warehouse', columns: { id: { agentsMay: ['show'] } }, rows: [] }, ...LIVE })
const ASK = { connection: 'warehouse', about: [order], limit: 100, ...LIVE } as const
const of = (...contents: unknown[]) => build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), connections: { warehouse: { kind: 'sql', access: 'itself' } }, contents: contents as never }))

test('a question brings its tables, and gets and gives what the format says', () => {
  const built = of(askTables('ask', { ...ASK, person: 'row_rules', behind: '1d' }))
  if (!built.ok) throw new Error(JSON.stringify(built.problems))
  expect(Object.keys(built.package.objects)).toEqual(['order'])
  expect(built.package.reads.ask).toMatchObject({ connection: 'warehouse', call: { question: ['order'], person: 'row_rules', limit: 100, behind: '1d' }, input: QUESTION_INPUT, output: QUESTION_OUTPUT })
  // the same in the words of every other read
  const long = of(read('ask', { connection: 'warehouse', call: { question: [order], limit: 100 }, input: { query: text({ minLength: 1, maxLength: 10_000 }) }, output: { columns: list({ title: 'text', kind: 'text' }), rows: list(list(text({ nullable: true }))) }, ...LIVE }))
  if (!long.ok) throw new Error(JSON.stringify(long.problems))
  expect(long.package.reads.ask).toMatchObject({ call: { question: ['order'], limit: 100 }, input: QUESTION_INPUT })
})

test('what is no question about tables is refused with a sentence', () => {
  const said = (spec: unknown) => {
    const built = of(askTables('ask', spec as never))
    return built.ok ? null : built.problems[0]!.message
  }
  expect(said({ ...ASK, about: undefined })).toStartWith('The read "ask": "about" is missing.')
  expect(said({ ...ASK, limit: undefined })).toStartWith('The read "ask": "limit" is missing.')
  expect(said({ ...ASK, about: order })).toBe('The read "ask": "about" is a list of business objects, such as [order, customer].')
  expect(said({ ...ASK, about: ['order'] })).toContain('"about[0]" names an entry of the package, and this is the text "order".')
  expect(said({ ...ASK, tables: ['orders'] })).toStartWith('The read "ask": A question about tables has no field "tables".')
})
