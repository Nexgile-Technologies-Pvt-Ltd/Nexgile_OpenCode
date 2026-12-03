/**
 * SAG-01 step 2: the runner side of a specs agent job (`specs:runAgentJob`, `specs:cancelAgentJob`,
 * `specs:agentJobFinished`) against a session manager double: the session's options, the cost and time stops,
 * cancel, the answer pushed only to the caller, and the session deleted after.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { PushTarget } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import type { SpecAgentJobResult } from '@nexgile/shared/specs'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { AGENT_JOB_COST_POLL_MS, HANDLED_CHANNELS, registerSpecAgentJobHandlers, specAgentJobsRunning } from './spec-agent-jobs'

const WORKSPACE_ID = 'ws-sag01-test'
/** A made-up provider key, built from parts so the repository holds no key-shaped string. */
const FAKE_KEY = ['sk', 'live', 'abcdef'].join('-')
const JOB = '0193a000-0000-7000-8000-0000000000a1'
const PROMPT = 'Draft the requirements. SECRET-PROMPT-TEXT'
const REPLY = 'Here it is.\n````markdown\n# Requirements\nSECRET-REPLY-TEXT\n````\n'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let root: string
let checkout: string

interface Completion { sessionId: string; workspaceId: string; reason: 'complete' | 'interrupted' | 'error' | 'timeout'; finalText?: string }

/** A session manager double: each sendMessage runs `turn`, which decides when and how the turn ends. */
function fakeSessions(turn: (s: FakeTurn) => void | Promise<void>) {
  const created: Array<{ workspaceId: string; options: Record<string, unknown>; internal: unknown }> = []
  const sent: Array<{ id: string; message: string }> = []
  const canceled: string[] = []
  const deleted: string[] = []
  const listeners = new Set<(e: Completion) => void>()
  const usage = new Map<string, { inputTokens: number; outputTokens: number; costUsd: number }>()
  let n = 0
  const complete = (e: Completion) => { for (const l of [...listeners]) l(e) }
  const manager = {
    async createSession(workspaceId: string, options: Record<string, unknown>, internal: unknown) {
      created.push({ workspaceId, options, internal })
      const id = `s${++n}`
      usage.set(id, { inputTokens: 0, outputTokens: 0, costUsd: 0 })
      return { id }
    },
    async sendMessage(id: string, message: string) {
      sent.push({ id, message })
      await turn({
        id,
        setUsage: (u) => usage.set(id, { ...usage.get(id)!, ...u }),
        finish: (finalText) => complete({ sessionId: id, workspaceId: WORKSPACE_ID, reason: 'complete', finalText }),
        fail: () => complete({ sessionId: id, workspaceId: WORKSPACE_ID, reason: 'error' }),
      })
    },
    async cancelProcessing(id: string) {
      canceled.push(id)
      setTimeout(() => complete({ sessionId: id, workspaceId: WORKSPACE_ID, reason: 'interrupted' }), 5)
    },
    async deleteSession(id: string) { deleted.push(id) },
    getSessionSnapshot(id: string) {
      const u = usage.get(id)
      return u ? { id, model: 'deepseek-chat', tokenUsage: { ...u, totalTokens: u.inputTokens + u.outputTokens, contextTokens: 0 } } : null
    },
    onSessionComplete(l: (e: Completion) => void) { listeners.add(l); return () => listeners.delete(l) },
    onSessionActivity() { return () => {} },
  }
  return { manager: manager as unknown as HandlerDeps['sessionManager'], created, sent, canceled, deleted }
}

interface FakeTurn {
  id: string
  setUsage(u: Partial<{ inputTokens: number; outputTokens: number; costUsd: number }>): void
  finish(finalText?: string): void
  fail(): void
}

function harness(turn: (s: FakeTurn) => void | Promise<void>, pollMs = 20) {
  const sessions = fakeSessions(turn)
  const handlers = new Map<string, HandlerFn>()
  const pushes: Array<{ channel: string; target: PushTarget; args: unknown[] }> = []
  const logs: string[] = []
  const server: RpcServer = {
    handle(channel, handler) { handlers.set(channel, handler) },
    push(channel, target, ...args) { pushes.push({ channel, target, args }) },
    async invokeClient() { return undefined },
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }
  const log = (...a: unknown[]) => { logs.push(a.map(String).join(' ')) }
  const deps = {
    sessionManager: sessions.manager,
    oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
    platform: {
      appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true,
      logger: { info: log, warn: log, error: log, debug: log },
      imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') },
    },
  } as HandlerDeps
  registerSpecAgentJobHandlers(server, deps, { pollMs })
  const ctx: RequestContext = { clientId: 'platform-conn-1', workspaceId: null, webContentsId: null }
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!(ctx, ...args)
  const finished = async (timeoutMs = 5000): Promise<SpecAgentJobResult> => {
    const until = Date.now() + timeoutMs
    while (Date.now() < until) {
      const p = pushes.find(x => x.channel === RPC_CHANNELS.specs.AGENT_JOB_FINISHED)
      if (p) {
        // The session is deleted right after the push
        await Bun.sleep(5)
        return p.args[1] as SpecAgentJobResult
      }
      await Bun.sleep(5)
    }
    throw new Error('no specs:agentJobFinished push')
  }
  return { ...sessions, call, pushes, logs, finished, handlers }
}

const request = (extra: Record<string, unknown> = {}) => ({ jobId: JOB, prompt: PROMPT, maxCostUsd: 1, timeoutMs: 60_000, ...extra })

beforeAll(() => {
  savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  root = mkdtempSync(join(tmpdir(), 'sag01-ws-'))
  checkout = mkdtempSync(join(tmpdir(), 'sag01-checkout-'))
  mkdirSync(CONFIG_DIR, { recursive: true })
  // A workspace whose default sources are not empty: the job's session must still get none
  writeFileSync(configFile, JSON.stringify({
    workspaces: [{ id: WORKSPACE_ID, name: 'SAG-01 test', slug: 'sag01', rootPath: root, createdAt: 1, defaults: { enabledSourceSlugs: ['github', 'linear'] } }],
    activeWorkspaceId: WORKSPACE_ID,
  }))
})
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
  rmSync(root, { recursive: true, force: true })
  rmSync(checkout, { recursive: true, force: true })
})

// The job runs only on the cloud runner (Linux), and its request takes a POSIX folder: a Windows temporary folder is
// refused as not absolute, so the tests that pass one run off Windows (DSK-06)
const posixFolderIt = it.skipIf(process.platform === 'win32')

describe('specs:runAgentJob', () => {
  it('registers exactly its two channels', () => {
    const h = harness(() => {})
    expect([...h.handlers.keys()].sort()).toEqual([...HANDLED_CHANNELS].sort())
    expect(AGENT_JOB_COST_POLL_MS).toBe(2000)
  })

  posixFolderIt('runs one hidden, unattended Explore turn with no source and no memory, and answers the reply to the caller only', async () => {
    const h = harness(t => {
      t.setUsage({ inputTokens: 1200, outputTokens: 300, costUsd: 0.0123 })
      setTimeout(() => t.finish(REPLY), 10)
    })
    const ack = await h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request({ workingDirectory: checkout, llmConnection: 'deepseek', model: 'deepseek-chat' }))
    expect(ack).toEqual({ sessionId: 's1' })
    expect(h.created).toEqual([{
      workspaceId: WORKSPACE_ID,
      options: {
        name: `Specs agent: ${JOB}`,
        hidden: true,
        unattended: true,
        permissionMode: 'safe',
        enabledSourceSlugs: [],
        memoryEnabled: false,
        workingDirectory: checkout,
        llmConnection: 'deepseek',
        model: 'deepseek-chat',
      },
      internal: { emitCreatedEvent: false },
    }])
    const result = await h.finished()
    expect(h.sent).toEqual([{ id: 's1', message: PROMPT }])
    expect(result).toEqual({ jobId: JOB, sessionId: 's1', ok: true, reply: REPLY, usage: { inputTokens: 1200, outputTokens: 300, costUsd: 0.0123, model: 'deepseek-chat' } })
    const push = h.pushes.find(p => p.channel === RPC_CHANNELS.specs.AGENT_JOB_FINISHED)!
    expect(push.target).toEqual({ to: 'client', clientId: 'platform-conn-1' })
    expect(push.args[0]).toBe(WORKSPACE_ID)
    expect(h.pushes).toHaveLength(1)
    expect(h.deleted).toEqual(['s1'])
    expect(h.canceled).toEqual([])
    expect(specAgentJobsRunning()).toBe(0)
  })

  it('runs without a folder when the project has no repository', async () => {
    const h = harness(t => { setTimeout(() => t.finish(REPLY), 5) })
    await h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request())
    expect(h.created[0]!.options.workingDirectory).toBe('none')
    expect(h.created[0]!.options).not.toHaveProperty('llmConnection')
    expect(h.created[0]!.options).not.toHaveProperty('model')
    expect((await h.finished()).ok).toBe(true)
  })

  it('stops the turn at the cost cap within one poll and sends no reply', async () => {
    let crossedAt = 0
    const h = harness(t => {
      t.setUsage({ costUsd: 0.2 })
      setTimeout(() => { t.setUsage({ costUsd: 1.05, outputTokens: 9000 }); crossedAt = Date.now() }, 30)
      // The model would have answered much later
      setTimeout(() => t.finish(REPLY), 3000)
    }, 50)
    await h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request({ maxCostUsd: 1 }))
    const result = await h.finished()
    expect(result.ok).toBe(false)
    expect(result.error).toBe('cost_limit')
    expect(result.reply).toBeUndefined()
    expect(result.usage.costUsd).toBe(1.05)
    expect(h.canceled).toEqual(['s1'])
    expect(Date.now() - crossedAt).toBeLessThan(1000)
    expect(h.deleted).toEqual(['s1'])
  })

  it('ends cost_limit when the turn finished above the cap between two reads', async () => {
    const h = harness(t => {
      t.setUsage({ costUsd: 1.5 })
      t.finish(REPLY)
    }, 10_000)
    await h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request({ maxCostUsd: 1 }))
    const result = await h.finished()
    expect([result.ok, result.error, result.reply]).toEqual([false, 'cost_limit', undefined])
  })

  it('stops the turn when timeoutMs passes', async () => {
    const h = harness(() => { /* never answers */ })
    const start = Date.now()
    await h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request({ timeoutMs: 1000 }))
    const result = await h.finished(5000)
    expect([result.ok, result.error]).toEqual([false, 'timeout'])
    expect(Date.now() - start).toBeGreaterThanOrEqual(1000)
    expect(Date.now() - start).toBeLessThan(2500)
    expect(h.canceled).toEqual(['s1'])
    expect(h.deleted).toEqual(['s1'])
  })

  it('cancels a running job, and answers stopped: false for a job it does not run', async () => {
    const h = harness(() => { /* never answers */ })
    await h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request())
    expect(specAgentJobsRunning()).toBe(1)
    expect(await h.call(RPC_CHANNELS.specs.CANCEL_AGENT_JOB, WORKSPACE_ID, 'another-job')).toEqual({ stopped: false })
    const start = Date.now()
    expect(await h.call(RPC_CHANNELS.specs.CANCEL_AGENT_JOB, WORKSPACE_ID, JOB)).toEqual({ stopped: true })
    const result = await h.finished()
    expect(Date.now() - start).toBeLessThan(5000)
    expect([result.ok, result.error, result.reply]).toEqual([false, 'canceled', undefined])
    expect(h.canceled).toEqual(['s1'])
    expect(h.deleted).toEqual(['s1'])
    expect(specAgentJobsRunning()).toBe(0)
    expect(await h.call(RPC_CHANNELS.specs.CANCEL_AGENT_JOB, WORKSPACE_ID, JOB)).toEqual({ stopped: false })
    await expect(h.call(RPC_CHANNELS.specs.CANCEL_AGENT_JOB, WORKSPACE_ID, 42)).rejects.toThrow('jobId must be a string')
  })

  it('answers the running session for the same job id again, without a second turn', async () => {
    const h = harness(t => { setTimeout(() => t.finish(REPLY), 100) })
    const a = await h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request())
    const b = await h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request())
    expect(a).toEqual(b)
    expect(h.created).toHaveLength(1)
    expect(h.sent).toHaveLength(1)
    await h.finished()
  })

  it('ends turn_failed with a code, never the error text, when the turn fails', async () => {
    const h = harness(t => { setTimeout(() => t.fail(), 5) })
    await h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request())
    expect(await h.finished()).toMatchObject({ ok: false, error: 'turn_failed', detail: 'turn_error' })
    expect(h.deleted).toEqual(['s1'])

    const thrown = harness(() => { throw new Error(`provider said: invalid key ${FAKE_KEY}`) })
    await thrown.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request())
    const result = await thrown.finished()
    expect(result).toMatchObject({ ok: false, error: 'turn_failed', detail: 'turn_error' })
    expect(JSON.stringify(result)).not.toContain(FAKE_KEY)
    expect(thrown.logs.join('\n')).not.toContain(FAKE_KEY)
  })

  it('refuses an answer over 1,000,000 characters', async () => {
    const h = harness(t => { t.finish('x'.repeat(1_000_001)) })
    await h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request())
    expect(await h.finished()).toMatchObject({ ok: false, error: 'turn_failed', detail: 'reply_too_large' })
  })

  it('passes an empty answer on for platform-api to word as no_document', async () => {
    const h = harness(t => { t.finish(undefined) })
    await h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request())
    expect(await h.finished()).toMatchObject({ ok: true, reply: '' })
  })

  posixFolderIt('refuses a bad request, an unknown workspace and a missing folder before any session', async () => {
    const h = harness(() => {})
    await expect(h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request({ permissionMode: 'allow-all' }))).rejects.toThrow('unknown field: permissionMode')
    await expect(h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request({ maxCostUsd: 0 }))).rejects.toThrow('maxCostUsd')
    await expect(h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, { ...request(), prompt: undefined })).rejects.toThrow('prompt')
    await expect(h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, 'no-such-workspace', request())).rejects.toThrow('Workspace not found')
    await expect(h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request({ workingDirectory: join(checkout, 'gone') }))).rejects.toThrow('working directory does not exist')
    await expect(h.call(RPC_CHANNELS.specs.CANCEL_AGENT_JOB, 'no-such-workspace', JOB)).rejects.toThrow('Workspace not found')
    expect(h.created).toEqual([])
  })

  it('never logs the prompt or the reply', async () => {
    const h = harness(t => { t.setUsage({ costUsd: 0.5 }); setTimeout(() => t.finish(REPLY), 5) })
    await h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request())
    await h.finished()
    const text = h.logs.join('\n')
    expect(text).toContain(JOB)
    expect(text).toContain('answered')
    expect(text).not.toContain('SECRET-PROMPT-TEXT')
    expect(text).not.toContain('SECRET-REPLY-TEXT')
  })

  it('keeps going when the session cannot be deleted', async () => {
    const h = harness(t => { t.finish(REPLY) })
    ;(h.manager as unknown as { deleteSession: () => Promise<void> }).deleteSession = async () => { throw new Error('disk full') }
    await h.call(RPC_CHANNELS.specs.RUN_AGENT_JOB, WORKSPACE_ID, request())
    expect((await h.finished()).ok).toBe(true)
    await Bun.sleep(20)
    expect(h.logs.join('\n')).toContain('not deleted')
  })
})
