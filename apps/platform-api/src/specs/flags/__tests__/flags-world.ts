/**
 * SOU-2: a project with code on the fake GitHub, knowledge files, copied tickets and an editor's chat, for the tests of the flags. The agent
 * is played by a test: it calls the real `/mcp` with the token of its answer. Pages are written through the co-editing service.
 */
import { expect } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { DecidedFlags, SpecCommentThreadList, type AgentChatApplied, type SpecCommentThread } from '@nexgile/platform-client'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { readAllRules } from '../../../../test/helpers/skills-read.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { insertConnection as insertDocumentConnection } from '../../../knowledge/connections/store.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { insertTracker } from '../../../trackers/store.ts'
import { applyServerChange, readLiveDocument, startCollab, type CollabService } from '../../collab/index.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

const ALPHA = 'octo-org/alpha'
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }
export const CANCEL = ['export function mayCancel(order: Order, now: Date): boolean {', '  const graceMinutes = 1', '  return minutesBetween(order.paidAt, now) <= graceMinutes', '}', ''].join('\n')
export const GRACE = { path: 'src/orders/cancel.ts', line: 2, quote: '  const graceMinutes = 1' }

export interface ToolAnswer {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}
export interface Turn {
  projectId: string
  chatId: string
  messageId: string
  token: string
}
export type Who = 'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'stranger' | 'outsider'
export const said = (a: ToolAnswer) => a.content[0]?.text ?? ''
type Flag = Record<string, unknown>

export class FlagsWorld {
  readonly people = {} as Record<Who, Person>
  private n = 0
  private gitRepository = ''

  private constructor(
    readonly w: OrgsWorld,
    readonly c: TwoOrgContext,
    readonly gh: FakeGitHub,
    /** With `specs.full_depth` on; `w` itself has it off. */
    readonly deep: WorldApp,
    readonly collab: CollabService,
    private readonly sctx: SpecsContext,
  ) {}

  get orgId() {
    return this.c.orgA.id
  }

  static async open(): Promise<FlagsWorld> {
    const fixtures = testFixtures()
    fixtures.repositories = fixtures.repositories.map((r) => (r.fullName === ALPHA ? { ...r, source: 'infra/dev/fixtures/specs-demo' } : r))
    const gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
    const w = await orgsWorld({ config: { github: githubConfigOf(gh) }, closed: ['specs.full_depth'] })
    const c = await twoOrgs(w, 'flg')
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.full_depth', { enabled: true, percent: 100 }]])), logger: w.deps.logger })
    await flags.start()
    const deep = w.app({ deps: { flags } })
    const collab = await startCollab({
      db: w.t.db,
      config: { ...w.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
      logger: w.deps.logger,
      authenticator: w.deps.authenticator,
      audit: w.deps.auditSink,
      now: () => w.clock.now,
      webSockets: new WebSocketRouteRegistry(),
      flags: w.deps.flags,
    })
    const world = new FlagsWorld(w, c, gh, deep, collab, { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now })
    await world.setUp()
    return world
  }

  private async setUp(): Promise<void> {
    const { w, orgId: A } = this
    this.people.owner = this.c.members.A.owner
    this.people.outsider = this.c.members.B.owner
    for (const who of ['admin', 'editor', 'commenter', 'viewer', 'stranger'] as const) {
      this.people[who] = await w.signIn(`flg-${who}-${Date.now().toString(36)}@a.test`)
      await addMember(w, A, this.people[who], 'editor')
    }
    await ensureInternalAgentClient(w.t.db)
    const now = new Date(w.clock.now)
    const installation = Bun.randomUUIDv7()
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${this.people.owner.userId}, ${now}, ${now})`
    this.gitRepository = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${this.gitRepository}, ${A}, ${installation}, 'github', '50001', ${ALPHA}, 'main', true, ${`${this.gh.webUrl}/${ALPHA}`}, ${`${this.gh.webUrl}/${ALPHA}.git`}, ${now})`
    await this.push({ [GRACE.path]: CANCEL })
  }

  private async push(files: Record<string, string>): Promise<void> {
    const jwt = signAppJwt(this.gh.privateKeyPem, { iss: this.gh.appId }, Math.floor(Date.now() / 1000))
    const t = await fetch(`${this.gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
    const token = ((await t.json()) as { token: string }).token
    const api = async (method: string, path: string, body?: unknown) => {
      const res = await fetch(`${this.gh.apiUrl}/repos/${ALPHA}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
      expect(res.status).toBeLessThan(300)
      return (await res.json()) as { sha: string; commit: { sha: string; commit: { tree: { sha: string } } } }
    }
    const now = await api('GET', '/branches/main')
    const tree = await api('POST', '/git/trees', { base_tree: now.commit.commit.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) })
    const commit = await api('POST', '/git/commits', { message: 'a push', tree: tree.sha, parents: [now.commit.sha] })
    await api('PATCH', '/git/refs/heads/main', { sha: commit.sha })
  }

  async close(): Promise<void> {
    await this.collab.close()
    await this.w.close()
    await this.gh.stop()
  }

  // ── what there is ─────────────────────────────────────────────────────────

  readonly org = (orgId = this.orgId) => `/api/v1/orgs/${orgId}`
  readonly inOrg = <T>(fn: Parameters<typeof this.w.t.db.withOrg<T>>[1], who: Who = 'owner') => this.w.t.db.withOrg(this.orgId, fn, { userId: this.people[who].userId })

  async project(): Promise<string> {
    const owner = { userId: this.people.owner.userId, source: 'person' as const }
    return this.inOrg(async (tx) => {
      const project = await createProject(tx, this.sctx, owner, { name: 'Shop', key: `FL${++this.n}`, description: 'SOU-2', visibility: 'private' })
      for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, this.sctx, owner, project.id, this.people[who].userId, who)
      await connectRepository(tx, this.sctx, owner, project.id, { gitRepositoryId: this.gitRepository })
      return project.id
    })
  }

  file(projectId: string, name: string, text: string): Promise<string> {
    return addKnowledgeFile(this.w.t.admin, { orgId: this.orgId, projectId, name, createdBy: this.people.owner.userId, chunks: [{ path: [], text }], versions: [{ version: 1, uploadedAt: new Date(this.w.clock.now) }] })
  }

  /** A copied Jira project whose tickets have these texts. */
  async tickets(projectId: string, key: string, bodies: readonly string[]): Promise<void> {
    const [connectionId, id] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const now = new Date(this.w.clock.now)
    const n = ++this.n
    await this.inOrg(async (tx) => {
      await insertDocumentConnection(tx, (t, column, plain) => this.w.deps.keys.encryptForOrg(t, column, plain), {
        id: connectionId, kind: 'jira_cloud', name: `Jira ${n}`, credential: { token: `a-made-up-token-${n}` }, expiresAt: null, problem: null, checkedAt: now, createdBy: this.people.owner.userId,
        config: { address: 'https://flg.atlassian.test', credential: 'token', places: [] },
      })
      await insertTracker(tx, { id, projectId, connectionId, kind: 'jira_cloud', address: 'https://flg.atlassian.test', project: { externalId: String(30_000 + n), key, name: 'Shop' }, createdBy: this.people.owner.userId, now })
      for (const [i, body] of bodies.entries()) {
        await tx.named('test.flags.ticket')`
          insert into tracker_items (id, org_id, tracker_id, external_id, key, title, body, type_id, status_id, type, status, category, facts, created_on, changed_on, digest, read_at)
          values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${id}, ${i + 1}, ${`${key}-${i + 1}`}, ${`Ticket ${i + 1}`}, ${body}, '1', '10', 'Story', 'Done', 'done', '{}'::jsonb, ${now}, ${now}, decode(md5(${`${key}${i}`}), 'hex'), ${now})`
      }
    })
  }

  // ── the agent ─────────────────────────────────────────────────────────────

  /** A streaming answer of the editor's chat, with the rules of the project read. */
  async turn(projectId: string, over: { chatId?: string; who?: Who } = {}): Promise<Turn> {
    const { w, orgId: A } = this
    const { userId } = this.people[over.who ?? 'editor']
    const chatId = over.chatId ?? Bun.randomUUIDv7()
    const messageId = Bun.randomUUIDv7()
    if (!over.chatId) await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${userId})`
    await w.t.admin`
      insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
    await readAllRules(w.t.db, A, projectId, { chatId, messageId })
    const issued = await issueInternalAgentToken(w.t.db, { userId, orgId: A, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
    return { projectId, chatId, messageId, token: issued.accessToken }
  }

  async tool(turn: Turn, name: string, args: Record<string, unknown>, via: Pick<WorldApp, 'fetch'> = this.deep): Promise<ToolAnswer> {
    const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => via.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${turn.token}` } } }))
    try {
      return (await client.callTool({ name, arguments: args })) as ToolAnswer
    } finally {
      await client.close()
    }
  }

  propose(turn: Turn, title: string, markdown: string, flags: readonly Flag[], via?: Pick<WorldApp, 'fetch'>, more: Record<string, unknown> = {}): Promise<ToolAnswer> {
    return this.tool(turn, 'propose_document', { type: 'feature', title, summary: 'From the code', markdown, ...(flags.length > 0 ? { flags } : {}), ...more }, via)
  }

  /** The answer ends, and its person presses Create. */
  async create(turn: Turn, proposalId = 'p1', via: Pick<WorldApp, 'call'> = this.deep, who: Who = 'editor'): Promise<{ documentId: string; suggestionIds: string[]; applied: AgentChatApplied }> {
    await this.ends(turn)
    const res = await this.apply(turn, proposalId, via, who)
    expect([res.status, res.body?.error ?? null]).toEqual([200, null])
    const { applied } = res.body.proposal
    return { documentId: applied.created.id, suggestionIds: applied.suggestionIds ?? [], applied }
  }
  ends(turn: Turn) {
    return this.w.t.admin`update spec_agent_chat_messages set status = 'done', text = 'Here it is.' where id = ${turn.messageId}`
  }
  apply(turn: Turn, proposalId = 'p1', via: Pick<WorldApp, 'call'> = this.deep, who: Who = 'editor') {
    return via.call(this.people[who], 'POST', `${this.org()}/agent-chats/${turn.chatId}/messages/${turn.messageId}/apply`, { proposalId })
  }

  /** A page that the editor made from a proposal with these flags, with its text accepted. */
  async page(projectId: string, title: string, markdown: string, flags: readonly Flag[], accept = true): Promise<string> {
    // a person makes at most 30 documents an hour
    this.w.clock.now += 3_601_000
    const turn = await this.turn(projectId)
    const proposed = await this.propose(turn, title, markdown, flags)
    expect([proposed.isError ?? false, proposed.isError ? said(proposed) : '']).toEqual([false, ''])
    const { documentId, suggestionIds } = await this.create(turn)
    if (accept) await this.accept(suggestionIds)
    return documentId
  }
  async accept(ids: readonly string[]): Promise<void> {
    for (const id of ids) expect((await this.deep.call(this.people.editor, 'POST', `${this.org()}/suggestions/${id}/accept`, {})).status).toBe(200)
  }

  // ── the page ──────────────────────────────────────────────────────────────

  async threads(documentId: string, who: Who = 'owner', status = 'all'): Promise<SpecCommentThread[]> {
    const items: SpecCommentThread[] = []
    let cursor: string | null = null
    do {
      const res = await this.deep.call(this.people[who], 'GET', `${this.org()}/documents/${documentId}/comment-threads?status=${status}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      expect([res.status, res.body?.error ?? null]).toEqual([200, null])
      const page = SpecCommentThreadList.parse(res.body)
      items.push(...page.items)
      cursor = page.nextCursor
    } while (cursor)
    return items
  }

  async markdown(documentId: string): Promise<string> {
    return (await readLiveDocument(this.orgId, documentId, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind))) ?? ''
  }
  async edit(documentId: string, change: (markdown: string) => string): Promise<void> {
    await applyServerChange(this.orgId, documentId, { kind: 'api', actorUserId: this.people.owner.userId, ref: 'sou-2-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, change(adapter.toMarkdown(doc, kind)), kind, 'sou-2-test'))
  }
  /** The words that a comment stands at now; null when they are gone. */
  async standsAt(documentId: string, thread: SpecCommentThread): Promise<string | null> {
    if (thread.anchor.type !== 'range') return null
    const { anchor } = thread
    return (
      (await readLiveDocument(this.orgId, documentId, ({ doc, adapter, kind }) => {
        const at = adapter.resolveAnchors(doc, kind, [anchor as unknown as Parameters<typeof adapter.resolveAnchors>[2][number]])[0]
        return at && at.from < at.to ? adapter.read(doc, kind).textBetween(at.from, at.to, '\n') : null
      })) ?? null
    )
  }

  /** Somebody from outside, who was given this one page to read. */
  async guestOf(projectId: string, documentId: string): Promise<Person> {
    const guest = await this.w.signIn(`flg-guest-${Date.now().toString(36)}@client.test`)
    const made = await this.deep.call(this.people.owner, 'POST', `${this.org()}/spec-projects/${projectId}/guests`, { email: guest.email, role: 'viewer', documentIds: [documentId] })
    expect([made.status, made.body?.error ?? null]).toEqual([201, null])
    const token = new URL(made.body.acceptUrl).hash.replace('#token=', '')
    expect((await this.deep.call(guest, 'POST', '/api/v1/guest-invitations/accept', { token })).status).toBe(200)
    return guest
  }

  decideAs(who: Who, documentId: string, threadId: string, body: Record<string, unknown>, via: Pick<WorldApp, 'call'> = this.deep) {
    return via.call(this.people[who], 'POST', `${this.org()}/documents/${documentId}/comment-threads/${threadId}/decide`, body)
  }
  /** Takes the answer `n` of a flag; what became of it and of those of `also`. */
  async decide(who: Who, documentId: string, thread: SpecCommentThread, n: number, more: Record<string, unknown> = {}): Promise<DecidedFlags['items']> {
    const res = await this.decideAs(who, documentId, thread.id, { madeAt: thread.flag!.question!.madeAt, n, ...more })
    expect([res.status, res.body?.error ?? null]).toEqual([200, null])
    return DecidedFlags.parse(res.body).items
  }
}

/** A page with these requirements, each with an id. */
export const pageOf = (...rules: string[]) => `## Overview\n\nWhat people do with an order.\n\n## Requirements\n\n${rules.map((r, i) => `- REQ-ORD-${String(i + 1).padStart(3, '0')}: ${r}`).join('\n')}\n`
