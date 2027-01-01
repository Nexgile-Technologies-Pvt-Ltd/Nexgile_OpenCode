/**
 * SOU-1: a project with code, knowledge files and copied tickets, a long recovery run over it, and an agent that a test plays: it calls the
 * real `/mcp` with the token of its answer. The runner is PLT-15's `createFakeRunnerCalls`; the clock stands still but when a test moves it.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SPECS_RECOVERY_ROUTES, SPECS_RECOVERY_TREE_ROUTES, type RecoveryRun, type RecoverySources } from '@nexgile/platform-client'
import { checkSpecAgentChatRequest, type SpecAgentChatEvent, type SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { asksForDesigns, designsAsked, designText } from '../../../../test/helpers/design-answers.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../../config.ts'
import { FlagService } from '../../../flags/flags.ts'
import { FLAGS } from '../../../flags/registry.ts'
import { dbFlagSource } from '../../../flags/store.ts'
import { insertConnection as insertDocumentConnection } from '../../../knowledge/connections/store.ts'
import { insertTracker } from '../../../trackers/store.ts'
import { agentChatEnvOf, configureAgentChat } from '../../agent-chat/env.ts'
import type { AgentChatEnv } from '../../agent-chat/service.ts'
import { agentChatTurns, agentChatTurnsIdle, type AgentChatTurnsDeps } from '../../agent-chat/turns.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { useFullDepthSwitch } from '../../full-depth.ts'
import { createRun, startRun } from '../service.ts'
import { recoveryWorkEnv } from '../routes.ts'
import { areaWords } from '../source-words.ts'
import { insertAreas, readRun, writePlanned, writeRun } from '../store.ts'
import { LEASE_MS, RECOVERY_WORK_JOB } from '../work-store.ts'
import { workRun, type RecoveryWorkEnv } from '../work.ts'

const ENGINE_WS = 'engine-ws-sou1'
const MCP_URL = 'http://runner-reachable.test:4100/mcp'
const COMMIT = 'c'.repeat(40)

export type Who = 'owner' | 'editor' | 'viewer' | 'outsider'
export type Called = { isError?: boolean; structuredContent?: Record<string, unknown>; content?: Array<{ type: string; text?: string }> }
export const textOf = (r: Called) => (r.content ?? []).map((c) => c.text ?? '').join('\n')
export const codeOf = (r: Called) => (r.isError ? String(r.structuredContent?.code) : null)

/** An answer that works on the run, as its agent has it. */
export interface Turn {
  req: SpecAgentChatRequest
  /** The first place of its area; null: it reads no area. */
  place: string | null
  tools(): Promise<string[]>
  call(tool: string, args: Record<string, unknown>): Promise<Called>
  /** A feature whose rules rest on these; the rules of the team are read first where they ask for it. */
  propose(doc: { title: string; markdown: string; evidence?: string[]; concluded?: Record<string, string>; sources?: Array<Record<string, unknown>>; flags?: Array<Record<string, unknown>> }): Promise<Called>
}
/** What the agent does; the text of its answer, or how it ends without one. */
export type Script = (t: Turn) => Promise<string | void | { error: 'timeout' | 'turn_failed' }>

export interface AreaPlan {
  place: string
  /** Files of the area, for its words; without them its place says them. */
  files?: string[]
  repo?: 'shop' | 'mail'
}

export interface FileRows {
  name: string
  /** The text by the headings above each piece; one text is one piece. */
  text: string | ReadonlyArray<{ path: string[]; text: string }>
  /** Of the organisation, not of the project. */
  ofOrganisation?: boolean
  contentType?: string
  uploadedAt?: Date
  languages?: string[]
}

const ROUTES = { ...SPECS_RECOVERY_ROUTES, ...SPECS_RECOVERY_TREE_ROUTES }

export class SourcesWorld {
  readonly people = {} as Record<Who, Person>
  readonly turns: Turn[] = []
  /** What a test's agent did wrong: it must stay empty. */
  readonly problems: string[] = []
  script: Script = async () => undefined
  /** The answers after the areas that write how the features work inside (DGN-3). They are no `turns`, and the script does not see them. */
  readonly designs: Turn[] = []
  isOn = true
  private runner!: FakeRunnerCalls
  private readonly git: Record<'shop' | 'mail', string> = { shop: Bun.randomUUIDv7(), mail: Bun.randomUUIDv7() }
  readonly names: Record<'shop' | 'mail', string>
  private n = 0

  private constructor(
    readonly w: OrgsWorld,
    readonly app: WorldApp,
    readonly c: TwoOrgContext,
    readonly sctx: SpecsContext,
  ) {
    const stamp = Date.now().toString(36)
    this.names = { shop: `acme-${stamp}/shop`, mail: `acme-${stamp}/mail` }
  }

  get orgId() {
    return this.c.orgA.id
  }

  static async open(): Promise<SourcesWorld> {
    const w = await orgsWorld()
    const flags = new FlagService({ env: 'test', source: dbFlagSource(w.t.db), logger: w.deps.logger, now: () => w.clock.now, definitions: FLAGS.map((f) => (f.key === 'specs.full_depth' ? { ...f, defaultOn: true } : f)) })
    await flags.start()
    const app = w.app({ deps: { flags } })
    const c = await twoOrgs(w, 'sou')
    const world = new SourcesWorld(w, app, c, { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now })
    useFullDepthSwitch(() => world.isOn)
    await world.setUp()
    return world
  }

  private async setUp(): Promise<void> {
    const { w, orgId: A } = this
    this.people.owner = this.c.members.A.owner
    this.people.outsider = this.c.members.B.owner
    for (const who of ['editor', 'viewer'] as const) {
      this.people[who] = await w.signIn(`sou-${who}-${Date.now().toString(36)}@a.test`)
      await addMember(w, A, this.people[who], 'editor')
    }
    await shareAiConnection(w, this.people.owner, A)
    const now = new Date(w.clock.now)
    const installation = Bun.randomUUIDv7()
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${installation}, ${A}, 'github', ${String(Date.now())}, 'acme', 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${this.people.owner.userId}, ${now}, ${now})`
    for (const key of ['shop', 'mail'] as const) {
      await w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
        values (${this.git[key]}, ${A}, ${installation}, 'github', ${this.names[key]}, ${this.names[key]}, 'main', true, ${`https://github.test/${this.names[key]}`}, ${`https://github.test/${this.names[key]}.git`}, ${now}, ${now})`
    }
    this.runner = createFakeRunnerCalls()
    this.runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
    this.runner.onCall('specs:agentChatSend', (args) => this.answer(checkSpecAgentChatRequest(args[1])))
    this.runner.onCall('specs:agentChatCancel', () => ({ stopped: true, usage: null }))
    const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 3, personJobsPerHour: 1000, mcpUrl: MCP_URL, chatMaxCostUsd: 0.5, chatTimeoutMs: 60_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 1000, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }
    const deps: AgentChatTurnsDeps = {
      runnerCalls: this.runner.deps,
      runners: {
        createAgentWorkspace: async (input) => ({ id: await this.agentWorkspace(input.specProjectId) }) as Awaited<ReturnType<AgentChatTurnsDeps['runners']['createAgentWorkspace']>>,
        setAgentWorkspaceRepositories: async (_org, _ws, ids) => ({ added: [...ids], removed: [] }),
      },
      toolFlag: (key, ctx) => this.app.deps.flags.isEnabled(key, ctx),
      mcpUrl: MCP_URL,
      flushMs: 20,
      statusPollMs: 50,
      flagPollMs: 50,
      busyRetryMs: 20,
      graceMs: 30_000,
    }
    const live = agentChatTurns(deps)
    const chat: AgentChatEnv = { ...agentChatEnvOf(this.app.deps), config: cfg, now: () => w.clock.now, startTurn: (t) => live.start(chat, t), stopTurn: (t) => live.stop(chat, t) }
    configureAgentChat(chat)
  }

  async close(): Promise<void> {
    await agentChatTurnsIdle()
    configureAgentChat(null)
    useFullDepthSwitch(() => false)
    await this.w.close()
  }

  private async agentWorkspace(projectId: string): Promise<string> {
    const id = Bun.randomUUIDv7()
    await this.w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
      values (${id}, ${this.orgId}, ${`Agent ${id.slice(-8)}`}, ${this.people.owner.userId}, 'specs_agent', ${projectId}, 'running', 'running', 'fake')`
    return id
  }

  private async client<T>(token: string, run: (client: Client) => Promise<T>): Promise<T> {
    const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => this.app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
    try {
      return await run(client)
    } finally {
      await client.close()
    }
  }

  private answer(req: SpecAgentChatRequest): unknown {
    const token = req.mcp!.token
    const call = (name: string, args: Record<string, unknown>) => this.client(token, async (client) => (await client.callTool({ name, arguments: args })) as Called)
    const t: Turn = {
      req,
      place: req.reads?.places[0] ?? null,
      tools: () => this.client(token, async (client) => (await client.listTools()).tools.map((tool) => tool.name).sort()),
      call,
      propose: async ({ title, markdown, evidence = [], concluded = {}, sources, flags }) => {
        const input = {
          type: 'feature',
          title,
          summary: 'From the code',
          markdown,
          ...(evidence.length > 0 ? { evidence: evidence.map((rule) => ({ rule, path: 'src/refunds/limit.ts', lineFrom: 3, lineTo: 4, quote: 'if (days > 30) refuse()' })) } : {}),
          ...(Object.keys(concluded).length > 0 ? { states: Object.entries(concluded).map(([rule, reason]) => ({ rule, state: 'concluded', reason })) } : {}),
          ...(sources ? { sources } : {}),
          ...(flags ? { flags } : {}),
        }
        const first = await call('propose_document', input)
        if (first.structuredContent?.code !== 'rules_not_read') return first
        for (const skill of (first.structuredContent.details as { skills: Array<{ name: string }> }).skills) await call('read_skill', { project: /\bSO\d+\b/.exec(req.prompt)?.[0], skill: skill.name })
        return call('propose_document', input)
      },
    }
    const isDesigns = asksForDesigns(req.prompt)
    ;(isDesigns ? this.designs : this.turns).push(t)
    let seq = 0
    const usage = { inputTokens: 10, outputTokens: 5, costUsd: 0.1, model: 'deepseek-chat', toolCalls: 1 }
    const push = (event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>) => void this.runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...event }])
    void (async () => {
      try {
        const said = isDesigns ? await this.writeDesigns(t) : await this.script(t)
        await this.minute()
        if (typeof said === 'object') push({ kind: 'error', error: said.error as 'timeout', usage, toolsUnreachable: false })
        else push({ kind: 'done', text: said ?? 'Done.', usage, toolsUnreachable: false, ...(req.repositories?.length ? { commits: Object.fromEntries(req.repositories.map((r) => [r, COMMIT])) } : {}) })
      } catch (err) {
        this.problems.push(`${t.place ?? 'no area'}: ${(err as Error).message}`)
        push({ kind: 'error', error: 'turn_failed' as 'timeout', usage, toolsUnreachable: false })
      }
    })()
    return { sessionId: `session-${this.turns.length}`, continued: false, toolsReachable: true }
  }

  private async writeDesigns(t: Turn): Promise<void> {
    for (const { feature, name, open } of designsAsked(t.req.prompt)) {
      const input = { type: 'system_design', scope: 'module', title: `${feature} design`, name, summary: 'From the code', markdown: designText(), ...(open.length > 0 ? { open } : {}) }
      let made = await t.call('propose_document', input)
      if (made.structuredContent?.code === 'rules_not_read') {
        for (const skill of (made.structuredContent.details as { skills: Array<{ name: string }> }).skills) await t.call('read_skill', { project: /\bSO\d+\b/.exec(t.req.prompt)?.[0], skill: skill.name })
        made = await t.call('propose_document', input)
      }
      if (made.isError) throw new Error(made.content?.[0]?.text)
    }
  }

  /** An answer takes a minute; whoever holds one moves its lease on meanwhile. */
  private async minute(): Promise<void> {
    this.w.clock.now += 60_000
    await this.w.t.admin`update recovery_jobs set lease_until = ${new Date(this.w.clock.now + LEASE_MS)} where state = 'running'`
  }

  readonly inOrg = <T>(fn: Parameters<typeof this.w.t.db.withOrg<T>>[1], who: Who = 'owner') => this.w.t.db.withOrg(this.orgId, fn, { userId: this.people[who].userId })

  /** A project with its people and the two repositories. */
  async project(): Promise<{ projectId: string; key: string; connections: Record<'shop' | 'mail', string> }> {
    const by = { userId: this.people.owner.userId, source: 'person' as const }
    const key = `SO${++this.n}`
    return this.inOrg(async (tx) => {
      const project = await createProject(tx, this.sctx, by, { name: `Shop ${this.n}`, key, description: 'SOU-1', visibility: 'private' })
      await putMember(tx, this.sctx, by, project.id, this.people.editor.userId, 'admin')
      await putMember(tx, this.sctx, by, project.id, this.people.viewer.userId, 'viewer')
      const shop = (await connectRepository(tx, this.sctx, by, project.id, { gitRepositoryId: this.git.shop })).id
      const mail = (await connectRepository(tx, this.sctx, by, project.id, { gitRepositoryId: this.git.mail })).id
      return { projectId: project.id, key, connections: { shop, mail } }
    })
  }

  /** A knowledge file with its text; answers its id. */
  async file(projectId: string, f: FileRows): Promise<string> {
    const chunks = typeof f.text === 'string' ? [{ path: [], text: f.text }] : f.text
    const id = await addKnowledgeFile(this.w.t.admin, { orgId: this.orgId, projectId: f.ofOrganisation ? null : projectId, name: f.name, createdBy: this.people.owner.userId, chunks: chunks.map((c) => ({ path: [...c.path], text: c.text })), versions: [{ version: 1, uploadedAt: f.uploadedAt ?? new Date(this.w.clock.now) }], ...(f.contentType ? { contentType: f.contentType } : {}) })
    if (f.languages) await this.w.t.admin`update knowledge_files set languages = ${`{${f.languages.join(',')}}`}::text[] where id = ${id}`
    return id
  }

  /** A copied Jira project with these tickets; answers its id. */
  async tickets(projectId: string, key: string, tickets: ReadonlyArray<{ title: string; body?: string; status?: string; category?: 'todo' | 'doing' | 'done'; resolution?: string }>): Promise<string> {
    const [connectionId, id] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const now = new Date(this.w.clock.now)
    const n = ++this.n
    await this.inOrg(async (tx) => {
      await insertDocumentConnection(tx, (t, column, plain) => this.app.deps.keys.encryptForOrg(t, column, plain), {
        id: connectionId, kind: 'jira_cloud', name: `Jira ${n}`, credential: { token: `a-made-up-token-${n}` }, expiresAt: null, problem: null, checkedAt: now, createdBy: this.people.owner.userId,
        config: { address: 'https://sou.atlassian.test', credential: 'token', places: [] },
      })
      await insertTracker(tx, { id, projectId, connectionId, kind: 'jira_cloud', address: 'https://sou.atlassian.test', project: { externalId: String(20_000 + n), key, name: 'Shop' }, createdBy: this.people.owner.userId, now })
      for (const [i, t] of tickets.entries()) {
        await tx.named('test.sources.ticket')`
          insert into tracker_items (id, org_id, tracker_id, external_id, key, title, body, type_id, status_id, type, status, category, facts, created_on, changed_on, digest, read_at)
          values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${id}, ${i + 1}, ${`${key}-${i + 1}`}, ${t.title}, ${t.body ?? ''}, '1', ${String(10 + i)}, 'Story', ${t.status ?? 'Open'}, ${t.category ?? 'todo'}, ${{ ...(t.resolution ? { resolution: t.resolution } : {}) }}::jsonb, ${now}, ${now}, decode(md5(${`${key}${i}`}), 'hex'), ${now})`
      }
    })
    return id
  }

  /** A run with these areas, started by the editor (or `by`). Its plan is written as the plan's job writes it. */
  async started(project: { projectId: string; connections: Record<'shop' | 'mail', string> }, plan: readonly AreaPlan[], by: Who = 'editor'): Promise<{ projectId: string; runId: string }> {
    const at = new Date(this.w.clock.now)
    const actor = { userId: this.people[by].userId, source: 'person' as const }
    return this.inOrg(async (tx) => {
      const run = await createRun(this.app.deps.db, tx, this.sctx, actor, { enabled: true, mayPlan: true, maySetBudget: true, mayCheck: true, treeOn: false }, project.projectId, { budgetUsd: 100 })
      await insertAreas(
        tx,
        { id: run.id, projectId: project.projectId },
        plan.map((a, i) => ({ id: Bun.randomUUIDv7(), position: i + 1, repositoryId: project.connections[a.repo ?? 'shop'], repositoryName: this.names[a.repo ?? 'shop'], name: a.place, paths: [{ path: a.place, files: 10 }], files: 10, state: 'waiting', reason: null, commitSha: 'a'.repeat(40), words: run.withSources ? areaWords({ name: a.place, paths: (a.files ?? [a.place]).map((path) => ({ path })) }) : [] })),
        at,
      )
      await writePlanned(tx, run.id, [], at)
      await writeRun(tx, { ...(await readRun(tx, run.id))!, state: 'planned' }, at)
      await startRun(tx, this.sctx, actor, async () => undefined, project.projectId, run.id)
      return { projectId: project.projectId, runId: run.id }
    }, by)
  }

  env(): RecoveryWorkEnv {
    // (what checks the rules against the code has tests of its own, and an agent of its own)
    return { ...recoveryWorkEnv(this.app.deps), verdicts: undefined, config: { orgDailyCostUsd: 1000, areaMaxCostUsd: 5 } }
  }

  /** Works on the run until it is over, or nothing happens any more. */
  async work(ids: { runId: string }): Promise<void> {
    for (let quiet = 0; quiet < 60; ) {
      const [job] = (await this.w.t.admin`
        update jobs set status = 'done', finished_at = now() where id = (
          select id from jobs where kind = ${RECOVERY_WORK_JOB} and payload->>'runId' = ${ids.runId} and status = 'queued' and run_at <= ${new Date(this.w.clock.now)} order by run_at, id limit 1)
        returning id`) as Array<{ id: string }>
      if (job) {
        await workRun(this.env(), this.orgId, ids.runId)
        quiet = 0
        continue
      }
      const [state] = (await this.w.t.admin`select r.state, exists (select 1 from recovery_jobs j where j.run_id = r.id and j.state = 'running') as busy from recovery_runs r where r.id = ${ids.runId}`) as Array<{ state: string; busy: boolean }>
      if (state!.state !== 'running') return
      if (!state!.busy) quiet++
      await Bun.sleep(10)
    }
  }

  async call(who: Person | null, name: keyof typeof ROUTES, params: Record<string, string>, body?: unknown, query = ''): Promise<Answer> {
    const r = ROUTES[name]
    const path = r.path.replace(/:(\w+)/g, (_, k: string) => (k === 'orgId' ? this.orgId : params[k]!))
    const a = await this.app.call(who, r.method, path + query, body)
    if (a.status < 300) r.response.parse(a.body)
    return a
  }

  /** What the page of a run says was read, as one of the people sees it. */
  async sources(ids: { projectId: string; runId: string }, who: Who = 'editor'): Promise<RecoverySources> {
    const a = await this.call(this.people[who], 'specs.recovery.sources', ids)
    if (a.status !== 200) throw new Error(`answered ${a.status} ${a.text.slice(0, 400)}`)
    return a.body as RecoverySources
  }

  async run(ids: { projectId: string; runId: string }): Promise<RecoveryRun> {
    const a = await this.call(this.people.editor, 'specs.recovery.get', ids)
    if (a.status !== 200) throw new Error(`answered ${a.status} ${a.text.slice(0, 400)}`)
    return a.body as RecoveryRun
  }

  /** The answers of the run, without those that write the designs (`designs`). */
  async jobs(ids: { runId: string }): Promise<Array<{ kind: string; state: string; error: string | null }>> {
    return (await this.w.t.admin`select j.kind, j.state, j.error from recovery_jobs j left join recovery_areas a on a.id = j.area_id where j.run_id = ${ids.runId} and a.page is null order by j.started_at, j.id`) as Array<{ kind: string; state: string; error: string | null }>
  }
}
