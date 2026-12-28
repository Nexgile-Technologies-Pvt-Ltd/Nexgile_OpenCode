/**
 * Runs of `agent_prompt` automations in a test, from Run now to their end, with everything real but the runner: SAG-09's turn
 * holder over PLT-15's `createFakeRunnerCalls`, the automation's own jobs, and the agent played by the test with the token that the
 * runner is handed, through `/mcp` (as agent-prompt.integration.ts does; it has its own copy with more of the triggers).
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { createJobQueue } from '@nexgile/db'
import type { SpecAgentChatEvent, SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { automationActionsOf } from '../../src/automations/actions/env.ts'
import { registerAutomationActionJobs } from '../../src/automations/actions/index.ts'
import { RUN_JOB, WATCHDOG_JOB } from '../../src/automations/actions/queue.ts'
import { automationsEnvOf } from '../../src/automations/routes.ts'
import type { SpecsAgentConfig } from '../../src/config.ts'
import { JobRegistry, type JobContext } from '../../src/jobs/registry.ts'
import { createCapturingLogger } from '../../src/observability/logger.ts'
import { agentChatEnvOf, configureAgentChat } from '../../src/specs/agent-chat/env.ts'
import type { AgentChatEnv } from '../../src/specs/agent-chat/service.ts'
import { agentChatTurns, agentChatTurnsIdle } from '../../src/specs/agent-chat/turns.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember } from '../../src/specs/store.ts'
import { shareAiConnection } from './ai-connection.ts'
import { createFakeRunnerCalls } from './fake-runner-calls.ts'
import { BASE, type OrgsWorld, type Person } from './two-orgs.ts'

const ENGINE_WS = 'engine-ws-agent-runs'
const MCP_URL = 'http://runner-reachable.test:4100/mcp'

export interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}
export const toolCode = (r: ToolResult): string | null => (r.isError ? (r.structuredContent as { code: string }).code : null)
export const toolMessage = (r: ToolResult): string => (r.isError ? (r.structuredContent as { message: string }).message : '')

export interface RunnerTurn {
  req: SpecAgentChatRequest
  push(event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>): void
}

export interface StartedRun {
  runId: string
  chatId: string
  messageId: string
  turn: RunnerTurn
}

interface QueuedJob {
  id: string
  orgId: string
  payload: Record<string, unknown>
  maxAttempts: number
  dedupeKey: string
}

export interface AgentRuns {
  /** A project of the organisation with these members beside the owner, a spec and its agent workspace. */
  project(members?: Array<[Person, 'admin' | 'editor' | 'commenter' | 'viewer']>): Promise<{ id: string; key: string; requirementsId: string; designId: string }>
  /** Run now, up to the turn that the runner got. */
  start(automationId: string, who: Person): Promise<StartedRun>
  /** A run that was queued already (a Test), up to the turn that the runner got. */
  started(runId: string): Promise<StartedRun>
  /** A person's message in a chat, up to the turn that the runner got. */
  ask(chatId: string, who: Person, text: string): Promise<{ messageId: string; turn: RunnerTurn }>
  /** The agent's session with the Specs tools, with the token of the turn. */
  asAgent<T>(turn: RunnerTurn, fn: (call: (name: string, args?: Record<string, unknown>) => Promise<ToolResult>, tools: () => Promise<string[]>) => Promise<T>): Promise<T>
  /** The answer ends, and the run's look at it has run (`look` false: it has not). */
  end(run: Pick<StartedRun, 'turn' | 'messageId' | 'runId'>, how?: 'done' | 'cost_limit' | 'timeout' | 'turn_failed', look?: boolean): Promise<void>
  /** The look at a run that its ended answer asked for. */
  look(runId: string): Promise<void>
  /** The answer of a person's turn ends. */
  answered(messageId: string, turn: RunnerTurn): Promise<void>
  /** The answer that the run is at: another one than before once a look at it made the run go on (LRN-4). */
  turnNow(runId: string): Promise<{ messageId: string; turn: RunnerTurn }>
  /** The run's next turn, once every call that waited is decided. */
  goesOn(runId: string): Promise<{ messageId: string; turn: RunnerTurn }>
  /** Lines that the jobs wrote. */
  log: ReturnType<typeof createCapturingLogger>
  close(): Promise<void>
}

export async function until<T>(read: () => Promise<T> | T, ok: (v: T) => boolean, what: string, timeoutMs = 15_000): Promise<T> {
  const end = Date.now() + timeoutMs
  for (;;) {
    const v = await read()
    if (ok(v)) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(20)
  }
}

export async function agentRuns(w: OrgsWorld, orgId: string, owner: Person, flags: { writes: boolean } = { writes: true }): Promise<AgentRuns> {
  const turnsByMessage = new Map<string, RunnerTurn>()
  const registry = new JobRegistry()
  const queue = createJobQueue(w.t.db)
  const log = createCapturingLogger({ env: 'test', version: 'test' })
  const org = `/api/v1/orgs/${orgId}`
  const began = w.clock.now
  let keys = 0
  await shareAiConnection(w, owner, orgId)

  const runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:agentChatSend', (args) => {
    const req = args[1] as SpecAgentChatRequest
    let seq = 0
    turnsByMessage.set(req.messageId, { req, push: (event) => void runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...event }]) })
    return { sessionId: `session-${turnsByMessage.size}`, continued: false, toolsReachable: Boolean(req.mcp) }
  })
  runner.onCall('specs:agentChatCancel', () => ({ stopped: true }))
  const no = async () => {
    throw new Error('each project of this test has its agent workspace')
  }
  const turns = agentChatTurns({
    runnerCalls: runner.deps,
    runners: { createAgentWorkspace: no, setAgentWorkspaceRepositories: async () => ({ added: [], removed: [] }) },
    toolFlag: (key) => key === 'specs.mcp' || (key === 'specs.agent_writes' && flags.writes),
    mcpUrl: MCP_URL,
    flushMs: 50,
    statusPollMs: 200,
    flagPollMs: 200,
    graceMs: 30_000,
  })
  const config: SpecsAgentConfig = { ...w.config.specsAgent, mcpUrl: MCP_URL, orgDailyCostUsd: 1000, chatMaxCostUsd: 0.5, chatTimeoutMs: 60_000 }
  const chatEnv: AgentChatEnv = {
    ...agentChatEnvOf(w.deps),
    config,
    // a test that moves the world's clock to the next night moves this one with it
    now: () => Date.now() + w.clock.now - began,
    flagEnabled: () => true,
    startTurn: (t) => turns.start(chatEnv, t),
    stopTurn: (t) => turns.stop(chatEnv, t),
  }
  configureAgentChat(chatEnv)
  registerAutomationActionJobs(registry, () => ({ ...automationsEnvOf(w.deps), actions: automationActionsOf(w.deps) }))

  const runJob = async (kind: string, job: QueuedJob) => {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: 1, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    await registry.get(kind)!.handler(job.payload, ctx)
    await w.t.admin`update jobs set status = 'done', finished_at = now() where id = ${job.id}`
  }
  const jobsOf = async (kind: string, runId: string) =>
    (await w.t.admin`
      select id, org_id as "orgId", payload, max_attempts as "maxAttempts", dedupe_key as "dedupeKey" from jobs
      where kind = ${kind} and status = 'queued' and payload->>'runId' = ${runId} order by run_at, id`) as unknown as QueuedJob[]
  const turnOf = async (messageId: string) => (await until(() => turnsByMessage.get(messageId), (t) => t !== undefined, 'the turn to reach the runner'))!
  const chatOf = async (runId: string) => {
    const [run] = (await w.t.admin`select status, skipped_reason as reason, error_code as code, thread_ref as "threadRef" from automation_runs where id = ${runId}`) as Array<{ status: string; reason: string | null; code: string | null; threadRef: Record<string, string> }>
    if (run?.status !== 'running') throw new Error(`the run is ${run?.status} (${run?.reason ?? run?.code})`)
    return { chatId: run.threadRef.agentChatId!, messageId: run.threadRef.agentChatMessageId! }
  }
  const answerEnded = (messageId: string) =>
    until(async () => ((await w.t.admin`select status from spec_agent_chat_messages where id = ${messageId}`) as Array<{ status: string }>)[0]?.status, (s) => s !== 'streaming', 'the answer to end')
  const usage = { inputTokens: 100, outputTokens: 20, costUsd: 0.001, toolCalls: 1 }

  const self: AgentRuns = {
    log,
    async project(members = []) {
      const key = `NT${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}${String.fromCharCode(65 + (keys++ % 26))}`
      const made = await w.t.db.withOrg(
        orgId,
        async (tx) => {
          const sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
          const actor = { userId: owner.userId, source: 'person' as const }
          const p = await createProject(tx, sctx, actor, { name: `Agent runs ${key}`, key, description: null as never, visibility: 'private' })
          for (const [who, role] of members) await putMember(tx, sctx, actor, p.id, who.userId, role)
          const spec = await createSpec(tx, sctx, actor, p.id, { name: `Invoices ${key}`, type: 'feature', markdown: { requirements: '# Requirements Document: Invoices\n\nAn invoice is rounded to whole cents.\n', design: '# Design Document: Invoices\n\n## Overview\n\nThe export rounds half up.\n' } })
          const id = (kind: string) => spec.documents.find((d) => d.kind === kind)!.id
          return { id: p.id, key, requirementsId: id('requirements'), designId: id('design') }
        },
        { userId: owner.userId },
      )
      const ws = Bun.randomUUIDv7()
      await w.t.admin`
        insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
        values (${ws}, ${orgId}, ${`Agent ${key}`}, ${owner.userId}, 'specs_agent', ${made.id}, 'running', 'running', 'fake')`
      await w.t.admin`update spec_projects set agent_workspace_id = ${ws} where id = ${made.id}`
      return made
    },
    async start(automationId, who) {
      const r = await w.call(who, 'POST', `${org}/automations/${automationId}/run-now`, {})
      if (r.status !== 202) throw new Error(`run-now answered ${r.status} ${r.text}`)
      return self.started(r.body.run.id)
    },
    async started(runId) {
      const [job] = await jobsOf(RUN_JOB, runId)
      if (!job) throw new Error(`no run job for ${runId}`)
      await runJob(RUN_JOB, job)
      const chat = await chatOf(runId)
      return { runId, ...chat, turn: await turnOf(chat.messageId) }
    },
    async ask(chatId, who, text) {
      const sent = await w.call(who, 'POST', `${org}/agent-chats/${chatId}/messages`, { text })
      if (sent.status !== 202) throw new Error(`the message answered ${sent.status} ${sent.text}`)
      const messageId = sent.body.answer.id as string
      return { messageId, turn: await turnOf(messageId) }
    },
    async asAgent(turn, fn) {
      const token = turn.req.mcp?.token
      if (!token) throw new Error('the turn has no tools')
      const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
      await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
      try {
        return await fn(
          async (name, args = {}) => (await client.request({ method: 'tools/call', params: { name, arguments: args } }, CallToolResultSchema)) as ToolResult,
          async () => (await client.listTools()).tools.map((t) => t.name),
        )
      } finally {
        await client.close()
      }
    },
    async end(run, how = 'done', look = true) {
      if (how === 'done') run.turn.push({ kind: 'done', text: 'I looked at it.', usage: { ...usage, model: 'scripted' }, toolsUnreachable: false })
      else run.turn.push({ kind: 'error', error: how, usage })
      await answerEnded(run.messageId)
      if (look) await self.look(run.runId)
    },
    async look(runId) {
      const job = await until(async () => (await jobsOf(WATCHDOG_JOB, runId)).find((j) => j.dedupeKey.includes(':answer:')), (j) => j !== undefined, "the run's look at its answer")
      await runJob(WATCHDOG_JOB, job!)
    },
    async answered(messageId, turn) {
      turn.push({ kind: 'done', text: 'Noted.', usage: { ...usage, model: 'scripted' }, toolsUnreachable: false })
      await answerEnded(messageId)
    },
    async goesOn(runId) {
      const job = (await jobsOf(WATCHDOG_JOB, runId)).find((j) => j.dedupeKey.includes(':decided:'))
      if (!job) throw new Error('no look after the decision')
      await runJob(WATCHDOG_JOB, job)
      return self.turnNow(runId)
    },
    async turnNow(runId) {
      const { messageId } = await chatOf(runId)
      return { messageId, turn: await turnOf(messageId) }
    },
    async close() {
      for (const t of turnsByMessage.values()) t.push({ kind: 'error', error: 'canceled', usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 0 } })
      await agentChatTurnsIdle()
      configureAgentChat(null)
    },
  }
  return self
}
