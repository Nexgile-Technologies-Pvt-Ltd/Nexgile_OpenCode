/** DBR-2 (#1009): what the integration tests of configuration tables share: two organisations, a private Specs project with people of each role, and documents whose places rest on cells. */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CheckedConfigTable, ConfigTableDetail, ConfigTableImported, ConfigTables, RequirementSource, SourcesToCheck, type ConfigTableRow } from '@nexgile/platform-client'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { MemoryRateLimitStore, type RateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { useShownSourcesSwitch, useSourceChangesSwitch } from '../../source-changes/switch.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { csv, fileOf, LIMITS } from './made-up-tables.ts'

export let w: OrgsWorld
export let c: TwoOrgContext
export let A = ''
export let app: WorldApp
let service: CollabService
let sctx: SpecsContext
/** A private project: the owner, an editor and a viewer are in it, and `stranger`, a member of the organisation, is not. */
export let project = ''
/** Another private one, with the owner only. */
export let other = ''
export const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'stranger' | 'outsider', Person>
export const capture = createCapturingLogger({ level: 'debug' })
let limits: MemoryRateLimitStore
const rateLimitStore: RateLimitStore = { hit: (...a) => limits.hit(...a), peek: (...a) => limits.peek(...a) }

export async function openWorld(name: string): Promise<void> {
  w = await orgsWorld()
  c = await twoOrgs(w, name)
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, stranger: await w.signIn(`stranger-${name}@a.test`), outsider: c.members.B.owner })
  await addMember(w, A, P.stranger, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  ;[project, other] = [await newProject('Shop', 'SHO', ['editor', 'viewer']), await newProject('Closed', 'CLO', [])]
  app = w.app({ config: { port: 0, internalPort: 0 }, deps: { rateLimitStore, logger: capture.logger } })
  service = await startCollab({
    db: w.t.db,
    config: { ...app.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: app.deps.logger,
    authenticator: app.deps.authenticator,
    audit: app.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  await ensureInternalAgentClient(w.t.db)
  await clear()
}

async function newProject(name: string, key: string, roles: ReadonlyArray<'editor' | 'viewer'>): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name, key, description: 'DBR-2', visibility: 'private' })
      for (const role of roles) await putMember(tx, sctx, owner, p.id, P[role].userId, role)
      return p.id
    },
    { userId: owner.userId },
  )
}

export async function closeWorld(): Promise<void> {
  await service?.close()
  await w?.close()
}

export async function clear(): Promise<void> {
  await w.t.admin`delete from requirement_sources`
  await w.t.admin`delete from config_tables`
  await w.t.admin`delete from notifications`
  limits = new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now })
  useSourceChangesSwitch(() => true)
  useShownSourcesSwitch(() => ({ sources: true, code: true, frames: true, configRows: true, measurements: true, shared: true }))
}

// ── the API ──────────────────────────────────────────────────────────────────

/** Whether a log or an entry has this text. Of a number, as such: its five digits stand by chance in a random id or a fraction. */
export const says = (text: string, value: string): boolean => (/^\d+$/.test(value) ? new RegExp(`(?<![\\da-f.])${value}(?![\\da-f])`).test(text) : text.includes(value))

export const orgPath = (rest: string, orgId = A) => `/api/v1/orgs/${orgId}${rest}`
export const ofProject = (rest = '', id = project, orgId = A) => orgPath(`/spec-projects/${id}/config-tables${rest}`, orgId)
export const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer> => app.call(who, method, path, body, headers)
export const good = (a: Answer, status = 200): Answer => {
  if (a.status !== status) throw new Error(`answered ${a.status} in place of ${status}: ${a.text}${a.status === 500 ? `\n${JSON.stringify(app.logs().filter((l) => l.level === 'error').at(-1))}` : ''}`)
  return a
}
export const errorOf = (a: Answer): [number, string, unknown] => [a.status, a.body?.error?.code, a.body?.error?.details?.reason ?? a.body?.error?.details?.problem ?? a.body?.error?.details?.flag ?? a.body?.error?.details?.limit]
export const detailsOf = (a: Answer): Record<string, unknown> => a.body?.error?.details

export type Rows = ReadonlyArray<readonly unknown[]>
let n = 0
/** The day of the test's clock, moved by whole days. */
export const day = (days = 0) => new Date(w.clock.now + days * 24 * 3_600_000).toISOString().slice(0, 10)

export async function check(rows: Rows | Uint8Array, over: Record<string, unknown> = {}, who: Person = P.editor): Promise<CheckedConfigTable> {
  return CheckedConfigTable.parse(good(await call(who, 'POST', ofProject('/check'), { file: fileOf(rows instanceof Uint8Array ? rows : csv(rows)), ...over })).body)
}
export const createBody = (rows: Rows = LIMITS, over: Record<string, unknown> = {}) => ({ file: fileOf(csv(rows)), name: `T_LIMITS_${++n}`, system: 'ERP', key: ['CUSTOMER_TYPE', 'COUNTRY'], takenOn: day(-1), ...over })
export async function create(rows: Rows = LIMITS, over: Record<string, unknown> = {}, of = project): Promise<ConfigTableImported> {
  return ConfigTableImported.parse(good(await call(P.owner, 'POST', ofProject('', of), createBody(rows, over)), 201).body)
}
export const again = (who: Person, id: string, rows: Rows, over: Record<string, unknown> = {}) => call(who, 'POST', ofProject(`/${id}/imports`), { file: fileOf(csv(rows)), takenOn: day(), version: 1, ...over })
export async function imported(id: string, rows: Rows, version: number, over: Record<string, unknown> = {}): Promise<ConfigTableImported> {
  return ConfigTableImported.parse(good(await again(P.owner, id, rows, { version, ...over }), 201).body)
}
export const list = async (who: Person = P.viewer) => ConfigTables.parse(good(await call(who, 'GET', ofProject())).body)
export const detail = async (id: string, query = '', who: Person = P.viewer) => ConfigTableDetail.parse(good(await call(who, 'GET', ofProject(`/${id}${query}`))).body)
export const cellsOf = (rows: readonly ConfigTableRow[]) => rows.map((r) => r.cells.join(' '))

export interface Doc {
  id: string
  specId: string
}
export async function newDoc(criteria = 5, of = project, design?: string): Promise<Doc> {
  const lines = Array.from({ length: criteria }, (_, i) => `${i + 1}. WHEN case ${i + 1} is open THE SYSTEM SHALL close it within 14 days.`).join('\n')
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const spec = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, of, {
        name: `Limits ${++n}`, type: 'feature', description: '',
        markdown: { requirements: `# Requirements: Limits\n\n## Requirements\n\n### Requirement 1: Order\n\n**User Story:** As a buyer, I want to order.\n\n#### Acceptance Criteria\n\n${lines}\n`, ...(design === undefined ? {} : { design }) },
      })
      return { id: spec.documents.find((d) => d.kind === 'requirements')!.id, specId: spec.spec.id }
    },
    { userId: P.owner.userId },
  )
}

export const sourcesPath = (doc: Doc) => orgPath(`/documents/${doc.id}/sources`)
export const name = (who: Person, doc: Doc, tableId: string, key: string[], column: string, anchor = '1.1', over: Record<string, unknown> = {}) => call(who, 'POST', sourcesPath(doc), { anchor, target: { kind: 'config_row', tableId, key, column }, ...over })
/** A place that rests on a cell; answers the source. */
export async function rest(doc: Doc, tableId: string, key: string[], column = 'MAX_AMOUNT', anchor = '1.1'): Promise<RequirementSource> {
  return RequirementSource.parse(good(await name(P.owner, doc, tableId, key, column, anchor), 201).body)
}
export async function sources(doc: Doc, who: Person = P.owner): Promise<RequirementSource[]> {
  return (good(await call(who, 'GET', sourcesPath(doc))).body.items as unknown[]).map((s) => RequirementSource.parse(s))
}
export const states = async (doc: Doc) => Object.fromEntries((await sources(doc)).map((s) => [s.anchor, s.configRow!.state]))
export async function toCheck(who: Person = P.owner, of = project): Promise<SourcesToCheck> {
  return SourcesToCheck.parse(good(await call(who, 'GET', orgPath(`/spec-projects/${of}/sources-to-check`))).body)
}
export const stillRight = (who: Person, doc: Doc, source: RequirementSource, over: Record<string, unknown> = {}) => call(who, 'POST', `${sourcesPath(doc)}/${source.id}/confirm`, { changedAt: source.configRow!.changedAt, ...over })

export const audits = async (action: string) => ((await w.t.admin`select details from audit_events where org_id = ${A} and action = ${action} order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>).map((r) => r.details)
/** Runs `work` while the organisation has this rule for personal data. */
export async function underPolicy(policy: Record<string, string>, work: () => Promise<void>): Promise<void> {
  await w.t.admin`update organizations set settings = jsonb_set(coalesce(settings, '{}'), '{specs}', ${JSON.stringify({ personalData: policy })}::text::jsonb) where id = ${A}`
  try {
    await work()
  } finally {
    await w.t.admin`update organizations set settings = settings - 'specs' where id = ${A}`
  }
}
/** The API with the kill switch off, for as long as `work` runs. */
export async function switchedOff(flag: string, work: () => Promise<void>): Promise<void> {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([[flag, { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  const on = app
  app = w.app({ config: { port: 0, internalPort: 0 }, deps: { rateLimitStore, logger: capture.logger, flags } })
  useShownSourcesSwitch(() => ({ sources: true, code: true, frames: true, configRows: false, measurements: true, shared: true }))
  try {
    await work()
  } finally {
    app = on
    useShownSourcesSwitch(() => ({ sources: true, code: true, frames: true, configRows: true, measurements: true, shared: true }))
    await flags.stop?.()
  }
}

// ── the agent's tools ────────────────────────────────────────────────────────

export interface ToolResult {
  isError?: boolean
  structuredContent?: Record<string, any>
  content: Array<{ type: string; text?: string }>
}
export const textOf = (r: ToolResult) => r.content.map((c) => c.text ?? '').join('\n')
export const refusal = (r: ToolResult) => (r.isError ? r.structuredContent!.code : null)

/** The tools of an answer of the agent for `who`. */
export async function turnOf(who: Person, o: { projectId?: string; orgId?: string; via?: WorldApp; /** The next answer of this chat. */ chatId?: string } = {}) {
  const [orgId, projectId, chatId, messageId] = [o.orgId ?? A, o.projectId ?? project, o.chatId ?? Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  // a chat writes one answer at a time
  if (o.chatId) await w.t.admin`update spec_agent_chat_messages set status = 'done' where chat_id = ${chatId} and status = 'streaming'`
  else await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${orgId}, ${projectId}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${orgId}, ${chatId}, 'agent', 'streaming', 0.5)`
  const { accessToken } = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  const as = async <T>(fn: (c: Client) => Promise<T>): Promise<T> => {
    const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => (o.via ?? app).fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
    try {
      return await fn(client)
    } finally {
      await client.close()
    }
  }
  return {
    chatId,
    messageId,
    call: (name: string, args: Record<string, unknown> = {}) => as(async (c) => (await c.callTool({ name, arguments: args })) as ToolResult),
    tools: () => as(async (c) => (await c.listTools()).tools.map((t) => t.name)),
  }
}
export type Turn = Awaited<ReturnType<typeof turnOf>>
