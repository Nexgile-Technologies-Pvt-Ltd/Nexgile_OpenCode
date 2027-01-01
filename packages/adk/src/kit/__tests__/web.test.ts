/** The web, in TypeScript (./packages/opening-hours.ts and ./packages/customs-news.ts), says the same as in YAML (packages/agent-spec/fixtures/v1). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import customsNews from './packages/customs-news.ts'
import openingHours from './packages/opening-hours.ts'

const sameAs = (name: string, given: Parameters<typeof build>[0]) => {
  const folder = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1', name)
  const paths = [...new Bun.Glob('**/*').scanSync(folder)].map((path) => path.replaceAll('\\', '/')).sort()
  const built = build(given)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(folder, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.connections).toEqual(theirs.package.model.connections)
  return mine.package.model
}

test('a package that asks the web a question, and searches news, pictures and videos, is the same in TypeScript and in YAML', () => {
  const { reads, tests } = sameAs('customs-news', customsNews)
  expect(reads['ask-perplexity']!.call).toEqual({ ask_web: '${input.question}', since: '${input.since}', until: '${input.until}', country: 'DE', language: 'en' })
  expect(reads['search-news']!.call).toEqual({ search: '${input.words}', limit: 5, finds: 'news', since: '${input.since}', until: '${input.until}' })
  expect(tests['strike-in-hamburg']!.start!.press).toHaveLength(4)
})

test('a package that searches the web, reads a page and uses a browser is the same in TypeScript and in YAML', () => {
  const { reads } = sameAs('opening-hours', openingHours)
  expect(reads['read-page']!.call).toEqual({ page: '${input.address}', about: '${input.question}', limit: 8 })
  expect(reads['use-browser']!.call).toEqual({ browse: '${input.address}', steps: '${input.steps}' })
})
