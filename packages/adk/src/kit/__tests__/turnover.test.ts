/** What an agent puts beside a chat is said in TypeScript (./packages/turnover.ts) as in YAML (packages/agent-spec/fixtures/v1/turnover). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import turnover from './packages/turnover.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/turnover')

test('the agent, its read and its test are the same in TypeScript and in YAML', () => {
  const built = build(turnover)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings.filter(({ severity }) => severity === 'error')).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()].sort()).toEqual(paths)
  const [mine, theirs] = [readPackage(built.files), readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))]
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(mine.package.model.agents.turnover?.chat?.sheets).toEqual(['page', 'chart', 'table', 'document', 'diagram', 'picture', 'code'])
  expect(mine.package.model.tests).toEqual(theirs.package.model.tests)
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
})
