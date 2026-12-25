/**
 * Every field of the format can be written with the kit: the package `everything` in TypeScript (./packages/everything.ts) says the same
 * as the one in YAML (packages/agent-spec/fixtures/v1/everything), which has every field of the format at least once.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { readPackage } from '@nexgile/agent-spec/files'
import { build, type Built } from '@nexgile/adk'
import everything from './packages/everything.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/everything')
/** The kit takes an object itself where the format takes a name, so this object is in the package in TypeScript and not in the YAML. */
const ONLY_HERE = 'ontology/objects/person.yaml'

function filesIn(folder: string): Map<string, Uint8Array> {
  const paths = [...new Bun.Glob('**/*').scanSync(folder)].map((path) => path.replaceAll('\\', '/')).sort()
  return new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(folder, path)))] as const))
}
function opened(files: Map<string, Uint8Array>) {
  const read = readPackage(files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems, null, 2))
  return read.package
}
function builtEverything(): Built {
  const result = build(everything)
  if (!result.ok) throw new Error(result.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  return result
}
/** The YAML example has its texts in expressions between single quotes, and the kit writes double quotes. The meaning is the same. */
const sameQuotes = (value: unknown): unknown => JSON.parse(JSON.stringify(value), (_, text: unknown) => (typeof text === 'string' && text.includes('${') ? text.replace(/'([^']*)'/g, '"$1"') : text))

test('the package with every field of the format says in TypeScript what it says in YAML', () => {
  const ours = builtEverything()
  expect([...ours.files.keys()].filter((path) => path !== ONLY_HERE)).toEqual([...filesIn(YAML).keys()])
  const mine = opened(new Map([...ours.files].filter(([path]) => path !== ONLY_HERE)))
  const theirs = opened(filesIn(YAML))
  const { changes, unreadable } = describeChanges(theirs, mine)
  expect({ changes, unreadable }).toEqual({ changes: [], unreadable: [] })
  expect(describeChanges(mine, theirs).changes).toEqual([])
  // field by field, with every field that says what holds without it, such as "personal: false"
  expect(mine.model as unknown).toEqual(sameQuotes(theirs.model))
})

test('the one thing the kit adds is the object that the link of the YAML names and does not have', () => {
  const ours = builtEverything()
  const { changes } = describeChanges(opened(filesIn(YAML)), opened(ours.files))
  expect(changes.map(({ file }) => file)).toEqual([ONLY_HERE])
})

test('the texts that are hard to write arrive as they are: other scripts, an indented line, a query of two lines', () => {
  const { package: model } = builtEverything()
  expect(model.manifest.title).toBe('كل شيء · 一切 · Everything 🧰')
  expect(model.manifest.description).toBe('Every field of the format at least once.\nIt is no sensible process.\n')
  expect(model.agents.helper!.instructions).toBe('Help.\n\n  With an indented line, 指示, and تعليمات.\n')
  expect((model.reads['by-query']!.call as { query: string }).query).toBe('select ORDER_NO as "orderId"\nfrom shop.orders where ORDER_NO = :orderId and BUYER_MAIL = :for_person\n')
})
