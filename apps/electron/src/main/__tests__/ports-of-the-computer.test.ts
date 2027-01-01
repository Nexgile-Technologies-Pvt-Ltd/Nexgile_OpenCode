/**
 * A port of the person's computer is open to every program on it, to every other user of it, and to each web page in the person's browser.
 * So every place of the desktop app, of the program for the terminal and of what they start that opens one says here who gets an answer.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const ROOT = join(import.meta.dir, '..', '..', '..', '..', '..')
const FOLDERS = ['apps/electron/src', 'apps/terminal/src', 'packages/shared/src', 'packages/server-core/src', 'packages/session-tools-core/src', 'packages/session-mcp-server/src', 'packages/pi-agent-server/src', 'packages/browser-host/src']

const WHO_GETS_AN_ANSWER: Record<string, string> = {
  'apps/electron/src/main/chrome-extension/server.ts': 'our extension alone: its own origin and the code of the pairing',
  'apps/terminal/src/cloud/forward.ts': 'everybody on this computer, as its person asked for with `nexgile cloud forward`; no other computer',
  'packages/server-core/src/office/bridge.ts': 'an add-in that was paired with the code of the settings, from its own page',
  'packages/server-core/src/threads/apps.ts': 'nobody: looks whether a port is free, and closes it again',
  'packages/server-core/src/transport/server.ts': 'who has the token of this start; `artifact-web-server.ts` takes its own cookie in place of it, from its own page',
  'packages/server-core/src/bootstrap/headless-start.ts': 'everybody, whether the program is well and nothing else; only with a port in the settings of a server',
  'packages/shared/src/auth/callback-server.ts': 'the page that carries the state of the sign-in that waits',
  'packages/shared/src/auth/oauth.ts': 'the same',
  'packages/shared/src/mcp/pool-server.ts': 'who was given its address, which holds 32 random bytes',
  'packages/shared/src/sandbox/bridge-script.ts': 'the programs of the same sandbox, in a network of their own',
  'packages/shared/src/sandbox/egress-proxy.ts': 'a chat\'s sandbox; whoever else finds the port of one reaches the hosts that this sandbox may reach, which needs no proxy, and no key is added. A page of the web is no client of a proxy',
}

const OPENS = /\bBun\.(?:serve|listen)\(|\b(?:createServer|createHttpServer|createHttpsServer)\(|new WebSocketServer\(/

function* filesOf(folder: string): Generator<string> {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) { if (!/^(?:__tests__|fixtures|testing|node_modules)$/.test(entry.name)) yield* filesOf(path) } else if (/\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(?:test|isolated|d)\./.test(entry.name)) yield path
  }
}

test('each place that opens a port says who gets an answer there', () => {
  const found = FOLDERS.flatMap((folder) => [...filesOf(join(ROOT, folder))])
    .filter((path) => OPENS.test(readFileSync(path, 'utf-8')))
    .map((path) => relative(ROOT, path).split(sep).join('/'))
  expect(found.sort()).toEqual(Object.keys(WHO_GETS_AN_ANSWER).sort())
})

test('each sign-in says whose answer it waits for', () => {
  const without = FOLDERS.concat('packages/app-ui/src').flatMap((folder) => [...filesOf(join(ROOT, folder))]).filter((path) => {
    const text = readFileSync(path, 'utf-8')
    return /await \(?(?:this\.opts\.)?createCallbackServer\b/.test(text) && !/\.expectState\(/.test(text)
  })
  expect(without).toEqual([])
})
