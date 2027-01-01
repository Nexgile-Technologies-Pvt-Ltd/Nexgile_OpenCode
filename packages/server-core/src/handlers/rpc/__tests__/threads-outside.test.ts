/**
 * DOR-1 (#2306), DOR-2 (#2307): `threads:startOutsideThread`, `threads:sendToOutsideThread` and `threads:readOutsideThread` refuse an unknown workspace and
 * anything that is no request, and hand the rest to the threads service with the workspace's id. Only the platform may call them.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { configureThreadsService, resetThreadsServiceForTests } from '../../../threads/service'
import { HANDLED_CHANNELS, registerThreadsOutsideHandlers } from '../threads-outside'

const { START_OUTSIDE_THREAD, SEND_TO_OUTSIDE_THREAD, READ_OUTSIDE_THREAD, ANSWER_OUTSIDE_ASK, OUTSIDE_WORKSTREAM } = RPC_CHANNELS.threads
const WORKSPACE_ID = 'ws-dor1-test'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let tmp: string

function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  registerThreadsOutsideHandlers({ handle: (channel: string, handler: HandlerFn) => { handlers.set(channel, handler) } } as unknown as RpcServer, {} as never)
  const ctx: RequestContext = { clientId: 'platform', workspaceId: WORKSPACE_ID, webContentsId: null }
  return { handlers, call: async (channel: string, ...args: unknown[]) => handlers.get(channel)!(ctx, ...args) }
}

beforeAll(() => {
  savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  tmp = mkdtempSync(join(tmpdir(), 'dor1-handler-'))
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: WORKSPACE_ID, name: 'DOR-1 test', slug: 'dor1', rootPath: tmp, createdAt: 1 }], activeWorkspaceId: WORKSPACE_ID }))
})
afterEach(() => resetThreadsServiceForTests())
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
  rmSync(tmp, { recursive: true, force: true })
})

const person = { id: 'user-eddie', name: 'Eddie Editor' }
const start = { id: 'o1', door: 'api', person, from: 'build', title: '', task: 'Repair the nightly build.', folder: '/data/workspace/acme/shop', repository: 'acme/shop', budgetUsd: 5 }
const message = { id: 'o1', messageId: 'm1', door: 'slack', from: '#shop', person, text: 'Use pnpm.' }

const reading = { id: 'o1', what: 'messages', limit: 10 }
const pressed = { id: 'o1', askId: 'req_1', answer: 'approve' }

function threads(over: Record<string, unknown> = {}): string[] {
  const roots: string[] = []
  configureThreadsService(() => ({
    resolveWorkspaceRoot: (id: string) => { roots.push(id); return tmp },
    workspaceRoots: () => [tmp],
    settings: () => ({ ...DEFAULT_THREADS_SETTINGS, enabled: true }),
    onChanged: () => {},
    idleSweepMs: 0,
    ...over,
  }) as never)
  return roots
}

describe('the channels of threads from outside', () => {
  it('are five, and only the platform calls them', () => {
    const { handlers } = fakeServer()
    expect([...handlers.keys()]).toEqual([...HANDLED_CHANNELS])
    expect([...HANDLED_CHANNELS]).toEqual([START_OUTSIDE_THREAD, SEND_TO_OUTSIDE_THREAD, READ_OUTSIDE_THREAD, ANSWER_OUTSIDE_ASK, OUTSIDE_WORKSTREAM])
    for (const channel of HANDLED_CHANNELS) expect(CLOUD_CHANNELS[channel]).toMatchObject({ callers: 'platform' })
  })

  it('refuse an unknown workspace, and answer invalid_input for what is no request', async () => {
    threads()
    const { call } = fakeServer()
    for (const [channel, right] of [[START_OUTSIDE_THREAD, start], [SEND_TO_OUTSIDE_THREAD, message]] as const) {
      await expect(call(channel, 'no-such-workspace', right)).rejects.toThrow('Workspace not found')
      for (const bad of [undefined, null, 'o1', [right], {}, { ...right, id: '' }, { ...right, door: 'Slack!' }, { ...right, person: 'eddie' }]) {
        expect(await call(channel, WORKSPACE_ID, bad)).toMatchObject({ ok: false, code: 'invalid_input' })
      }
    }
    await expect(call(READ_OUTSIDE_THREAD, 'no-such-workspace', reading)).rejects.toThrow('Workspace not found')
    for (const bad of [undefined, null, 'o1', {}, { ...reading, id: '' }, { ...reading, limit: 0 }, { ...reading, what: 'files' }]) {
      expect(await call(READ_OUTSIDE_THREAD, WORKSPACE_ID, bad)).toMatchObject({ ok: false, code: 'invalid_input' })
    }
    await expect(call(ANSWER_OUTSIDE_ASK, 'no-such-workspace', pressed)).rejects.toThrow('Workspace not found')
    for (const bad of [undefined, null, 'o1', {}, { ...pressed, askId: '' }, { ...pressed, answer: 'yes' }]) await expect(call(ANSWER_OUTSIDE_ASK, WORKSPACE_ID, bad)).rejects.toThrow('An answer needs the thread')
    // no host here takes the news of a workstream, so none lives anywhere
    expect(await call(OUTSIDE_WORKSTREAM, WORKSPACE_ID, { do: 'list' })).toMatchObject({ ok: false, code: 'feature_disabled' })
  })

  it('hand the request to the threads service with the id of the workspace', async () => {
    const roots = threads()
    const { call } = fakeServer()
    // The checkout is not on this computer, and the thread is not there: the service's own refusals come back as they are
    expect(await call(START_OUTSIDE_THREAD, WORKSPACE_ID, start)).toMatchObject({ ok: false, code: 'folder_missing' })
    expect(await call(SEND_TO_OUTSIDE_THREAD, WORKSPACE_ID, message)).toMatchObject({ ok: false, code: 'thread_gone' })
    expect(await call(READ_OUTSIDE_THREAD, WORKSPACE_ID, reading)).toMatchObject({ ok: false, code: 'thread_gone' })
    expect(await call(ANSWER_OUTSIDE_ASK, WORKSPACE_ID, pressed)).toEqual({ result: 'over' })
    expect(new Set(roots)).toEqual(new Set([WORKSPACE_ID]))
  })

  it('AUT-8: lists the workstreams of the workspace where their news is taken', async () => {
    threads({ workstreamTold: () => {} })
    const { call } = fakeServer()
    await expect(call(OUTSIDE_WORKSTREAM, 'no-such-workspace', { do: 'list' })).rejects.toThrow('Workspace not found')
    expect(await call(OUTSIDE_WORKSTREAM, WORKSPACE_ID, { do: 'list' })).toMatchObject({ ok: true, do: 'list' })
    for (const bad of [undefined, null, {}, { do: 'merge' }, { do: 'say', projectId: 'p' }]) expect(await call(OUTSIDE_WORKSTREAM, WORKSPACE_ID, bad)).toMatchObject({ ok: false, code: 'invalid_input' })
  })

  it('start nothing while the switch is off', async () => {
    threads({ outsideOff: () => true })
    const { call } = fakeServer()
    expect(await call(START_OUTSIDE_THREAD, WORKSPACE_ID, start)).toMatchObject({ ok: false, code: 'feature_disabled' })
  })
})
