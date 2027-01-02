/**
 * BIG-3 on PostgreSQL, through the routes and the job: many pages with one press, and the whole project as it was after **Undo**.
 *
 * - Every table of the database is compared before the press and after the undo: what differs stands in `DIFFERS`, with why.
 * - What somebody did with a page since keeps it, one after the other for each kind of work; both lists of places.ts are held against the database.
 * - Two presses at the same moment, a flag that came a moment ago, rights for some of the pages only, a server that dies at every query.
 *
 * Run by `bun run test:platform page-takes` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Db, OrgTx } from '@nexgile/db'
import { PageTake, type DocumentVersionSummary } from '@nexgile/platform-client'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { whileDbAway } from '../../../../test/helpers/db-away.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { agentChatEnvOf, configureAgentChat } from '../../agent-chat/env.ts'
import { purgeAgentChats } from '../../agent-chat/privacy.ts'
import { addTurnProposal, type NewDocumentProposal } from '../../agent-chat/proposals.ts'
import { finishTurn, type AgentChatEnv } from '../../agent-chat/service.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { startDocumentFacts } from '../../document-facts.ts'
import { startDesignDocs } from '../../design-docs/index.ts'
import { startFeatureRules } from '../../feature-rules.ts'
import { moveFeature } from '../../feature-tree.ts'
import { purgeSpecs } from '../../jobs.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { startRuleNumbers } from '../../rule-numbers.ts'
import { startSearchIndex } from '../../search/index.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { pageTakesEnv, type PageTakesEnv } from '../env.ts'
import { DOCUMENT_PLACES, SPEC_PLACES } from '../places.ts'
import { goOnTaking } from '../take.ts'
import { goOnTakingBack } from '../undo.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let collab: CollabService
let chatEnv: AgentChatEnv
let env: PageTakesEnv
let ctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'other' | 'outsider', Person>
/** What the environment writes through: a test puts a database in between that fails. */
let through: ((db: Db) => Db) | null = null
const stops: Array<() => void> = []
/** With the switches that this file changes. */
const anApp = (): WorldApp => w.app({ deps: { flags: w.deps.flags } })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'ptk')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.other = await w.signIn(uniqueEmail('ptk-other'))
  await addMember(w, A, P.other, 'editor')
  ctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  api = anApp()
  await shareAiConnection(api, P.owner, A)
  collab = await startCollab({
    db: w.t.db,
    config: { ...api.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: w.deps.logger,
    authenticator: api.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  const { db, logger } = w.deps
  stops.push(startRuleNumbers({ db, logger, now: () => w.clock.now, enabled: () => true }), startSearchIndex({ db, logger, now: () => w.clock.now }), startDesignDocs({ db, logger, now: () => w.clock.now }), startFeatureRules({ db, logger, now: () => w.clock.now, enabled: () => true }), startDocumentFacts({ db, logger }))
  const base = agentChatEnvOf(api.deps)
  chatEnv = {
    ...base,
    get db() {
      return through ? through(w.t.db) : w.t.db
    },
    suggestions: {
      ...base.suggestions,
      get db() {
        return through ? through(w.t.db) : w.t.db
      },
    },
    config: { ...base.config, chatTurnsPerPersonPerDay: 100_000, orgDailyCostUsd: 100_000 },
    now: () => w.clock.now,
    startTurn: () => undefined,
    stopTurn: async () => undefined,
  }
  configureAgentChat(chatEnv)
  await changeFlag(w.t.db, 'specs.full_depth', () => ({ enabled: true, percent: 100 }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'BIG-3 test' })
  await w.deps.flags.refresh()
  env = pageTakesEnv(api.deps)
}, 120_000)

afterAll(async () => {
  configureAgentChat(null)
  for (const stop of stops) stop()
  await collab?.close()
  await w?.close()
}, 60_000)

// each test gets a fresh app, so the route rules count only its own requests
beforeEach(() => {
  api = anApp()
  through = null
})

// ── helpers ─────────────────────────────────────────────────────────────────

const by = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inA = <T>(fn: (tx: OrgTx) => Promise<T>, who: Person = P.owner) => w.t.db.withOrg(A, fn, { userId: who.userId, name: 'test.page_takes' })
let keys = 0

async function aProject(): Promise<string> {
  const key = `T${String.fromCharCode(65 + Math.floor(keys / 26))}${String.fromCharCode(65 + (keys++ % 26))}`
  const project = await inA((tx) => createProject(tx, ctx, by(P.owner), { name: `Shop ${key}`, key, description: 'BIG-3', visibility: 'private' }))
  await inA(async (tx) => {
    for (const [who, role] of [[P.editor, 'editor'], [P.other, 'editor'], [P.viewer, 'viewer']] as const) await putMember(tx, ctx, by(P.owner), project.id, who.userId, role)
  })
  return project.id
}

const card = (over: Partial<NewDocumentProposal>): NewDocumentProposal => ({ kind: 'document', summary: 'A new page', documentType: 'feature', title: 'Basket', name: 'basket', specType: null, flow: null, scope: null, markdown: '## Overview\n\nWhat it is.\n', ...over })
/** A feature with a requirement. */
const page = (name: string, over: Partial<NewDocumentProposal> = {}): NewDocumentProposal =>
  card({ name, title: `Page ${name}`, markdown: `## Overview\n\nAbout ${name}.\n\n## Requirements\n\n### REQ-PG-001: Keep ${name}\n\n#### Acceptance Criteria\n\n1. WHEN somebody saves ${name} THE SYSTEM SHALL keep it for 30 days.\n2. IF ${name} is full THEN THE SYSTEM SHALL say so.\n`, ...over })

interface Answer {
  chatId: string
  messageId: string
}

/** A chat of `who` whose answer proposed these pages. */
async function proposed(projectId: string, pages: readonly NewDocumentProposal[], who: Person = P.editor): Promise<Answer> {
  const chat = await api.call(who, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`, {})
  if (chat.status !== 201) throw new Error(`create answered ${chat.status} ${chat.text}`)
  const chatId = chat.body.chat.id as string
  const sent = await api.call(who, 'POST', `/api/v1/orgs/${A}/agent-chats/${chatId}/messages`, { text: 'Write the pages' })
  if (sent.status !== 202) throw new Error(`send answered ${sent.status} ${sent.text}`)
  const messageId = sent.body.messageId as string
  for (const one of pages) await inA((tx) => addTurnProposal(tx, messageId, one), who)
  if (!(await finishTurn(chatEnv, { orgId: A, messageId, status: 'done', text: 'Here are the pages.', usage: { costUsd: 0 } }))) throw new Error('the turn did not finish')
  return { chatId, messageId }
}

/** More pages than one answer holds: 20 in each answer of a chat. */
async function manyProposed(projectId: string, pages: readonly NewDocumentProposal[]): Promise<{ chatId: string; pages: Array<{ messageId: string; proposalId: string }> }> {
  const chat = await api.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`, {})
  const chatId = chat.body.chat.id as string
  const asked: Array<{ messageId: string; proposalId: string }> = []
  for (let from = 0; from < pages.length; from += 20) {
    const messageId = Bun.randomUUIDv7()
    const own = pages.slice(from, from + 20).map((p, i) => ({ ...p, id: `p${i + 1}`, applied: null }))
    await w.t.admin`
      insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, proposals, max_cost_usd, cost_usd, finished_at)
      values (${messageId}, ${A}, ${chatId}, 'agent', 'Here.', 'done', ${JSON.stringify(own)}::text::jsonb, 1, 0.1, now())`
    asked.push(...own.map((p) => ({ messageId, proposalId: p.id })))
  }
  return { chatId, pages: asked }
}

const at = (projectId: string, rest = '') => `/api/v1/orgs/${A}/spec-projects/${projectId}/page-takes${rest}`
const pagesOf = (answer: Answer, count: number) => Array.from({ length: count }, (_, i) => ({ messageId: answer.messageId, proposalId: `p${i + 1}` }))
const ok = async (call: ReturnType<WorldApp['call']>): Promise<PageTake> => {
  const res = await call
  if (res.status !== 200) throw new Error(`answered ${res.status} ${res.text} ${api.lines.filter((l) => l.includes('err')).at(-1) ?? ''}`)
  return PageTake.parse(res.body)
}
const code = async (call: ReturnType<WorldApp['call']>) => {
  const res = await call
  return [res.status, res.body.error?.code ?? null, res.body.error?.details?.reason ?? null]
}
const press = (projectId: string, answer: Answer, count: number, who: Person = P.editor, more: { withFlags?: boolean } = {}) =>
  api.call(who, 'POST', at(projectId), { of: { chatId: answer.chatId }, pages: pagesOf(answer, count), ...more })
const get = (projectId: string, id: string, who: Person = P.editor) => ok(api.call(who, 'GET', at(projectId, `/${id}`)))

/** What the job does, until nothing is left. */
async function work(id: string): Promise<void> {
  while ((await goOnTaking(env, { orgId: A, takeId: id })) === 'more');
  while ((await goOnTakingBack(env, { orgId: A, takeId: id })) === 'more');
}
async function taken(projectId: string, answer: Answer, count: number, who: Person = P.editor): Promise<PageTake> {
  const { id } = await ok(press(projectId, answer, count, who))
  await work(id)
  return get(projectId, id, who)
}
async function undone(projectId: string, id: string): Promise<PageTake> {
  await ok(api.call(P.editor, 'POST', at(projectId, `/${id}/undo`)))
  await work(id)
  return get(projectId, id)
}
/** Until the platform has given the requirements of these pages their numbers. */
async function numbered(ids: readonly string[]): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const rows = (await w.t.admin.unsafe(`select markdown from spec_documents where id in (${ids.map((id) => `'${id}'`).join(',')})`)) as Array<{ markdown: string }>
    if (rows.every((r) => /^### REQ-[A-Z0-9]+-\d+: /m.test(r.markdown) && r.markdown.includes('\n2. IF'))) return
    await Bun.sleep(50)
  }
  throw new Error('the requirements got no numbers')
}
const states = (take: PageTake) => take.pages.map((p) => [p.title.replace('Page ', ''), p.state, ...(p.problem ? [p.problem.code] : []), ...p.stays])

// ── the whole database ──────────────────────────────────────────────────────

/** What may differ after an undo, and why. */
const DIFFERS: Record<string, string> = {
  activity_events: 'what happened, happened',
  audit_events: 'the same',
  audit_names: 'what was made and is gone keeps its name in the audit log',
  spec_activity: 'the same',
  jobs: 'work that was asked for, which finds nothing to do',
  feature_rule_prefixes: 'the number of a requirement is never given a second time (RUL-1)',
  page_takes: 'the press itself',
  page_take_pages: 'its pages',
}

async function everything(): Promise<Map<string, string[]>> {
  const tables = (await w.t.admin`select c.table_name as name from information_schema.columns c join information_schema.tables t using (table_schema, table_name) where c.table_schema = 'public' and c.column_name = 'org_id' and t.table_type = 'BASE TABLE' order by 1`) as Array<{ name: string }>
  const out = new Map<string, string[]>()
  for (const { name } of tables) {
    if (name in DIFFERS) continue
    const rows = (await w.t.admin.unsafe(`select to_jsonb(t)::text as row from "${name}" t where org_id = '${A}' order by 1`)) as Array<{ row: string }>
    out.set(name, rows.map((r) => r.row))
  }
  return out
}

function differences(before: Map<string, string[]>, after: Map<string, string[]>): string[] {
  return [...after].flatMap(([table, rows]) => {
    const was = new Set(before.get(table))
    const is = new Set(rows)
    return [...rows.filter((r) => !was.has(r)).map((r) => `+ ${table} ${r.slice(0, 700)}`), ...(before.get(table) ?? []).filter((r) => !is.has(r)).map((r) => `- ${table} ${r.slice(0, 700)}`)]
  })
}

describe('one press', () => {
  test('makes every page with its text, parents first, and Undo leaves the project as it was', async () => {
    const projectId = await aProject()
    await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: 'Handbook.md', createdBy: P.owner.userId, chunks: [{ path: ['Orders'], text: 'An order can be cancelled until it is shipped.' }] })
    // something was there before, and leads to a page that comes now
    await inA((tx) => createProjectDoc(tx, ctx, by(P.owner), projectId, { kind: 'feature', title: 'Orders', name: 'orders', markdown: '# Orders\n\nSee [the basket](../features/basket.md).\n' } as never))
    const answer = await proposed(projectId, [
      page('drawer', { parent: 'basket' }),
      page('basket'),
      card({ documentType: 'system_design', title: 'Basket design', name: 'basket-design', scope: 'module', markdown: '## Overview\n\nHow [the basket](../features/basket.md) works.\n' }),
      card({ documentType: 'spec', title: 'Change the basket', name: null, specType: 'feature', flow: 'requirements-first', markdown: '## Requirements\n\n### Requirement 1: Empty it\n\n#### Acceptance Criteria\n\n1. WHEN somebody empties it THE SYSTEM SHALL ask first.\n' }),
      card({ documentType: 'product', title: 'Page loose', name: 'loose', folder: ['New', 'From the agent'], markdown: '## Overview\n\nHow the shop is built.\n' }),
    ])
    const before = await everything()
    const take = await taken(projectId, answer, 5)
    expect(take.state).toBe('done')
    expect(states(take)).toEqual([['basket', 'taken'], ['drawer', 'taken'], ['Basket design', 'taken'], ['Change the basket', 'taken'], ['loose', 'taken']])
    expect(take.counts).toEqual({ waiting: 0, taken: 5, flagged: 0, failed: 0, back: 0, stays: 0 })
    const back = await undone(projectId, take.id)
    expect(states(back)).toEqual([['basket', 'back'], ['drawer', 'back'], ['Basket design', 'back'], ['Change the basket', 'back'], ['loose', 'back']])
    expect(differences(before, await everything())).toEqual([])
    // and once more
    const again = await taken(projectId, answer, 5)
    expect([again.id === take.id, again.counts.taken]).toEqual([false, 5])
  })

  test('60 pages in 14 branches are there within 20 seconds, and the project answers meanwhile', async () => {
    const projectId = await aProject()
    const pages = Array.from({ length: 60 }, (_, i) => (i < 14 ? page(`branch-${i}`) : page(`leaf-${i}`, { parent: `branch-${i % 14}` })))
    const { chatId, pages: asked } = await manyProposed(projectId, pages.toReversed())
    const from = performance.now()
    const { id } = await ok(api.call(P.editor, 'POST', at(projectId), { of: { chatId }, pages: asked }))
    let isOver = false
    const working = work(id).then(() => (isOver = true))
    const waits: number[] = []
    let last = 0
    while (!isOver) {
      const asked = performance.now()
      const now = await get(projectId, id)
      waits.push(performance.now() - asked)
      expect(now.counts.taken).toBeGreaterThanOrEqual(last)
      last = now.counts.taken
      // as a page asks: more often, the questions and not the work are what is measured
      await Bun.sleep(500)
      api = anApp()
    }
    await working
    const took = performance.now() - from
    const take = await get(projectId, id)
    console.log(`60 pages: ${Math.round(took)} ms; ${waits.length} questions meanwhile, the slowest ${Math.round(Math.max(...waits))} ms`)
    expect(take.counts.taken).toBe(60)
    expect(take.holds).toEqual({ criteria: 120, designs: 0, files: 0 })
    expect(took).toBeLessThan(20_000)
    expect(Math.max(...waits)).toBeLessThan(2_000)
    const under = (await w.t.admin`select d.title, u.title as parent from spec_documents d left join spec_documents u on u.id = d.parent_id where d.project_id = ${projectId} and d.kind = 'feature' and d.deleted_at is null`) as Array<{ title: string; parent: string | null }>
    expect(under).toHaveLength(60)
    for (const { title, parent } of under) if (title.includes('leaf')) expect(parent).toBe(`Page branch-${Number(title.split('-')[1]) % 14}`)
    const back = await undone(projectId, id)
    expect(back.counts).toEqual({ waiting: 0, taken: 0, flagged: 0, failed: 0, back: 60, stays: 0 })
  })

  test('pressed twice at the same moment, and with other pages in a second tab: every page once', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, ['a', 'b', 'c', 'd', 'e'].map((n) => page(n)))
    const first = await Promise.all([press(projectId, answer, 3), press(projectId, answer, 3), press(projectId, answer, 5)])
    expect(first.map((r) => r.status)).toEqual([200, 200, 200])
    const ids = [...new Set(first.map((r) => r.body.id as string))]
    await Promise.all(ids.flatMap((id) => [work(id), work(id)]))
    const takes = await Promise.all(ids.map((id) => get(projectId, id)))
    expect(takes.reduce((n, t) => n + t.counts.taken, 0)).toBe(5)
    expect(takes.every((t) => t.state === 'done' && t.counts.failed === 0)).toBe(true)
    const [{ n }] = (await w.t.admin`select count(*)::int as n from spec_documents where project_id = ${projectId} and kind = 'feature'`) as [{ n: number }]
    expect(n).toBe(5)
    // the same question once more is the same press
    const { id } = await ok(press(projectId, answer, 1))
    expect(ids).toContain(id)
  })

  test('another press of the same person takes the page in this very moment: the answer is that press, and not an error', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, [page('a')])
    const first = Bun.randomUUIDv7()
    let second: ReturnType<WorldApp['call']> | undefined
    await w.t.admin.begin(async (sql) => {
      await sql`insert into page_takes (id, org_id, project_id, taken_by, chat_id, is_sent, state, created_at, worked_at) values (${first}, ${A}, ${projectId}, ${P.editor.userId}, ${answer.chatId}, false, 'working', ${new Date(w.clock.now)}, ${new Date(w.clock.now)})`
      await sql`insert into page_take_pages (id, org_id, project_id, take_id, position, message_id, proposal_id, document_type, is_change, title) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${first}, 0, ${answer.messageId}, 'p1', 'feature', false, 'Page a')`
      second = press(projectId, answer, 1)
      // it waits for the row of the first one
      for (let i = 0; i < 100 && ((await w.t.admin`select 1 from pg_locks where not granted`) as unknown[]).length === 0; i++) await Bun.sleep(20)
    })
    expect((await ok(second!)).id).toBe(first)
    await work(first)
    expect((await get(projectId, first)).counts.taken).toBe(1)
    expect(((await w.t.admin`select 1 from page_takes where project_id = ${projectId}`) as unknown[]).length).toBe(1)
  })

  test('a second agent looks at a page in this moment: it waits, and Try again takes it once that is over', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, [page('a'), page('b')])
    const check = Bun.randomUUIDv7()
    await w.t.admin`insert into depth_checks (id, org_id, project_id, message_id, began, requested_by, state, pages, max_cost_usd)
      values (${check}, ${A}, ${projectId}, ${answer.messageId}, 'answer', ${P.editor.userId}, 'working', '[{"key":"p1","documentId":null,"title":"Page a","look":null}]', 1)`
    const take = await taken(projectId, answer, 2)
    expect(states(take)).toEqual([['a', 'failed', 'conflict'], ['b', 'taken']])
    expect(take.pages[0]!.problem!.details.reason).toBe('looked_at')
    await w.t.admin`update depth_checks set state = 'done', ended_at = now() where id = ${check}`
    await ok(api.call(P.editor, 'POST', at(projectId, `/${take.id}/again`)))
    await work(take.id)
    expect(states(await get(projectId, take.id))).toEqual([['a', 'taken'], ['b', 'taken']])
  })

  test('the history of a page says who took it over, and together with which others that are still there', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => page(n)))
    const five = await taken(projectId, answer, 5)
    const alone = await ok(api.call(P.editor, 'POST', at(projectId), { of: { chatId: answer.chatId }, pages: [{ messageId: answer.messageId, proposalId: 'p6' }] }))
    await work(alone.id)
    const documentOf = async (name: string) => ((await w.t.admin`select id from spec_documents where project_id = ${projectId} and title = ${`Page ${name}`}`) as Array<{ id: string }>)[0]!.id
    const history = async (name: string, who: Person = P.editor) => {
      const res = await api.call(who, 'GET', `/api/v1/orgs/${A}/documents/${await documentOf(name)}/versions`)
      return (res.body.items as DocumentVersionSummary[]).map((v) => [v.createdByName, v.takenWith ?? null])
    }
    const name = (await history('a'))[0]![0]
    expect(name).toEqual(expect.any(String))
    expect(await history('b')).toEqual([[name, { others: 4, names: ['Page a', 'Page c', 'Page d'] }]])
    // whoever may read the page reads its history
    expect(await history('b', P.owner)).toEqual(await history('b'))
    expect(await history('f')).toEqual([[name, null]])
    // one has another name since, and one is gone
    await w.t.admin`update spec_documents set title = 'Page one' where id = ${await documentOf('a')}`
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${await documentOf('c')}`
    expect(await history('b')).toEqual([[name, { others: 3, names: ['Page one', 'Page d', 'Page e'] }]])
    await undone(projectId, five.id)
    const [{ n }] = (await w.t.admin`select count(*)::int as n from page_take_pages where take_id = ${five.id} and document_id is not null and state <> 'stays'`) as [{ n: number }]
    expect(n).toBe(0)
  })

  test('a chat that is deleted for good takes along what a press says of pages that were not made; those of the pages go with the page', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, ['kept', 'gone'].map((n) => page(n)))
    const take = await taken(projectId, answer, 2)
    await w.t.admin`update page_take_pages set state = 'failed', document_id = null, problem = '{"code":"unavailable"}' where take_id = ${take.id} and position = 1`
    const left = async () => ((await w.t.admin`select title from page_take_pages where take_id = ${take.id} order by position`) as Array<{ title: string }>).map((r) => r.title)
    await w.t.admin`update spec_agent_chats set deleted_at = now() - interval '2 days' where id = ${answer.chatId}`
    await purgeAgentChats(w.deps.db, Date.now(), 180)
    expect(await left()).toEqual(['Page kept'])
    await w.t.admin`update spec_documents set deleted_at = now() - interval '31 days' where project_id = ${projectId}`
    await purgeSpecs(w.deps.db, Date.now())
    expect(await left()).toEqual([])
  })

  test('a flag that came between the list and its turn keeps a page out, and says which; the others go in', async () => {
    const projectId = await aProject()
    const file = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: 'Rules.md', createdBy: P.owner.userId, chunks: [{ path: ['Orders'], text: 'An order can be cancelled until it is shipped.' }] })
    const rests = [{ anchor: 'REQ-PG-001.1', anchorText: 'WHEN somebody saves b THE SYSTEM SHALL keep it for 30 days.', fileId: file, section: 'Orders', quote: 'An order can be cancelled until it is shipped.' }]
    const answer = await proposed(projectId, [page('a'), page('b', { sources: rests, sourceCount: 1 }), page('c')])
    const { id } = await ok(press(projectId, answer, 3))
    await w.t.admin`update knowledge_files set status = 'deleted' where id = ${file}`
    await work(id)
    const take = await get(projectId, id)
    expect(states(take)).toEqual([['a', 'taken'], ['b', 'flagged'], ['c', 'taken']])
    expect(take.pages[1]!.flag).toMatchObject({ kind: 'missing', text: 'Orders' })
    // another press asks again, and has the page when the reason is gone
    await w.t.admin`update knowledge_files set status = 'ready' where id = ${file}`
    const more = await taken(projectId, answer, 3)
    expect([more.id === id, states(more)]).toEqual([false, [['b', 'taken']]])
  })

  test('with their flags, as "Accept with the flag" does it with one: nothing keeps a page out, each flag stands open in its page, and Undo has them wait with it again', async () => {
    const projectId = await aProject()
    const file = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: 'Rules.md', createdBy: P.owner.userId, chunks: [{ path: ['Orders'], text: 'An order can be cancelled until it is shipped.' }] })
    const rests = [{ anchor: 'REQ-PG-001.1', anchorText: 'WHEN somebody saves b THE SYSTEM SHALL keep it for 30 days.', fileId: file, section: 'Orders', quote: 'An order can be cancelled until it is shipped.' }]
    const flags = (name: string) => [{
      anchor: 'REQ-PG-001.1', anchorText: `WHEN somebody saves ${name} THE SYSTEM SHALL keep it for 30 days.`, quote: '30 days', kind: 'unclear', says: 'Nobody named a time', wrote: '30 days, as a guess',
      question: 'How long may a basket stay?', answers: [], recommended: null, other: null,
    }]
    const answer = await proposed(projectId, [page('a', { flags: flags('a') } as never), page('b', { sources: rests, sourceCount: 1 }), page('c'), page('d', { flags: flags('d') } as never)])
    const check = Bun.randomUUIDv7()
    await w.t.admin`insert into depth_checks (id, org_id, project_id, message_id, began, requested_by, state, pages, max_cost_usd)
      values (${check}, ${A}, ${projectId}, ${answer.messageId}, 'answer', ${P.editor.userId}, 'working', '[{"key":"p3","documentId":null,"title":"Page c","look":null}]', 1)`
    await w.t.admin`update knowledge_files set status = 'deleted' where id = ${file}`
    const waiting = async () => {
      const { body } = await api.call(P.editor, 'GET', `/api/v1/orgs/${A}/agent-chats/${answer.chatId}/pages`)
      return (body.items as Array<{ title: string; state: string; flag: { text: string } | null; isLookedAt: boolean }>).map((p) => [p.title.replace('Page ', ''), p.state, p.flag?.text ?? null, p.isLookedAt]).sort()
    }
    const before = await waiting()
    expect(before).toEqual([['a', 'waits', 'How long may a basket stay?', false], ['b', 'waits', 'Orders', false], ['c', 'waits', null, true], ['d', 'waits', 'How long may a basket stay?', false]])
    // without the word of the person they stay, as before
    const { id: careful } = await ok(press(projectId, answer, 3))
    await work(careful)
    expect(states(await get(projectId, careful))).toEqual([['a', 'flagged'], ['b', 'flagged'], ['c', 'failed', 'conflict']])

    const { id } = await ok(press(projectId, answer, 4, P.editor, { withFlags: true }))
    await work(id)
    const take = await get(projectId, id)
    expect(states(take)).toEqual([['a', 'taken'], ['b', 'taken'], ['c', 'taken'], ['d', 'taken']])
    // the flags are open in the pages: what the agent said as a comment of its own, on the page
    const said = (await w.t.admin`select d.title, c.source, t.status from spec_comment_threads t join spec_comments c on c.thread_id = t.id join spec_documents d on d.id = t.document_id where d.project_id = ${projectId} and d.deleted_at is null order by d.title`) as Array<{ title: string; source: string; status: string }>
    expect(said.map((r) => [r.title, r.source, r.status])).toEqual([['Page a', 'agent', 'open'], ['Page d', 'agent', 'open']])

    const back = await undone(projectId, id)
    expect(states(back)).toEqual([['a', 'back'], ['b', 'back'], ['c', 'back'], ['d', 'back']])
    expect(await titles(projectId)).toEqual([])
    expect(await waiting()).toEqual(before)
    // and the same once more
    const again = await ok(press(projectId, answer, 4, P.editor, { withFlags: true }))
    await work(again.id)
    expect((await get(projectId, again.id)).counts).toEqual({ waiting: 0, taken: 4, flagged: 0, failed: 0, back: 0, stays: 0 })
  })

  test('a page that somebody took over by hand meanwhile is there once, and Undo does not touch it', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, [page('a'), page('b')])
    const { id } = await ok(press(projectId, answer, 2))
    const by = await api.call(P.editor, 'POST', `/api/v1/orgs/${A}/agent-chats/${answer.chatId}/messages/${answer.messageId}/apply`, { proposalId: 'p2' })
    expect(by.status).toBe(200)
    await work(id)
    const take = await get(projectId, id)
    expect(states(take)).toEqual([['a', 'taken'], ['b', 'failed', 'proposal_applied']])
    expect(states(await undone(projectId, id))).toEqual([['a', 'back'], ['b', 'failed', 'proposal_applied']])
    expect(await titles(projectId)).toEqual(['Page b'])
  })
})

/** The features that the project has. */
const titles = async (projectId: string) => ((await w.t.admin`select title from spec_documents where project_id = ${projectId} and kind = 'feature' and deleted_at is null order by title`) as Array<{ title: string }>).map((r) => r.title)

// ── what somebody did since ─────────────────────────────────────────────────

describe('Undo', () => {
  test('a page that somebody works with stays and says why; whoever only read it keeps nothing', async () => {
    const projectId = await aProject()
    type Did = (documentId: string) => Promise<unknown>
    const call = async (who: Person, method: string, path: string, body?: unknown, status = 200) => {
      const res = await anApp().call(who, method, `/api/v1/orgs/${A}${path}`, body)
      if (res.status !== status) throw new Error(`${method} ${path} answered ${res.status} ${res.text}`)
      return res.body
    }
    const item = async (): Promise<string> => (await call(P.owner, 'POST', `/spec-projects/${projectId}/work-items`, { title: 'Keep the basket' }, 201)).id
    const pastWork = Bun.randomUUIDv7()
    await w.t.admin`insert into past_work (id, org_id, project_id, state, budget_usd, ended_at) values (${pastWork}, ${A}, ${projectId}, 'done', 3, now())`
    /** A finished item of the past that belongs to the page, and is a work item. */
    const finished = async (id: string, how: { isToday?: boolean; isByHand?: boolean } = {}) => {
      const [itemId, corrected] = [await item(), how.isByHand ? new Date() : null]
      await w.t.admin`update work_items set status = 'done', from_past = ${!how.isToday} where id = ${itemId}`
      await w.t.admin`insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id) values (gen_random_uuid(), ${A}, ${projectId}, ${itemId}, 'document', ${id})`
      await w.t.admin`
        insert into past_work_items (id, org_id, project_id, past_work_id, title, feature_id, feature_name, from_at, to_at, corrected_at, taken_over_at, work_item_id)
        values (gen_random_uuid(), ${A}, ${projectId}, ${pastWork}, 'Keep the basket', ${id}, 'Basket', now(), now(), ${corrected}, now(), ${itemId})`
    }
    const cases: Array<{ name: string; did: Did; stays: string[] }> = [
      { name: 'text', stays: ['text'], did: (id) => collab.applyServerChange(A, id, { kind: 'import' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${adapter.toMarkdown(doc, kind)}\nOne sentence more.\n`, kind, 'server')) },
      { name: 'title', stays: ['text'], did: (id) => call(P.other, 'PATCH', `/documents/${id}`, { title: 'Another title' }) },
      { name: 'comment', stays: ['comment'], did: (id) => call(P.other, 'POST', `/documents/${id}/comment-threads`, { anchor: { type: 'document' }, body: 'Is this so?' }, 201) },
      { name: 'under', stays: ['under'], did: (id) => inA(async (tx) => moveFeature(tx, ctx, by(P.owner), (await createProjectDoc(tx, ctx, by(P.owner), projectId, { kind: 'feature', title: 'A child', name: 'a-child' })).id, { parentId: id })) },
      { name: 'design', stays: ['used'], did: (id) => inA((tx) => createProjectDoc(tx, ctx, by(P.owner), projectId, { kind: 'system_design', title: 'Its design', name: 'its-design', scope: 'feature', featureId: id } as never)) },
      { name: 'linked', stays: ['used'], did: async () => {
        const { id } = await inA((tx) => createProjectDoc(tx, ctx, by(P.owner), projectId, { kind: 'product', title: 'Leads there', name: 'leads-there' } as never))
        await collab.applyServerChange(A, id, { kind: 'import' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, '# Leads there\n\nSee [it](../features/linked.md).\n', kind, 'server'))
        for (let i = 0; i < 100 && ((await w.t.admin`select 1 from spec_document_links where document_id = ${id} and target_document_id is not null`) as unknown[]).length === 0; i++) await Bun.sleep(50)
      } },
      { name: 'deleted', stays: ['deleted'], did: (id) => call(P.owner, 'DELETE', `/documents/${id}`, undefined, 204) },
      { name: 'read', stays: [], did: async (id) => { for (const who of [P.viewer, P.other]) for (const path of ['', '/versions', '/rules', '/comment-threads', '/checks']) await call(who, 'GET', `/documents/${id}${path}`) } },
      { name: 'opened', stays: [], did: (id) => call(P.other, 'POST', `/documents/${id}/collab-ticket`, {}, 201) },
      // a note that an agent left there is nobody's word
      { name: 'agent', stays: [], did: async (id) => {
        const thread = Bun.randomUUIDv7()
        await w.t.admin`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor) values (${thread}, ${A}, ${projectId}, ${id}, '{"type":"document"}')`
        await w.t.admin`insert into spec_comments (id, org_id, thread_id, source, body) values (${Bun.randomUUIDv7()}, ${A}, ${thread}, 'agent', 'Who tells the customer?')`
      } },
      // whatever wrote it: other words than those of the press are not thrown away
      { name: 'program', stays: ['text'], did: (id) => collab.applyServerChange(A, id, { kind: 'system', ref: 'rule_numbers' } as never, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, `${adapter.toMarkdown(doc, kind)}\nOne sentence more.\n`, kind, 'server')) },
      // finished work of the past that has the name of the feature went to its page by itself, and is without it as it was before
      { name: 'finished', stays: [], did: (id) => finished(id) },
      // somebody works on it again
      { name: 'today', stays: ['work'], did: (id) => finished(id, { isToday: true }) },
      { name: 'corrected', stays: ['used'], did: (id) => finished(id, { isByHand: true }) },
      { name: 'planned', stays: ['work'], did: async (id) => call(P.other, 'POST', `/work-items/${await item()}/context`, { kind: 'document', targetId: id }, 201) },
      { name: 'nothing', stays: [], did: async () => undefined },
    ]
    const answer = await proposed(projectId, cases.map((k) => page(k.name)))
    const take = await taken(projectId, answer, cases.length)
    expect(take.counts.taken).toBe(cases.length)
    for (const k of cases) {
      try {
        await k.did(take.pages.find((p) => p.title === `Page ${k.name}`)!.created!.id)
      } catch (err) {
        throw new Error(`${k.name}: ${String(err)}`)
      }
    }
    const back = await undone(projectId, take.id)
    const by_ = new Map(back.pages.map((p, i) => [cases[i]!.name, [p.state, ...p.stays]]))
    expect(cases.map((k) => [k.name, ...by_.get(k.name)!])).toEqual(cases.map((k) => [k.name, k.stays.length > 0 ? 'stays' : 'back', ...k.stays]))
    // the cards of those that went wait again, those of the others say what they made
    const list = await call(P.editor, 'GET', `/agent-chats/${answer.chatId}/pages`)
    const waits = (list.items as Array<{ title: string; state: string }>).filter((p) => p.state === 'waits').map((p) => p.title).sort()
    expect(waits).toEqual(['Page agent', 'Page finished', 'Page nothing', 'Page opened', 'Page read'])
  })

  test('the numbers that the platform gives to requirements after the press are nobody\'s work: the pages go, those that name each other too', async () => {
    const projectId = await aProject()
    const own = (name: string, more = '') => page(name, { markdown: `## Overview\n\nAbout ${name}.${more}\n\n## Requirements\n\n### Keep ${name}\n\nAs a customer, I want ${name} kept, so that I find it again.\n\n#### Acceptance Criteria\n\n1. WHEN somebody saves ${name} THE SYSTEM SHALL keep it for 30 days.\n1. IF it is empty THEN THE SYSTEM SHALL say so.\n` })
    const answer = await proposed(projectId, [own('first', ' See [the second](./second.md).'), own('second', ' See [the first](./first.md).'), own('third')])
    const before = await everything()
    const take = await taken(projectId, answer, 3)
    expect(take.counts.taken).toBe(3)
    await numbered(take.pages.map((p) => p.created!.id))
    expect(states(await undone(projectId, take.id))).toEqual([['first', 'back'], ['second', 'back'], ['third', 'back']])
    expect(differences(before, await everything())).toEqual([])

    // somebody writes into one of them, after its number and in the same place: that one stays
    const again = await taken(projectId, answer, 3)
    const ids = again.pages.map((p) => p.created!.id)
    await numbered(ids)
    await collab.applyServerChange(A, ids[2]!, { kind: 'edit', actorUserId: P.other.userId } as never, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, adapter.toMarkdown(doc, kind).replace('Keep third', 'Keep the third'), kind, 'server'))
    expect(states(await undone(projectId, again.id))).toEqual([['first', 'back'], ['second', 'back'], ['third', 'stays', 'text']])
  })

  test('a program found on them what another page says differently, or the code: that keeps no page, until somebody said something about it', async () => {
    const projectId = await aProject()
    const { id: origin } = await inA((tx) => createProjectDoc(tx, ctx, by(P.owner), projectId, { kind: 'product', title: 'Its values', name: 'its-values' } as never))
    const names = ['value', 'value-decided', 'value-asked-for', 'differs', 'differs-decided']
    const take = await taken(projectId, await proposed(projectId, names.map((n) => page(n))), names.length)
    const idOf = new Map(take.pages.map((p) => [p.title.replace('Page ', ''), p.created!.id]))
    const change = Bun.randomUUIDv7()
    await w.t.admin`insert into value_changes (id, org_id, project_id, kind, was, now, change_key, facts, document_id, origins, how, decided_at, state, meaning)
      values (${change}, ${A}, ${projectId}, 'value', '2 seconds', '1 second', 'a', '{}', ${origin}, '[]', 'typed', now(), 'open', 'said')`
    for (const [i, [name, state, by_]] of ([['value', 'open', 'agent'], ['value-decided', 'open', 'person'], ['value-asked-for', 'flagged', 'agent']] as const).entries())
      await w.t.admin`insert into value_change_places (id, org_id, project_id, change_id, place, found_on, document_id, name, sentence, at, written, mark, fit, means, judged_by, state)
        values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${change}, ${i + 1}, 'page', ${idOf.get(name)!}, ${name}, 'It answers within 2 seconds.', 0, '2 seconds', '{}', 'same', 'same', ${by_}, ${state})`
    for (const [i, name] of ['differs', 'differs-decided'].entries()) {
      const difference = Bun.randomUUIDv7()
      const decided = name === 'differs' ? null : new Date()
      await w.t.admin`insert into drift_differences (id, org_id, project_id, number, question, state, sides, since, decided_at, created_at, updated_at)
        values (${difference}, ${A}, ${projectId}, ${i + 1}, 'Which one holds?', ${decided ? 'code_wrong' : 'open'}, '{requirement,code}', now(), ${decided}, now(), now())`
      await w.t.admin`insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor) values (${A}, ${projectId}, ${difference}, 1, 'requirement', ${idOf.get(name)!}, 'REQ-1')`
    }
    expect(states(await undone(projectId, take.id))).toEqual([['value', 'back'], ['value-decided', 'stays', 'used'], ['value-asked-for', 'stays', 'used'], ['differs', 'back'], ['differs-decided', 'stays', 'used']])
  })

  test('somebody moves a page in the very moment in which it is taken back: neither waits for the other', async () => {
    const projectId = await aProject()
    const { id, pages } = await taken(projectId, await proposed(projectId, [page('a')]), 1)
    await ok(api.call(P.editor, 'POST', at(projectId, `/${id}/undo`)))
    let undoing: Promise<void> | undefined
    // a move holds the project, and then writes the place of the page
    await w.t.admin.begin(async (sql) => {
      await sql`select 1 from spec_projects where id = ${projectId} for no key update`
      undoing = work(id)
      for (let i = 0; i < 200 && ((await w.t.admin`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%spec_projects%'`) as unknown[]).length === 0; i++) await Bun.sleep(20)
      await sql`set local lock_timeout = '500ms'`
      await sql`update spec_documents set position = 'a5' where id = ${pages[0]!.created!.id}`
    })
    await undoing
    expect(states(await get(projectId, id))).toEqual([['a', 'back']])
  })

  test('somebody moved a page while a long change of the project was still being written: the page stays', async () => {
    const projectId = await aProject()
    const take = await taken(projectId, await proposed(projectId, [page('a'), page('b')]), 2)
    const [a, b] = take.pages.map((p) => p.created!.id)
    expect((await api.call(P.other, 'PATCH', `/api/v1/orgs/${A}/documents/${a}/position`, { parentId: null, after: b })).status).toBe(200)
    // it began before the pages were there, and its line comes after that of the move
    await w.t.admin`insert into spec_activity (org_id, project_id, actor_user_id, verb, object_type, object_id, source, at)
      values (${A}, ${projectId}, ${P.other.userId}, 'specs.project.updated', 'spec_project', ${projectId}, 'person', ${new Date(new Date(take.startedAt).getTime() - 1_000)})`
    expect(states(await undone(projectId, take.id))).toEqual([['a', 'stays', 'text'], ['b', 'back']])
  })

  test('a project in which much happened since: whether somebody works with a page is asked quickly all the same', async () => {
    const projectId = await aProject()
    const take = await taken(projectId, await proposed(projectId, [page('a'), page('b'), page('c')]), 3)
    await w.t.admin`insert into spec_activity (org_id, project_id, actor_user_id, verb, object_type, object_id, source)
      select ${A}, ${projectId}, ${P.other.userId}, 'specs.project.updated', 'spec_project', ${projectId}, 'person' from generate_series(1, 6000)`
    const from = Date.now()
    expect(states(await undone(projectId, take.id))).toEqual([['a', 'back'], ['b', 'back'], ['c', 'back']])
    // where the activity since begins was looked for once for each of its rows: 6,000 of them took more than 10 seconds
    expect(Date.now() - from).toBeLessThan(5_000)
  })

  test('what somebody was told about a page goes with it, for its address is no longer there', async () => {
    const projectId = await aProject()
    const take = await taken(projectId, await proposed(projectId, [page('a')]), 1)
    const documentId = take.pages[0]!.created!.id
    const note = Bun.randomUUIDv7()
    await w.t.admin`insert into notifications (id, org_id, user_id, type, payload, resource_type, resource_id, created_at) values (${note}, ${A}, ${P.other.userId}, 'specs.document_changed', ${{ projectId, documentId } as never}, 'spec_document', ${documentId}, now())`
    await undone(projectId, take.id)
    expect(await w.t.admin`select 1 from notifications where id = ${note}`).toHaveLength(0)
  })

  test('for a day, and not longer; not while pages are still made; pressed twice it is done once', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, [page('a'), page('b')])
    const { id } = await ok(press(projectId, answer, 2))
    expect(await code(api.call(P.editor, 'POST', at(projectId, `/${id}/undo`)))).toEqual([409, 'conflict', 'working'])
    await work(id)
    const start = w.clock.now
    try {
      w.clock.now = start + 24 * 3_600_000 + 60_000
      const late = await get(projectId, id)
      expect([late.state, late.undoUntil]).toEqual(['done', null])
      expect(await code(api.call(P.editor, 'POST', at(projectId, `/${id}/undo`)))).toEqual([409, 'conflict', 'not_kept'])
      w.clock.now = start + 24 * 3_600_000 - 60_000
      expect((await get(projectId, id)).undoUntil).toBe(new Date(start + 24 * 3_600_000).toISOString())
    } finally {
      w.clock.now = start
    }
    const before = await get(projectId, id)
    const both = await Promise.all([1, 2].map(() => api.call(P.editor, 'POST', at(projectId, `/${id}/undo`))))
    expect(both.map((r) => [r.status, r.body.state])).toEqual([[200, 'undoing'], [200, 'undoing']])
    // an answer from before the press may arrive after it: each change is later than the one before, also while the clock stands still
    expect(both.map((r) => r.body.changedAt > before.changedAt!)).toEqual([true, true])
    expect(await code(api.call(P.editor, 'POST', at(projectId, `/${id}/again`)))).toEqual([409, 'conflict', 'taken_back'])
    await Promise.all([work(id), work(id)])
    expect((await get(projectId, id)).counts).toEqual({ waiting: 0, taken: 0, flagged: 0, failed: 0, back: 2, stays: 0 })
    expect((await ok(api.call(P.editor, 'POST', at(projectId, `/${id}/undo`)))).state).toBe('undone')
    expect(await titles(projectId)).toEqual([])
  })

  test('the chat was deleted since: its pages go to the deleted ones, for their text is nowhere else', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, [page('a')])
    const take = await taken(projectId, answer, 1)
    const res = await api.call(P.editor, 'DELETE', `/api/v1/orgs/${A}/agent-chats/${answer.chatId}`)
    expect(res.status).toBeLessThan(300)
    expect(states(await undone(projectId, take.id))).toEqual([['a', 'back']])
    const rows = (await w.t.admin`select deleted_at is not null as gone from spec_documents where project_id = ${projectId} and kind = 'feature'`) as Array<{ gone: boolean }>
    expect(rows).toEqual([{ gone: true }])
  })

  test('features and a design that were there early are again where they were', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, [page('child', { parent: 'top' }), card({ documentType: 'system_design', scope: 'module', title: 'Page top design', name: 'top-design', markdown: '## Overview\n\nHow it works.\n' }), page('top')])
    // the child and the design by hand, before the feature is there
    for (const proposalId of ['p1', 'p2']) expect((await api.call(P.editor, 'POST', `/api/v1/orgs/${A}/agent-chats/${answer.chatId}/messages/${answer.messageId}/apply`, { proposalId })).status).toBe(200)
    const before = await everything()
    const place = () => w.t.admin`select title, parent_id is not null as under, position, design_scope as scope, design_feature_id is not null as design from spec_documents where project_id = ${projectId} and kind in ('feature', 'system_design') and title <> 'Page top' order by title`
    const was = [...(await place())]
    const { id } = await ok(api.call(P.editor, 'POST', at(projectId), { of: { chatId: answer.chatId }, pages: [{ messageId: answer.messageId, proposalId: 'p3' }] }))
    await work(id)
    expect([...(await place())].map((r) => (r as { under: boolean; design: boolean }).under || (r as { design: boolean }).design)).toEqual([true, true])
    await undone(projectId, id)
    expect([...(await place())]).toEqual(was as never)
    expect(differences(before, await everything()).filter((d) => !/"updated_at"/.test(d) || !d.includes(projectId))).toEqual([])
  })
})

// ── changes of pages that exist ─────────────────────────────────────────────

describe('a change of a page that exists', () => {
  const RULES = '## Overview\n\nA basket is kept for 30 days.\n\nAn empty basket is thrown away.\n\nNobody else sees it.\n'
  interface Page {
    projectId: string
    id: string
  }
  const aPage = async (projectId: string, name = 'basket', markdown = RULES): Promise<Page> => ({ projectId, id: (await inA((tx) => createProjectDoc(tx, ctx, by(P.owner), projectId, { kind: 'feature', title: `Page ${name}`, name, markdown } as never))).id })
  const change = (documentId: string, find: string, replace: string) => ({ kind: 'suggestion', documentId, documentTitle: 'A page', summary: 'Other words', changes: [{ find, replace }] })
  /** Answers with changes, as the chat keeps them. */
  async function answered(projectId: string, cards: readonly object[], who: Person = P.editor): Promise<Answer> {
    const chatId = (await api.call(who, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`, {})).body.chat.id as string
    const messageId = Bun.randomUUIDv7()
    await w.t.admin`
      insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, proposals, max_cost_usd, cost_usd, finished_at)
      values (${messageId}, ${A}, ${chatId}, 'agent', 'Here.', 'done', ${JSON.stringify(cards.map((c, i) => ({ ...c, id: `p${i + 1}`, applied: null })))}::text::jsonb, 1, 0.1, now())`
    return { chatId, messageId }
  }
  const textOf = async ({ id }: { id: string }) => {
    let text = ''
    await collab.applyServerChange(A, id, { kind: 'import' }, ({ doc, adapter, kind }) => void (text = adapter.toMarkdown(doc, kind)))
    return text
  }
  const writes = ({ id }: { id: string }, from: string, to: string, who: Person) =>
    collab.applyServerChange(A, id, { kind: 'edit', actorUserId: who.userId } as never, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, adapter.toMarkdown(doc, kind).replace(from, to), kind, 'server'))
  const suggestions = async ({ id }: { id: string }) => ((await w.t.admin`select status from spec_suggestions where document_id = ${id} order by created_at, id`) as Array<{ status: string }>).map((r) => r.status)
  const list = async (answer: Answer, who: Person = P.editor) => {
    const { body } = await anApp().call(who, 'GET', `/api/v1/orgs/${A}/agent-chats/${answer.chatId}/pages`)
    return (body.items as Array<{ title: string; state: string; change: unknown; flag: { reason: string; text: string } | null }>).map((p) => [p.title.replace('Page ', ''), p.state, p.change !== null, p.flag?.reason ?? null])
  }

  test('goes into the text with the new pages, and Undo takes it out: the page reads as before, and the card waits again', async () => {
    const projectId = await aProject()
    const [basket, orders] = [await aPage(projectId), await aPage(projectId, 'orders', '## Overview\n\nAn order has one address.\n')]
    const answer = await answered(projectId, [
      change(basket.id, 'A basket is kept for 30 days.', 'A basket is kept for 60 days.'),
      page('new'),
      { ...change(basket.id, 'Nobody else sees it.', 'Only its owner and the support see it.'), changes: [{ find: 'Nobody else sees it.', replace: 'Only its owner and the support see it.' }, { find: 'An empty basket is thrown away.', replace: '' }] },
      change(orders.id, 'one address', 'two addresses'),
    ])
    expect(await list(answer)).toEqual([['new', 'waits', false, null], ['basket', 'waits', true, null], ['basket', 'waits', true, null], ['orders', 'waits', true, null]])
    const was = [await textOf(basket), await textOf(orders)]
    const take = await taken(projectId, answer, 4)
    expect(states(take)).toEqual([['new', 'taken'], ['basket', 'taken'], ['basket', 'taken'], ['orders', 'taken']])
    expect(take.pages.map((p) => p.isChange)).toEqual([false, true, true, true])
    // what the pages hold is counted for the new ones only
    expect(take.holds.criteria).toBe(2)
    expect(await textOf(basket)).toContain('A basket is kept for 60 days.\n\nOnly its owner and the support see it.')
    expect(await textOf(orders)).toContain('An order has two addresses.')
    expect([await suggestions(basket), await suggestions(orders)]).toEqual([['accepted', 'accepted', 'accepted'], ['accepted']])
    expect((await list(answer)).map((x) => x[1])).toEqual(['taken', 'taken', 'taken', 'taken'])
    const back = await undone(projectId, take.id)
    expect(states(back)).toEqual([['new', 'back'], ['basket', 'back'], ['basket', 'back'], ['orders', 'back']])
    expect([await textOf(basket), await textOf(orders)]).toEqual(was)
    expect([...(await suggestions(basket)), ...(await suggestions(orders))]).toEqual(['withdrawn', 'withdrawn', 'withdrawn', 'withdrawn'])
    expect((await list(answer)).map((x) => x[1])).toEqual(['waits', 'waits', 'waits', 'waits'])
    expect((await taken(projectId, answer, 4)).counts.taken).toBe(4)
  })

  test('a requirement in it got its number from the platform since: Undo takes it out with its number', async () => {
    const projectId = await aProject()
    const basket = await aPage(projectId, 'numbers', '## Requirements\n\n### REQ-NUM-001: Keep a basket\n\n#### Acceptance Criteria\n\n1. WHEN somebody leaves THE SYSTEM SHALL keep the basket.\n\n## Limits\n\n30 days.\n')
    const was = await textOf(basket)
    const answer = await answered(projectId, [change(basket.id, '## Limits', '### Share a basket\n\n#### Acceptance Criteria\n\n1. WHEN somebody shares it THE SYSTEM SHALL send a link.\n1. IF the link is old THEN THE SYSTEM SHALL say so.\n\n## Limits')])
    const take = await taken(projectId, answer, 1)
    expect(states(take)).toEqual([['numbers', 'taken']])
    for (let i = 0; i < 100 && !(await textOf(basket)).includes('### REQ-NUM-002: Share a basket'); i++) await Bun.sleep(50)
    expect(await textOf(basket)).toContain('### REQ-NUM-002: Share a basket')
    expect(states(await undone(projectId, take.id))).toEqual([['numbers', 'back']])
    expect(await textOf(basket)).toBe(was)
    expect((await list(answer)).map((x) => x[1])).toEqual(['waits'])
  })

  test('suggestions that wait on the page already are accepted, and wait there again after Undo', async () => {
    const projectId = await aProject()
    const basket = await aPage(projectId)
    const answer = await answered(projectId, [change(basket.id, 'for 30 days', 'for 60 days')])
    const applied = await api.call(P.editor, 'POST', `/api/v1/orgs/${A}/agent-chats/${answer.chatId}/messages/${answer.messageId}/apply`, { proposalId: 'p1' })
    expect([applied.status, applied.status === 200 ? '' : `${api.lines.filter((l) => l.includes('err')).at(-1)}`.slice(0, 1500)]).toEqual([200, ''])
    expect(await list(answer)).toEqual([['basket', 'text_waits', true, null]])
    const was = await textOf(basket)
    const take = await taken(projectId, answer, 1)
    expect(states(take)).toEqual([['basket', 'taken']])
    expect(await suggestions(basket)).toEqual(['accepted'])
    await undone(projectId, take.id)
    expect([await suggestions(basket), await textOf(basket), await list(answer)]).toEqual([['pending'], was, [['basket', 'text_waits', true, null]]])
  })

  test('whoever may only read meanwhile accepts no suggestion that waits there, neither with the press', async () => {
    const projectId = await aProject()
    const basket = await aPage(projectId)
    const answer = await answered(projectId, [change(basket.id, 'for 30 days', 'for 60 days')])
    expect((await api.call(P.editor, 'POST', `/api/v1/orgs/${A}/agent-chats/${answer.chatId}/messages/${answer.messageId}/apply`, { proposalId: 'p1' })).status).toBe(200)
    const { id } = await ok(press(projectId, answer, 1))
    await inA((tx) => putMember(tx, ctx, by(P.owner), projectId, P.editor.userId, 'viewer'))
    await work(id)
    expect(states(await get(projectId, id))).toEqual([['basket', 'failed', 'forbidden']])
    expect([await suggestions(basket), (await textOf(basket)).includes('for 60 days')]).toEqual([['pending'], false])
  })

  test('somebody else wrote on the page in the last day: it has a flag with their name, and the press leaves it out', async () => {
    const projectId = await aProject()
    const [basket, orders] = [await aPage(projectId), await aPage(projectId, 'orders')]
    const answer = await answered(projectId, [change(basket.id, 'for 30 days', 'for 60 days'), change(orders.id, 'for 30 days', 'for 60 days')])
    const { id } = await ok(press(projectId, answer, 2))
    await writes(basket, 'Nobody else sees it.', 'Nobody sees it.', P.other)
    await writes(orders, 'Nobody else sees it.', 'Nobody sees it.', P.editor)
    for (let i = 0; i < 100 && (await list(answer))[0]?.[3] !== 'edited'; i++) await Bun.sleep(50)
    expect(await list(answer)).toEqual([['basket', 'waits', true, 'edited'], ['orders', 'waits', true, null]])
    await work(id)
    const take = await get(projectId, id)
    expect(states(take)).toEqual([['basket', 'flagged'], ['orders', 'taken']])
    expect(await suggestions(basket)).toEqual([])
    // whoever takes the flags along has it, and what the other person wrote stays; Undo takes only the words of the card out
    const other = await aPage(projectId, 'vouchers')
    const more = await answered(projectId, [change(other.id, 'for 30 days', 'for 60 days')])
    await writes(other, 'Nobody else sees it.', 'Nobody sees it.', P.other)
    for (let i = 0; i < 100 && (await list(more))[0]?.[3] !== 'edited'; i++) await Bun.sleep(50)
    const { id: withFlags } = await ok(press(projectId, more, 1, P.editor, { withFlags: true }))
    await work(withFlags)
    expect(states(await get(projectId, withFlags))).toEqual([['vouchers', 'taken']])
    expect(await textOf(other)).toContain('A basket is kept for 60 days.')
    expect(states(await undone(projectId, withFlags))).toEqual([['vouchers', 'back']])
    expect(await textOf(other)).toBe(RULES.replace('Nobody else sees it.', 'Nobody sees it.'))
    const start = w.clock.now
    try {
      w.clock.now = start + 23 * 3_600_000
      expect((await list(answer))[0]).toEqual(['basket', 'waits', true, 'edited'])
      w.clock.now = start + 25 * 3_600_000
      expect((await list(answer))[0]).toEqual(['basket', 'waits', true, null])
    } finally {
      w.clock.now = start
    }
  })

  test('words that are gone, an approved page, a page that is gone: nothing of it stays on the page, and the others go in', async () => {
    const projectId = await aProject()
    const [basket, approved, gone] = [await aPage(projectId), await aPage(projectId, 'approved'), await aPage(projectId, 'gone')]
    const answer = await answered(projectId, [change(basket.id, 'Words that stand nowhere here', 'x'), change(approved.id, 'for 30 days', 'for 60 days'), change(gone.id, 'for 30 days', 'for 60 days'), change(basket.id, 'for 30 days', 'for 60 days')])
    const { id } = await ok(press(projectId, answer, 4))
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${approved.id}`
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${gone.id}`
    await work(id)
    const take = await get(projectId, id)
    expect(states(take)).toEqual([['basket', 'failed', 'anchor_not_found'], ['approved', 'failed', 'document_locked'], ['gone', 'failed', 'not_found'], ['basket', 'taken']])
    expect(await suggestions(basket)).toEqual(['accepted'])
    expect((await suggestions(approved)).filter((x) => x === 'pending')).toEqual([])
    expect(await textOf(approved)).toContain('for 30 days')
    expect((await list(answer)).filter((x) => x[1] === 'waits')).toHaveLength(2)
  })

  test('somebody wrote in these words since: Undo leaves the page as it is, and says why', async () => {
    const projectId = await aProject()
    const [basket, orders] = [await aPage(projectId), await aPage(projectId, 'orders')]
    const answer = await answered(projectId, [change(basket.id, 'A basket is kept for 30 days.', 'A basket is kept for 60 days.'), change(orders.id, 'for 30 days', 'for 60 days')])
    const take = await taken(projectId, answer, 2)
    await writes(basket, 'kept for 60 days', 'kept for a whole year', P.other)
    await writes(orders, 'Nobody else sees it.', 'Nobody sees it.', P.other)
    const back = await undone(projectId, take.id)
    expect(states(back)).toEqual([['basket', 'stays', 'text'], ['orders', 'back']])
    expect(await textOf(basket)).toContain('for a whole year')
    expect(await textOf(orders)).toContain('for 30 days.\n\nAn empty basket is thrown away.\n\nNobody sees it.')
  })

  test('pressed twice at the same moment, and by hand on the card: the words are there once', async () => {
    const projectId = await aProject()
    const basket = await aPage(projectId)
    const answer = await answered(projectId, [change(basket.id, 'for 30 days', 'for 30 days and longer')])
    const both = await Promise.all([press(projectId, answer, 1), press(projectId, answer, 1)])
    const ids = [...new Set(both.map((r) => r.body.id as string))]
    expect(ids).toHaveLength(1)
    await Promise.all([work(ids[0]!), work(ids[0]!)])
    expect((await textOf(basket)).match(/and longer/g)).toHaveLength(1)
    expect(states(await get(projectId, ids[0]!))).toEqual([['basket', 'taken']])
  })

  test('at whatever query the server dies, the next one goes on: the words are there once, and Undo takes them out', async () => {
    const projectId = await aProject()
    const died = new Set<string>()
    const pages = [await aPage(projectId), await aPage(projectId, 'orders')]
    const answers = await Promise.all(pages.map((p) => answered(projectId, [change(p.id, 'for 30 days', 'for 30 days and longer')])))
    const was = await textOf(pages[0]!)
    const times = async (p: Page) => ((await textOf(p)).match(/and longer/g) ?? []).length
    const through_ = async (id: string, p: Page, go: () => Promise<unknown>, end: string) => {
      for (let nth = 1; (await get(projectId, id)).state !== end; nth++) {
        const seen = { count: 0, at: null as string | null }
        through = dying(nth, seen)
        await go().catch(() => undefined)
        through = null
        if (seen.at !== null) died.add(seen.at)
        // the change is this server's for a minute after its last word
        w.clock.now += 61_000
        expect(await times(p)).toBeLessThan(2)
      }
      expect((await suggestions(p)).filter((x) => x === 'pending')).toEqual([])
    }
    // it stops at every query of the way in
    const first = await ok(press(projectId, answers[0]!, 1))
    await through_(first.id, pages[0]!, () => goOnTaking(env, { orgId: A, takeId: first.id }), 'done')
    expect([states(await get(projectId, first.id)), await times(pages[0]!)]).toEqual([[['basket', 'taken']], 1])
    // once it stopped between the text and its record: the words are there, nobody knows any more which ones they are, and Undo says so
    expect(states(await undone(projectId, first.id))).toEqual([['basket', 'stays', 'text']])
    expect(await times(pages[0]!)).toBe(1)
    // and at every query of the way out
    const second = await taken(projectId, answers[1]!, 1)
    expect([states(second), await times(pages[1]!)]).toEqual([[['orders', 'taken']], 1])
    await ok(api.call(P.editor, 'POST', at(projectId, `/${second.id}/undo`)))
    await through_(second.id, pages[1]!, () => goOnTakingBack(env, { orgId: A, takeId: second.id }), 'undone')
    expect(states(await get(projectId, second.id))).toEqual([['orders', 'back']])
    expect((await textOf(pages[1]!)).replace('orders', 'basket')).toBe(was)
    expect(await list(answers[1]!)).toEqual([['orders', 'waits', true, null]])
    console.log(`a change: died at ${died.size} different queries`)
    expect(died.size).toBeGreaterThan(20)
  }, 600_000)
})

// ── who may ─────────────────────────────────────────────────────────────────

describe('who may', () => {
  test('the press is the person\'s own: nobody else sees it or takes it back, and another organisation gets nothing', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, [page('a')])
    const body = { of: { chatId: answer.chatId }, pages: pagesOf(answer, 1) }
    for (const who of [P.owner, P.other]) expect(await code(api.call(who, 'POST', at(projectId), body))).toEqual([404, 'not_found', null])
    // nor by way of what was sent to them, or of a run of the project that wrote it for somebody else
    const run = Bun.randomUUIDv7()
    const area = Bun.randomUUIDv7()
    await w.t.admin`insert into recovery_runs (id, org_id, project_id, kind, state, files_per_area, created_by, started_by, created_at, planned_at, started_at, updated_at) values (${run}, ${A}, ${projectId}, 'write', 'running', 20, ${P.editor.userId}, ${P.editor.userId}, now(), now(), now(), now())`
    await w.t.admin`insert into recovery_areas (id, org_id, project_id, run_id, position, repository_name, name, paths, files, state) values (${area}, ${A}, ${projectId}, ${run}, 1, 'shop/shop', 'src', '["src/a.ts"]', 1, 'done')`
    await w.t.admin`insert into recovery_documents (id, org_id, run_id, area_id, kind, name, title, title_key, message_id, proposal_id) values (${Bun.randomUUIDv7()}, ${A}, ${run}, ${area}, 'feature', 'a', 'Page a', 'page a', ${answer.messageId}, 'p1')`
    for (const of of [{ sent: true }, { runId: run }]) expect(await code(api.call(P.other, 'POST', at(projectId), { ...body, of }))).toEqual([404, 'not_found', null])
    expect((await w.t.admin`select 1 from page_takes where project_id = ${projectId}`)).toHaveLength(0)
    expect((await code(api.call(P.viewer, 'POST', at(projectId), body)))[0]).toBe(403)
    expect((await code(api.call(P.outsider, 'POST', at(projectId), body)))[0]).toBe(404)
    const take = await taken(projectId, answer, 1)
    for (const who of [P.owner, P.other, P.viewer, P.outsider]) {
      expect((await code(api.call(who, 'GET', at(projectId, `/${take.id}`))))[0]).toBe(404)
      for (const what of ['undo', 'again']) expect([403, 404]).toContain((await code(api.call(who, 'POST', at(projectId, `/${take.id}/${what}`))))[0] as number)
    }
    const other = await aProject()
    expect((await code(api.call(P.editor, 'GET', at(other, `/${take.id}`))))[0]).toBe(404)
    expect((await code(api.call(P.editor, 'POST', at(other), body)))[0]).toBe(404)
    expect((await get(projectId, take.id)).state).toBe('done')
  })

  test('a person who may not make pages any more makes none, and takes none back', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, [page('a'), page('b')])
    const { id } = await ok(press(projectId, answer, 2))
    const role = (r: 'editor' | 'viewer') => inA((tx) => putMember(tx, ctx, by(P.owner), projectId, P.editor.userId, r))
    await role('viewer')
    await work(id)
    expect(states(await get(projectId, id))).toEqual([['a', 'failed', 'forbidden'], ['b', 'failed', 'forbidden']])
    expect((await code(api.call(P.editor, 'POST', at(projectId, `/${id}/again`))))[0]).toBe(403)
    await role('editor')
    expect((await ok(api.call(P.editor, 'POST', at(projectId, `/${id}/again`)))).state).toBe('working')
    await work(id)
    expect((await get(projectId, id)).counts.taken).toBe(2)
    await role('viewer')
    expect((await code(api.call(P.editor, 'POST', at(projectId, `/${id}/undo`))))[0]).toBe(403)
    expect((await get(projectId, id)).state).toBe('done')
    await role('editor')
    await ok(api.call(P.editor, 'POST', at(projectId, `/${id}/undo`)))
    await role('viewer')
    await work(id)
    expect((await get(projectId, id)).counts).toMatchObject({ back: 0, stays: 2 })
    expect(await titles(projectId)).toEqual(['Page a', 'Page b'])
  })

  test('nothing named, one twice, one that is no page, too many, another field: a sentence or the page once, and nothing is stored', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, [page('a'), card({ documentType: 'note', title: 'Note', name: 'note.md', markdown: 'A note.' })])
    const of = { chatId: answer.chatId }
    const p1 = { messageId: answer.messageId, proposalId: 'p1' }
    const refused: Array<[unknown, number]> = [
      [{}, 400],
      [{ of }, 400],
      [{ of, pages: [] }, 400],
      [{ of, pages: [p1], more: 1 }, 400],
      [{ of: { ...of, runId: Bun.randomUUIDv7() }, pages: [p1] }, 400],
      [{ of, pages: 'p1' }, 400],
      [{ of, pages: [{ ...p1, proposalId: 'p2' }] }, 404],
      [{ of, pages: [p1, { ...p1, proposalId: 'p9' }] }, 404],
      [{ of: { chatId: Bun.randomUUIDv7() }, pages: [p1] }, 404],
      [{ of: { runId: Bun.randomUUIDv7() }, pages: [p1] }, 404],
      [{ of, pages: Array.from({ length: 1_001 }, (_, i) => ({ ...p1, proposalId: `p${i}` })) }, 400],
      [{ of, pages: [p1], pad: 'x'.repeat(1024 * 1024) }, 413],
    ]
    for (const [body, status] of refused) expect([JSON.stringify(body).slice(0, 80), (await anApp().call(P.editor, 'POST', at(projectId), body)).status]).toEqual([JSON.stringify(body).slice(0, 80), status])
    expect(((await w.t.admin`select 1 from page_takes where project_id = ${projectId}`) as unknown[]).length).toBe(0)
    const { id } = await ok(api.call(P.editor, 'POST', at(projectId), { of, pages: [p1, p1] }))
    await work(id)
    expect((await get(projectId, id)).counts.taken).toBe(1)
  })

  test('the organisation wants the pages of a spec accepted one by one: the press leaves them out, one alone goes in, and only owners and admins decide it', async () => {
    const setting = `/api/v1/orgs/${A}/settings/accept-one-by-one`
    const of = async (who: Person, enabled: boolean) => (await api.call(who, 'PUT', setting, { enabled })).status
    const projectId = await aProject()
    const spec = (title: string) => card({ documentType: 'spec', title, name: null, specType: 'feature', flow: 'requirements-first', markdown: '## Requirements\n\n### Requirement 1: Empty it\n\n#### Acceptance Criteria\n\n1. WHEN somebody empties it THE SYSTEM SHALL ask first.\n' })
    const first = await proposed(projectId, [spec('A first spec')])
    const made = await taken(projectId, first, 1)
    expect(states(made)).toEqual([['A first spec', 'taken']])
    const answer = await proposed(projectId, [page('one'), spec('A second spec'), { kind: 'suggestion', documentId: made.pages[0]!.created!.id, documentTitle: 'A first spec', summary: 'Other words', changes: [{ find: 'ask first', replace: 'ask twice' }] } as never])
    const listed = async () => (await api.call(P.editor, 'GET', `/api/v1/orgs/${A}/agent-chats/${answer.chatId}/pages`)).body.items.map((p: { title: string; oneByOne: boolean }) => [p.title, p.oneByOne])
    expect((await api.call(P.viewer, 'GET', setting)).body).toEqual({ enabled: false })
    expect(await listed()).toEqual([['Page one', false], ['A second spec', false], ['A first spec', false]])
    expect([await of(P.editor, true), await of(P.viewer, true), await of(P.owner, true)]).toEqual([403, 403, 200])
    try {
      expect(await listed()).toEqual([['Page one', false], ['A second spec', true], ['A first spec', true]])
      // a list that was read before somebody turned the switch
      const take = await taken(projectId, answer, 3)
      expect(states(take)).toEqual([['one', 'taken'], ['A second spec', 'failed', 'forbidden'], ['A first spec', 'failed', 'forbidden']])
      expect(take.pages.map((p) => p.problem?.details.reason ?? null)).toEqual([null, 'one_by_one', 'one_by_one'])
      const alone = await api.call(P.editor, 'POST', `/api/v1/orgs/${A}/agent-chats/${answer.chatId}/messages/${answer.messageId}/apply`, { proposalId: 'p2' })
      expect([alone.status, alone.body.proposal.applied.created.type]).toEqual([200, 'spec'])
      expect((await w.t.admin`select details from audit_events where org_id = ${A} and action = 'org.accept_one_by_one_changed'`)).toHaveLength(1)
    } finally {
      expect(await of(P.owner, false)).toBe(200)
    }
    const { id } = await ok(api.call(P.editor, 'POST', at(projectId), { of: { chatId: answer.chatId }, pages: [{ messageId: answer.messageId, proposalId: 'p3' }] }))
    await work(id)
    expect(states(await get(projectId, id))).toEqual([['A first spec', 'taken']])
  })
  test('switched off the routes are not there', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, [page('a')])
    const take = await taken(projectId, answer, 1)
    await changeFlag(w.t.db, 'specs.full_depth', () => ({ enabled: true, percent: 100, denyOrgs: [A] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'BIG-3 test' })
    await w.deps.flags.refresh()
    try {
      for (const call of [press(projectId, answer, 1), api.call(P.editor, 'GET', at(projectId, `/${take.id}`)), ...['undo', 'again'].map((x) => api.call(P.editor, 'POST', at(projectId, `/${take.id}/${x}`)))]) expect((await code(call)).slice(0, 2)).toEqual([403, 'feature_disabled'])
    } finally {
      await changeFlag(w.t.db, 'specs.full_depth', () => ({ enabled: true, percent: 100 }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'BIG-3 test' })
      await w.deps.flags.refresh()
    }
  })

  test('switched off in the middle of 60 pages (WLK-5): the rest is named with the reason and made when it is on again; Undo comes to its end; each page is there once', async () => {
    const setting = async (rules: Record<string, unknown>) => {
      await changeFlag(w.t.db, 'specs.full_depth', () => ({ enabled: true, percent: 100, ...rules }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'WLK-5 test' })
      await w.deps.flags.refresh()
    }
    const projectId = await aProject()
    const { chatId, pages: asked } = await manyProposed(projectId, Array.from({ length: 60 }, (_, i) => page(`many-${i}`)))
    const pages = async () => ((await w.t.admin`select count(*)::int as n, count(distinct name)::int as names from spec_documents where project_id = ${projectId} and kind = 'feature' and deleted_at is null`) as Array<{ n: number; names: number }>)[0]!
    const { id } = await ok(api.call(P.editor, 'POST', at(projectId), { of: { chatId }, pages: asked }))
    try {
      const taking = work(id)
      while ((await pages()).n === 0) await Bun.sleep(10)
      await setting({ denyOrgs: [A] })
      expect((await pages()).n).toBeLessThan(60)
      await taking
      const { n } = await pages()
      expect(n).toBeLessThan(60)
      await setting({})
      const stopped = await get(projectId, id)
      expect(stopped).toMatchObject({ state: 'done', counts: { waiting: 0, taken: n, failed: 60 - n } })
      expect([...new Set(stopped.pages.flatMap((p) => p.problem?.code ?? []))]).toEqual(['feature_disabled'])
      await ok(api.call(P.editor, 'POST', at(projectId, `/${id}/again`)))
      await work(id)
      expect(await pages()).toEqual({ n: 60, names: 60 })
      expect((await get(projectId, id)).counts).toMatchObject({ waiting: 0, taken: 60, failed: 0 })
      await ok(api.call(P.editor, 'POST', at(projectId, `/${id}/undo`)))
      const back = work(id)
      while ((await pages()).n === 60) await Bun.sleep(10)
      await setting({ denyOrgs: [A] })
      expect((await pages()).n).toBeGreaterThan(0)
      await back
      expect(await pages()).toEqual({ n: 0, names: 0 })
      await setting({})
      expect(await get(projectId, id)).toMatchObject({ state: 'undone', counts: { back: 60, stays: 0 } })
    } finally {
      await setting({})
    }
  })
})

// ── a server that stops ─────────────────────────────────────────────────────

/** A server that dies at its nth query: the transaction is lost, and nothing comes after it. */
const dying = (nth: number, seen: { count: number; at: string | null }) => (db: Db): Db => {
  const gone = () => new Error('the server is gone')
  return new Proxy(db, {
    get(target, key) {
      if (key !== 'withOrg') return Reflect.get(target, key)
      return (orgId: string, run: (tx: OrgTx) => Promise<unknown>, options: object) => {
        if (seen.at !== null) return Promise.reject(gone())
        return target.withOrg(
          orgId,
          (tx) =>
            run(
              new Proxy(tx, {
                get(inner, name) {
                  const value = Reflect.get(inner, name)
                  if (name !== 'named') return typeof value === 'function' ? value.bind(inner) : value
                  return (query: string) => {
                    if (seen.at === null && ++seen.count >= nth) seen.at = query
                    if (seen.at !== null) throw gone()
                    return inner.named(query)
                  }
                },
              }),
            ),
          options as never,
        )
      }
    },
  }) as Db
}

describe('a server that stops', () => {
  const made = async (projectId: string) =>
    [...(await w.t.admin`
      select d.kind, coalesce(s.title, d.title) as title, d.markdown, u.title as parent, d.revision::int as revision,
        (select count(*)::int from spec_document_versions v where v.document_id = d.id) as versions, (select count(*)::int from feature_rules r where r.document_id = d.id and r.gone_at is null) as rules,
        (select count(*)::int from spec_search_chunks c where c.document_id = d.id) > 0 as found, (select count(*)::int from spec_document_links l where l.document_id = d.id and l.status = 'ok') as links
      from spec_documents d left join specs s on s.id = d.spec_id left join spec_documents u on u.id = d.parent_id where d.project_id = ${projectId} and d.deleted_at is null order by 2, 1`)] as unknown[]
  const PAGES = [page('top'), page('child', { parent: 'top' }), card({ documentType: 'system_design', scope: 'module', title: 'A design', name: 'a-design', markdown: '## Overview\n\nOf [top](../features/top.md).\n' }), card({ documentType: 'spec', title: 'A change', name: null, specType: 'feature', flow: 'requirements-first', markdown: '## Requirements\n\n### Requirement 1: Empty it\n\n#### Acceptance Criteria\n\n1. WHEN somebody empties it THE SYSTEM SHALL ask first.\n' })]

  test('at whatever query it dies, the next one goes on: every page once and whole, and Undo the same', async () => {
    const whole = await aProject()
    const first = await taken(whole, await proposed(whole, PAGES), 4)
    expect(first.counts.taken).toBe(4)
    const wanted = await made(whole)

    const projectId = await aProject()
    const answer = await proposed(projectId, PAGES)
    const before = await everything()
    const { id } = await ok(press(projectId, answer, 4))
    const died = new Set<string>()
    /** Goes on and dies, a little later each time, until it comes to its end. */
    const through_ = async (go: () => Promise<unknown>, over: () => Promise<boolean>) => {
      let nth = -1
      let left = -1
      while (!(await over())) {
        const { waiting, taken: there } = (await get(projectId, id)).counts
        nth = waiting + there === left ? nth + 2 : 1
        left = waiting + there
        const seen = { count: 0, at: null as string | null }
        through = dying(nth, seen)
        await go().catch(() => undefined)
        through = null
        if (seen.at !== null) died.add(seen.at)
        const [{ n }] = (await w.t.admin`select count(*)::int as n from (select kind, coalesce(name, '') from spec_documents where project_id = ${projectId} and deleted_at is null and spec_id is null group by 1, 2 having count(*) > 1) x`) as [{ n: number }]
        expect(n).toBe(0)
      }
    }
    const state = async () => (await get(projectId, id)).state
    await through_(() => goOnTaking(env, { orgId: A, takeId: id }), async () => (await state()) === 'done')
    const take = await get(projectId, id)
    expect(take.counts).toEqual({ waiting: 0, taken: 4, flagged: 0, failed: 0, back: 0, stays: 0 })
    expect(await made(projectId)).toEqual(wanted)
    await ok(api.call(P.editor, 'POST', at(projectId, `/${id}/undo`)))
    await through_(() => goOnTakingBack(env, { orgId: A, takeId: id }), async () => (await state()) === 'undone')
    expect((await get(projectId, id)).counts).toMatchObject({ back: 4, stays: 0 })
    expect(differences(before, await everything())).toEqual([])
    console.log(`died at ${died.size} different queries`)
    expect(died.size).toBeGreaterThan(40)
  }, 600_000)

  test('it is told to stop after some of them: the rest is for the next one, and nobody has to ask', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, Array.from({ length: 12 }, (_, i) => page(`n${i}`)))
    const { id } = await ok(press(projectId, answer, 12))
    const stop = new AbortController()
    const going = goOnTaking(env, { orgId: A, takeId: id, signal: stop.signal })
    while ((await get(projectId, id)).counts.taken < 3) await Bun.sleep(5)
    stop.abort()
    expect(await going).toBe('more')
    const half = await get(projectId, id)
    expect([half.state, half.counts.taken > 2 && half.counts.taken < 12]).toEqual(['working', true])
    await work(id)
    expect((await get(projectId, id)).counts.taken).toBe(12)
    // one that stands still is taken up when somebody looks at it
    const jobs = async () => Number(((await w.t.admin`select count(*)::int as n from jobs where kind = 'specs.page_takes.go_on' and payload->>'takeId' = ${id}`) as Array<{ n: number }>)[0]!.n)
    const [was] = [await jobs()]
    await w.t.admin`update page_takes set state = 'working', worked_at = ${new Date(w.clock.now - 60_000)} where id = ${id}`
    await get(projectId, id)
    await get(projectId, id)
    expect(await jobs()).toBe(was + 1)
  })

  test('the database is away for a while: it waits, and every page is there once', async () => {
    const projectId = await aProject()
    const answer = await proposed(projectId, [page('a'), page('b'), page('c')])
    const { id } = await ok(press(projectId, answer, 3))
    let calls = 0
    const refused = await whileDbAway(w.t.db, (name) => /page_takes|agent_chat/.test(name) && calls++ % 3 === 1, () => work(id))
    expect(refused.length).toBeGreaterThan(3)
    expect((await get(projectId, id)).counts.taken).toBe(3)
    calls = 0
    await ok(api.call(P.editor, 'POST', at(projectId, `/${id}/undo`)))
    await whileDbAway(w.t.db, (name) => /page_takes/.test(name) && calls++ % 3 === 1, () => work(id))
    expect((await get(projectId, id)).counts.back).toBe(3)
    expect(await titles(projectId)).toEqual([])
  })
})

// ── the lists of places ─────────────────────────────────────────────────────

test('every column of the database that leads to a document or a spec has its meaning in places.ts', async () => {
  const rows = (await w.t.admin`
    select distinct c.conrelid::regclass::text as "table", a.attname as column, c.confrelid::regclass::text as target
    from pg_constraint c cross join lateral unnest(c.conkey, c.confkey) as k(own, theirs)
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.own join pg_attribute t on t.attrelid = c.confrelid and t.attnum = k.theirs
    where c.contype = 'f' and c.confrelid in ('spec_documents'::regclass, 'specs'::regclass) and t.attname = 'id' order by 1, 2`) as Array<{ table: string; column: string; target: string }>
  const of = (target: string) => rows.filter((r) => r.target === target).map((r) => `${r.table}.${r.column}`)
  expect(of('spec_documents').filter((c) => !(c in DOCUMENT_PLACES))).toEqual([])
  expect(of('specs').filter((c) => !(c in SPEC_PLACES))).toEqual([])
  // and none that is not there any more
  const known = new Set(((await w.t.admin`select table_name || '.' || column_name as c from information_schema.columns where table_schema = 'public'`) as Array<{ c: string }>).map((r) => r.c))
  expect([...Object.keys(DOCUMENT_PLACES), ...Object.keys(SPEC_PLACES)].filter((c) => !known.has(c))).toEqual([])
})
