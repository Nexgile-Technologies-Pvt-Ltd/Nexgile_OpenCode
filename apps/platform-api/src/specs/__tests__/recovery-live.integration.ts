/**
 * WHL-4 on PostgreSQL: a long run while it works, through the real routes.
 *
 * - Who works on what and what it does now, by the last step of its answer, with the name of the thing only for whoever may open it.
 * - Six cards at most, however many areas; those that wait, all that ended, other work than areas.
 * - The finished pages with their numbers and flags, those that need somebody first; `mark` is another value when one of them is another one, and
 *   the same while only steps go by.
 * - What a running run found can be decided and asked about already; roles, another organisation, the switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AgentsAtWork, ProjectMenuCounts, SPECS_RECOVERY_REPORT_ROUTES, SPECS_RECOVERY_WORK_ROUTES, type AgentChatQuestion, type RecoveryAreaState, type RecoveryReport, type RecoveryRunState, type RecoveryWork, type RecoveryWorkPages } from '@nexgile/platform-client'
import { treeOfDraft } from '@nexgile/spec-model/product-tree'
import { addKnowledgeFile, readByOnly } from '../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { chatSubject } from '../../modules/runners/line/subjects.ts'
import { useFullDepthSwitch } from '../full-depth.ts'
import { createProjectDoc } from '../project-docs.ts'
import { decidedMeanwhile, decidedOfProject, decidedSince } from '../recovery/decided.ts'
import { quoteKeyOf } from '../recovery/source-store.ts'
import { insertAreas, insertRun, readRun, writeRun } from '../recovery/store.ts'
import { TREE_LIMITS } from '../recovery/tree-service.ts'
import { writeTree } from '../recovery/tree-store.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'editor' | 'second' | 'viewer' | 'stranger' | 'outsider'
let w: OrgsWorld
let c: TwoOrgContext
/** The application with `specs.full_depth` on; `w` itself has it off. */
let on: WorldApp
let sctx: SpecsContext
let A = ''
let git = ''
const P = {} as Record<Who, Person>

beforeAll(async () => {
  w = await orgsWorld({ closed: ['specs.full_depth'] })
  c = await twoOrgs(w, 'wrk')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'second', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`wrk-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map(Object.entries({ 'specs.full_depth': { enabled: true, allowOrgs: [A, c.orgB.id] } }))), logger: w.deps.logger })
  await flags.start()
  on = w.app({ deps: { flags } })
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  git = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '47', 'acme', 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${git}, ${A}, ${installation}, 'github', '60047', 'acme/shop', 'main', true, 'https://github.test/acme/shop', 'https://github.test/acme/shop.git', ${now})`
}, 120_000)
afterAll(async () => void (await w?.close()), 60_000)
beforeEach(() => void (w.clock.now += 61_000))

// ---- helpers ----

const ROUTES = { ...SPECS_RECOVERY_WORK_ROUTES, ...SPECS_RECOVERY_REPORT_ROUTES }
type Ids = { projectId: string; runId: string }
async function call(who: Person | null, name: keyof typeof ROUTES, ids: Ids & { orgId?: string }, body?: unknown, via: WorldApp = on): Promise<Answer> {
  const r = ROUTES[name]
  const a = await via.call(who, r.method, r.path.replace(/:(\w+)/g, (_, k: string) => (k === 'orgId' ? (ids.orgId ?? A) : (ids as unknown as Record<string, string>)[k]!)), body)
  if (a.status < 300) r.response.parse(a.body)
  return a
}
function ok<T>(a: Answer): T {
  if (a.status !== 200) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as T
}
const work = async (ids: Ids, who = P.editor) => ok<RecoveryWork>(await call(who, 'specs.recovery.work.get', ids))
const written = async (ids: Ids, who = P.editor) => ok<RecoveryWorkPages>(await call(who, 'specs.recovery.work.pages', ids))
const report = async (ids: Ids, who = P.editor) => ok<RecoveryReport>(await call(who, 'specs.recovery.report.get', ids))
const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })
const by = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const nameOf = (title: string) => title.toLowerCase().replace(/\W+/g, '-')

interface Page {
  title: string
  markdown?: string
  isDesign?: boolean
  taken?: boolean
  /** The sentence that a flag stands at. */
  flag?: string
}
interface Step {
  tool: string
  /** Seconds before now. */
  from: number
  to: number | null
  path?: string
  fileId?: string
}
interface Area {
  name?: string
  state: RecoveryAreaState
  files?: number
  features?: string[]
  pages?: Page[]
  steps?: Step[]
  /** Every step of the answer, when it has more than are kept. */
  count?: number
  questions?: AgentChatQuestion[]
  page?: { kind: 'overview' | 'part' | 'piece'; key: string; name: string }
  error?: string
}
type Made = Ids & { areas: string[]; messages: string[]; documents: Record<string, string>; pages: Record<string, string> }

const CRITERIA = `## Overview

Keeps things.

## Requirements

### REQ-BSK-001: Basket

**User story:** As a shopper, I want to keep things, so that I buy them later.

#### Acceptance criteria

1. WHEN a shopper adds a product THEN the shop SHALL keep it for 30 days
2. IF the product is sold out THEN the shop SHALL say so
3. IF the basket holds 100 products THEN the shop SHALL refuse another one
`
const step = async (messageId: string, position: number, s: Step) => {
  const at = (seconds: number) => new Date(w.clock.now - seconds * 1000)
  const [kind, id] = s.path ? ['code', git] : s.fileId ? ['knowledgeFile', s.fileId] : [null, null]
  await w.t.admin`insert into spec_agent_chat_steps (org_id, message_id, position, kind, tool, target_kind, target_id, target_path, state, started_seq, ended_seq, started_at, ended_at)
    values (${A}, ${messageId}, ${position}, ${s.path ? 'code' : 'read'}, ${s.tool}, ${kind}, ${id}, ${s.path ?? null}, ${s.to === null ? 'running' : 'done'}, ${position * 2 - 1}, ${s.to === null ? null : position * 2}, ${at(s.from)}, ${s.to === null ? null : at(s.to)})`
  await w.t.admin`update spec_agent_chat_messages set step_count = greatest(step_count, ${position}) where id = ${messageId}`
}
async function addPage(ids: Made, area: number, p: Page, i = 90): Promise<void> {
  const markdown = p.markdown ?? CRITERIA
  const messageId = ids.messages[area]!
  if (p.taken) ids.documents[p.title] = (await inOrg((tx) => createProjectDoc(tx, sctx, by(P.editor), ids.projectId, { kind: 'feature', name: nameOf(p.title), title: p.title, markdown } as never))).id
  const flags = p.flag ? { flags: [{ anchor: '', anchorText: p.flag, quote: null, kind: 'differs', says: 'The code keeps it for 10 days.', wrote: 'The page follows the handbook.', question: 'Which one holds?', answers: [], recommended: null, other: null }] } : {}
  const proposal = { id: `p${i + 1}`, kind: 'document', documentType: p.isDesign ? 'system_design' : 'feature', title: p.title, name: nameOf(p.title), summary: '', markdown, applied: null, ...flags }
  await w.t.admin`update spec_agent_chat_messages set proposals = proposals || ${[proposal]}::jsonb where id = ${messageId}`
  const id = (ids.pages[p.title] = Bun.randomUUIDv7())
  await w.t.admin`insert into recovery_documents (id, org_id, run_id, area_id, kind, name, title, title_key, message_id, proposal_id, document_id, created_at, updated_at)
    values (${id}, ${A}, ${ids.runId}, ${ids.areas[area]!}, ${proposal.documentType}, ${proposal.name}, ${p.title}, ${p.title.toLowerCase()}, ${messageId}, ${proposal.id}, ${ids.documents[p.title] ?? null}, ${new Date(w.clock.now + i)}, ${new Date(w.clock.now + i)})`
}

let n = 0
/** A run at work, as it stands when these areas are where they are. */
async function aRun(areas: Area[], state: RecoveryRunState = 'running', kind: 'write' | 'check' = 'write'): Promise<Made> {
  const at = new Date(w.clock.now - 600_000)
  const ids = await inOrg(async (tx) => {
    const { id: projectId } = await createProject(tx, sctx, by(P.owner), { name: 'Shop', key: `WK${++n}`, description: 'WHL-4', visibility: 'private' })
    for (const [who, role] of [['editor', 'editor'], ['second', 'editor'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, by(P.owner), projectId, P[who].userId, role)
    await connectRepository(tx, sctx, by(P.owner), projectId, { gitRepositoryId: git })
    const run = { id: Bun.randomUUIDv7(), projectId }
    await insertRun(tx, { ...run, kind, filesPerArea: 100, withCovered: false, withTests: false, withUnused: false, withSources: true, repositoryIds: null, budgetUsd: 25, createdBy: P.editor.userId, createdAt: at })
    const names = [...new Set(areas.flatMap((a) => a.features ?? []))]
    const tree = treeOfDraft(names.map((name, i) => ({ name, code: `F${i}`, files: 8, sentence: `What ${name} does`, places: [], differences: [] })), { newId: () => Bun.randomUUIDv7(), limits: TREE_LIMITS })
    if (names.length > 0) await writeTree(tx, run, { features: tree, read: [], leftOut: [], shared: [] }, at)
    const rows = areas.map((a, i) => ({
      id: Bun.randomUUIDv7(), position: i + 1, repositoryId: null, repositoryName: 'acme/shop', name: a.name ?? `Area ${i + 1}`, paths: [{ path: `src/${i}/`, files: a.files ?? 10 }], files: a.files ?? 10, state: a.state, reason: null, commitSha: null,
      ...(a.features ? { branch: { features: a.features.map((f) => tree.find((t) => t.name === f)!.id), neighbours: [], others: [] } } : {}), ...(a.page ? { page: a.page } : {}),
    }))
    await insertAreas(tx, run, rows as never, at)
    await writeRun(tx, { ...(await readRun(tx, run.id))!, state, startedAt: state === 'planned' ? null : at, startedBy: P.editor.userId, endedAt: state === 'done' ? new Date(w.clock.now) : null, spentUsd: 1.25 }, at)
    return { projectId, runId: run.id, areas: rows.map((r) => r.id) }
  })
  const made: Made = { ...ids, messages: [], documents: {}, pages: {} }
  for (const [i, a] of areas.entries()) {
    if (a.state === 'waiting' && !a.error) {
      made.messages.push('')
      continue
    }
    const isOver = a.state !== 'running'
    const ended = isOver ? new Date(at.getTime() + (i + 1) * 60_000) : null
    made.messages.push(await answer(made, { areaId: ids.areas[i]!, kind: 'area', ended, failed: a.error, questions: a.questions }))
    await w.t.admin`update recovery_areas set started_at = ${at}, finished_at = ${a.state === 'waiting' ? null : ended}, last_error = ${a.error ?? null}, tries = 1 where id = ${ids.areas[i]!}`
    for (const [k, s] of (a.steps ?? []).entries()) await step(made.messages[i]!, k + 1, s)
    if (a.count) await w.t.admin`update spec_agent_chat_messages set step_count = ${a.count} where id = ${made.messages[i]!}`
    for (const [k, p] of (a.pages ?? []).entries()) await addPage(made, i, p, k)
  }
  return made
}
async function answer(ids: Made, a: { areaId: string | null; kind: string; ended: Date | null; failed?: string | undefined; questions?: AgentChatQuestion[] | undefined }): Promise<string> {
  const [id, chatId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const at = new Date(w.clock.now - 600_000)
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id, created_at) values (${chatId}, ${A}, ${ids.projectId}, ${P.editor.userId}, ${at})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, questions, created_at, finished_at) values (${id}, ${A}, ${chatId}, 'agent', '', ${a.ended ? 'done' : 'streaming'}, ${a.questions ?? null}::jsonb, ${at}, ${a.ended})`
  await w.t.admin`insert into recovery_jobs (id, org_id, project_id, run_id, kind, area_id, chat_id, message_id, max_cost_usd, state, error, lease_until, started_at, finished_at, cost_usd)
    values (${Bun.randomUUIDv7()}, ${A}, ${ids.projectId}, ${ids.runId}, ${a.kind}, ${a.areaId}, ${chatId}, ${id}, 1, ${a.ended ? (a.failed ? 'failed' : 'done') : 'running'}, ${a.failed ?? null}, ${new Date(w.clock.now + 60_000)}, ${at}, ${a.ended}, ${a.ended ? 0.2 : null})`
  return id
}
const card = (r: RecoveryWork, name: string) => r.helpers.find((h) => h.name === name)!

// ---- tests ----

describe('who works on what (WHL-4)', () => {
  test('each helper with what it does now, how far it is, and the run in numbers', async () => {
    const ids = await aRun([
      { name: 'Ordering', state: 'done', features: ['Ordering'], pages: [{ title: 'Ordering' }] },
      { name: 'Paying', state: 'running', files: 4, features: ['Paying', 'Paying by card', 'Refunds'], pages: [{ title: 'Paying' }, { title: 'Paying design', isDesign: true }], steps: [{ tool: 'read_code_file', path: 'src/pay.ts', from: 90, to: 89 }, { tool: 'read_code_file', path: 'src/pay.ts', from: 80, to: 79 }, { tool: 'read_code_file', path: 'src/card.ts', from: 70, to: 69 }, { tool: 'propose_document', from: 3, to: 2 }] },
      { name: 'Returns', state: 'running', files: 10, features: ['Returns'], steps: [{ tool: 'read_code_file', path: 'src/returns/<b>ü.ts', from: 4, to: 3 }] },
      { name: 'Stock', state: 'running', features: ['Stock'], steps: [{ tool: 'search_code', from: 200, to: 199 }] },
      { name: 'Mail', state: 'waiting', features: ['Mail', 'Letters'], error: 'turn_failed' },
      { name: 'Reports', state: 'waiting', features: ['Reports'] },
      { name: 'Old things', state: 'left_out', features: ['Old things'] },
    ])
    const now = await work(ids)
    expect(now).toMatchObject({ state: 'running', spentUsd: 1.25, rules: null, features: { written: 2, all: 9 }, more: { waiting: 0, running: 0, done: 0, failed: 0 } })
    expect(now.helpers.map((h) => [h.name, h.state, h.doing?.what ?? null, h.doing?.name ?? null])).toEqual([
      ['Ordering', 'done', null, null],
      ['Paying', 'running', 'write', 'Paying by card'],
      ['Returns', 'running', 'code', 'src/returns/<b>ü.ts'],
      // its last step was minutes ago: it thinks about what it read
      ['Stock', 'running', 'think', null],
      ['Mail', 'waiting', null, null],
      ['Reports', 'waiting', null, null],
    ])
    expect(card(now, 'Ordering')).toMatchObject({ kind: 'features', pages: 1, wanted: 1, done: 100, failed: 0, error: null })
    // two of its four files, however often it read one, and one page of three
    expect(card(now, 'Paying')).toMatchObject({ pages: 1, wanted: 3, done: Math.round((0.35 * 0.5 + 0.65 / 3) * 100), endedAt: null })
    expect(card(now, 'Paying').doing!.since).toBe(new Date(w.clock.now - 3_000).toISOString())
    expect(card(now, 'Mail')).toMatchObject({ failed: 1, error: 'turn_failed', done: 0 })
    expect(Date.parse(now.at)).toBe(w.clock.now)
  })

  test('sixty areas: six cards, and the others are counted', async () => {
    const ids = await aRun(Array.from({ length: 60 }, (_, i): Area => ({ state: i < 20 ? 'done' : i < 28 ? 'running' : 'waiting' })))
    const now = await work(ids)
    expect(now.helpers).toHaveLength(6)
    expect(now.helpers.every((h) => h.state === 'running' && h.doing!.what === 'starts')).toBe(true)
    expect(now.more).toEqual({ waiting: 32, running: 2, done: 20, failed: 0 })
    expect(now.features).toEqual({ written: 0, all: null })
    expect(now.helpers[0]).toMatchObject({ name: 'Area 21', wanted: null, pages: 0, done: 0 })
  })

  test('the time of a helper is that of its work: an hour of pause between two tries is not in it (#2222)', async () => {
    const ids = await aRun([{ name: 'Ordering', state: 'done' }, { name: 'Paying', state: 'running' }, { name: 'Stock', state: 'waiting', error: 'turn_failed' }, { name: 'Mail', state: 'waiting' }])
    // its first try, five minutes long, ended an hour before the one that works now
    const before = (minutes: number) => new Date(w.clock.now - minutes * 60_000)
    const first = await answer(ids, { areaId: ids.areas[1]!, kind: 'area', ended: before(70), failed: 'turn_failed' })
    await w.t.admin`update recovery_jobs set started_at = ${before(75)} where message_id = ${first}`
    await w.t.admin`update recovery_areas set started_at = ${before(75)} where id = ${ids.areas[1]!}`
    await answer(ids, { areaId: null, kind: 'map', ended: null })
    const now = await work(ids)
    expect(now.helpers.map((h) => [h.name ?? h.kind, h.workedMs / 60_000]).toSorted()).toEqual([['Mail', 0], ['Ordering', 1], ['Paying', 15], ['Stock', 3], ['map', 10]])
  })

  test('one area; all wait; all ended; a page of the design', async () => {
    expect((await work(await aRun([{ state: 'running', steps: [{ tool: 'whoami', from: 1, to: null }] }]))).helpers).toHaveLength(1)
    const waits = await work(await aRun(Array.from({ length: 8 }, (): Area => ({ state: 'waiting' }))))
    expect(waits.helpers.map((h) => [h.state, h.startedAt])).toEqual(Array.from({ length: 6 }, () => ['waiting', null]))
    expect(waits.more.waiting).toBe(2)
    const over = await work(await aRun([{ state: 'done' }, { state: 'failed', error: 'turn_failed' }, { state: 'done' }], 'done'))
    expect(over).toMatchObject({ state: 'done', helpers: [{ state: 'done' }, { state: 'failed', error: 'turn_failed' }, { state: 'done' }] })
    const design = await work(await aRun([{ name: 'Storefront', state: 'running', page: { kind: 'part', key: 'storefront', name: 'storefront-design' }, steps: [{ tool: 'propose_document', from: 3, to: 2 }] }]))
    expect(design.helpers[0]).toMatchObject({ kind: 'part', name: 'Storefront', wanted: 1, doing: { what: 'write', name: 'Storefront' } })
  })

  test('one that waits in line for a machine, and work that belongs to no area', async () => {
    const ids = await aRun([{ state: 'running' }])
    const at = new Date(w.clock.now - 5_000)
const box = Bun.randomUUIDv7()
    await w.t.admin`insert into workspaces (id, org_id, name, owner_user_id, desired_state, state, provider) values (${box}, ${A}, 'Agent', ${P.owner.userId}, 'stopped', 'stopped', 'fake')`
    await w.t.admin`insert into workspace_line (id, org_id, workspace_id, project_id, kind, rank, subject, start_reason, actor_type, state, asked_at, seen_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${box}, ${ids.projectId}, 'chat', 3, ${chatSubject(ids.messages[0]!)}, 'chat', 'user', 'waiting', ${at}, ${at})`
    expect((await work(ids)).helpers[0]!.doing!.what).toBe('line')
    for (const kind of ['map', 'merge', 'sources']) await answer(ids, { areaId: null, kind, ended: null })
    const now = await work(ids)
    expect(now.helpers.map((h) => [h.kind, h.name === null, h.areaId === null])).toEqual([['features', false, false], ['map', true, true], ['merge', true, true], ['rest', true, true]])
    await w.t.admin`insert into rule_verdict_jobs (id, org_id, project_id, run_id, kind, verdict_ids, max_cost_usd, created_at) values (${Bun.randomUUIDv7()}, ${A}, ${ids.projectId}, ${ids.runId}, 'check', array[${Bun.randomUUIDv7()}]::uuid[], 1, ${at})`
    expect((await work(ids)).helpers.at(-1)).toMatchObject({ id: ids.runId, kind: 'check', doing: { what: 'check', since: at.toISOString() } })
  })

  test('the name of a file is only for who may open it, and the answer of more steps than are kept says nothing of the last one', async () => {
    const ids = await aRun([{ state: 'running' }, { state: 'running', pages: [{ title: 'Basket' }], steps: [{ tool: 'read_code_file', path: 'a.ts', from: 2, to: null }], count: 900 }])
    const fileId = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: ids.projectId, name: 'interview.md', createdBy: P.editor.userId, chunks: [{ path: ['Money'], text: 'words' }] })
    await step(ids.messages[0]!, 1, { tool: 'read_knowledge_file', fileId, from: 4, to: 3 })
    expect((await work(ids)).helpers.map((h) => [h.doing?.what, h.doing?.name])).toEqual([['file', 'interview.md'], ['write', null]])
    await readByOnly(w.t.admin, { orgId: A, projectId: ids.projectId, fileId, people: [P.editor.userId] })
    expect((await work(ids)).helpers[0]!.doing).toMatchObject({ what: 'file', name: 'interview.md' })
    expect((await work(ids, P.second)).helpers[0]!.doing).toMatchObject({ what: 'file', name: null })
  })
})

describe('one helper is stopped on its card (WHL-4)', () => {
  test('with the version that its card has; the others go on, what it wrote stays, and it can go on again', async () => {
    const ids = await aRun([
      { name: 'Ordering', state: 'running', features: ['Ordering', 'Returns'], pages: [{ title: 'Ordering' }] },
      { name: 'Paying', state: 'running', features: ['Paying'] },
      { name: 'Stock', state: 'running' },
    ])
    const change = (who: Person, name: string, body: object) => on.call(who, 'PATCH', `/api/v1/orgs/${A}/spec-projects/${ids.projectId}/recovery-runs/${ids.runId}/areas/${ids.areas[['Ordering', 'Paying', 'Stock'].indexOf(name)]}`, body)
    const first = card(await work(ids), 'Ordering')
    for (const who of [P.viewer, P.stranger, P.outsider]) expect((await change(who, 'Ordering', { version: first.version, stopped: true })).status).toBeGreaterThanOrEqual(403)
    // a part of the code without a tree is not stopped alone; its card has no button (`pressOf`)
    expect((await change(P.editor, 'Stock', { version: card(await work(ids), 'Stock').version, stopped: true })).status).toBe(400)
    expect((await change(P.editor, 'Ordering', { version: first.version! + 1, stopped: true })).body.error.code).toBe('version_conflict')
    await ok(await change(P.editor, 'Ordering', { version: first.version, stopped: true }))
    const stopped = await work(ids)
    expect(card(stopped, 'Ordering')).toMatchObject({ state: 'failed', error: 'canceled', pages: 1, version: first.version! + 1, doing: null })
    expect([card(stopped, 'Paying').state, card(stopped, 'Stock').state, stopped.features.written]).toEqual(['running', 'running', 1])
    await ok(await change(P.editor, 'Ordering', { version: first.version! + 1, leftOut: false }))
    expect(card(await work(ids), 'Ordering')).toMatchObject({ state: 'waiting', error: null, failed: 0, pages: 1 })
    // its answer ends with the next look of the run; nobody holds it here
  })
})

describe('the finished pages (WHL-4)', () => {
  const FLAG = 'WHEN a shopper adds a product THEN the shop SHALL keep it for 30 days'
  const three = () => aRun([
    { name: 'Basket', state: 'done', pages: [{ title: 'Basket' }, { title: 'Basket design', isDesign: true, markdown: '## Overview\n\nHow.\n' }, { title: 'Vouchers', flag: FLAG }] },
    { name: 'Paying', state: 'running', pages: [{ title: 'Paying' }] },
  ])

  test('each with what is in it, what needs somebody first, and who may read it', async () => {
    const ids = await three()
    const list = await written(ids)
    expect(list.pages.map((p) => [p.title, p.state, p.requirements, p.criteria, p.edges, p.differs, p.mayRead])).toEqual([
      ['Vouchers', 'waits', 1, 3, 2, 1, true],
      ['Basket design', 'waits', 0, 0, 0, 0, true],
      ['Basket', 'waits', 1, 3, 2, 0, true],
      ['Paying', 'writing', 1, 3, 2, 0, true],
    ])
    expect(list.pages[1]!.of).toBe(ids.pages.Basket!)
    expect(list.pages[2]).toMatchObject({ id: ids.pages.Basket!, areaId: ids.areas[0]!, documentId: null, proposal: { messageId: ids.messages[0]!, proposalId: 'p1' }, of: null })
    expect(list).toMatchObject({ written: { features: 3, designs: 1, requirements: 3, criteria: 9, edges: 6, differs: 1 }, more: 0, mark: (await work(ids)).mark })
    // it is the answer to somebody else, until a page is taken over
    expect((await written(ids, P.second)).pages.map((p) => p.mayRead)).toEqual([false, false, false, false])
    // the drafts of a run with a tree are for everybody who reads the project (WHL-3), but for what an agent wrote that got words of a closed file
    await w.t.admin`update recovery_runs set way = 'tree', tree_version = 1 where id = ${ids.runId}`
    expect((await written(ids, P.second)).pages.map((p) => p.mayRead)).toEqual([true, true, true, true])
    const fileId = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: ids.projectId, name: 'interview.md', createdBy: P.editor.userId, chunks: [{ path: ['Money'], text: 'words' }] })
    await readByOnly(w.t.admin, { orgId: A, projectId: ids.projectId, fileId, people: [P.editor.userId] })
    await w.t.admin`update spec_agent_chat_messages set given_files = array[${fileId}]::uuid[] where id = ${ids.messages[1]!}`
    expect((await written(ids, P.second)).pages.map((p) => [p.title, p.mayRead])).toEqual([['Vouchers', true], ['Basket design', true], ['Basket', true], ['Paying', false]])
    expect((await written(ids)).pages.every((p) => p.mayRead)).toBe(true)
  })

  test('the mark is another one with each page, text, comment and decision, and the same while only steps go by', async () => {
    const ids = await three()
    let last = (await work(ids)).mark
    const isNew = async () => {
      const { mark } = await work(ids)
      const changed = mark !== last
      last = mark
      return changed
    }
    await step(ids.messages[1]!, 1, { tool: 'read_code_file', path: 'a.ts', from: 2, to: 1 })
    await w.t.admin`update spec_agent_chat_messages set text = 'I read on', seq = seq + 1 where id = ${ids.messages[1]!}`
    expect(await isNew()).toBe(false)
    await addPage(ids, 1, { title: 'Refunds' }, 40)
    expect(await isNew()).toBe(true)
    await addPage(ids, 0, { title: 'Wishes', taken: true }, 41)
    expect(await isNew()).toBe(true)
    await w.t.admin`update spec_documents set revision = revision + 1 where id = ${ids.documents.Wishes!}`
    expect(await isNew()).toBe(true)
    const { lines } = await report(ids)
    const line = lines.find((l) => l.kind === 'differs')
    expect(line?.does).toBe('waiting')
    await w.t.admin`update spec_agent_chat_messages set proposals = jsonb_set(proposals, '{0,markdown}', to_jsonb('Something else entirely, and longer than it was before.'::text)) where id = ${ids.messages[1]!}`
    expect(await isNew()).toBe(true)
    // its helper has ended: the page can be taken over now
    await w.t.admin`update spec_agent_chat_messages set status = 'done', finished_at = now() where id = ${ids.messages[1]!}`
    expect(await isNew()).toBe(true)
    expect((await written(ids)).pages.filter((p) => p.state === 'writing')).toEqual([])
    expect(await isNew()).toBe(false)
  })

  test('a page that somebody took over is read by all, with its text of now; one that was deleted is gone', async () => {
    const ids = await aRun([{ state: 'running', pages: [{ title: 'Basket', taken: true }, { title: 'Cart', taken: true }] }])
    await w.t.admin`update spec_documents set markdown = ${CRITERIA.replace('3. IF the basket holds 100 products THEN the shop SHALL refuse another one\n', '')} where id = ${ids.documents.Basket!}`
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${ids.documents.Cart!}`
    const { pages, written: sums } = await written(ids, P.second)
    expect(pages.map((p) => [p.title, p.state, p.documentId, p.criteria, p.mayRead])).toEqual([['Cart', 'gone', null, 0, false], ['Basket', 'taken', ids.documents.Basket!, 2, true]])
    expect(sums).toMatchObject({ features: 1, criteria: 2 })
  })

  test('a thousand pages are counted, and the list ends', async () => {
    const ids = await aRun([{ state: 'done', pages: [{ title: 'Basket' }] }, { state: 'running' }])
    await w.t.admin`insert into recovery_documents (id, org_id, run_id, area_id, kind, name, title, title_key, message_id, proposal_id, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${ids.runId}, ${ids.areas[0]!}, 'feature', 'page-' || g, 'Page ' || g, 'page ' || g, ${ids.messages[0]!}, 'p1', now(), now() from generate_series(1, 999) g`
    const from = performance.now()
    const list = await written(ids)
    const now = await work(ids)
    expect(performance.now() - from).toBeLessThan(5_000)
    expect([list.pages.length, list.more, list.written.features, now.features.written]).toEqual([300, 700, 1000, 1000])
  })
})

describe('what waits for people while it works (WHL-4)', () => {
  const ASKS: AgentChatQuestion = { id: 'q1', kind: 'choice', text: 'Who may cancel an order after it was sent?', options: [{ id: 'a', label: 'Only the support team' }, { id: 'b', label: 'Nobody' }], recommended: 'a' } as AgentChatQuestion
  const asked = async () => {
    const ids = await aRun([{ name: 'Ordering', state: 'done', pages: [{ title: 'Ordering' }], questions: [ASKS] }, { state: 'running' }])
    const fileId = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: ids.projectId, name: 'handbook.md', createdBy: P.second.userId, chunks: [{ path: ['Money'], text: 'words' }] })
    const quote = 'A customer gets a refund within 14 days.'
    await w.t.admin`insert into recovery_promises (id, org_id, run_id, area_id, message_id, says, file_id, file_version, label, heading_path, quote, quote_key, created_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${ids.runId}, ${ids.areas[0]!}, ${ids.messages[0]!}, 'Refunds within 14 days', ${fileId}, 1, 'handbook.md', array['Shop'], ${quote}, ${quoteKeyOf({ fileId, fileVersion: 1 }, quote)}, now())`
    return ids
  }

  test('its questions and differences are read, answered and asked about already, and the run goes on', async () => {
    const ids = await asked()
    const before = await work(ids)
    const { state, early, missing, lines, counts } = await report(ids)
    expect({ state, early, missing, counts }).toEqual({ state: 'running', early: null, missing: [], counts: { differs: { open: 1, asked: 0, decided: 0 }, nobody: { open: 1, asked: 0, decided: 0 } } })
    const question = lines.find((l) => l.title === ASKS.text)!
    // the page of its area can have the answer, though nobody took it over
    expect(question).toMatchObject({ about: 'Ordering', pages: [{ title: 'Ordering', documentId: null, pageId: ids.pages.Ordering! }] })
    const body = { line: question.id, seen: question.seen, choice: 'other', optionId: 'b' }
    const [one, two] = await Promise.all([call(P.editor, 'specs.recovery.report.decide', ids, body), call(P.second, 'specs.recovery.report.decide', ids, body)])
    expect([one.status, two.status].sort()).toEqual([200, 409])
    expect([one, two].find((a) => a.status === 409)!.body.error.code).toBe('version_conflict')
    const promise = lines.find((l) => l.title === 'Refunds within 14 days')!
    expect((await call(P.editor, 'specs.recovery.report.ask', ids, { asks: [{ line: promise.id, seen: promise.seen, personId: P.second.userId }] })).status).toBe(200)
    const after = await work(ids)
    expect(after.state).toBe('running')
    expect(after.mark).not.toBe(before.mark)
    expect((await report(ids)).counts).toEqual({ differs: { open: 0, asked: 1, decided: 0 }, nobody: { open: 0, asked: 0, decided: 1 } })
  })

  test('a helper that still writes is told what people decided: all of it when it begins, and with a page what came since the last one', async () => {
    useFullDepthSwitch((orgId) => orgId === A)
    try {
      const ids = await asked()
      const [job] = await w.t.admin<{ id: string }[]>`select id from recovery_jobs where message_id = ${ids.messages[1]!}`
      const turn = { jobId: job!.id, runId: ids.runId, projectId: ids.projectId }
      const meanwhile = (proposalId: string) => inOrg((tx) => decidedMeanwhile(tx, turn, { messageId: ids.messages[1]!, proposalId, userId: P.editor.userId }))
      const all = (who = P.editor) => inOrg((tx) => decidedSince(tx, turn, who.userId, null))
      expect([await all(), await meanwhile('p1')]).toEqual([[], ''])
      const question = (await report(ids)).lines.find((l) => l.title === ASKS.text)!
      ok(await call(P.second, 'specs.recovery.report.decide', ids, { line: question.id, seen: question.seen, choice: 'other', optionId: 'b' }))
      const [told] = await all()
      expect(told).toMatchObject({ title: ASKS.text, holds: 'Nobody' })
      const words = await meanwhile('p1')
      expect(words).toContain(`- ${told!.point}: ${ASKS.text}`)
      expect(words).toContain('What holds: Nobody')
      // the page it hands in now is the one that hears it; the next one hears only what is new
      await w.t.admin`update open_points set updated_at = ${new Date(w.clock.now - 30_000)} where project_id = ${ids.projectId}`
      await addPage(ids, 1, { title: 'Basket' }, 0)
      expect(await meanwhile('p1')).not.toBe('')
      expect(await meanwhile('p2')).toBe('')
      useFullDepthSwitch(() => false)
      expect([await all(), await meanwhile('p1')]).toEqual([[], ''])
    } finally {
      useFullDepthSwitch(() => false)
    }
  })

  test('WLK-1: what the project decided under Open points before is told as well, though no page of the run rests on it; a side that is closed to the person is not', async () => {
    useFullDepthSwitch((orgId) => orgId === A)
    try {
      const ids = await asked()
      const [job] = await w.t.admin<{ id: string }[]>`select id from recovery_jobs where message_id = ${ids.messages[1]!}`
      const turn = { jobId: job!.id, runId: ids.runId, projectId: ids.projectId }
      const all = () => inOrg((tx) => decidedSince(tx, turn, P.editor.userId, null))
      const point = async (number: number, kind: string, state: string, at: number | null, more: { decision?: string; assumed?: string } = {}) => {
        const id = Bun.randomUUIDv7()
        await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, decision, assumed, decided_by, decided_at, source, created_by)
          values (${id}, ${A}, ${ids.projectId}, ${number}, ${kind}, ${state}, ${`Question ${number}`}, ${more.decision ?? null}, ${more.assumed ?? null}, ${at === null ? null : P.second.userId}, ${at === null ? null : new Date(at)}, 'person', ${P.second.userId})`
        return id
      }
      await point(41, 'contradiction', 'open', null)
      await point(42, 'contradiction', 'dismissed', w.clock.now)
      expect(await all()).toEqual([])
      await point(43, 'contradiction', 'decided', w.clock.now - 60_000, { decision: 'At most 2 percent.' })
      await point(44, 'assumption', 'confirmed', w.clock.now, { assumed: 'Five people at most.', decision: 'Five people at most.' })
      expect((await all()).map((d) => [d.point, d.title, d.holds])).toEqual([['OP-44', 'Question 44', 'Five people at most.'], ['OP-43', 'Question 43', 'At most 2 percent.']])
      // one of the run is told once
      const question = (await report(ids)).lines.find((l) => l.title === ASKS.text)!
      ok(await call(P.second, 'specs.recovery.report.decide', ids, { line: question.id, seen: question.seen, choice: 'other', optionId: 'b' }))
      expect((await all()).map((d) => d.holds)).toEqual(['Nobody', 'Five people at most.', 'At most 2 percent.'])
      expect(await inOrg((tx) => decidedOfProject(tx, ids.projectId, P.editor.userId, { since: new Date(w.clock.now - 30_000), but: new Set(['OP-44']) }))).toMatchObject([{ holds: 'Nobody' }])
    } finally {
      useFullDepthSwitch(() => false)
    }
  })

  test('the order by the agent and the file wait for the end', async () => {
    const ids = await asked()
    expect((await call(P.editor, 'specs.recovery.report.weigh', ids)).status).toBeGreaterThanOrEqual(400)
    expect(ok<{ items: unknown[] }>(await call(P.editor, 'specs.recovery.report.runs', ids)).items).toEqual([])
  })
})

describe('who may what (WHL-4)', () => {
  test('a viewer reads it; whoever is not in the project, or in another organisation, gets nothing; nor does a run that never began or only checked', async () => {
    const ids = await aRun([{ state: 'running', pages: [{ title: 'Basket' }] }])
    for (const name of ['specs.recovery.work.get', 'specs.recovery.work.pages'] as const) {
      expect([(await call(P.viewer, name, ids)).status, (await call(P.stranger, name, ids)).status, (await call(P.outsider, name, ids)).status, (await call(P.outsider, name, { ...ids, orgId: c.orgB.id })).status]).toEqual([200, 404, 404, 404])
      expect((await call(null, name, ids)).status).toBe(401)
      expect((await call(P.editor, name, { ...ids, runId: Bun.randomUUIDv7() })).status).toBe(404)
      expect((await call(P.editor, name, await aRun([{ state: 'waiting' }], 'planned'))).status).toBe(404)
      expect((await call(P.editor, name, await aRun([{ state: 'done' }], 'done', 'check'))).status).toBe(404)
      const off = await call(P.editor, name, ids, undefined, w)
      expect([off.status, off.body.error.code]).toEqual([403, 'feature_disabled'])
    }
  })
})

describe('on the home of the project and in the menu (WHL-4)', () => {
  // both are read with a transaction at hand, not with the person's flags
  const isOn = (orgId: string) => orgId === A
  beforeAll(() => useFullDepthSwitch(isOn))
  afterAll(() => useFullDepthSwitch(() => false))
  const read = async (what: 'agents-at-work' | 'menu-counts', ids: Ids, who: Person, app: WorldApp = on) => {
    const res = await app.call(who, 'GET', `/api/v1/orgs/${A}/spec-projects/${ids.projectId}/${what}`)
    expect(res.status).toBe(200)
    return res.body
  }
  const home = async (ids: Ids, who = P.editor, app?: WorldApp) => {
    const line = AgentsAtWork.parse(await read('agents-at-work', ids, who, app)).items.find((i) => i.kind === 'recovery_run')
    if (line?.kind !== 'recovery_run') throw new Error('no line of the run')
    return line
  }
  const menu = async (ids: Ids, who = P.editor, app?: WorldApp) => ProjectMenuCounts.parse(await read('menu-counts', ids, who, app)).writing

  test('three numbers, the same in both, which follow the run', async () => {
    const ids = await aRun([
      { state: 'done', features: ['Ordering'], pages: [{ title: 'Ordering' }] },
      { state: 'running', features: ['Paying', 'Refunds'], pages: [{ title: 'Paying' }, { title: 'Paying design', isDesign: true }] },
      { state: 'running', features: ['Returns'] },
      { state: 'waiting', features: ['Stock'] },
      { state: 'left_out', features: ['Old things'] },
    ])
    const writing = { written: 2, all: 5, helpers: 2 }
    for (const who of [P.editor, P.viewer]) expect([(await home(ids, who)).writing, await menu(ids, who)]).toEqual([writing, writing])
    // what a page of the run says of itself
    expect((await work(ids)).features).toEqual({ written: 2, all: 5 })
    await addPage(ids, 1, { title: 'Refunds' })
    expect([(await home(ids)).writing?.written, (await menu(ids))?.written]).toEqual([3, 3])
    // it stands: the home says how far it came, and the mark of the menu, which turns, is gone
    await w.t.admin`update recovery_runs set state = 'paused', pause = 'person' where id = ${ids.runId}`
    await w.t.admin`update recovery_jobs set state = 'done', finished_at = now() where run_id = ${ids.runId}`
    expect([(await home(ids)).writing, await menu(ids)]).toEqual([{ written: 3, all: 5, helpers: 0 }, undefined])
    await w.t.admin`update recovery_runs set state = 'done', pause = null, ended_at = now() where id = ${ids.runId}`
    expect([(await home(ids)).writing, await menu(ids)]).toEqual([undefined, undefined])
  })

  test('a run without a tree: nobody knows how many there will be; more pages than the tree has are never "6 of 5"', async () => {
    const plain = await aRun([{ state: 'running', pages: [{ title: 'Basket' }] }])
    expect([(await home(plain)).writing, await menu(plain)]).toEqual([{ written: 1, all: null, helpers: 1 }, { written: 1, all: null, helpers: 1 }])
    const more = await aRun([{ state: 'running', features: ['Basket'], pages: [{ title: 'Basket' }, { title: 'Wishes' }] }])
    expect(await menu(more)).toEqual({ written: 2, all: 2, helpers: 1 })
  })

  test('not before the go-ahead, not for a check of the code, and not without the switch', async () => {
    const planned = await aRun([{ state: 'waiting', features: ['Basket'] }], 'planned')
    const checks = await aRun([{ state: 'running' }], 'running', 'check')
    for (const ids of [planned, checks]) expect([(await home(ids)).writing, await menu(ids)]).toEqual([undefined, undefined])
    const ids = await aRun([{ state: 'running', features: ['Basket'] }])
    useFullDepthSwitch(() => false)
    try {
      expect([(await home(ids)).writing, await menu(ids)]).toEqual([undefined, undefined])
    } finally {
      useFullDepthSwitch(isOn)
    }
    expect(await menu(ids)).toEqual({ written: 0, all: 1, helpers: 1 })
  })
})
