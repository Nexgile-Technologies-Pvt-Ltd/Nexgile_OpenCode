/**
 * The desktop app runs this code in Electron's main process, which is Node: there is no `Bun` there, and a function that
 * needs it ends with "Bun is not defined" in the moment in which somebody uses it. Our tests run in Bun and do not see it.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../../../..')
const RUN_BY_THE_DESKTOP = ['packages/server-core/src', 'packages/shared/src', 'packages/platform-client/src', 'packages/protocol/src', 'packages/core/src', 'apps/electron/src/main']

/** What only Bun runs, and who starts it. */
const ONLY_IN_BUN: Record<string, string> = {
  'packages/server-core/src/bootstrap/headless-start.ts': 'asks first whether Bun is there',
  'packages/server-core/src/services/code-index/code-pack-worker.ts': 'a process of its own, started with Bun',
  'packages/server-core/src/services/code-index/room.ts': "asked by the workspace's runner alone",
  'packages/shared/src/pages/data-store.ts': "a live page's data, in a process of its own",
  'packages/shared/src/pages/data-write.ts': 'the text of a program for Bun',
}

test('what the desktop app runs asks nothing of Bun', async () => {
  const found = new Set<string>()
  for (const folder of RUN_BY_THE_DESKTOP) {
    for await (const name of new Bun.Glob('**/*.{ts,tsx}').scan({ cwd: join(ROOT, folder) })) {
      const file = name.replaceAll('\\', '/')
      if (/(^|\/)(__tests__|__fixtures__|tests?|testing)\/|\.(test|isolated|integration)\.tsx?$|\.test-[\w-]+\.ts$|-testing\.ts$|\.d\.ts$/.test(file)) continue
      const code = readFileSync(join(ROOT, folder, file), 'utf8').split('\n').filter(line => !/^\s*(\*|\/\/|\/\*)/.test(line)).join('\n')
      if (/(?<![\w.'"`$?])Bun\??\.[a-zA-Z$]+|from ['"]bun(:\w+)?['"]/.test(code)) found.add(`${folder}/${file}`)
    }
  }
  expect([...found].sort()).toEqual(Object.keys(ONLY_IN_BUN).sort())
})
