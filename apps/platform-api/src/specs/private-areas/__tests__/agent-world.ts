/**
 * KNW-3: the agent and connected programs beside `world.ts`: tokens of an answer, of an automation's run, of a job and of a program, with a call
 * of a tool over `/mcp`; and questions to Ask the agent, whose runner is a fake one that keeps what it is sent.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SentAgentChatMessage, type AgentChatMessage } from '@nexgile/platform-client'
import { checkSpecAgentChatRequest, type SpecAgentChatEvent, type SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../../config.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { agentChatEnvOf, configureAgentChat } from '../../agent-chat/env.ts'
import { storeAutomationTurn, type AgentChatEnv } from '../../agent-chat/service.ts'
import { agentChatTurns, agentChatTurnsIdle } from '../../agent-chat/turns.ts'
import type { PrivateWorld } from './world.ts'

const ENGINE_WS = 'engine-ws-private'
const CONFIG: SpecsAgentConfig = {
  jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 3, personJobsPerHour: 1000, mcpUrl: 'http://runner-reachable.test:4100/mcp',
  chatMaxCostUsd: 0.5, chatTimeoutMs: 60_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 1000, chatRetentionDays: 180,
  chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}',
}

export interface Caller {
  token: string
}
export interface Turn extends Caller {
  chatId: string
  messageId: string
}
export interface Answer {
  code: string | null
  text: string
  result: Record<string, unknown>
}
/** One question, with what the runner was sent for its answer. */
export interface Asked {
  chatId: string
  messageId: string
  request: SpecAgentChatRequest
  /** The answer ends with this text; what the page gets of it. */
  end(text: string): Promise<AgentChatMessage>
}

export interface AgentWorld {
  /** An answer that is being written, as the token of its runner acts. `automation`: it is the run of one, which may call every tool. */
  turn(who: Person, opts?: { automation?: true; chatId?: string }): Promise<Turn>
  /** A program that this person connected. */
  program(who: Person): Promise<Caller>
  /** An agent job of the project that this person started. */
  job(who: Person): Promise<Caller & { jobId: string }>
  tool(caller: Caller, name: string, args?: Record<string, unknown>): Promise<Answer>
  ask(who: Person, body?: Record<string, unknown>, chatId?: string): Promise<Asked>
  /** The first answer of an automation's run whose question is about `fileId`. */
  automated(who: Person, fileId: string, beforeItStarts?: () => Promise<void>): Promise<SpecAgentChatRequest>
  close(): Promise<void>
}

export async function agentWorld(p: PrivateWorld): Promise<AgentWorld> {
  const { w, A, project, app } = p
  await ensureInternalAgentClient(w.t.db)
  const workspaceId = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
    values (${workspaceId}, ${A}, 'Shop agent', ${p.P.owner.userId}, 'specs_agent', ${project.id}, 'running', 'running', 'fake')`
  await w.t.admin`update spec_projects set agent_workspace_id = ${workspaceId} where id = ${project.id}`
  await shareAiConnection(app, p.P.owner, A)

  const sent = new Map<string, { request: SpecAgentChatRequest; push(event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>): void }>()
  const runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:agentChatSend', (args) => {
    const request = checkSpecAgentChatRequest(args[1])
    let seq = 0
    sent.set(request.messageId, { request, push: (event) => void runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: request.chatId, messageId: request.messageId, seq: ++seq, ...event }]) })
    return { sessionId: `session-${sent.size}`, continued: false, toolsReachable: Boolean(request.mcp) }
  })
  const turns = agentChatTurns({
    runnerCalls: runner.deps,
    runners: {
      createAgentWorkspace: async () => {
        throw new Error('the project has its workspace')
      },
      setAgentWorkspaceRepositories: async () => ({ added: [], removed: [] }),
    },
    toolFlag: () => true,
    mcpUrl: CONFIG.mcpUrl!,
    statusPollMs: 200,
    flagPollMs: 500,
    busyRetryMs: 50,
    graceMs: 500,
  })
  const env: AgentChatEnv = { ...agentChatEnvOf(app.deps), config: CONFIG, now: () => Date.now(), flagEnabled: () => true, startTurn: (t) => turns.start(env, t), stopTurn: (t) => turns.stop(env, t) }
  configureAgentChat(env)

  const requestOf = async (messageId: string) => {
    await p.until(() => sent.has(messageId), 'the runner to get the question')
    return sent.get(messageId)!
  }
  const chat = (id: string) => p.org(`/agent-chats/${id}`)

  return {
    async turn(who, opts = {}) {
      const at = new Date(w.clock.now)
      const chatId = opts.chatId ?? Bun.randomUUIDv7()
      const messageId = Bun.randomUUIDv7()
      let run: { automationId: string; runId: string } | null = null
      if (opts.automation) {
        run = { automationId: Bun.randomUUIDv7(), runId: Bun.randomUUIDv7() }
        const allowed = Object.fromEntries(['search_knowledge', 'read_knowledge_file', 'read_knowledge_outline', 'read_spec_document', 'suggest_spec_change', 'suggest_knowledge_change', 'comment_on_document', 'create_work_item'].map((name) => [name, 'allow']))
        await w.t.admin`insert into automations (id, org_id, project_id, name, run_as_user_id, run_as_accepted_at, trigger, action, restrictions, accepted_restrictions) values (${run.automationId}, ${A}, ${project.id}, ${`Night ${run.automationId}`}, ${who.userId}, ${at},
          '{"type":"schedule","cron":"0 7 * * *","timezone":"UTC"}', '{"type":"agent_job"}', '{}', '{}')`
        await w.t.admin`insert into automation_runs (id, org_id, automation_id, trigger_summary, effective_permissions, status, started_at) values (${run.runId}, ${A}, ${run.automationId}, '{}', ${JSON.stringify({ agentTools: allowed })}::text::jsonb, 'running', ${at})`
      }
      if (!opts.chatId) await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id, automation_id, automation_run_id, automation_message_id) values (${chatId}, ${A}, ${project.id}, ${who.userId}, ${run?.automationId ?? null}, ${run?.runId ?? null}, ${run ? messageId : null})`
      await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd, created_at) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5, ${at})`
      const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId: project.id, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: at, turn: { chatId, messageId } })
      // as if the prompt had carried the project's writing rules, so that no write waits for reading them
      await w.t.admin`update spec_agent_chat_messages set skill_reads = (select coalesce(jsonb_object_agg(d.id, d.revision), '{}'::jsonb) from spec_documents d where d.project_id = ${project.id} and d.kind = 'skill' and d.deleted_at is null) where id = ${messageId}`
      return { chatId, messageId, token: issued.accessToken }
    },
    async program(who) {
      const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp'], now: new Date(w.clock.now), lifetimes: { accessTokenTtlSeconds: 86_400, refreshIdleDays: 30, refreshAbsoluteDays: 90 } })
      return { token: grant.accessToken }
    },
    async job(who) {
      const jobId = Bun.randomUUIDv7()
      await w.t.admin`insert into agent_jobs (id, org_id, project_id, kind, requested_by, status, base_versions, max_cost_usd) values (${jobId}, ${A}, ${project.id}, 'draft', ${who.userId}, 'running', '[]', 1)`
      const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId: project.id, scopes: ['specs:read'], ttlSeconds: 900, now: new Date(w.clock.now), jobId })
      return { jobId, token: issued.accessToken }
    },
    async tool({ token }, name, args = {}) {
      const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
      await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
      try {
        const r = await client.callTool({ name, arguments: args })
        const result = (r.structuredContent ?? {}) as { code?: string }
        return { code: r.isError ? (result.code ?? 'error') : null, text: (r.content as Array<{ text?: string }>).map((part) => part.text ?? '').join('\n'), result }
      } finally {
        await client.close()
      }
    },
    async ask(who, body = {}, chatId) {
      let id = chatId
      if (!id) {
        const made = await app.call(who, 'POST', p.of(project.id, '/agent-chats'), {})
        if (made.status !== 201) throw new Error(`the chat was not made: ${made.status} ${made.text}`)
        id = made.body.chat.id as string
      }
      const res = await app.call(who, 'POST', `${chat(id)}/messages`, { text: 'What do we know about the budget?', ...body })
      if (res.status !== 202) throw Object.assign(new Error(`the question was not taken: ${res.status} ${res.text}`), { status: res.status })
      const { messageId } = SentAgentChatMessage.parse(res.body)
      const { request, push } = await requestOf(messageId)
      return {
        chatId: id, messageId, request,
        async end(text) {
          push({ kind: 'delta', text })
          push({ kind: 'done', text, usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.001, toolCalls: 0, model: 'deepseek-chat' }, toolsUnreachable: false })
          let message: AgentChatMessage | undefined
          await p.until(async () => {
            const read = await app.call(who, 'GET', chat(id!))
            message = (read.body.messages as AgentChatMessage[]).find((m) => m.id === messageId)
            return message !== undefined && message.status !== 'streaming'
          }, 'the answer to end')
          return message!
        },
      }
    },
    async automated(who, fileId, beforeItStarts) {
      const ids = { automationId: Bun.randomUUIDv7(), runId: Bun.randomUUIDv7() }
      await w.t.admin`insert into automations (id, org_id, project_id, name, run_as_user_id, run_as_accepted_at, trigger, action, restrictions, accepted_restrictions) values (${ids.automationId}, ${A}, ${project.id}, ${`Morning ${ids.automationId}`}, ${who.userId}, now(),
        '{"type":"schedule","cron":"0 7 * * *","timezone":"UTC"}', '{"type":"agent_prompt"}', '{}', '{}')`
      await w.t.admin`insert into automation_runs (id, org_id, automation_id, trigger_summary, effective_permissions, status, started_at) values (${ids.runId}, ${A}, ${ids.automationId}, '{}', '{"agentTools":{}}', 'running', now())`
      const turn = await w.t.db.withOrg(A, (tx) => storeAutomationTurn(env, tx, { projectId: project.id, userId: who.userId, automationName: 'Morning', text: 'Say what is new about the budget.', context: { kind: 'knowledgeFile', fileId }, maxCostUsd: 0.5, ...ids }), { userId: who.userId })
      await beforeItStarts?.()
      env.startTurn!(turn)
      return (await requestOf(turn.messageId)).request
    },
    async close() {
      // answers that no test ended
      for (const { push } of sent.values()) push({ kind: 'error', error: 'canceled', usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 0 } })
      await agentChatTurnsIdle()
      configureAgentChat(null)
    },
  }
}
