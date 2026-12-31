/**
 * EVR-1 (#2395): `threads:getWait` and `threads:answerWait` for platform-api's push service: they refuse an unknown workspace and
 * a request that names no answer, and the answer goes to the threads service with the person that the platform calls for, never one
 * that the request names.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { configureThreadsService, getThreadsService, resetThreadsServiceForTests } from '../../../threads/service'
import { HANDLED_CHANNELS, registerThreadsWaitHandlers } from '../threads-waits'

const WORKSPACE_ID = 'ws-evr1-test'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let tmp: string

const { GET_WAIT, ANSWER_WAIT } = RPC_CHANNELS.threads
const handlers = new Map<string, HandlerFn>()
const server: RpcServer = {
  handle: (channel, handler) => { handlers.set(channel, handler) },
  push: () => {},
  invokeClient: async () => undefined,
  hasClientCapability: () => false,
  findClientsWithCapability: () => [],
}
const platform = (sub?: string): RequestContext['principal'] => ({ kind: 'platform', service: 'push', ...(sub ? { actingFor: { sub } } : {}) }) as unknown as RequestContext['principal']
const call = (channel: string, principal: RequestContext['principal'], ...args: unknown[]) =>
  Promise.resolve(handlers.get(channel)!({ clientId: 'platform', workspaceId: WORKSPACE_ID, webContentsId: null, principal } as RequestContext, ...args))

const waits: unknown[][] = []
const answers: unknown[][] = []

beforeAll(() => {
  savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  tmp = mkdtempSync(join(tmpdir(), 'evr1-handler-'))
  mkdirSync(CONFIG_DIR, { recursive: true })
  writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: WORKSPACE_ID, name: 'EVR-1 test', slug: 'evr1', rootPath: tmp, createdAt: 1 }], activeWorkspaceId: WORKSPACE_ID }))
  registerThreadsWaitHandlers(server, {} as never)
})
beforeEach(() => {
  waits.length = 0
  answers.length = 0
  configureThreadsService(() => ({ resolveWorkspaceRoot: () => tmp, workspaceRoots: () => [tmp], settings: () => ({ ...DEFAULT_THREADS_SETTINGS, enabled: true }), onChanged: () => {}, idleSweepMs: 0 }) as never)
  const service = getThreadsService()
  service.waitOf = (...args) => { waits.push(args); return { id: 'question:1', question: { text: 'Yes?', suggestions: ['Yes', 'No'] } } }
  service.answerWait = async (...args) => { answers.push(args); return 'taken' }
})
afterEach(() => resetThreadsServiceForTests())
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
  rmSync(tmp, { recursive: true, force: true })
})

describe('threads:getWait and threads:answerWait', () => {
  it('registers exactly its two channels', () => {
    expect([...handlers.keys()]).toEqual([...HANDLED_CHANNELS])
    expect([...HANDLED_CHANNELS]).toEqual(['threads:getWait', 'threads:answerWait'])
  })

  it('refuses an unknown workspace', async () => {
    await expect(call(GET_WAIT, platform(), 'no-such-workspace', 'shop', 'thr_1')).rejects.toThrow('Workspace not found')
    await expect(call(ANSWER_WAIT, platform('u-1'), 'no-such-workspace', 'shop', 'thr_1', { waitId: 'question:1', answer: 0 })).rejects.toThrow('Workspace not found')
    expect([waits, answers]).toEqual([[], []])
  })

  it('hands on what the thread waits for, of the workspace', async () => {
    expect(await call(GET_WAIT, platform(), WORKSPACE_ID, 'shop', 'thr_1')).toEqual({ id: 'question:1', question: { text: 'Yes?', suggestions: ['Yes', 'No'] } })
    expect(waits).toEqual([[WORKSPACE_ID, 'shop', 'thr_1']])
  })

  it('refuses a request without a wait or with an answer that is no place', async () => {
    for (const bad of [undefined, null, 'yes', {}, { waitId: 'question:1' }, { waitId: 7, answer: 0 }, { waitId: 'question:1', answer: 'Yes' }, { waitId: 'question:1', answer: 0.5 }]) {
      await expect(call(ANSWER_WAIT, platform('u-1'), WORKSPACE_ID, 'shop', 'thr_1', bad)).rejects.toThrow('An answer needs the wait')
    }
    expect(answers).toEqual([])
  })

  it('names the person that the platform calls for, with the name it gives', async () => {
    const answer = { waitId: 'question:1', answer: 1 }
    expect(await call(ANSWER_WAIT, platform('u-1'), WORKSPACE_ID, 'shop', 'thr_1', { ...answer, name: '  Anna  ', author: { id: 'u-9', name: 'Eve' } })).toEqual({ result: 'taken' })
    await call(ANSWER_WAIT, platform('u-1'), WORKSPACE_ID, 'shop', 'thr_1', { ...answer, name: 7 })
    await call(ANSWER_WAIT, platform(), WORKSPACE_ID, 'shop', 'thr_1', { ...answer, name: 'Nobody' })
    expect(answers.map((a) => a[5])).toEqual([{ id: 'u-1', name: 'Anna' }, { id: 'u-1', name: 'u-1' }, undefined])
    expect(answers[0]!.slice(0, 5)).toEqual([WORKSPACE_ID, 'shop', 'thr_1', 'question:1', 1])
  })
})
