/** Questions over the facts of a knowledge base, in TypeScript (./packages/waiting-orders.ts), say the same as in YAML (fixtures/v1/waiting-orders). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import waitingOrders from './packages/waiting-orders.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/waiting-orders')
const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()

test('a package that asks the facts of a knowledge base is the same in TypeScript and in YAML', () => {
  const built = build(waitingOrders)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.reads['ask-plant']!.call).toEqual({ ask_facts: '${input.question}', limit: 50 })
  expect(mine.package.model.tests['order-behind-a-part']!.start).toEqual(theirs.package.model.tests['order-behind-a-part']!.start)
})
