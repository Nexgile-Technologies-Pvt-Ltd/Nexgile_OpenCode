/**
 * What the tests of the one-page summary share (PGE-7): a shop's project with its overview, two specs, phases, a release and an open
 * decision; its people; and the agent of a chat, which writes through `/mcp` and whose card a person presses Create on.
 */
import { expect } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { OrgTx } from '@nexgile/db'
import { OnePageSummary, OnePageSummaryList, type ConfirmOnePageBody } from '@nexgile/platform-client'
import type { SummaryPart } from '@nexgile/spec-model/one-page-summary'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { addFolder } from '../../folders/service.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

export const OVERVIEW = `# Product overview

## What it is

Storefront checkout is the part of the shop in which people pay for what is in their basket. It is for shoppers who buy on the phone.

## Why we build it

Half of the shoppers who fill a basket leave at the sign-in. In November 2026, 12 people wrote to us that their basket was empty.

## What we leave out

Paying in instalments stays out: the bank needs a contract of its own for it.

## When

We go live on 1 March 2027.
`
export const BASKET = `# Requirements: Saved basket

What the shop keeps of a basket.

## Requirement 1: The basket survives sign-in

**User Story:** As a shopper, I want to keep my basket, so that I need not search again.

### Acceptance Criteria

1. WHEN a shopper signs in THE SYSTEM SHALL keep every item of the basket.
2. THE SYSTEM SHALL keep the basket for 30 days.
`
export const PAYMENT = `# Requirements: Card payment

Paying by card.

## Requirement 1: Pay by card

**User Story:** As a shopper, I want to pay by card, so that I get my things at once.

### Acceptance Criteria

1. WHEN a shopper pays by card THE SYSTEM SHALL confirm the order within 5 seconds.
`

export type Who = 'owner' | 'editor' | 'mia' | 'commenter' | 'viewer' | 'part' | 'guest' | 'stranger' | 'outsider'

export let w: OrgsWorld
export let c: TwoOrgContext
export let A = ''
export let ctx: SpecsContext
export const P = {} as Record<Who, Person>
let collab: CollabService
const tokens: string[] = []

export const by = (who: Person = P.owner) => ({ userId: who.userId, source: 'person' as const })
export const inA = <T>(fn: (tx: OrgTx) => Promise<T>, who: Person = P.owner) => w.t.db.withOrg(A, fn, { userId: who.userId })
export async function flag(key: string, on: boolean): Promise<void> {
  await changeFlag(w.t.db, key, () => (on ? { enabled: true, percent: 100 } : { enabled: false }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `PGE-7 test: ${key}` })
  await w.deps.flags.refresh()
}

export async function openSummaryWorld(slug: string): Promise<void> {
  w = await orgsWorld({ config: { rateLimitFactor: 1000 } })
  c = await twoOrgs(w, slug)
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  await w.t.admin`update users set display_name = 'Olivia Owner' where id = ${P.owner.userId}`
  for (const [who, name] of [['editor', 'Eddie Editor'], ['mia', 'Mia Member'], ['commenter', 'Cory Comment'], ['viewer', 'Vic View'], ['part', 'Pat Part'], ['stranger', 'Sam Stranger']] as const) {
    P[who] = await w.signIn(uniqueEmail(who))
    await addMember(w, A, P[who], 'editor')
    await w.t.admin`update users set display_name = ${name} where id = ${P[who].userId}`
  }
  P.guest = await w.signIn(uniqueEmail('gail', 'partner.test'))
  ctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000, maxSpecsPerProject: 1000, maxDocumentsPerProject: 5000 }, now: () => w.clock.now }
  await ensureInternalAgentClient(w.t.db)
  await flag('specs.new_screens', true)
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
}

/** The words that only pages have: in no log line, no audit entry and no row of the activity. */
const WORDS = ['leave at the sign-in', 'keep every item of the basket', 'Paying in instalments', 'Who carries the fee']
export async function closeSummaryWorld(): Promise<void> {
  const kept = w ? ((await w.t.admin`select details::text as t from audit_events where org_id = ${A} union all select data::text from spec_activity where org_id = ${A}`) as Array<{ t: string }>).map((r) => r.t).join('\n') : ''
  const logs = (w?.lines ?? []).join('\n')
  await collab?.close()
  await w?.close()
  expect(WORDS.filter((words) => kept.includes(words) || logs.includes(words))).toEqual([])
  expect(tokens.filter((t) => logs.includes(t))).toEqual([])
}

// ---- the project ----

export interface Shop {
  id: string
  key: string
  overview: string
  basket: { id: string; slug: string; requirements: string; design: string }
  payment: { id: string; slug: string; requirements: string; design: string }
  phase: string
  release: string
  /** `OP-1`, which Olivia decides. */
  point: string
}

let projects = 0
export async function aProject(name = 'Storefront checkout'): Promise<{ id: string; key: string }> {
  const key = `OP${(++projects).toString(36).toUpperCase().padStart(2, '0')}`
  return inA(async (tx) => {
    const { id } = await createProject(tx, ctx, by(), { name, key, visibility: 'private' })
    for (const [who, role] of [['editor', 'editor'], ['mia', 'editor'], ['commenter', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, ctx, by(), id, P[who].userId, role)
    return { id, key }
  })
}

/** A page's text, as somebody typing it would leave it. The co-editing service keeps it with the time of the machine: what follows is later. */
export async function write(documentId: string, markdown: string, who: Person = P.editor): Promise<void> {
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: who.userId, ref: 'summary-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'summary-test'))
  w.clock.now = Math.max(w.clock.now, Date.now()) + 1_000
}

export async function aPage(projectId: string, name: string, title: string, markdown: string, kind: 'product' | 'feature' | 'skill' = 'product'): Promise<string> {
  const { id } = await inA((tx) => createProjectDoc(tx, ctx, by(), projectId, { kind, name, title, markdown } as never))
  return id
}

export async function aSpec(projectId: string, name: string, requirements: string): Promise<Shop['basket']> {
  return inA(async (tx) => {
    const { spec, documents } = await createSpec(tx, ctx, by(), projectId, { name, type: 'feature', markdown: { requirements } })
    const of = (kind: string) => documents.find((d) => d.kind === kind)!.id
    return { id: spec.id, slug: spec.slug, requirements: of('requirements'), design: of('design') }
  })
}

export async function aPhase(projectId: string, name: string, start: string | null, target: string | null): Promise<string> {
  const id = Bun.randomUUIDv7()
  const at = new Date(w.clock.now)
  await w.t.admin`insert into spec_project_phases (id, org_id, project_id, name, position, start_date, target_date, updated_at) select ${id}, ${A}, ${projectId}, ${name}, count(*)::int, ${start}, ${target}, ${at} from spec_project_phases where project_id = ${projectId}`
  return id
}

export const aFolder = (projectId: string, name: string, entries: Array<{ kind: 'spec' | 'document'; id: string }>) =>
  inA(async (tx) => (await addFolder(tx, ctx, by(), projectId, { parentId: null, name, entries } as never)).folderId)

export async function aRelease(projectId: string, name: string, date: string | null): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_releases (id, org_id, project_id, kind, name, release_date, created_by) values (${id}, ${A}, ${projectId}, 'release', ${name}, ${date}, ${P.owner.userId})`
  return id
}

export async function anOpenPoint(projectId: string, number: number, title: string, owner: Person | null, due: string | null = null): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source, owner_user_id, due_on) values (${id}, ${A}, ${projectId}, ${number}, 'contradiction', 'open', ${title}, 'person', ${owner?.userId ?? null}, ${due})`
  return id
}

export async function aShop(name?: string): Promise<Shop> {
  const { id, key } = await aProject(name)
  const overview = await aPage(id, 'product', 'Product overview', OVERVIEW)
  const basket = await aSpec(id, 'Saved basket', BASKET)
  const payment = await aSpec(id, 'Card payment', PAYMENT)
  const phase = await aPhase(id, 'Payments', '2027-01-04', '2027-03-01')
  const release = await aRelease(id, 'Spring', '2027-03-01')
  const point = await anOpenPoint(id, 1, 'Who carries the fee when a payment is taken back?', P.owner, '2027-01-15')
  return { id, key, overview, basket, payment, phase, release, point }
}

// ---- the agent ----

export interface Turn {
  chatId: string
  messageId: string
  token: string
}

/** An answer that is being written in a chat of `who`, with the token of its runner. */
export async function turnOf(who: Person, projectId: string, opts: { scopes?: string[]; bare?: boolean } = {}): Promise<Turn> {
  const [chatId, messageId, at] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(w.clock.now)]
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd, created_at) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5, ${at})`
  const { accessToken } = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes: opts.scopes ?? ['specs:read', 'specs:write'], ttlSeconds: 900, now: at, ...(opts.bare ? {} : { turn: { chatId, messageId } }) })
  // as if the prompt had carried the skills, so that no write waits for reading them
  await w.t.admin`update spec_agent_chat_messages set skill_reads = (select coalesce(jsonb_object_agg(d.id, d.revision), '{}'::jsonb) from spec_documents d where d.project_id = ${projectId} and d.kind = 'skill' and d.deleted_at is null) where id = ${messageId}`
  tokens.push(accessToken)
  return { chatId, messageId, token: accessToken }
}

export interface ToolAnswer {
  code: string | null
  text: string
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  result: any
}

export async function withClient<T>({ token }: Pick<Turn, 'token'>, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  try {
    return await fn(client)
  } finally {
    await client.close()
  }
}

export const tool = (turn: Pick<Turn, 'token'>, args: Record<string, unknown>, name = 'propose_summary'): Promise<ToolAnswer> =>
  withClient(turn, async (client) => {
    const r = await client.callTool({ name, arguments: args })
    const result = (r.structuredContent ?? {}) as { code?: string }
    return { code: r.isError ? (result.code ?? 'error') : null, text: (r.content as Array<{ text?: string }>).map((p) => p.text ?? '').join('\n'), result }
  })

export interface Statement {
  part: SummaryPart
  text: string
  sources: string[]
}

/** What an agent that read the shop well would say, each with its source. */
export const statementsOf = (s: Shop): Statement[] => [
  { part: 'what', text: 'Shoppers on the phone pay for what is in their basket.', sources: [`doc:${s.overview}#what-it-is`] },
  { part: 'why_now', text: 'Half of the shoppers who fill a basket leave at the sign-in.', sources: [`doc:${s.overview}#why-we-build-it`] },
  { part: 'included', text: 'The basket stays for 30 days.', sources: [`doc:${s.basket.requirements}`] },
  { part: 'included', text: 'An order paid by card is confirmed within 5 seconds.', sources: [`doc:${s.payment.requirements}`] },
  { part: 'not_included', text: 'Paying in instalments.', sources: [`doc:${s.overview}#what-we-leave-out`] },
  { part: 'when', text: 'It goes live on 1 March 2027, when the phase Payments ends.', sources: [`doc:${s.overview}#when`, `phase:${s.phase}`] },
  { part: 'decisions', text: 'Who carries the fee when a payment is taken back? Olivia decides it until 15 January 2027.', sources: ['OP-1'] },
  { part: 'risk', text: 'Shoppers keep leaving if the basket is empty when they come back.', sources: [`doc:${s.overview}#why-we-build-it`] },
]
/** The same with other words in one part. */
export const withPart = (all: readonly Statement[], part: SummaryPart, ...now: Array<Omit<Statement, 'part'>>): Statement[] => {
  const at = all.findIndex((x) => x.part === part)
  const rest = all.filter((x) => x.part !== part)
  return [...rest.slice(0, at < 0 ? rest.length : at), ...now.map((n) => ({ part, ...n })), ...rest.slice(at < 0 ? rest.length : at)]
}

/** A person presses the button of the card under the answer. */
export async function press(who: Person, turn: Turn, more: { acceptRestricted?: string } = {}): Promise<Answer> {
  await w.t.admin`update spec_agent_chat_messages set status = 'done' where id = ${turn.messageId}`
  return w.call(who, 'POST', `/api/v1/orgs/${A}/agent-chats/${turn.chatId}/messages/${turn.messageId}/apply`, { proposalId: 'p1', ...more })
}

/** The agent's summary with Create pressed; answers the id of its page. */
export async function aSummary(s: Shop, opts: { who?: Person; about?: { folder?: string; spec?: string }; statements?: Statement[] } = {}): Promise<string> {
  const who = opts.who ?? P.editor
  const turn = await turnOf(who, s.id)
  const made = await tool(turn, { ...opts.about, statements: opts.statements ?? statementsOf(s) })
  expect({ code: made.code, text: made.code ? made.text : '' }).toEqual({ code: null, text: '' })
  const res = await press(who, turn)
  expect({ status: res.status, error: res.body?.error ?? null }).toEqual({ status: 200, error: null })
  return res.body.proposal.applied.created.id as string
}

// ---- what is there ----

export async function textOf(documentId: string): Promise<string> {
  const [row] = (await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>
  return row!.markdown
}
export const suggestionsOn = async (documentId: string, status = 'pending'): Promise<string[]> =>
  ((await w.t.admin`select id from spec_suggestions where document_id = ${documentId} and status = ${status} order by created_at, id`) as Array<{ id: string }>).map((r) => r.id)
export const summariesIn = async (projectId: string): Promise<string[]> =>
  ((await w.t.admin`select y.document_id as id from document_summaries y join spec_documents d on d.id = y.document_id where y.project_id = ${projectId} and d.deleted_at is null order by y.made_at, y.document_id`) as Array<{ id: string }>).map((r) => r.id)
/** How many documents, suggestions and summaries a project has, so that a test sees that nothing was written. */
export async function counts(projectId: string): Promise<{ documents: number; suggestions: number; summaries: number; cards: number }> {
  const [row] = (await w.t.admin`select
    (select count(*)::int from spec_documents where project_id = ${projectId}) as documents,
    (select count(*)::int from spec_suggestions g join spec_documents d on d.id = g.document_id where d.project_id = ${projectId}) as suggestions,
    (select count(*)::int from document_summaries where project_id = ${projectId}) as summaries,
    (select coalesce(sum(jsonb_array_length(m.proposals)), 0)::int from spec_agent_chat_messages m join spec_agent_chats a on a.id = m.chat_id where a.project_id = ${projectId}) as cards`) as Array<{ documents: number; suggestions: number; summaries: number; cards: number }>
  return { ...row! }
}

export const pathOf = (documentId: string, orgId = A) => `/api/v1/orgs/${orgId}/documents/${documentId}/one-page-summary`
export const listPath = (projectId: string, orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${projectId}/one-page-summaries`
export async function look(documentId: string, who: Person = P.editor): Promise<OnePageSummary> {
  const res = await w.call(who, 'GET', pathOf(documentId))
  expect({ status: res.status, error: res.body?.error ?? null }).toEqual({ status: 200, error: null })
  return OnePageSummary.parse(res.body)
}
export async function list(projectId: string, who: Person = P.editor): Promise<OnePageSummaryList> {
  const res = await w.call(who, 'GET', listPath(projectId))
  expect({ status: res.status, error: res.body?.error ?? null }).toEqual({ status: 200, error: null })
  return OnePageSummaryList.parse(res.body)
}
export const say = (documentId: string, body: ConfirmOnePageBody, who: Person = P.editor) => w.call(who, 'PUT', pathOf(documentId), body)
/** Time goes on, so that what follows is later than what was. */
export const later = (ms = 60_000) => {
  w.clock.now += ms
}
