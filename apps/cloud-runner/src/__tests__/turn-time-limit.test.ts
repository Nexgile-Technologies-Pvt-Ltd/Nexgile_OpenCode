/**
 * OPS-13 step 4 on a running runner: started with `NEXGILE_RUNNER_MAX_TURN_MINUTES=1`, a turn whose model never
 * finishes is stopped within 70 s of the message with the `cloud.task.durationLimit` notice, as the person's Stop
 * stops it (what the agent wrote stays, the chat says the response was interrupted), and the next message in the same
 * chat runs. A value out of range exits 78 naming the variable. The chat uses the desktop end-to-end tests' fake
 * OpenAI-compatible model.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { rmSync } from 'node:fs'
import { startFakeLlmServer, lastUserText, type FakeLlmServer } from '../../../electron/e2e/support/fake-llm-server.ts'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { devEndpointEnv, runnerEvents, runnerMustExit, spawnRunner, type RunnerProcess } from './helpers/runner-process.ts'

const FAKE_MODEL = 'fake-model'
const NOTICE = 'This task was stopped at the 1-minute limit for one task in Nexgile Cloud. Send a message to continue from here.'
const never = new Promise<never>(() => {})

interface SessionEvent { type?: string; sessionId?: string; message?: string; level?: string }

function sessionEvents(conn: RpcConn, sessionId: string, from = 0): SessionEvent[] {
  return conn.events.slice(from)
    .filter(e => e.channel === 'session:event')
    .map(e => e.args?.[0] as SessionEvent | undefined)
    .filter((e): e is SessionEvent => e?.sessionId === sessionId)
}

async function until<T>(what: string, read: () => T, done: (value: T) => boolean, timeoutMs: number): Promise<T> {
  const end = performance.now() + timeoutMs
  for (;;) {
    const value = read()
    if (done(value)) return value
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(value)}`)
    await Bun.sleep(100)
  }
}

describe('the turn time limit on a running runner (OPS-13)', () => {
  let llm: FakeLlmServer
  let runner: RunnerProcess | null = null
  let conn: RpcConn | null = null

  beforeAll(async () => {
    llm = await startFakeLlmServer({
      reply: 'Done.',
      model: FAKE_MODEL,
      // OPS13_LONG: the model starts answering and never finishes
      respond: body => (Array.isArray(body?.tools) && lastUserText(body).includes('OPS13_LONG') ? { content: 'Working on it.', holdUntil: never } : undefined),
    })
  })

  afterAll(async () => {
    await conn?.close()
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    if (runner) rmSync(runner.dirs.root, { recursive: true, force: true })
    await llm?.close()
  })

  it('stops a turn that runs past one minute within 70 s, with the notice; the next message runs', async () => {
    runner = await spawnRunner({ mode: 'dev', env: { NEXGILE_RUNNER_MAX_TURN_MINUTES: '1', ...devEndpointEnv(llm.baseUrl) } })
    await runner.waitReady(30_000)
    expect(runnerEvents(runner.output(), 'runner.turn_time_limit')).toEqual([{ minutes: 1, from: 'NEXGILE_RUNNER_MAX_TURN_MINUTES' }])

    conn = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
    const wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
    await conn.invoke('window:switchWorkspace', wsId)
    await conn.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    expect(await conn.invoke<unknown>('settings:setupLlmConnection', {
      slug: 'fake-llm', credential: 'sk-ops13-fake', baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL],
    })).toEqual({ success: true })
    const session = await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'fake-llm', workingDirectory: 'none' })

    const from = conn.events.length
    const sent = performance.now()
    await conn.invoke('sessions:sendMessage', session.id, 'OPS13_LONG please')
    await until('the model asked', () => llm.requests.some(r => Array.isArray(r.body?.tools) && lastUserText(r.body).includes('OPS13_LONG')), Boolean, 30_000)

    const notice = await until('the time limit notice', () => sessionEvents(conn!, session.id, from).find(e => e.type === 'info' && e.level === 'warning'), Boolean, 75_000)
    const noticeMs = performance.now() - sent
    expect(notice!.message).toBe(NOTICE)
    await until('the turn stopped', () => sessionEvents(conn!, session.id, from).some(e => e.type === 'interrupted'), Boolean, 75_000 - noticeMs)
    const stoppedMs = performance.now() - sent
    console.log(`turn-time-limit: notice after ${Math.round(noticeMs)} ms, stopped after ${Math.round(stoppedMs)} ms`)
    expect(noticeMs).toBeGreaterThanOrEqual(59_000)
    expect(stoppedMs).toBeLessThan(70_000)
    expect(runner.output()).toContain('the turn ran longer than the turn time limit (1 min) and is stopped')

    // The chat keeps the notice and says the response was interrupted; nothing is left running
    const { messages } = await conn.invoke<{ messages: Array<{ role: string; content: string; infoLevel?: string }> }>('sessions:getMessages', session.id)
    const at = messages.findIndex(m => m.role === 'info' && m.content === NOTICE)
    expect(at).toBeGreaterThan(0)
    expect(messages.slice(at + 1).some(m => m.content === 'Response interrupted')).toBe(true)

    // "Send a message to continue from here": the next turn in the same chat runs and finishes
    const next = conn.events.length
    await conn.invoke('sessions:sendMessage', session.id, 'Carry on')
    await until('the next turn complete', () => sessionEvents(conn!, session.id, next).some(e => e.type === 'complete'), Boolean, 60_000)
  }, 150_000)

  it('a limit out of range exits 78 naming the variable', async () => {
    for (const value of ['0', '1441', 'four hours']) {
      const { code, output } = await runnerMustExit({ NEXGILE_RUNNER_MODE: 'dev', NEXGILE_RUNNER_MAX_TURN_MINUTES: value })
      expect(code).toBe(78)
      expect(output).toContain('NEXGILE_RUNNER_MAX_TURN_MINUTES must be a whole number from 1 to 1440')
    }
  }, 60_000)
})
