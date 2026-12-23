/**
 * What the tests of restricted sources share (TRC-9): a project with its people, files of a source that only some of them may read, files
 * with a confidentiality label, a spec, and an agent's turn, an automation's run and a connected program that read and write over `/mcp`.
 * On top of knowledge/__tests__/source-readers-world.ts.
 */
import { expect } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { DocumentRestricted, HeldText, HeldTextDecideBody, HeldTextDecision } from '@nexgile/platform-client'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { BASE, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { MemoryRateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { doc, m, newSourceSystem, only, says, them, copied } from '../../../knowledge/__tests__/source-readers-world.ts'
import { A, depsWith, openSyncWorld, P, project, w } from '../../../knowledge/__tests__/sync-world.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { createSpec, DEFAULT_SPECS_LIMITS, putMember } from '../../store.ts'

export const REQUIREMENTS = '# Requirements\n\n## Paying\n\n1. WHEN a customer pays by card, the shop SHALL confirm the order within a minute.\n2. The shop SHALL send an invoice by email.\n'

export let app: WorldApp
export let flags: FlagService
const flagRows = staticFlagSource()
let collab: CollabService
/** Another Editor of the project, who may not read the closed file. */
export let colleague: Person

export async function openRestrictedWorld(slug: string): Promise<void> {
  await openSyncWorld(slug)
  await ensureInternalAgentClient(w.t.db)
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  colleague = P.admin
  const ctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  await w.t.db.withOrg(A, (tx) => putMember(tx, ctx, { userId: P.owner.userId, source: 'person' }, project, colleague.userId, 'editor'), { userId: P.owner.userId })
}

export async function closeRestrictedWorld(): Promise<void> {
  await collab?.close()
  await flags?.stop()
  await w?.close()
}

/** Before each test: an empty document system, no labels, and every switch as it is by default. */
export async function freshRestrictedWorld(): Promise<void> {
  await newSourceSystem()
  await w.t.admin`update knowledge_files set label_id = null where org_id = ${A}`
  await w.t.admin`delete from knowledge_labels where org_id = ${A}`
  await w.t.admin`update spec_project_members set role = 'editor' where project_id = ${project} and user_id = ${P.editor.userId}`
  flagRows.rows.clear()
  await flags.refresh()
  app = w.app({ deps: { flags, knowledgeConnectors: depsWith([m]).connectors, rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0 }) } })
}

export async function setFlag(key: string, on: boolean): Promise<void> {
  flagRows.rows.set(key, { enabled: on })
  await flags.refresh()
}

/** Files of a source that says who may read each: `open` everybody of the project, the others only the people named. */
export async function filesFor(readers: Record<string, 'open' | Array<keyof typeof P>>): Promise<{ sourceId: string; ids: Record<string, string> }> {
  says(Object.fromEntries(Object.entries(readers).map(([id, who]) => [id, only(...(who === 'open' ? (Object.keys(P) as Array<keyof typeof P>) : who).map((p) => them(p)))])))
  for (const id of Object.keys(readers)) m.put(doc(id, { text: `# ${id}\n\nThe ${id} rule of the kingfisher: orders of ${id} are paid within 30 days.` }))
  return copied()
}

let labels = 0
/** A label of the organisation on these files. `position`: the strictest first. */
export async function label(name: string, fileIds: readonly string[], opts: { asks?: boolean; position?: number } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  labels += 1
  await w.t.admin`insert into knowledge_labels (id, org_id, name, origin, rule, position, asks) values (${id}, ${A}, ${name}, 'own', 'allow', ${opts.position ?? labels}, ${opts.asks ?? true})`
  for (const file of fileIds) await w.t.admin`update knowledge_files set label_id = ${id} where id = ${file}`
  return id
}

let specs = 0
/** A spec with requirements. */
export async function aSpec(markdown = REQUIREMENTS): Promise<{ specId: string; slug: string; documentId: string; designId: string }> {
  specs += 1
  const ctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const made = await w.t.db.withOrg(A, (tx) => createSpec(tx, ctx, { userId: P.owner.userId, source: 'person' }, project, { name: `Paying ${specs}`, type: 'feature', markdown: { requirements: markdown, design: '# Design\n\nThe shop asks the bank.\n' } }), { userId: P.owner.userId })
  const of = (kind: string) => made.documents.find((d) => d.kind === kind)!.id
  return { specId: made.spec.id, slug: made.spec.slug, documentId: of('requirements'), designId: of('design') }
}

export interface Turn {
  chatId: string
  messageId: string
  token: string
}

/** The next answer of a chat (a new one unless told), with the token that the runner gets. `automation`: the run of one. */
export async function turnOf(who: Person, opts: { chatId?: string; automation?: { name: string; tools?: Record<string, string> } } = {}): Promise<Turn> {
  w.clock.now += 1_000
  const at = new Date(w.clock.now)
  const chatId = opts.chatId ?? Bun.randomUUIDv7()
  const messageId = Bun.randomUUIDv7()
  let run: { automationId: string; runId: string } | null = null
  if (opts.automation) {
    run = { automationId: Bun.randomUUIDv7(), runId: Bun.randomUUIDv7() }
    await w.t.admin`insert into automations (id, org_id, project_id, name, run_as_user_id, run_as_accepted_at, trigger, action, restrictions, accepted_restrictions) values (${run.automationId}, ${A}, ${project}, ${opts.automation.name}, ${who.userId}, ${at},
      '{"type":"schedule","cron":"0 7 * * *","timezone":"UTC"}', '{"type":"agent_job"}', '{}', '{}')`
    await w.t.admin`insert into automation_runs (id, org_id, automation_id, trigger_summary, effective_permissions, status, started_at) values (${run.runId}, ${A}, ${run.automationId}, '{}', ${JSON.stringify({ agentTools: opts.automation.tools ?? {} })}::text::jsonb, 'running', ${at})`
  }
  if (!opts.chatId) await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id, automation_id, automation_run_id, automation_message_id) values (${chatId}, ${A}, ${project}, ${who.userId}, ${run?.automationId ?? null}, ${run?.runId ?? null}, ${run ? messageId : null})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd, created_at) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5, ${at})`
  const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId: project, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: at, turn: { chatId, messageId } })
  // SSK-2.2: as if the prompt had carried the skills, so that no write waits for reading them
  await w.t.admin`update spec_agent_chat_messages set skill_reads = (select coalesce(jsonb_object_agg(d.id, d.revision), '{}'::jsonb) from spec_documents d where d.project_id = ${project} and d.kind = 'skill' and d.deleted_at is null) where id = ${messageId}`
  return { chatId, messageId, token: issued.accessToken }
}
/** The answer ends, as it does after its last word. */
export const endTurn = (turn: Turn) => w.t.admin`update spec_agent_chat_messages set status = 'done' where id = ${turn.messageId}`

export const program = async (who: Person): Promise<{ token: string }> => ({
  token: (await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp'], now: new Date(w.clock.now), lifetimes: { accessTokenTtlSeconds: 10 * 86_400, refreshIdleDays: 30, refreshAbsoluteDays: 90 } })).accessToken,
})

export interface Answer {
  code: string | null
  text: string
  result: Record<string, unknown>
}
/** One call of a tool, as an agent or a program makes it. */
export async function tool({ token }: { token: string }, name: string, args: Record<string, unknown> = {}, client = 'nexgile-specs-agent'): Promise<Answer> {
  const c = new Client({ name: client, version: '1' })
  await c.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  try {
    const r = await c.callTool({ name, arguments: args })
    const structured = (r.structuredContent ?? {}) as { code?: string; message?: string }
    const text = (r.content as Array<{ text?: string }>).map((p) => p.text ?? '').join('\n')
    return { code: r.isError ? (structured.code ?? 'error') : null, text: r.isError ? (structured.message ?? text) : text, result: structured }
  } finally {
    await c.close()
  }
}
export const reads = async (who: { token: string }, fileId: string): Promise<Answer> => tool(who, 'read_knowledge_file', { fileId })
export const suggests = (who: { token: string }, documentId: string, text = 'The shop SHALL send an invoice within 30 days.', extra: Record<string, unknown> = {}): Promise<Answer> =>
  tool(who, 'suggest_spec_change', { document: documentId, kind: 'replace', quote: { exact: 'The shop SHALL send an invoice by email.' }, text, note: 'As the contract says', ...extra })

export const path = (rest: string) => `/api/v1/orgs/${A}${rest}`
export async function held(who: Person, query = ''): Promise<HeldText[]> {
  const res = await app.call(who, 'GET', path(`/spec-projects/${project}/held-texts${query}`))
  expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
  return res.body.texts as HeldText[]
}
export const decideRaw = (who: Person, body: HeldTextDecideBody) => app.call(who, 'POST', path(`/spec-projects/${project}/held-texts/decide`), body)
export async function decide(who: Person, choice: HeldTextDecideBody['choice'], ids?: string[]): Promise<HeldTextDecision> {
  const res = await decideRaw(who, { ids: ids ?? (await held(who, '?waiting=1')).map((t) => t.id), choice })
  expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
  return res.body as HeldTextDecision
}
export async function markOf(who: Person, documentId: string): Promise<DocumentRestricted> {
  const res = await app.call(who, 'GET', path(`/documents/${documentId}/restricted-sources`))
  expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
  return res.body as DocumentRestricted
}

/** What everybody of the project would read: how much there is of each. */
export async function shown(): Promise<Record<'suggestions' | 'comments' | 'items' | 'itemComments' | 'notes', number>> {
  const [row] = (await w.t.admin`select
    (select count(*)::int from spec_suggestions where org_id = ${A}) as suggestions,
    (select count(*)::int from spec_comments where org_id = ${A}) as comments,
    (select count(*)::int from work_items where org_id = ${A}) as items,
    (select count(*)::int from work_item_comments where org_id = ${A}) as "itemComments",
    (select count(*)::int from knowledge_files where org_id = ${A} and document_id is not null) as notes`) as Array<Record<'suggestions' | 'comments' | 'items' | 'itemComments' | 'notes', number>>
  return { ...row! }
}

/** The audit rows of restricted sources since the last call, the oldest first. */
let auditFrom = ''
export async function audits(): Promise<Array<{ action: string; actor: string; details: Record<string, unknown> }>> {
  const rows = (await w.t.admin`select id::text as id, action, actor_id::text as actor, details from audit_events where org_id = ${A} and action like 'specs.restricted.%' and id::text > ${auditFrom} order by id`) as Array<{ id: string; action: string; actor: string; details: Record<string, unknown> }>
  auditFrom = rows.at(-1)?.id ?? auditFrom
  return rows.map(({ action, actor, details }) => ({ action, actor, details }))
}
