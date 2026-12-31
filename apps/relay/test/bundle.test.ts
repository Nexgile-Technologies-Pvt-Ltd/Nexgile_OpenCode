/**
 * SRC-10 (#913): what is in the program that a customer runs. A file of platform-api that is not in this list must not come into it
 * unseen: the code that reads documents is shared, and nothing that knows a database, a server or an account of ours is.
 */
import { beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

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

test('of platform-api only the kinds of connection, requests to a Git server and its webhooks, and those to a Jira and to a Confluence that is published to', () => {
  expect(inputs.filter((path) => path.startsWith('apps/platform-api/')).map((path) => path.slice('apps/platform-api/src/'.length)).toSorted()).toEqual([
    'knowledge/connections/kinds.ts',
    'modules/git/azure-devops/names.ts',
    'modules/git/bitbucket/events.ts',
    'modules/git/bitbucket/names.ts',
    'modules/git/gitlab-note.ts',
    'modules/git/ref-updates.ts',
    'modules/git/url-normalise.ts',
    'modules/runners/providers/der.ts',
    'relay/confluence-requests.ts',
    'relay/git-events.ts',
    'relay/git-requests.ts',
    'relay/jira-requests.ts',
    // the name of the host alone
    'trackers/linear/host.ts',
  ])
  expect(inputs.filter((path) => !/^(?:apps\/(?:relay|platform-api)\/src|packages\/(?:document-systems|platform-client|tunnel)\/src)\/|node_modules\//.test(path))).toEqual([])
})

test('of the readers of document systems only what reads a Confluence, and what every reader needs', () => {
  expect(inputs.filter((path) => path.startsWith('packages/document-systems/')).map((path) => path.slice('packages/document-systems/src/'.length)).toSorted()).toEqual([
    'calls.ts',
    'confluence-reader.ts',
    'confluence-readers.ts',
    'confluence-storage.ts',
    'connector.ts',
    'file-names.ts',
    'hosts.ts',
    'problems.ts',
    'reader-rules.ts',
    'readers.ts',
    'source-tree.ts',
    'versions.ts',
  ])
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

test('its types come from little more: an import of a type alone brings no database and no server into its type check', () => {
  // such an import made the type check of this small program need more memory than a program of node gets
  const reached = new Set<string>()
  const next = [join(root, 'apps/relay/src/main.ts')]
  for (let file = next.pop(); file; file = next.pop()) {
    if (reached.has(file)) continue
    reached.add(file)
    const source = readFileSync(file, 'utf8')
    for (const [, path] of source.matchAll(/^(?:import|export|\} from) .*?'(\.[^']+\.ts)'/gm)) next.push(resolve(dirname(file), path!))
    for (const [, name] of source.matchAll(/^(?:import|export|\} from) .*?'@nexgile\/document-systems\/([^']+)'/gm)) next.push(join(root, 'packages/document-systems/src', `${name}.ts`))
  }
  const readers = [...reached].map((path) => relative(root, path).replaceAll('\\', '/')).filter((path) => path.startsWith('packages/document-systems/'))
  expect(readers).toContain('packages/document-systems/src/confluence-settings.ts')
  const platform = [...reached].map((path) => relative(root, path).replaceAll('\\', '/')).filter((path) => path.startsWith('apps/platform-api/')).toSorted()
  expect(platform).toContain('apps/platform-api/src/knowledge/connections/kinds.ts')
  expect(platform.filter((path) => /\/(?:specs|connections\/service|config|db)\b/.test(path))).toEqual([])
  expect(platform.length).toBeLessThan(40)
})
