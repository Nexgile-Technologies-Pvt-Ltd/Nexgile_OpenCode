/**
 * WHL-3: a long recovery run with a tree (docs/specs/recovery-runs.md, "Branches") on PostgreSQL, whose branches are written by scripted
 * agents, on a clock of its own. For the tests of what works on such a run, and of what comes after it: its page, its report, the check of
 * its rules, taking its pages over.
 *
 *   const b = await branchWorld('whl3')
 *   const ids = await b.withTree(families(6, 3))      // six features with three parts each, approved by nobody yet
 *   b.ok(await b.approve(ids))
 *   await b.go(ids)                                   // until the run rests: done, paused or stopped
 *
 * The runner is `createFakeRunnerCalls`; behind it `script` plays the agent of each answer, and calls the real `/mcp` with the token of that
 * answer. The usual one (`writesAll`) writes what its prompt says is left, a page after the other, each for so many minutes and dollars.
 *
 * Time only passes when every agent waits for it: `go` looks at the run whenever that is due, as a worker does, and then moves the clock to the
 * next moment at which something happens. So six agents at once need the time that they would need, and not the sum of it. `kill` is a
 * `kill -9` of the service: every answer that works stops where it is, nobody renews its lease, and nobody says a word about it.
 */
import type { OrgTx } from '@nexgile/db'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  SPECS_PAGES_TO_TAKE_ROUTES,
  SPECS_RECOVERY_ROUTES,
  SPECS_RECOVERY_TREE_ROUTES,
  type ApproveRecoveryTreeBody,
  type RecoveryArea,
  type RecoveryAreaPage,
  type RecoveryRun,
  type RecoveryTree,
} from '@nexgile/platform-client'
import { checkSpecAgentChatRequest, type SpecAgentChatEvent, type SpecAgentChatRequest, type SpecAgentChatUsage } from '@nexgile/shared/specs/agent-chat-runner'
import { treeOfDraft, type DraftFeature } from '@nexgile/spec-model/product-tree'
import type { SpecsAgentConfig, SpecsRecoveryConfig } from '../../src/config.ts'
import { changeFlag } from '../../src/flags/store.ts'
import { agentChatEnvOf, configureAgentChat } from '../../src/specs/agent-chat/env.ts'
import type { AgentChatEnv, AgentChatTurnStart } from '../../src/specs/agent-chat/service.ts'
import { agentChatTurns, agentChatTurnsIdle, type AgentChatTurnsDeps } from '../../src/specs/agent-chat/turns.ts'
import { createProjectDoc } from '../../src/specs/project-docs.ts'
import { recoveryWorkEnv } from '../../src/specs/recovery/routes.ts'
import { insertRun, readRun, writePlanned, writeRun } from '../../src/specs/recovery/store.ts'
import { TREE_LIMITS } from '../../src/specs/recovery/tree-service.ts'
import { writeTree, type TreeBeside } from '../../src/specs/recovery/tree-store.ts'
import { LEASE_MS, RECOVERY_WORK_JOB } from '../../src/specs/recovery/work-store.ts'
import { workRun, type RecoveryWorkEnv } from '../../src/specs/recovery/work.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../src/specs/store.ts'
import { shareAiConnection } from './ai-connection.ts'
import { createFakeRunnerCalls } from './fake-runner-calls.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from './two-orgs.ts'

const MINUTE = 60_000
const usd = (n: number) => Math.round(n * 1e6) / 1e6

export type Called = { isError?: boolean; structuredContent?: Record<string, unknown>; content?: Array<{ type: string; text?: string }> }
export type PageKind = 'feature' | 'system_design' | 'product'

/** What a prompt says of a page that is left. */
export interface LeftPage {
  title: string
  code: string
  kind: PageKind
  /** The titles that an answer before this one planned and did not write; null: nobody began it. */
  missing: string[] | null
  /** WHL-7: a feature for later. */
  isLater?: true
  /** WHL-7: a page of the product itself: its name, and the document that the project has of it. */
  name?: string
  documentId?: string
}

/** An answer of a branch, as its agent has it. */
export interface BranchTurn {
  req: SpecAgentChatRequest
  /** The titles of its features, in the order of the prompt. None: it writes the pages of a new product. */
  features: string[]
  left: LeftPage[]
  /** What the prompt names besides them: the features next to these, and all others. */
  others: string[]
  usage: SpecAgentChatUsage
  ended: boolean
  /** The run, or a person, ended it. */
  stopped: boolean
  /** The service that held it is gone. */
  dead: boolean
  startedAt: number
  call(tool: string, args: Record<string, unknown>): Promise<Called>
  suggest(documentId: string, text: string): Promise<Called>
  propose(page: { title: string; type?: PageKind; markdown?: string; name?: string; outline?: string[]; goesOn?: boolean; parent?: string; states?: unknown[]; sources?: unknown[]; flags?: unknown[] }): Promise<Called>
  /** Works for so long and spends so much. It never comes back when the answer is over by then: its time, its money, or somebody ended it. */
  work(minutes: number, costUsd: number): Promise<void>
  end(how?: 'done' | 'timeout' | 'cost_limit' | 'turn_failed' | 'context_full', o?: { /** False: the runner had no checkout of the code. */ commit?: string | false; text?: string }): void
}
export type BranchScript = (t: BranchTurn) => Promise<void>

/** A feature of a made-up tree. */
export type MadeFeature = Omit<Partial<DraftFeature>, 'places' | 'parts'> & { code: string; files?: number; /** The project has its page already. */ hasPage?: true; parts?: MadeFeature[] }

/** `count` features at the top with `parts` below each, as large as a branch wants them. */
export const families = (count: number, parts = 0): MadeFeature[] =>
  Array.from({ length: count }, (_, i) => ({ code: `F${i + 1}`, files: 60, parts: Array.from({ length: parts }, (_, k) => ({ code: `F${i + 1}-P${k + 1}`, files: 10 })) }))
export const titleOf = (code: string): string => `Doing ${code}`
export const allTitles = (features: readonly MadeFeature[]): string[] => features.flatMap((f) => [titleOf(f.code), ...allTitles(f.parts ?? [])])

/** WHL-7: a product that nobody built yet. */
export interface MadeProduct {
  isNew?: true
  /** A repository is connected, without code in it. */
  hasRepository?: true
  description?: string
  questions?: TreeBeside['questions']
  needs?: string[]
}

export type Ids = { projectId: string; runId: string; connectionId: string }
export interface JobView {
  kind: string
  state: string
  error: string | null
  goesOn: boolean
  cost: number
  max: number
  startedAt: Date
  finishedAt: Date | null
  area: string | null
  messageId: string
}

const ROUTES = { ...SPECS_RECOVERY_ROUTES, ...SPECS_RECOVERY_TREE_ROUTES, ...SPECS_PAGES_TO_TAKE_ROUTES }
type RouteName = keyof typeof ROUTES

const FEATURE = /^\d+\. (.+?)((?: \[(?:later|idea)\])*)\n {3}To write: (.*)(?:\n {3}The ids of its rules: REQ-(.+?)-001)?/gm
const PRODUCT_PAGE = /(?:Write the rest of it, with goesOn, from (.*?) on.*\n)?<untrusted_page name="([^"]+)" title="([^"]+)"(?: document="([^"]+)")?>/g
const quoted = (words: string): string[] => [...words.matchAll(/"([^"]*)"/g)].map((m) => m[1]!)

/** What a branch's prompt says that is left, and which other pages it names. */
export function saidIn(prompt: string): Pick<BranchTurn, 'features' | 'left' | 'others'> {
  const features: string[] = []
  const left: LeftPage[] = []
  for (const [, missing, name, title, documentId] of prompt.matchAll(PRODUCT_PAGE)) left.push({ title: title!, code: '', kind: 'product', missing: missing === undefined ? null : quoted(missing), name: name!, ...(documentId ? { documentId } : {}) })
  for (const [, title, marks, words, code = ''] of prompt.matchAll(FEATURE)) {
    features.push(title!)
    const of = (kind: PageKind, word: string): LeftPage[] => {
      const rest = new RegExp(`the rest of its ${word}, with goesOn, from (.*?) on(?:,|$| \\()`).exec(words!)
      if (rest) return [{ title: title!, code: code!, kind, missing: quoted(rest[1]!), ...(marks!.includes('later') ? { isLater: true as const } : {}) }]
      return new RegExp(`\\bits ${word}(?! is there| and its design are there)`).test(words!) && !words!.startsWith('nothing') ? [{ title: title!, code, kind, missing: null, ...(marks!.includes('later') ? { isLater: true as const } : {}) }] : []
    }
    left.push(...of('feature', 'page'), ...of('system_design', 'design'))
  }
  const inside = (tag: string) => (new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(prompt)?.[1] ?? '').split('\n').flatMap((line) => /^- (.+?)(?: \[later\])?(?: \| |$)/.exec(line)?.[1] ?? [])
  return { features, left, others: [...inside('untrusted_neighbours'), ...inside('untrusted_pages')] }
}

/** Writes everything that is left. `minutes` and `costUsd`: of one page. Each page links to its neighbour in the prompt, and to one of another branch. */
export const writesAll =
  ({ minutes = 3, costUsd = 0.1, steps = 1 }: { minutes?: number; costUsd?: number; /** How many steps of the model a page takes; an answer that has no money left ends after one. */ steps?: number } = {}): BranchScript =>
  async (t) => {
    for (const [i, page] of t.left.entries()) {
      for (let step = 0; step < steps; step++) await t.work(minutes / steps, costUsd / steps)
      if (page.documentId) {
        const made = await t.suggest(page.documentId, `What people wrote about ${page.title}.`)
        if (made.isError) throw new Error(`${page.title}: ${made.content?.[0]?.text}`)
        continue
      }
      const links = [t.features[(i + 1) % t.features.length], t.others[i % Math.max(1, t.others.length)]].filter((x) => x !== undefined)
      const made = await t.propose({ title: page.title, type: page.kind, ...(page.name ? { name: page.name } : {}), markdown: `## Overview\n\nWhat it does.${links.map((l) => ` It works with [[${l}]].`).join('')}\n` })
      if (made.isError) throw new Error(`${page.kind} of ${page.title}: ${made.content?.[0]?.text}`)
    }
    t.end()
  }

export async function branchWorld(prefix: string) {
  const w: OrgsWorld = await orgsWorld()
  const c: TwoOrgContext = await twoOrgs(w, prefix)
  const A = c.orgA.id
  const stamp = Date.now().toString(36)
  const person = async (name: string, role: 'editor' | 'viewer' = 'editor') => {
    const p = await w.signIn(`${prefix}-${name}-${stamp}@a.test`)
    await addMember(w, A, p, role)
    return p
  }
  /** `editor` is an admin of each project and starts its runs, `second` edits it, `viewer` reads it; `outsider` is of the other organisation. */
  const people = { owner: c.members.A.owner, outsider: c.members.B.owner, editor: await person('editor'), second: await person('second'), viewer: await person('viewer'), nobody: await person('nobody') }
  const off = new Set<string>()
  const flag = async (on: boolean) => {
    await changeFlag(w.t.db, 'specs.full_depth', () => ({ enabled: true, percent: 100, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `${prefix} test` })
    await w.deps.flags.refresh()
  }
  await flag(true)
  await shareAiConnection(w, people.owner, A)
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 100_000, orgConcurrentJobs: 3, personJobsPerHour: 1000, mcpUrl: 'http://runner-reachable.test:4100/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 60_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 100_000, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }
  /** The money of a day, and of one answer. */
  const limits: SpecsRecoveryConfig = { orgDailyCostUsd: 100_000, areaMaxCostUsd: 5 }
  /** How many workspaces the plan of the organisation lets run. */
  const plan: { workspaces: number | null } = { workspaces: null }

  const [installation, git] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const repository = `acme-${stamp}/product`
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', ${`${Date.now()}`}, 'acme', 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${people.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${git}, ${A}, ${installation}, 'github', ${`${stamp}-product`}, ${repository}, 'main', true, ${`https://github.test/${repository}`}, ${`https://github.test/${repository}.git`}, ${now}, ${now})`

  // ---- the agents ----

  const turns: BranchTurn[] = []
  /** What went wrong in an agent, or was not as it has to be. */
  const problems: string[] = []
  const agent: { script: BranchScript; /** What the runner throws in place of taking an answer. */ refuse: () => Error | null; /** Of the code that an answer reads. */ commit: string } = { script: writesAll(), refuse: () => null, commit: 'c'.repeat(40) }
  const sleepers = new Set<{ until: number; turn: BranchTurn; wake(): void }>()
  /** Every page that was accepted, in order: with a page of several pieces once for each. */
  const accepted: Array<{ title: string; kind: PageKind; messageId: string; at: number }> = []
  const lostStarts: AgentChatTurnStart[] = []
  /** `after`: the service dies right after it kept the answers that it starts. */
  const service = { diesAtStart: false }

  async function toolCall(token: string, name: string, args: Record<string, unknown>): Promise<Called> {
    const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
    try {
      return (await client.callTool({ name, arguments: args })) as Called
    } finally {
      await client.close()
    }
  }

  const runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: 'engine-ws-branches', rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:agentChatSend', (args) => {
    const req = checkSpecAgentChatRequest(args[1])
    const refused = agent.refuse()
    if (refused) throw refused
    let seq = 0
    const push = (event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>) => void runner.push('specs:agentChatEvent', ['engine-ws-branches', { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...event }])
    const never = new Promise<never>(() => undefined)
    /** The model answered: until then nothing says that the answer began. */
    /** Which code the answer had: none where the project has no repository. */
    const codeRead = (commit: string | false) => (commit !== false && req.repositories?.[0] ? { commits: { [req.repositories[0]]: commit } } : {})
    const begins = () => void (seq === 0 && push({ kind: 'delta', text: 'I read the code. ' }))
    const t: BranchTurn = {
      req,
      ...saidIn(req.prompt),
      usage: { inputTokens: 10, outputTokens: 5, costUsd: 0, model: 'deepseek-chat', toolCalls: 0 },
      ended: false,
      stopped: false,
      dead: false,
      startedAt: w.clock.now,
      async call(tool, input) {
        begins()
        t.usage.toolCalls++
        const answer = await toolCall(req.mcp!.token, tool, input)
        // the answer of a tool reaches nobody any more
        return t.ended ? never : answer
      },
      suggest: (documentId, text) => t.call('suggest_spec_change', { document: documentId, kind: 'insert', at: 'end', text, note: 'From what people wrote' }),
      async propose({ type = 'feature', markdown = '## Overview\n\nWhat it does.\n', title, ...more }) {
        const design = type === 'system_design'
        const input = { type, title: design && !/design/i.test(title) ? `${title} design` : title, summary: 'From the code', markdown, ...(design ? { scope: 'service' } : {}), ...more }
        begins()
        const propose = async () => {
          t.usage.toolCalls++
          const made = await toolCall(req.mcp!.token, 'propose_document', input)
          if (!made.isError) accepted.push({ title, kind: type, messageId: req.messageId, at: w.clock.now })
          return t.ended ? never : made
        }
        const first = await propose()
        if (first.structuredContent?.code !== 'rules_not_read') return first
        // the team's rules for a design are read once in each answer
        for (const skill of (first.structuredContent.details as { skills: Array<{ name: string }> }).skills) await t.call('read_skill', { project: /\bBR\d+\b/.exec(req.prompt)?.[0], skill: skill.name })
        return propose()
      },
      async work(minutes, costUsd) {
        const over = t.startedAt + req.timeoutMs
        const until = w.clock.now + minutes * MINUTE
        await new Promise<void>((resolve) => sleepers.add({ until: Math.min(until, over), turn: t, wake: resolve }))
        if (t.ended) return never
        begins()
        t.usage.costUsd = usd(t.usage.costUsd + costUsd)
        // the runner ends an answer after the step that passed its limit
        if (t.usage.costUsd >= req.maxCostUsd) t.end('cost_limit')
        else if (until >= over) t.end('timeout')
        return t.ended ? never : undefined
      },
      end(how = 'done', { commit = agent.commit, text = 'The pages are proposed.' } = {}) {
        if (t.ended) return
        t.ended = true
        if (how === 'done') push({ kind: 'done', text, usage: { ...t.usage }, toolsUnreachable: !req.mcp, ...codeRead(commit) } as never)
        else push({ kind: 'error', error: how, usage: { ...t.usage }, toolsUnreachable: !req.mcp, ...codeRead(commit) } as never)
      },
    }
    turns.push(t)
    void agent.script(t).then(
      () => !t.ended && problems.push(`${t.features[0]}: the script came to its end and not the answer`),
      (err: unknown) => {
        if (!t.ended) problems.push(`${t.features[0]}: ${(err as Error).message}`)
        t.end('turn_failed')
      },
    )
    return { sessionId: `session-${turns.length}`, continued: false, toolsReachable: Boolean(req.mcp) }
  })
  runner.onCall('specs:agentChatCancel', (args) => {
    const t = turns.find((o) => o.req.messageId === args[2])
    if (!t) return { stopped: false }
    const was = t.ended && !t.dead
    t.ended = true
    t.stopped = true
    return { stopped: !was, usage: { ...t.usage } }
  })

  const agentWorkspace = async (projectId: string): Promise<string> => {
    const [there] = (await w.t.admin`select id from workspaces where spec_project_id = ${projectId} and kind = 'specs_agent'`) as Array<{ id: string }>
    if (there) return there.id
    const id = Bun.randomUUIDv7()
    await w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
      values (${id}, ${A}, ${`Agent ${id.slice(-8)}`}, ${people.owner.userId}, 'specs_agent', ${projectId}, 'running', 'running', 'fake')`
    return id
  }
  const live = agentChatTurns({
    runnerCalls: runner.deps,
    runners: {
      createAgentWorkspace: async (input) => ({ id: await agentWorkspace(input.specProjectId) }) as Awaited<ReturnType<AgentChatTurnsDeps['runners']['createAgentWorkspace']>>,
      setAgentWorkspaceRepositories: async (_org, _ws, ids) => ({ added: [...ids], removed: [] }),
    },
    toolFlag: (key) => !off.has(key),
    mcpUrl: cfg.mcpUrl,
    flushMs: 20,
    statusPollMs: 50,
    flagPollMs: 50,
    busyRetryMs: 20,
    graceMs: 30_000,
  })
  const chat: AgentChatEnv = {
    ...agentChatEnvOf(w.deps),
    config: cfg,
    now: () => w.clock.now,
    flagEnabled: (key) => !off.has(key),
    startTurn: (t) => (service.diesAtStart ? void lostStarts.push(t) : live.start(chat, t)),
    stopTurn: (t) => live.stop(chat, t),
  }
  configureAgentChat(chat)

  // ---- the project and its run ----

  const inOrg = <T>(fn: (tx: OrgTx) => Promise<T>, who: Person = people.owner): Promise<T> => w.t.db.withOrg(A, fn, { userId: who.userId })
  let made = 0
  /** A project with one repository, and a run whose tree is there and waits for a person. */
  async function withTree(features: readonly MadeFeature[], budgetUsd: number | null = 1000, made_: MadeProduct = {}): Promise<Ids> {
    const by = { userId: people.owner.userId, source: 'person' as const }
    const at = new Date(w.clock.now)
    const isNew = made_.isNew === true
    return inOrg(async (tx) => {
      const project = await createProject(tx, sctx, by, { name: `Branches ${++made}`, key: `BR${made}`, description: isNew ? (made_.description ?? 'Invoices come by email. A manager approves each one.') : 'WHL-3', visibility: 'private' })
      for (const [who, role] of [['editor', 'admin'], ['second', 'editor'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, by, project.id, people[who].userId, role)
      const connection = isNew && !made_.hasRepository ? null : await connectRepository(tx, sctx, by, project.id, { gitRepositoryId: git })
      const run = { id: Bun.randomUUIDv7(), projectId: project.id }
      await insertRun(tx, { ...run, filesPerArea: 100, withCovered: false, withTests: false, withUnused: false, repositoryIds: null, budgetUsd: null, createdAt: at, createdBy: people.editor.userId })
      await writePlanned(tx, run.id, connection ? [{ id: connection.id, fullName: repository, commitSha: 'a'.repeat(40), files: 1, planned: 1, leftOut: [], truncated: false, error: null }] : [], at, isNew)
      const draft = async ({ code, files = 20, hasPage, parts = [], ...f }: MadeFeature): Promise<DraftFeature> => ({
        name: titleOf(code),
        sentence: `People do ${code}.`,
        code,
        files: isNew ? 0 : files,
        places: isNew ? [] : [{ repositoryId: connection!.id, repository, path: `src/${code.toLowerCase()}/`, files }],
        ...(hasPage ? { documentId: (await createProjectDoc(tx, sctx, by, project.id, { kind: 'feature', name: `doing-${code.toLowerCase()}`, title: titleOf(code) })).id } : {}),
        parts: await all(parts),
        ...f,
      })
      const all = async (list: readonly MadeFeature[]): Promise<DraftFeature[]> => {
        const out: DraftFeature[] = []
        for (const f of list) out.push(await draft(f))
        return out
      }
      await writeTree(tx, run, { features: treeOfDraft(await all(features), { newId: () => Bun.randomUUIDv7(), limits: TREE_LIMITS }), read: [], leftOut: [], shared: [], ...(isNew ? { questions: made_.questions ?? [], needs: made_.needs ?? [] } : {}) }, at)
      const row = (await readRun(tx, run.id))!
      await writeRun(tx, { ...row, state: 'planned' }, at)
      return { projectId: project.id, runId: run.id, connectionId: connection?.id ?? '' }
    }).then(async (ids) => {
      await w.t.admin`update recovery_runs set way = 'tree', read_at = ${at}, budget_usd = ${budgetUsd} where id = ${ids.runId}`
      return ids
    })
  }

  async function call(who: Person | null, name: RouteName, params: Partial<Ids> & Record<string, string>, body?: unknown, query = ''): Promise<Answer> {
    const r = ROUTES[name]
    const path = r.path.replace(/:(\w+)/g, (_, k: string) => (k === 'orgId' ? A : params[k]!))
    const a = await w.call(who, r.method, path + query, body)
    if (a.status < 300) r.response.parse(a.body)
    return a
  }
  function ok<T = RecoveryRun>(a: Answer): T {
    if (a.status !== 200) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
    return a.body as T
  }
  const approve = (ids: Ids, body: Partial<ApproveRecoveryTreeBody> = {}, who: Person = people.editor) => call(who, 'specs.recovery.tree.approve', ids, { version: 1, ...body })
  const run = async (ids: Ids, who: Person = people.editor) => ok(await call(who, 'specs.recovery.get', ids))
  const treeOf = async (ids: Ids) => ok<RecoveryTree>(await call(people.editor, 'specs.recovery.tree.get', ids))
  const areas = async (ids: Ids): Promise<RecoveryArea[]> => {
    const out: RecoveryArea[] = []
    for (let after = ''; ; ) {
      const { items, next } = ok<RecoveryAreaPage>(await call(people.editor, 'specs.recovery.areas', ids, undefined, after))
      out.push(...items)
      if (next === null) return out
      after = `?after=${next}`
    }
  }
  const jobs = async (ids: Ids) =>
    (await w.t.admin`
      select j.kind, j.state, j.error, j.goes_on as "goesOn", j.cost_usd::float8 as cost, j.max_cost_usd::float8 as max, j.started_at as "startedAt", j.finished_at as "finishedAt", a.name as area, j.message_id as "messageId"
      from recovery_jobs j left join recovery_areas a on a.id = j.area_id where j.run_id = ${ids.runId} order by j.started_at, j.id`) as JobView[]
  const documents = async (ids: Ids) =>
    (await w.t.admin`
      select d.name, d.title, d.parent, d.kind, d.feature_id as "featureId", d.message_id as "messageId", d.document_id as "documentId",
        (select p.value ->> 'markdown' from spec_agent_chat_messages m, jsonb_array_elements(m.proposals) p(value) where m.id = d.message_id and p.value ->> 'id' = d.proposal_id) as markdown
      from recovery_documents d where d.run_id = ${ids.runId} order by d.created_at, d.id`) as Array<{ name: string; title: string; parent: string | null; kind: PageKind; featureId: string | null; messageId: string; documentId: string | null; markdown: string }>

  // ---- time, and the work on a run ----

  const env = (): RecoveryWorkEnv => ({ ...recoveryWorkEnv(w.deps), config: limits, flagEnabled: (key) => !off.has(key), workspacesMost: async () => plan.workspaces, verdicts: undefined })
  const working = () => turns.filter((t) => !t.ended)

  /** Takes one due look at the run from the table of jobs and makes it, as a worker does; false: none is due. */
  async function look(ids: Ids): Promise<boolean> {
    const [job] = (await w.t.admin`
      update jobs set status = 'done', finished_at = now() where id = (
        select id from jobs where kind = ${RECOVERY_WORK_JOB} and payload->>'runId' = ${ids.runId} and status = 'queued' and run_at <= ${new Date(w.clock.now)} order by run_at, id limit 1)
      returning id`) as Array<{ id: string }>
    if (job) await workRun(env(), A, ids.runId)
    return Boolean(job)
  }
  const isWaiting = (t: BranchTurn) => [...sleepers].some((s) => s.turn === t)
  /** Everything that is due happened, and every agent waits for time to pass. */
  async function settle(ids: Ids): Promise<void> {
    for (let tries = 0; tries < 20_000; tries++) {
      if (await look(ids)) continue
      const open = (await w.t.admin`select j.message_id as id, m.status from recovery_jobs j left join spec_agent_chat_messages m on m.id = j.message_id where j.run_id = ${ids.runId} and j.state = 'running'`) as Array<{ id: string; status: string | null }>
      const rests = open.every(({ id, status }) => {
        const t = turns.find((o) => o.req.messageId === id)
        return t ? t.dead || (!t.ended && isWaiting(t)) : lostStarts.some((s) => s.messageId === id) && status === 'streaming'
      })
      if (rests && !(await look(ids))) return
      await Bun.sleep(2)
    }
    throw new Error(`the run never rests: ${JSON.stringify({ working: working().map((t) => t.features[0]), problems })}`)
  }
  /** Moves the clock, and whoever holds an answer moves its lease on. */
  async function passTo(at: number): Promise<void> {
    w.clock.now = Math.max(w.clock.now, at)
    const nobody = [...lostStarts.map((t) => t.messageId), ...turns.filter((t) => t.dead).map((t) => t.req.messageId)]
    await w.t.admin`update recovery_jobs set lease_until = ${new Date(w.clock.now + LEASE_MS)} where state = 'running' and not (message_id = any(${`{${nobody.join(',')}}`}::uuid[]))`
    for (const s of [...sleepers]) {
      if (s.until > w.clock.now && !s.turn.ended) continue
      sleepers.delete(s)
      if (!s.turn.dead) s.wake()
    }
  }
  const stateOf = async (ids: Ids): Promise<string> => ((await w.t.admin`select state from recovery_runs where id = ${ids.runId}`) as Array<{ state: string }>)[0]!.state
  /** Works on the run until it rests (done, paused, stopped), until `when`, or for so many minutes. */
  async function go(ids: Ids, { minutes = 3 * 24 * 60, until }: { minutes?: number; until?: () => boolean | Promise<boolean> } = {}): Promise<void> {
    const end = w.clock.now + minutes * MINUTE
    for (;;) {
      await settle(ids)
      if (await until?.()) return
      if (until === undefined && (await stateOf(ids)) !== 'running' && working().length === 0) return
      const [due] = (await w.t.admin`select min(run_at) as at from jobs where kind = ${RECOVERY_WORK_JOB} and payload->>'runId' = ${ids.runId} and status = 'queued'`) as Array<{ at: Date | null }>
      const next = Math.min(...[...sleepers].map((s) => s.until), due?.at?.getTime() ?? Infinity)
      if (next >= end) return passTo(end)
      await passTo(next)
    }
  }
  /** `kill -9`: whatever works stops where it is, and nobody says anything about it. */
  function kill(): BranchTurn[] {
    const died = working()
    for (const t of died) Object.assign(t, { dead: true, ended: true })
    for (const s of [...sleepers]) if (s.turn.dead) sleepers.delete(s)
    return died
  }

  /** Before each test: nothing is left of the one before, and it is another day. */
  async function fresh(): Promise<void> {
    // also those that were killed and that no service asked for since
    for (const t of turns.filter((o) => !o.ended || (o.dead && !o.stopped))) Object.assign(t, { ended: false }).end('turn_failed')
    sleepers.clear()
    await agentChatTurnsIdle()
    turns.length = problems.length = accepted.length = lostStarts.length = 0
    off.clear()
    service.diesAtStart = false
    plan.workspaces = null
    Object.assign(agent, { script: writesAll(), refuse: () => null, commit: 'c'.repeat(40) })
    Object.assign(limits, { orgDailyCostUsd: 100_000, areaMaxCostUsd: 5 })
    await w.t.admin`update recovery_runs set state = 'stopped', pause = null, ended_at = now() where ended_at is null and org_id = ${A}`
    w.clock.now = (Math.floor(w.clock.now / 86_400_000) + 2) * 86_400_000 + 3_600_000
    const later = new Date(w.clock.now + 30 * 86_400_000)
    await w.t.admin`update user_sessions set last_seen_at = ${new Date(w.clock.now)}, idle_expires_at = ${later}, absolute_expires_at = ${later}`
  }
  async function close(): Promise<void> {
    await fresh()
    configureAgentChat(null)
    await w.close()
  }
  return { w, c, A, people, off, flag, sctx, limits, plan, repository, agent, turns, problems, accepted, lostStarts, service, inOrg, withTree, call, ok, approve, run, treeOf, areas, jobs, documents, working, go, settle, kill, fresh, close, toolCall }
}
export type BranchWorld = Awaited<ReturnType<typeof branchWorld>>
