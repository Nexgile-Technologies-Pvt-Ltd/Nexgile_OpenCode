/** The web, in TypeScript (./packages/opening-hours.ts), says the same as in YAML (packages/agent-spec/fixtures/v1/opening-hours). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import openingHours from './packages/opening-hours.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/opening-hours')
const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()

test('a package that searches the web, reads a page and uses a browser is the same in TypeScript and in YAML', () => {
  const built = build(openingHours)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.connections).toEqual(theirs.package.model.connections)
  expect(mine.package.model.reads['read-page']!.call).toEqual({ page: '${input.address}', about: '${input.question}', limit: 8 })
  expect(mine.package.model.reads['use-browser']!.call).toEqual({ browse: '${input.address}', steps: '${input.steps}' })
})
