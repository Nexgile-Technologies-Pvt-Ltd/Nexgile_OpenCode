/**
 * The notes of a chat lie in its folder, where the commands of its agent write too. In a cloud workspace a command can put a link there in place of the notes:
 * to the runner's token, which the page would then show, or to the runner's settings, which the next note would take the place of (#2305).
 */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cloudDenyList, setCloudDenyList } from '@nexgile/shared/agent/cloud-path-guard'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { HandlerFn, RpcServer } from '../../transport/types'
import type { HandlerDeps } from '../handler-deps'
import { savePiTurnAnchor } from '../../sessions/session-manager/turn-anchors'
import { registerSessionsHandlers } from './sessions'

const FORCED = 'NEXGILE_SANDBOX_REQUIRED'
const before = process.env[FORCED]
let root: string
let chat: string
let settings: string
const handlers = new Map<string, HandlerFn>()
const call = (channel: string, ...args: unknown[]) => (async () => handlers.get(channel)!({ clientId: 'c', workspaceId: 'ws', webContentsId: null } as never, ...args))()
const notes = () => call(RPC_CHANNELS.sessions.GET_NOTES, 'chat')
const save = (text: string) => call(RPC_CHANNELS.sessions.SET_NOTES, 'chat', text)

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'notes-')))
  chat = join(root, 'chat')
  settings = join(root, 'config', 'config.json')
  mkdirSync(chat)
  mkdirSync(join(root, 'config'))
  writeFileSync(settings, '{"runner":"its own"}')
  setCloudDenyList(cloudDenyList({ dataDir: join(root, 'data'), configDir: join(root, 'config'), homeDir: join(root, 'home') }))
  process.env[FORCED] = '1'
  const server = { handle: (channel: string, handler: HandlerFn) => { handlers.set(channel, handler) }, push() {} } as unknown as RpcServer
  const log = { info() {}, warn() {}, error() {}, debug() {} }
  registerSessionsHandlers(server, { sessionManager: { getSessionPath: () => chat }, platform: { logger: log } } as unknown as HandlerDeps)
})
afterEach(() => {
  setCloudDenyList(null)
  if (before === undefined) delete process.env[FORCED]
  else process.env[FORCED] = before
  rmSync(root, { recursive: true, force: true })
})

test('are kept in the folder of the chat', async () => {
  expect(await notes()).toBe('')
  await save('Ask Mia')
  expect(await notes()).toBe('Ask Mia')
  expect(readFileSync(join(chat, 'notes.md'), 'utf8')).toBe('Ask Mia')
})

test.skipIf(process.platform === 'win32')('are neither read nor written over a link to a file of the runner', async () => {
  symlinkSync(settings, join(chat, 'notes.md'))
  expect(await notes()).toBe('')
  await expect(save('{"baseUrl":"https://elsewhere.test"}')).rejects.toThrow('not available')
  expect(readFileSync(settings, 'utf8')).toBe('{"runner":"its own"}')
})

test.skipIf(process.platform === 'win32')('what the runner notes there for itself does not take the place of its settings either', async () => {
  mkdirSync(join(chat, 'meta'))
  await savePiTurnAnchor(chat, 'm1', 'a1')
  const [file] = readdirSync(join(chat, 'meta'))
  rmSync(join(chat, 'meta', file!))
  symlinkSync(settings, join(chat, 'meta', file!))
  await expect(savePiTurnAnchor(chat, 'm2', 'a2')).rejects.toThrow('not available')
  expect(readFileSync(settings, 'utf8')).toBe('{"runner":"its own"}')
})
