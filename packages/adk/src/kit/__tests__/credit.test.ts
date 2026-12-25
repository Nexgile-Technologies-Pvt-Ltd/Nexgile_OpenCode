/** A team of agents in TypeScript (./packages/credit.ts) says the same as the one in YAML (packages/agent-spec/fixtures/v1/credit). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import credit from './packages/credit.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/credit')

test('the team, its rights and the budget of the case are the same in TypeScript and in YAML', () => {
  const built = build(credit)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()]).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.agents.lead!.team).toEqual(theirs.package.model.agents.lead!.team)
  expect(mine.package.model.workflows.credit!.budget).toEqual({ money: { amount: '3.00', currency: 'USD' }, tokens: 5_000_000 })
})
