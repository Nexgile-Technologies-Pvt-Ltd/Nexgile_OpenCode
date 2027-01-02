/**
 * What leaves an area that is there for tests says so (`packages/agent-runtime/src/for-tests`): whoever reads an email or a message sees no page of the Console
 * around it, and would take a test for real work. So each part of the Runtime that writes to people, or names an area in a text, asks what kind of area it is.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')
const FOLDERS = ['packages/agent-runtime/src', 'apps/agent-runtime/src']
const WRITES = /\bmailer\??\.send\(|\bsendOutside\(|\bsay\([^)]*\{ area: /
const ASKS = /from '(?:\.\.\/)+for-tests\/index\.ts'|from '@nexgile\/agent-runtime\/for-tests'/
/** They hand on what another part has written. */
const HAND_ON: Record<string, string> = {
  'apps/agent-runtime/src/inbox-part.ts': 'the mail server of the Runtime, for all parts that write',
  'packages/agent-runtime/src/programs/send.ts': 'the way to an address on the web',
}

async function* sources(): AsyncGenerator<{ file: string; text: string }> {
  for (const folder of FOLDERS) {
    for await (const found of new Bun.Glob('**/*.ts').scan(join(ROOT, folder))) {
      const name = found.replaceAll('\\', '/')
      if (!/(^|\/)(__tests__|testing)\//.test(name)) yield { file: `${folder}/${name}`, text: await Bun.file(join(ROOT, folder, name)).text() }
    }
  }
}

test('each part that writes to people asks whether the area is there for tests', async () => {
  const [silent, seen] = [[] as string[], new Set<string>()]
  for await (const { file, text } of sources()) {
    if (!WRITES.test(text)) continue
    seen.add(file)
    if (!ASKS.test(text) && !Object.hasOwn(HAND_ON, file)) silent.push(file)
  }
  expect(silent).toEqual([])
  expect(seen.size).toBeGreaterThan(5)
  // an exception that nothing needs any more would hide the next part
  for (const file of Object.keys(HAND_ON)) expect([file, seen.has(file)]).toEqual([file, true])
})

test('the title of a window of the Console is written in one place, which says it too', async () => {
  const places: string[] = []
  for await (const found of new Bun.Glob('**/*.{ts,tsx}').scan(join(ROOT, 'apps/agent-console/src'))) {
    const name = found.replaceAll('\\', '/')
    if (!/(^|\/)__tests__\//.test(name) && /\bdocument\.title = /.test(await Bun.file(join(ROOT, 'apps/agent-console/src', name)).text())) places.push(name)
  }
  expect(places).toEqual(['ui/Page.tsx'])
  expect(await Bun.file(join(ROOT, 'apps/agent-console/src/ui/Page.tsx')).text()).toContain("isForTests ? 'Test: ' : ''")
})
