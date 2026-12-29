/** Tables that came as files, and a test with rows of its own, say the same in TypeScript (./packages/targets.ts) as in YAML (packages/agent-spec/fixtures/v1/targets). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, object, role, tableFile } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import targets from './packages/targets.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/targets')

test('the tables, the agent and its test are the same in TypeScript and in YAML', () => {
  const built = build(targets)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings.filter(({ severity }) => severity === 'error')).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(mine.package.model.tables).toEqual(theirs.package.model.tables)
  expect(mine.package.model.tests).toEqual(theirs.package.model.tests)
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
})

test('a file with a table is a text, and a table of a database keeps its name', () => {
  const LIVE = { state: 'draft', owner: role('sales-head'), valid: { from: '2027-01-01', until: null }, source: { kind: 'document', ref: 'a.csv' } } as const
  const of = (table: never) => {
    const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), contents: [object('order', { table, key: ['id'], fields: { id: 'text' }, ...LIVE })] }))
    return built.ok ? { table: built.package.objects.order!.table, files: [...built.files.keys()].filter((path) => path.startsWith('tables/')) } : built.problems[0]!.message
  }
  expect(of(tableFile('orders', 'id\nO-1\n') as never)).toEqual({ table: 'orders', files: ['tables/orders.csv'] })
  expect(of('trade.orders' as never)).toEqual({ table: 'trade.orders', files: [] })
  expect(of(tableFile('orders', ['id'] as never) as never)).toStartWith('The file with a table "orders": The second argument of tableFile() is the text of the file')
})
