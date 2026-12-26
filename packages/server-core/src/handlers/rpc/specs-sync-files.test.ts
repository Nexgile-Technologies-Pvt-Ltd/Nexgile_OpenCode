/**
 * `specs:syncFiles`: the app asks an agent which unfinished tasks the code already does, reads the answer itself and
 * ticks them. The request is the app's own, so the chat suggests no skill from it and guesses no next message (#1111).
 */
import { afterEach, beforeEach, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { SendMessageOptions } from '@nexgile/shared/protocol'
import { addWorkspace } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerSpecsHandlers } from './specs'

const TASKS = '# Implementation Plan: Parcel numbers\n\n- [x] 1. Add the check\n  - Requirements: 1.1\n- [ ] 2. Refuse what is no text\n  - Requirements: 1.2\n- [ ] 3. Print a label\n  - Requirements: 1.3\n'

let dir: string
let workspaceId: string
const handlers = new Map<string, (...args: unknown[]) => unknown>()
const sent: Array<{ sessionId: string; text: string; options?: SendMessageOptions }> = []
const pushed: Array<{ channel: string; payload: unknown }> = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'specs-sync-'))
  if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  workspaceId = addWorkspace({ name: `Sync ${Math.random().toString(36).slice(2, 8)}`, rootPath: join(dir, 'workspace') }).id
  sent.length = 0
  pushed.length = 0
  let done: (event: unknown) => void = () => {}
  const sessionManager = {
    createSession: async () => ({ id: 'check' }),
    pendingPermissionAsks: () => [],
    onSessionActivity: () => () => {},
    onSessionComplete: (listener: (event: unknown) => void) => { done = listener; return () => {} },
    sendMessage: async (sessionId: string, text: string, _a?: unknown, _s?: unknown, options?: SendMessageOptions) => {
      sent.push({ sessionId, text, ...(options ? { options } : {}) })
      done({ sessionId, reason: 'complete', finalText: '```json\n{"done": ["2"], "partial": ["3"], "notes": {"2": "check.js line 1"}}\n```' })
    },
  }
  const server = {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => { handlers.set(channel, handler) },
    push: (channel: string, _target: unknown, ...args: unknown[]) => { pushed.push({ channel, payload: args.at(-1) }) },
  }
  const log = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
  registerSpecsHandlers(server as unknown as RpcServer, { platform: { logger: log }, sessionManager } as unknown as HandlerDeps)
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

it('sends the request as its own, ticks what the answer names and tells the page', async () => {
  const folder = join(dir, 'shop')
  const spec = join(folder, '.nexgile', 'specs', 'parcel-numbers')
  mkdirSync(spec, { recursive: true })
  writeFileSync(join(spec, 'requirements.md'), '# Requirements Document: Parcel numbers\n')
  writeFileSync(join(spec, 'tasks.md'), TASKS)
  expect(await handlers.get(RPC_CHANNELS.specs.SYNC_FILES)!({}, workspaceId, 'parcel-numbers', folder)).toEqual({ sessionId: 'check' })
  for (let i = 0; i < 100 && !pushed.some(p => p.channel === RPC_CHANNELS.specs.SYNCED); i++) await Bun.sleep(5)
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({ sessionId: 'check', options: { appReadsAnswer: true } })
  expect(readFileSync(join(spec, 'tasks.md'), 'utf-8')).toBe(TASKS.replace('- [ ] 2.', '- [x] 2.'))
  expect(pushed.find(p => p.channel === RPC_CHANNELS.specs.SYNCED)?.payload).toMatchObject({ specName: 'parcel-numbers', sessionId: 'check', marked: ['2'], partial: ['3'] })
})
