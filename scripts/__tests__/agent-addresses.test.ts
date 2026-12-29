/**
 * The rule for addresses that somebody types stands in one place (FIN-5, #2091): packages/agent-runtime/src/http/addresses.ts. A second list of nets
 * in another part would miss what the first one learns.
 */
import { expect, test } from 'bun:test'
import { join, resolve } from 'path'

const ROOT = resolve(import.meta.dir, '..', '..')
const FOLDERS = ['packages/agent-runtime/src', 'packages/agent-connectors/src', 'packages/agent-spec/src', 'packages/agent-ontology/src', 'apps/agent-runtime/src']
/** What only a list of nets has: its class, the usual nets of a company, and where a cloud hands out its keys. */
const LIST = /\bBlockList\b|\b(?:192\.168|172\.16)\.0\.0\b|\/latest\/meta-data/

test('there is one list of nets for the Runtime, and nobody keeps another one', async () => {
  const own: string[] = []
  let read = 0
  for (const folder of FOLDERS)
    for await (const file of new Bun.Glob('**/*.ts').scan(join(ROOT, folder))) {
      if (file.replaceAll('\\', '/').includes('__tests__/')) continue
      read++
      if (LIST.test(await Bun.file(join(ROOT, folder, file)).text())) own.push(`${folder}/${file.replaceAll('\\', '/')}`)
    }
  expect(read).toBeGreaterThan(1_000)
  expect(own.sort()).toEqual(['packages/agent-runtime/src/http/addresses.ts', 'packages/agent-runtime/src/http/testing/index.ts'])
})
