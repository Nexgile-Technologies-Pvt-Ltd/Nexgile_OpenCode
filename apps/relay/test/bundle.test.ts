/**
 * SRC-10 (#913): what is in the program that a customer runs. A file of platform-api that is not in this list must not come into it
 * unseen: the code that reads documents is shared, and nothing that knows a database, a server or an account of ours is.
 */
import { beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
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

test('of platform-api only what reads documents, requests to a Git server and its webhooks', () => {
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
    'modules/git/bitbucket/events.ts',
    'modules/git/bitbucket/names.ts',
    'modules/git/ref-updates.ts',
    'modules/git/url-normalise.ts',
    'relay/git-events.ts',
    'relay/git-requests.ts',
  ])
  expect(inputs.filter((path) => !/^(?:apps\/(?:relay|platform-api)\/src|packages\/platform-client\/src)\/|node_modules\//.test(path))).toEqual([])
})

test('the image is built from all of them', () => {
  const folders = [...readFileSync(join(root, 'infra/Dockerfile.relay'), 'utf8').matchAll(/^COPY (\S+\/src\S*) \1$/gm)].map(([, folder]) => folder!)
  expect(folders).toContain('apps/relay/src')
  expect(inputs.filter((path) => !path.includes('node_modules/') && !folders.some((folder) => path.startsWith(`${folder}/`)))).toEqual([])
})

test('one place that waits for a call, for the webhooks of a Git server, and nothing that starts another program', () => {
  expect(text.split('Bun.serve').length - 1).toBe(1)
  for (const word of ['createServer', '.listen(', 'node:http2', 'child_process', 'Bun.spawn', 'node:cluster', 'eval(']) expect([word, text.includes(word)]).toEqual([word, false])
})
