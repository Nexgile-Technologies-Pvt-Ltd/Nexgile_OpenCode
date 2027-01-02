/** Every place of the desktop app that gives something to the rest of the computer asks where it has to (open-outside.ts), or says why it need not. */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const SRC = join(import.meta.dir, '..', '..')

/** What is opened there never comes from a folder, a page, an answer or a server of somebody else. */
const WITHOUT_ASKING: Record<string, string> = {
  'main/open-outside.ts': 'asks',
  'main/preload-bridge.ts': 'the yes of open-outside.ts is given on to it',
  'main/platform.ts': 'the yes of open-outside.ts is given on to it',
  'preload/bootstrap.ts': 'its `shell` is the bridge to preload-bridge.ts',
  'main/crafty/controller.ts': 'three pages of the settings of macOS, written down there',
  'main/artifact-web-server.ts': 'the address of our own small server',
  'main/browser-pane-manager/toolbar.ts': 'only our own links, which come back to the app',
  'main/menu.ts': 'the page of our guide',
  'main/notices.ts': 'the folder with the licences of the app',
  'main/handlers/extensions.ts': 'only pages of the web and mail',
  'main/handlers/chrome-browser.ts': 'the folder with our extension for a browser',
  'main/handlers/editor-settings.ts': 'the settings of the editor, in the folder of the app',
  'main/handlers/settings.ts': 'the key bindings, in the folder of the app',
  'main/handlers/system.ts': 'the folders with the logs of the app',
}

function* filesOf(folder: string): Generator<string> {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) { if (entry.name !== '__tests__') yield* filesOf(path) } else if (/\.tsx?$/.test(entry.name) && !entry.name.includes('.test.')) yield path
  }
}

test('each place that opens an address or a file outside of the app is known', () => {
  const found = [...filesOf(SRC)].filter((path) => /\b(?:shell|sh)\.(?:openExternal|openPath)\(/.test(readFileSync(path, 'utf-8'))).map((path) => relative(SRC, path).split(sep).join('/'))
  expect(found.sort()).toEqual(Object.keys(WITHOUT_ASKING).sort())
})
