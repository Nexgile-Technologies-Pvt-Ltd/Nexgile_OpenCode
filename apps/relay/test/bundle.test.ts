/**
 * SRC-10 (#913): what is in the program that a customer runs. A file of platform-api that is not in this list must not come into it
 * unseen: the code that reads documents is shared, and nothing that knows a database, a server or an account of ours is.
 */
import { beforeAll, expect, test } from 'bun:test'
import { join, relative, resolve } from 'node:path'

const root = resolve(import.meta.dir, '../../..')
let inputs: string[]
let text: string
beforeAll(async () => {
  const built = await Bun.build({ entrypoints: [join(root, 'apps/relay/src/main.ts')], target: 'bun', metafile: true })
  inputs = Object.keys((built as unknown as { metafile: { inputs: Record<string, unknown> } }).metafile.inputs).map((path) => relative(root, resolve(process.cwd(), path)).replaceAll('\\', '/'))
  text = await built.outputs[0]!.text()
})

test('two packages, and no other', () => {
  expect([...new Set(inputs.flatMap((path) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(path)?.[1] ?? []))].toSorted()).toEqual(['ldapts', 'zod'])
})

test('of platform-api only what reads documents', () => {
  expect(inputs.filter((path) => path.startsWith('apps/platform-api/')).map((path) => path.slice('apps/platform-api/src/'.length)).toSorted()).toEqual([
    'knowledge/connections/kinds.ts',
    'knowledge/connectors/calls.ts',
    'knowledge/connectors/confluence-reader.ts',
    'knowledge/connectors/confluence-readers.ts',
    'knowledge/connectors/connector.ts',
    'knowledge/connectors/reader-rules.ts',
    'knowledge/connectors/readers.ts',
    'knowledge/connectors/source-tree.ts',
    'knowledge/connectors/versions.ts',
    'knowledge/convert/confluence-storage.ts',
    'modules/git/azure-devops/names.ts',
    'modules/git/url-normalise.ts',
  ])
  expect(inputs.filter((path) => !/^(?:apps\/(?:relay|platform-api)\/src|packages\/platform-client\/src)\/|node_modules\//.test(path))).toEqual([])
})

test('nothing that waits for a call, and nothing that starts another program', () => {
  for (const word of ['Bun.serve', 'createServer', '.listen(', 'node:http2', 'child_process', 'Bun.spawn', 'node:cluster', 'eval(']) expect([word, text.includes(word)]).toEqual([word, false])
})
