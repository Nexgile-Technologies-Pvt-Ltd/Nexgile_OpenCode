/**
 * DGN-1 and DGN-2: long runs on PostgreSQL over repositories of OPS-01's fake GitHub, with a scripted agent behind PLT-15's fake runner. The agent answers
 * what a test says (`agent.answers`); what it calls goes through the real `/mcp` with the token of its answer.
 */
import { expect } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { DesignMap, SuggestionList, type RecoveryRun } from '@nexgile/platform-client'
import { checkSpecAgentChatRequest, type SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { BASE } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../../config.ts'
import { agentChatEnvOf, configureAgentChat } from '../../agent-chat/env.ts'
import type { AgentChatEnv } from '../../agent-chat/service.ts'
import { agentChatTurns, agentChatTurnsIdle, type AgentChatTurnsDeps } from '../../agent-chat/turns.ts'
import { personScopeCheck } from '../../agent-jobs/person-scope.ts'
import type { Project } from '../../connections/__tests__/world.ts'
import { mapWorld } from '../../design-map/__tests__/map-world.ts'
import { sharedTrees } from '../../design-docs/link-check.ts'
import type { RunMapEnv } from '../draw-map.ts'
import { planRun } from '../jobs.ts'
import { recoveryPlanEnv, recoveryWorkEnv } from '../routes.ts'
import type { RunMap } from '../run-map.ts'
import { RECOVERY_WORK_JOB } from '../work-store.ts'
import { workRun, type RecoveryWorkEnv } from '../work.ts'
import { writeDesigns } from './design-agent.ts'
import { PAGE_NOTE, writePage } from './page-agent.ts'

export const ENGINE_WS = 'engine-ws-dgn'
export const MINUTE = 60_000
export const COMMIT = 'c'.repeat(40)
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 3, personJobsPerHour: 1000, mcpUrl: 'http://runner-reachable.test:4100/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 60_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 1000, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }

export type RunAnswerKind = 'map' | 'area' | 'merge' | 'page' | 'designs'
export interface Called {
  isError: boolean
  text: string
  /** The refusal's code, when it has one. */
  code: string | undefined
  details: Record<string, unknown>
}
export interface Turn {
  kind: RunAnswerKind
  req: SpecAgentChatRequest
  /** Of a page: which, and its title. */
  page: { kind: 'overview' | 'part' | 'piece'; title: string } | null
  call(tool: string, args: Record<string, unknown>): Promise<Called>
  /** Calls it, and once more after it read the rules that the first answer named. */
  callWithRules(tool: string, args: Record<string, unknown>): Promise<Called>
  tools(): Promise<string[]>
}
/** What the agent says; null: it goes on until somebody stops it; `error`: how else it ended. */
type Said = string | null | { error: 'timeout' | 'turn_failed' }
export const fence = (value: unknown) => `I read the code.\n\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\``
export const NOTHING_MORE = fence({ parts: [], lines: [], words: [] })

function kindOf(prompt: string): RunAnswerKind {
  if (prompt.includes('## This answer completes the map')) return 'map'
  if (prompt.includes('## This answer looks for features')) return 'merge'
  if (prompt.includes('## This answer writes how some features work inside')) return 'designs'
  return prompt.includes('## This answer writes one page of the system') ? 'page' : 'area'
}
const plain = (s: string) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')

async function withClient<T>(call: (url: string, init?: RequestInit) => Promise<Response>, token: string, use: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => call(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  try {
    return await use(client)
  } finally {
    await client.close()
  }
}

/** `prefix`: of the organisation's name; `repositories`: the files of each, by its short name. */
export async function runWorld(prefix: string, repositories: Record<string, Record<string, string>>) {
  const x = await mapWorld(prefix, repositories)
  const { P } = x
  await shareAiConnection(x.w, P.owner, x.A)
  /** The keys of switches that are off. */
  const off = new Set<string>()
  const usual = (t: Turn): Said => (t.kind === 'map' ? NOTHING_MORE : t.kind === 'merge' ? fence({ merges: [] }) : 'Nothing to propose.')
  const agent = {
    turns: [] as Turn[],
    /** `before`: how many answers of this kind there were. */
    answers: usual as (t: Turn, before: number) => Said | Promise<Said>,
    /** The same for an answer that writes a page of the system's design. */
    pages: writePage as (t: Turn, before: number) => Said | Promise<Said>,
    /** The same for an answer that writes the designs of an area's features (DGN-3). */
    designs: writeDesigns as (t: Turn, before: number) => Said | Promise<Said>,
    /** The answers that broke, which is a mistake of the test. */
    problems: [] as string[],
  }

  const runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:agentChatCancel', () => ({ stopped: true, usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.05, model: 'deepseek-chat', toolCalls: 0 } }))
  runner.onCall('specs:agentChatSend', (args: unknown[]) => {
    const req = checkSpecAgentChatRequest(args[1])
    const kind = kindOf(req.prompt)
    const [, pageKind, title] = kind === 'page' ? /<untrusted_page kind="(\w+)">\n(.*)\n/.exec(req.prompt)! : []
    const call: Turn['call'] = (name, input) =>
      withClient(x.w.fetch, req.mcp!.token, async (client) => {
        const made = (await client.callTool({ name, arguments: input })) as { isError?: boolean; structuredContent?: { code?: string; details?: Record<string, unknown> }; content?: Array<{ text?: string }> }
        return { isError: made.isError === true, text: made.content?.map((c) => c.text ?? '').join('\n') ?? '', code: made.structuredContent?.code, details: made.structuredContent?.details ?? {} }
      })
    const turn: Turn = {
      kind,
      req,
      page: kind === 'page' ? { kind: pageKind as 'part', title: plain(title!) } : null,
      call,
      async callWithRules(name, input) {
        const first = await call(name, input)
        if (first.code !== 'rules_not_read') return first
        const [at] = (await x.w.t.admin`select p.key from spec_agent_chats c join spec_projects p on p.id = c.project_id where c.id = ${req.chatId}`) as Array<{ key: string }>
        for (const skill of first.details['skills'] as Array<{ name: string }>) await call('read_skill', { project: at!.key, skill: skill.name })
        return call(name, input)
      },
      tools: () => withClient(x.w.fetch, req.mcp!.token, async (client) => (await client.listTools()).tools.map((t) => t.name).sort()),
    }
    const { turns } = agent
    turns.push(turn)
    const before = turns.filter((t) => t.kind === kind).length - 1
    const usage = { inputTokens: 10, outputTokens: 5, costUsd: 0.1, model: 'deepseek-chat', toolCalls: 0 }
    void (async () => {
      let said: Said
      try {
        said = await (kind === 'page' ? agent.pages : kind === 'designs' ? agent.designs : agent.answers)(turn, before)
      } catch (err) {
        agent.problems.push(`${kind} ${title ?? ''}: ${(err as Error).message}`)
        said = { error: 'turn_failed' }
      }
      if (said === null) return
      await Bun.sleep(5)
      const end = typeof said === 'string' ? { kind: 'done' as const, text: said, usage, toolsUnreachable: false, ...(req.repositories?.length ? { commits: { [req.repositories[0]!]: COMMIT } } : {}) } : { kind: 'error' as const, error: said.error, usage, toolsUnreachable: false }
      runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, seq: 1, ...end }])
    })()
    return { sessionId: `session-${turns.length}`, continued: false, toolsReachable: true }
  })

  const deps: AgentChatTurnsDeps = {
    runnerCalls: runner.deps,
    runners: {
      createAgentWorkspace: async (input) => {
        const id = Bun.randomUUIDv7()
        await x.w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider) values (${id}, ${x.A}, ${`Agent ${id.slice(-8)}`}, ${P.owner.userId}, 'specs_agent', ${input.specProjectId}, 'running', 'running', 'fake')`
        return { id } as Awaited<ReturnType<AgentChatTurnsDeps['runners']['createAgentWorkspace']>>
      },
      setAgentWorkspaceRepositories: async (_org, _ws, ids) => ({ added: [...ids], removed: [] }),
    },
    toolFlag: (key, who) => !off.has(key) && (key !== 'specs.full_depth' || x.w.deps.flags.isEnabled(key, who)),
    personScope: personScopeCheck({ db: x.w.deps.db, git: x.w.deps.git }),
    mcpUrl: cfg.mcpUrl,
    flushMs: 20,
    statusPollMs: 50,
    flagPollMs: 50,
    busyRetryMs: 20,
    graceMs: 30_000,
  }
  const live = agentChatTurns(deps)
  const chat: AgentChatEnv = { ...agentChatEnvOf(x.w.deps), config: cfg, now: () => x.w.clock.now, flagEnabled: (key, at) => !off.has(key) && (key !== 'specs.full_depth' || x.w.deps.flags.isEnabled(key, at)), startTurn: (t) => live.start(chat, t), stopTurn: (t) => live.stop(chat, t) }
  configureAgentChat(chat)

  const planEnv = () => recoveryPlanEnv(x.w.deps)
  const workEnv = (map?: Partial<RunMapEnv>): RecoveryWorkEnv => {
    const env = recoveryWorkEnv(x.w.deps)
    // no agent here checks rules (rule-verdicts has tests of its own)
    return { ...env, verdicts: undefined, config: { orgDailyCostUsd: 1000, areaMaxCostUsd: 5 }, chat, flagEnabled: chat.flagEnabled as RecoveryWorkEnv['flagEnabled'], map: { ...env.map, ...map } }
  }
  const at = (p: Project) => `/spec-projects/${p.id}/recovery-runs`
  const runOf = (p: Project, id: string): Promise<RecoveryRun> => x.ok(P.viewer, 'GET', `${at(p)}/${id}`)
  /** A run whose areas are cut by folder, unless it is to have a tree (WHL-1): the map is made the same way, and these need no agent before the plan. */
  async function planned(p: Project, way: 'areas' | 'tree' = 'areas', filesPerArea = 100): Promise<string> {
    const run: RecoveryRun = await x.ok(P.editor, 'POST', at(p), way === 'areas' ? { filesPerArea } : {})
    expect(run.way).toBe(x.w.deps.flags.isEnabled('specs.full_depth', { orgId: x.A }) ? 'tree' : undefined)
    await x.w.t.admin`update recovery_runs set way = ${way} where id = ${run.id}`
    await planRun(planEnv(), x.A, run.id, { attempt: 1, maxAttempts: 60 })
    return run.id
  }
  async function started(p: Project, filesPerArea?: number): Promise<string> {
    const id = await planned(p, 'areas', filesPerArea)
    await x.ok(P.owner, 'PUT', `${at(p)}/${id}/budget`, { budgetUsd: 100 })
    await x.ok(P.editor, 'POST', `${at(p)}/${id}/start`)
    return id
  }

  return {
    x,
    P,
    chat,
    off,
    agent,
    workEnv,
    at,
    runOf,
    planned,
    started,
    /** Before each test: no run, no answer, all switches on, and a new day, so that no limit of the day before counts. */
    async fresh() {
      await agentChatTurnsIdle()
      agent.turns = []
      agent.answers = usual
      agent.pages = writePage
      agent.designs = writeDesigns
      agent.problems = []
      off.clear()
      x.gh.clearFaults()
      sharedTrees.clear()
      await x.w.t.admin`update recovery_runs set state = 'stopped', pause = null, ended_at = now() where ended_at is null`
      x.w.clock.now = (Math.floor(x.w.clock.now / 86_400_000) + 2) * 86_400_000 + 3_600_000
      await x.w.t.admin`update user_sessions set last_seen_at = ${new Date(x.w.clock.now)}, idle_expires_at = ${new Date(x.w.clock.now + 30 * 86_400_000)}, absolute_expires_at = ${new Date(x.w.clock.now + 30 * 86_400_000)}`
      await x.fullDepth(true)
    },
    mapRow: async (id: string): Promise<RunMap> => ((await x.w.t.admin`select map from recovery_runs where id = ${id}`) as Array<{ map: RunMap }>)[0]!.map,
    jobsOf: async (id: string) => (await x.w.t.admin`select kind, state, error, cost_usd::float8 as cost from recovery_jobs where run_id = ${id} order by started_at, id`) as Array<{ kind: RunAnswerKind; state: string; error: string | null; cost: number }>,
    /** Works on the run as the service does, a minute at a time, until it is over or `until` holds. */
    async work(p: Project, id: string, o: { env?: RecoveryWorkEnv; until?: () => Promise<boolean>; minutes?: number } = {}): Promise<void> {
      for (let minute = 0; minute < (o.minutes ?? 40); minute++) {
        for (let quiet = 0; quiet < 30; ) {
          if (o.until ? await o.until() : (await runOf(p, id)).state !== 'running') return
          const [job] = (await x.w.t.admin`
            update jobs set status = 'done', finished_at = now() where id = (select id from jobs where kind = ${RECOVERY_WORK_JOB} and payload->>'runId' = ${id} and status = 'queued' and run_at <= ${new Date(x.w.clock.now)} order by run_at, id limit 1) returning id`) as Array<{ id: string }>
          if (job) await workRun(o.env ?? workEnv(), x.A, id)
          quiet = job ? 0 : quiet + 1
          if (!job) await Bun.sleep(10)
        }
        x.w.clock.now += MINUTE
        await x.w.t.admin`update recovery_jobs set lease_until = ${new Date(x.w.clock.now + 3 * MINUTE)} where state = 'running'`
      }
    },
    mapOf: async (p: Project) => DesignMap.parse(await x.ok(P.viewer, 'GET', `/spec-projects/${p.id}/design-map`)),
    pending: async (documentId: string) => SuggestionList.parse(await x.ok(P.editor, 'GET', `/documents/${documentId}/suggestions?status=pending&limit=500`)).items,
    /** What the run suggests from the map; the answers that write the pages suggest too. */
    fromMap: async (documentId: string) => SuggestionList.parse(await x.ok(P.editor, 'GET', `/documents/${documentId}/suggestions?status=pending&limit=500`)).items.filter((s) => s.note !== PAGE_NOTE),
    overviews: async (p: Project) => (await x.w.t.admin`select id, name, title, markdown, revision from spec_documents where project_id = ${p.id} and design_scope = 'overview' and deleted_at is null order by created_at`) as Array<{ id: string; name: string; title: string; markdown: string; revision: number }>,
    idle: agentChatTurnsIdle,
    async stop() {
      await agentChatTurnsIdle()
      configureAgentChat(null)
      await x.stop()
    },
  }
}
export type RunWorld = Awaited<ReturnType<typeof runWorld>>
