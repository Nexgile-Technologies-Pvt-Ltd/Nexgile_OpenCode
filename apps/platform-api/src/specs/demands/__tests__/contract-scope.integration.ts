/**
 * SCP-2 through HTTP on PostgreSQL, on the made-up contract of `contract-file.ts` (40 clauses, 25 of them hand something
 * over): what a clause names and by when; how far the work on it is, by work items, by tasks and by the specs of a
 * feature; the customer's acceptance with its day and proof; an amendment that moves a day and rewords an accepted clause.
 * A list for named people alone: every way in for somebody who is not one of them, who may name them, and what is said
 * instead. What no clause asks for, and why it is done. The clauses that are due on their owner's home. Rights, the switch, and
 * the audit and activity rows (never a word of the contract). The agent is tested in test/mcp-demands.integration.ts. Run by
 * `bun run test:platform contract-scope`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { ContractScope, Demand, DEMAND_LIMITS, DemandList, DemandLists, DemandPage, DocumentDemandList, ProjectHome, SPECS_KNOWLEDGE_ROUTES, type ContractScopeItem } from '@nexgile/platform-client'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { chunkMarkdown } from '../../../knowledge/chunker.ts'
import { replaceChunks } from '../../../knowledge/ingest.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { setSpecFeatures } from '../../features.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { loadSourcesFiles } from '../../repo-sync/sources-file.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { createWorkItem } from '../../work-items/service.ts'
import { addFound, compareEdition } from '../finds.ts'
import { sectionReader } from '../source.ts'
import { requireList, sectionRows } from '../store.ts'
import { contractClauses, contractMarkdown, NEW_DAY } from './contract-file.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let collab: CollabService | undefined
/** Roles on the project; `lena` is an Editor of it too. All are editors of the organisation but its owner. */
const P = {} as Record<'owner' | 'admin' | 'editor' | 'lena' | 'commenter' | 'viewer' | 'orgEditor' | 'outsider', Person>
const ROLES = { admin: 'admin', editor: 'editor', lena: 'editor', commenter: 'commenter', viewer: 'viewer' } as const

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'contract')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.orgEditor = c.members.A.editor
  P.outsider = c.members.B.owner
  for (const who of Object.keys(ROLES) as Array<keyof typeof ROLES>) {
    P[who] = await w.signIn(`contract-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }
  const { config, deps } = w.app()
  collab = await startCollab({ db: w.t.db, config: { ...config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100 }, logger: deps.logger, authenticator: deps.authenticator, audit: deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
}, 120_000)
// the world's clock does not move by itself: two minutes on, so that each test's rate limits start again
beforeEach(() => {
  w.clock.now += 121_000
})
afterAll(async () => {
  // no word of the contract, of an acceptance or of a proof is in a log line, the audit log or the activity
  const places = {
    logs: w?.lines.join('\n') ?? '',
    audit: JSON.stringify(await w.t.admin`select details from audit_events where action like 'specs.%'`),
    activity: JSON.stringify(await w.t.admin`select data from spec_activity`),
  }
  for (const [where, text] of Object.entries(places)) for (const word of ['Exampleville', 'Order pages', 'Protocol 7']) expect([where, word, text.includes(word)]).toEqual([where, word, false])
  await collab?.close()
  await w?.close()
})

// ---- the made-up project ----

const actorOf = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const as = <T>(who: Person, fn: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(A, fn, { userId: who.userId })
const inA = <T>(fn: (tx: OrgTx) => Promise<T>) => as(P.owner, fn)
let keys = 0
async function aProject(): Promise<string> {
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, actorOf(P.owner), { name: 'Exampleville', key: `CS${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: 'SCP-2', visibility: 'private' }, { builtinSkills: false })
    for (const [who, role] of Object.entries(ROLES)) await putMember(tx, sctx, actorOf(P.owner), project.id, P[who as keyof typeof ROLES].userId, role)
    return project.id
  })
}
const CRITERIA = ['WHEN a person opens the page THE SYSTEM SHALL list the orders.', 'WHEN a person presses a heading THE SYSTEM SHALL sort the orders.', 'THE SYSTEM SHALL keep an order for ten years.']
const requirements = (criteria = CRITERIA) => `# Requirements\n\n## Introduction\n\nWords.\n\n## Requirements\n\n### Requirement 1: Orders\n\n**User Story:** As a buyer, I want to see my orders.\n\n#### Acceptance Criteria\n\n${criteria.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n`
let specs = 0
async function aSpec(projectId: string, tasks?: string): Promise<{ id: string; slug: string; title: string; requirements: string }> {
  const title = `Part ${++specs}`
  const made = await inA((tx) => createSpec(tx, sctx, actorOf(P.owner), projectId, { name: title, type: 'feature', description: '', markdown: { requirements: requirements(), ...(tasks ? { tasks } : {}) } }))
  return { id: made.spec.id, slug: made.spec.slug, title, requirements: made.documents.find((d) => d.kind === 'requirements')!.id }
}
const aFeature = async (projectId: string, title: string, parentId: string | null = null): Promise<string> => {
  const made = await inA((tx) => createProjectDoc(tx, sctx, actorOf(P.owner), projectId, { kind: 'feature', name: `f${++specs}`, title }))
  await applyServerChange(A, made.id, { kind: 'suggestions', actorUserId: P.editor.userId, ref: 'test' }, ({ doc, adapter }) => adapter.applyMarkdown(doc, `# ${title}\n\n## Rules\n\nIt is fast.\n`, 'feature', 'test'))
  if (parentId) await w.t.admin`update spec_documents set parent_id = ${parentId} where id = ${made.id}`
  return made.id
}
const itemEnv = () => ({ audit: w.deps.auditSink, now: () => w.clock.now })
const item = (projectId: string, title: string, over: Record<string, unknown> = {}) => inA((tx) => createWorkItem(tx, itemEnv(), actorOf(P.owner), projectId, { title, ...over } as never))
const setStatus = (id: string, status: string) => w.t.admin`update work_items set status = ${status}, status_id = null where id = ${id}`

/** A knowledge file with this text; `of` puts the text into a file there is, as its next version. */
async function aFile(projectId: string | null, markdown = contractMarkdown(), of?: { id: string; version: number }): Promise<string> {
  const id = of?.id ?? (await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: `contract-${crypto.randomUUID().slice(0, 8)}.docx`, createdBy: P.owner.userId, chunks: [] }))
  if (of) await w.t.admin`update knowledge_files set current_version = ${of.version} where id = ${id}`
  await w.t.db.withOrg(A, (tx) => replaceChunks(tx, { fileId: id, version: of?.version ?? 1, projectId, chunks: chunkMarkdown(markdown) }))
  return id
}

const base = (projectId: string, orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${projectId}`
interface At {
  projectId: string
  listId: string
  path: string
}
const create = (projectId: string, fileIds: string[], more: Record<string, unknown> = {}, who = P.editor) => w.call(who, 'POST', `${base(projectId)}/demand-lists`, { name: 'The contract', kind: 'contract', fileIds, ...more })
async function aList(projectId: string, fileIds: string[], more: Record<string, unknown> = {}, who = P.editor): Promise<At> {
  const res = await create(projectId, fileIds, more, who)
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 201, error: undefined })
  const { id } = DemandList.parse(res.body)
  return { projectId, listId: id, path: `${base(projectId)}/demand-lists/${id}` }
}
/** What the agent proposes for each section, as the tool stores it: the clauses with what they name. */
async function agentReads(at: At, version: 1 | 2 = 1, who = P.editor): Promise<void> {
  await as(who, async (tx) => {
    const list = await requireList(tx, at.projectId, at.listId, true)
    const actor = { userId: who.userId, source: 'agent' as const }
    for (const row of await sectionRows(tx, list.id, list.edition, { unread: true, limit: 100 })) {
      const source = await sectionReader(tx, who.userId, at.projectId)(row)
      const own = contractClauses(version).filter((d) => source.text.includes(d.text))
      const results = await addFound(tx, sctx, actor, list, row, source, own.map((d) => ({ number: d.number, quote: d.text, kind: 'must', clause: { deliverable: d.deliverable, acceptance: d.acceptance, hasPenalty: d.deliverable ? d.penalty : null, dueOn: d.due } })), 'agent')
      expect(results.filter((r) => r.result !== 'added')).toEqual([])
    }
    await compareEdition(tx, sctx, list)
  })
}
async function pages(at: At, query: string, who: Person): Promise<Demand[]> {
  const out: Demand[] = []
  for (let cursor = ''; ; ) {
    const res = await w.call(who, 'GET', `${at.path}/demands?${query}${cursor && `&cursor=${cursor}`}`)
    expect(res.status).toBe(200)
    const page = DemandPage.parse(res.body)
    out.push(...page.items)
    if (page.nextCursor === null) return out
    cursor = page.nextCursor
  }
}
const clauses = (at: At, query = 'view=listed', who = P.editor) => pages(at, query, who)
const clause = async (at: At, number: string, who = P.editor) => (await clauses(at, 'view=listed', who)).find((d) => d.number === number)!
async function acceptAll(at: At, who = P.editor): Promise<void> {
  const ids = (await clauses(at, 'view=waiting', who)).map((d) => d.id)
  for (let i = 0; i < ids.length; i += DEMAND_LIMITS.decide) expect((await w.call(who, 'POST', `${at.path}/decisions`, { decision: 'accept', demandIds: ids.slice(i, i + DEMAND_LIMITS.decide) })).status).toBe(200)
}
/** A contract the agent read and a person accepted. */
async function aContract(more: Record<string, unknown> = {}, projectId?: string, who = P.editor): Promise<At & { fileId: string }> {
  const project = projectId ?? (await aProject())
  const fileId = await aFile(project)
  const at = await aList(project, [fileId], more, who)
  await agentReads(at, 1, who)
  await acceptAll(at, who)
  return { ...at, fileId }
}
const listOf = async (at: At, who = P.editor) => DemandList.parse((await w.call(who, 'GET', at.path)).body)
const save = (at: At, d: Demand, body: Record<string, unknown>, who = P.editor) => w.call(who, 'PATCH', `${at.path}/demands/${d.id}`, { revision: d.revision, ...body })
async function saved(at: At, number: string, body: Record<string, unknown>): Promise<Demand> {
  const res = await save(at, await clause(at, number), body)
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
  return Demand.parse(res.body)
}
const link = async (at: At, number: string, documentId: string, anchor: string) => {
  const res = await w.call(P.editor, 'POST', `${at.path}/demands/${(await clause(at, number)).id}/requirements`, { documentId, anchor })
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
}
const setPeople = async (at: At, people: Person[] | null, who = P.editor, revision?: number) =>
  w.call(who, 'PUT', `${at.path}/people`, { people: people && people.map((p) => p.userId), revision: revision ?? (await w.t.admin`select revision from demand_lists where id = ${at.listId}`)[0].revision })
const csv = async (at: At, who = P.viewer) => {
  const res = await w.fetch(`${BASE}${at.path}/export.csv`, { headers: { Cookie: who.cookie } })
  expect(res.status).toBe(200)
  return res.text()
}
const problem = (res: { status: number; body: { error?: { code: string; details?: unknown } } }) => [res.status, res.body.error?.code, res.body.error?.details]

describe('what a contract says', () => {
  test('of 40 clauses, all 25 that hand something over are listed with their day', async () => {
    const projectId = await aProject()
    const at = await aList(projectId, [await aFile(projectId)])
    await agentReads(at)
    // before anybody accepted them they show what was found, and count for nothing
    const found = await clauses(at, 'view=waiting')
    expect(found).toHaveLength(40)
    expect(found.find((d) => d.number === '2.10')).toMatchObject({ dueOn: '2027-05-21', clause: { deliverable: 'Order pages', delivery: 'not_started', accepted: null } })
    expect((await listOf(at)).delivery).toEqual({ total: 0, not_started: 0, in_work: 0, done: 0, accepted: 0 })
    await acceptAll(at)

    const named = await clauses(at, 'view=listed&deliverable=named')
    const wanted = contractClauses().filter((d) => d.deliverable !== null)
    expect(wanted).toHaveLength(25)
    expect(named.map((d) => ({ number: d.number, text: d.text, deliverable: d.clause!.deliverable, due: d.dueOn, acceptance: d.clause!.acceptance, penalty: d.clause!.hasPenalty }))).toEqual(wanted.map((d) => ({ ...d })))
    expect((await listOf(at)).delivery).toEqual({ total: 25, not_started: 25, in_work: 0, done: 0, accepted: 0 })
    // the words of what is handed over are found too, each word on its own
    expect((await clauses(at, 'view=listed&q=security%20REPORT')).map((d) => d.number)).toEqual(['2.16'])
    expect((await clauses(at, 'view=listed&q=sign-on%20single')).map((d) => d.number)).toEqual(['3.2'])
    expect(await clauses(at, 'view=listed&q=mobile%20app')).toEqual([])
  })

  test('a person who takes the places by hand gets the days, and fills in the rest; an unknown day is refused', async () => {
    const projectId = await aProject()
    const at = await aList(projectId, [await aFile(projectId)])
    expect((await w.call(P.editor, 'POST', `${at.path}/sections/read`, { sectionIds: null, take: 'places' })).body).toMatchObject({ found: 40 })
    // the agent looks at the section again and says what each clause hands over
    await as(P.editor, async (tx) => {
      const list = await requireList(tx, projectId, at.listId, true)
      const [, row] = await sectionRows(tx, list.id, list.edition)
      const source = await sectionReader(tx, P.editor.userId, projectId)(row!)
      const [first, second] = contractClauses().filter((d) => d.deliverable !== null)
      const named = (d: NonNullable<typeof first>, due: string | null) => ({ number: d.number, quote: d.text, kind: 'must' as const, clause: { deliverable: d.deliverable, acceptance: null, hasPenalty: null, dueOn: due } })
      const results = await addFound(tx, sctx, { userId: P.editor.userId, source: 'agent' }, list, row!, source, [named(first!, first!.due), named(second!, '2031-01-01')], 'agent')
      expect(results).toMatchObject([{ result: 'exists' }, { result: 'refused', problem: 'date_not_found' }])
    })
    await acceptAll(at)
    const days = contractClauses().map((d) => d.due)
    expect((await clauses(at)).map((d) => d.dueOn)).toEqual(days)
    expect((await clauses(at)).filter((d) => d.clause!.deliverable !== null).map((d) => d.number)).toEqual(['2.1'])
    const done = await saved(at, '2.2', { deliverable: 'List of roles', acceptance: 'Two people read it.\r\nBoth agree.', hasPenalty: true })
    expect(done.clause).toMatchObject({ deliverable: 'List of roles', acceptance: 'Two people read it.\nBoth agree.', hasPenalty: true })
    expect((await saved(at, '2.2', { deliverable: '', acceptance: null, hasPenalty: null })).clause).toMatchObject({ deliverable: null, acceptance: null, hasPenalty: null })
  })

  test('how far a clause is follows from the work on the requirements that answer it', async () => {
    const at = await aContract()
    const spec = await aSpec(at.projectId)
    await link(at, '2.10', spec.requirements, '1.1')
    await link(at, '2.11', spec.requirements, '1')
    const far = async (...numbers: string[]) => {
      const all = await clauses(at)
      return numbers.map((n) => all.find((d) => d.number === n)!.clause!).map((x) => [x.delivery, x.work.done, x.work.total])
    }
    // linked, and nobody plans the work yet
    expect(await far('2.10', '2.11', '2.12')).toEqual([['not_started', 0, 0], ['not_started', 0, 0], ['not_started', 0, 0]])
    const list = await item(at.projectId, 'List the orders', { specId: spec.id, requirementIds: ['1.1'] })
    const sort = await item(at.projectId, 'Sort the orders', { specId: spec.id, requirementIds: ['1.2'] })
    const gone = await item(at.projectId, 'Not needed', { specId: spec.id, requirementIds: ['1.1'] })
    await setStatus(gone.id, 'canceled')
    expect(await far('2.10', '2.11')).toEqual([['not_started', 0, 1], ['not_started', 0, 2]])
    await setStatus(list.id, 'in_progress')
    expect(await far('2.10', '2.11')).toEqual([['in_work', 0, 1], ['in_work', 0, 2]])
    await setStatus(list.id, 'done')
    // the criterion is done; the requirement it is in has more to do
    expect(await far('2.10', '2.11')).toEqual([['done', 1, 1], ['in_work', 1, 2]])
    expect((await clauses(at, 'view=listed&delivery=done')).map((d) => d.number)).toEqual(['2.10'])
    expect((await clauses(at, 'view=listed&delivery=in_work')).map((d) => d.number)).toEqual(['2.11'])
    expect(await clauses(at, 'view=listed&delivery=not_started')).toHaveLength(38)
    expect((await listOf(at)).delivery).toEqual({ total: 25, not_started: 23, in_work: 1, done: 1, accepted: 0 })
    await setStatus(sort.id, 'done')
    expect(await far('2.11')).toEqual([['done', 2, 2]])
    // refused by us, it is not to be delivered
    await saved(at, '2.12', { state: 'refused', reason: 'Not in this phase.' })
    expect((await listOf(at)).delivery).toMatchObject({ total: 24 })
    expect((await clauses(at, 'view=listed&deliverable=named')).map((d) => d.number)).not.toContain('2.12')
  })

  test('without work items the tasks count, and a place of a feature counts all work of the specs that change it', async () => {
    const at = await aContract()
    const spec = await aSpec(at.projectId, '# Tasks\n\n- [x] 1. List\n  - _Requirements: 1.1_\n- [ ] 2. Sort\n  - _Requirements: 1.2_\n')
    await link(at, '2.10', spec.requirements, '1.1')
    await link(at, '2.11', spec.requirements, '1.2')
    const feature = await aFeature(at.projectId, 'Orders')
    await inA((tx) => setSpecFeatures(tx, sctx, actorOf(P.owner), spec.id, [feature]))
    await link(at, '2.12', feature, '#rules')
    const all = await clauses(at)
    expect(['2.10', '2.11', '2.12'].map((n) => all.find((d) => d.number === n)!.clause!).map((x) => [x.delivery, x.work.done, x.work.total])).toEqual([['done', 1, 1], ['not_started', 0, 1], ['in_work', 1, 2]])
  })

  test('that the customer accepted it is said by a person, with its day and its proof', async () => {
    const at = await aContract()
    const today = new Date(w.clock.now).toISOString().slice(0, 10)
    const d = await saved(at, '2.1', { accepted: { on: today, proof: 'Protocol 7, signed by both sides' } })
    expect(d.clause).toMatchObject({ delivery: 'accepted', accepted: { on: today, proof: 'Protocol 7, signed by both sides', byName: expect.any(String) } })
    expect((await listOf(at)).delivery).toMatchObject({ total: 25, accepted: 1, not_started: 24 })
    expect((await clauses(at, 'view=listed&delivery=accepted')).map((x) => x.number)).toEqual(['2.1'])
    // another person changes something else: who accepted it stays
    const [who] = await w.t.admin`select accepted_by as by, accepted_at as at from demand_answers where demand_id = ${d.id}`
    expect((await save(at, d, { answer: 'Handed over in time.' }, P.lena)).status).toBe(200)
    expect((await w.t.admin`select accepted_by as by, accepted_at as at from demand_answers where demand_id = ${d.id}`)[0]).toEqual(who)
    expect(who.by).toBe(P.editor.userId)

    const other = await clause(at, '2.2')
    const later = new Date(w.clock.now + 3 * 86_400_000).toISOString().slice(0, 10)
    expect(problem(await save(at, other, { accepted: { on: later, proof: 'Soon' } }))).toMatchObject([400, 'validation_failed', [{ path: 'accepted.on' }]])
    for (const accepted of [{ on: today }, { on: today, proof: '' }, { on: today, proof: '  ' }, { on: '2027-02-30', proof: 'x' }, { on: today, proof: 'x'.repeat(DEMAND_LIMITS.proofChars + 1) }]) expect((await save(at, other, { accepted })).status).toBe(400)
    expect((await save(at, other, { accepted: { on: today, proof: '验收 ✅'.repeat(10) } })).status).toBe(200)
    expect((await saved(at, '2.1', { accepted: null })).clause).toMatchObject({ delivery: 'not_started', accepted: null })

    // two people at once: one of them is told
    const both = await clause(at, '2.3')
    const at2 = await Promise.all([P.editor, P.lena].map((p) => save(at, both, { accepted: { on: today, proof: p.userId } }, p)))
    expect(at2.map((r) => r.status).sort()).toEqual([200, 409])
  })

  test('only a contract has all this', async () => {
    const projectId = await aProject()
    const at = await aList(projectId, [await aFile(projectId)], { kind: 'tender' })
    await agentReads(at)
    await acceptAll(at)
    const all = await clauses(at)
    expect(all.filter((d) => d.clause !== null || d.dueOn !== null)).toEqual([])
    expect((await listOf(at)).delivery).toBeNull()
    for (const body of [{ deliverable: 'x' }, { acceptance: null }, { hasPenalty: true }, { accepted: { on: '2027-01-01', proof: 'x' } }]) expect(problem(await save(at, all[0]!, body))).toMatchObject([400, 'validation_failed', [{ path: Object.keys(body)[0]! }]])
    // it becomes one: its clauses can be filled in from now on
    const list = await listOf(at)
    expect((await w.call(P.editor, 'PATCH', at.path, { kind: 'contract', revision: list.revision })).body.delivery).toMatchObject({ total: 0 })
    expect((await saved(at, '2.1', { deliverable: 'Project plan' })).clause).toMatchObject({ deliverable: 'Project plan' })
  })

  test('an amendment: a moved day is taken over, and a clause that changed after it was accepted is open again and says so', async () => {
    const at = await aContract()
    await saved(at, '2.10', { ownerUserId: P.lena.userId, answer: 'We plan it.' })
    await saved(at, '3.1', { state: 'met', reason: 'Measured every day.', accepted: { on: '2026-12-01', proof: 'Protocol 7' } })
    await saved(at, '3.5', { state: 'met', reason: 'Checked.', accepted: { on: '2026-12-02', proof: 'Protocol 8' } })
    await aFile(at.projectId, contractMarkdown(2), { id: at.fileId, version: 2 })
    expect((await w.call(P.editor, 'POST', `${at.path}/editions`, { fileIds: [at.fileId], revision: (await listOf(at)).revision })).status).toBe(200)
    await agentReads(at, 2)
    expect((await listOf(at)).comparison).toMatchObject({ ready: true, changed: 2, added: 1, dropped: 0 })
    await acceptAll(at)
    expect(await clause(at, '2.10')).toMatchObject({ dueOn: NEW_DAY, ownerUserId: P.lena.userId, answer: 'We plan it.', change: 'changed', clause: { deliverable: 'Order pages' } })
    expect(await clause(at, '3.1')).toMatchObject({ state: 'open', note: 'demand_changed', noteDetail: '2026-12-01 Protocol 7', clause: { accepted: null } })
    expect(await clause(at, '3.5')).toMatchObject({ state: 'met', note: null, clause: { accepted: { on: '2026-12-02', proof: 'Protocol 8' } } })
    expect(await clause(at, '4.5')).toMatchObject({ change: 'new', dueOn: null })
  })

  test('#1118: an amendment that comes as a further file changes the clause it says again, instead of adding a second one', async () => {
    const reworded = contractClauses(2).find((c) => c.number === '3.1')!.text
    const further = `# Amendment 1\n\n3.1 ${reworded}\n\n4.5 ${contractClauses(2).find((c) => c.number === '4.5')!.text}`
    const amended = async () => {
      const at = await aContract()
      await saved(at, '3.1', { state: 'met', reason: 'Measured every day.', accepted: { on: '2026-12-01', proof: 'Protocol 7' } })
      const amendment = await aFile(at.projectId, further)
      expect((await w.call(P.editor, 'POST', `${at.path}/editions`, { fileIds: [at.fileId, amendment], revision: (await listOf(at)).revision })).status).toBe(200)
      await agentReads(at, 2)
      return { at, amendment }
    }
    const { at, amendment } = await amended()
    // the chapters of the contract stayed as they were and were not read again: only the amendment was
    expect((await listOf(at)).comparison).toMatchObject({ ready: true, same: contractClauses().length - 1, changed: 1, added: 1, dropped: 0 })
    expect((await clauses(at, 'view=waiting')).map((d) => `${d.number} ${d.pending}`).sort()).toEqual(['3.1 change', '4.5 add'])
    await acceptAll(at)
    expect((await clauses(at)).filter((d) => d.number === '3.1')).toHaveLength(1)
    expect(await clause(at, '3.1')).toMatchObject({ text: reworded, fileId: amendment, change: 'changed', state: 'open', note: 'demand_changed', noteDetail: '2026-12-01 Protocol 7', clause: { accepted: null } })
    expect(await clause(at, '4.5')).toMatchObject({ change: 'new', fileId: amendment })

    // "Keep the old words": the clause stays as it was, in the contract, and is not doubled
    const kept = await amended()
    const change = (await clauses(kept.at, 'view=waiting')).find((d) => d.pending === 'change')!
    expect((await w.call(P.editor, 'POST', `${kept.at.path}/decisions`, { decision: 'decline', demandIds: [change.id] })).status).toBe(200)
    expect((await clauses(kept.at)).filter((d) => d.number === '3.1')).toHaveLength(1)
    expect(await clause(kept.at, '3.1')).toMatchObject({ text: contractClauses().find((c) => c.number === '3.1')!.text, fileId: kept.at.fileId, state: 'met', note: null, clause: { accepted: { on: '2026-12-01', proof: 'Protocol 7' } } })
  })

  test('the export of a contract has what its clauses name, and one of a tender has not', async () => {
    const at = await aContract()
    await saved(at, '2.1', { accepted: { on: '2026-12-01', proof: '=Protocol 7' }, ownerUserId: P.lena.userId })
    const rows = (await csv(at)).split('\r\n')
    expect(rows[0]).toContain('Deliverable,Delivery,Accepted on,Proof,How it is accepted,Penalty')
    expect(rows[6]).toContain('2027-01-15')
    expect(rows[6]).toEndWith(`,Project plan,Accepted,2026-12-01,'=Protocol 7,signed by the project lead of the customer,No`)
    expect(rows[1]).toEndWith(',,,,,,')
    const tender = await aList(at.projectId, [await aFile(at.projectId)], { kind: 'tender' })
    expect(await csv(tender)).not.toContain('Deliverable')
  })
})

describe('a list for named people', () => {
  test('somebody who is not one of them finds no word of it, whatever their role and whichever way they ask', async () => {
    const at = await aContract({ people: [P.lena.userId] })
    const spec = await aSpec(at.projectId)
    await link(at, '3.2', spec.requirements, '1.1')
    const files = `/api/v1/orgs/${A}/knowledge/${at.fileId}`
    const word = 'Exampleville'
    const open = await aFile(at.projectId, '# Trains\n\nThe town has a railway station.')
    await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, file_id, file_version, quote, quote_sha256, origin, source, activated_at, created_by)
      select gen_random_uuid(), ${A}, ${at.projectId}, ${spec.requirements}, '1.1', 'Orders', 'knowledge', ${at.fileId}, 1, 'People must sign in with single sign-on', encode(sha256('x'), 'hex'), 'named', 'person', now(), ${P.editor.userId}`
    /** Everything of the list a person can ask for: [method, path, body]. */
    const own: Array<[string, string, unknown?]> = [
      ['GET', at.path], ['GET', `${at.path}/sections`], ['GET', `${at.path}/demands`], ['GET', `${at.path}/export.csv`], ['GET', `${at.path}/workbook?fileId=${at.fileId}`],
      // every route that reads a file, also those that come after this test
      ...Object.values(SPECS_KNOWLEDGE_ROUTES).filter((r) => r.method === 'GET' && r.path.includes('/:fileId')).map((r): [string, string] => ['GET', r.path.replace(':orgId', A).replace(':fileId', at.fileId).replace(':otherId', open).replace(/:(version|page)/, '1').replace(':key', 'a'.repeat(32))]),
      ['PATCH', files, { name: 'x' }], ['GET', `/api/v1/orgs/${A}/knowledge/${open}/copies/${at.fileId}`],
      ['POST', `${at.path}/sections/read`, { sectionIds: null, take: 'none' }], ['POST', `${at.path}/demands`, { sectionId: null, number: null, text: 'x', kind: 'must' }], ['PATCH', at.path, { name: 'x', revision: 1 }],
      ['POST', `${at.path}/editions`, { fileIds: [at.fileId], revision: 1 }], ['DELETE', files],
    ]
    // the organisation's owner owns the project too: a role is no way in
    for (const who of [P.owner, P.admin, P.commenter, P.viewer]) {
      for (const [method, path, body] of own) {
        const res = await w.call(who, method, path, body)
        expect([who.email, method, path, res.status === 404 || res.status === 403, JSON.stringify(res.body).includes(word)]).toEqual([who.email, method, path, true, false])
        if (method === 'GET') expect([path, res.status]).toEqual([path, 404])
      }
      expect(DemandLists.parse((await w.call(who, 'GET', `${base(at.projectId)}/demand-lists`)).body).items).toEqual([])
      const knowledge = await w.call(who, 'GET', `${base(at.projectId)}/knowledge`)
      expect([knowledge.status, JSON.stringify(knowledge.body).includes(at.fileId)]).toEqual([200, false])
      const search = await w.call(who, 'GET', `${base(at.projectId)}/knowledge/search?q=${encodeURIComponent('single sign-on directory')}`)
      expect([search.status, JSON.stringify(search.body).includes('SAML')]).toEqual([200, false])
      const marks = DocumentDemandList.parse((await w.call(who, 'GET', `/api/v1/orgs/${A}/documents/${spec.requirements}/demands`)).body)
      expect(marks).toEqual({ items: [], limited: [{ anchor: '1.1', anchorText: expect.any(String), kind: 'contract' }] })
      const sources = await w.call(who, 'GET', `/api/v1/orgs/${A}/documents/${spec.requirements}/sources`)
      expect([sources.status, JSON.stringify(sources.body).includes('single sign-on'), JSON.stringify(sources.body).includes('contract-')]).toEqual([200, false, false])
    }
    // the people of the list see all of it
    for (const who of [P.editor, P.lena]) {
      for (const [method, path] of own.filter((o) => o[0] === 'GET' && (o[1].startsWith(at.path) ? !o[1].includes('workbook') : [files, `${files}/quotes`, `${files}/text`].includes(o[1])))) expect([path, (await w.call(who, method, path)).status]).toEqual([path, 200])
      expect(JSON.stringify((await w.call(who, 'GET', `${base(at.projectId)}/knowledge/search?q=${encodeURIComponent('single sign-on directory')}`)).body)).toContain('SAML')
      expect(DocumentDemandList.parse((await w.call(who, 'GET', `/api/v1/orgs/${A}/documents/${spec.requirements}/demands`)).body)).toMatchObject({ items: [{ number: '3.2' }], limited: [] })
      expect(JSON.stringify((await w.call(who, 'GET', `/api/v1/orgs/${A}/documents/${spec.requirements}/sources`)).body)).toContain('single sign-on')
    }
    // the project's repository is read by more people than the list: the export names neither the file nor its words
    const exported = (await w.t.db.withOrg(A, (tx) => loadSourcesFiles(tx, at.projectId, [spec.id]))).get(spec.id)!
    expect([exported.includes('single sign-on'), exported.includes('contract-'), exported.includes('"restricted": true')]).toEqual([false, false, true])
    expect((await w.t.admin`select count(*)::int as n from demands where list_id = ${at.listId}`)[0]).toEqual({ n: 40 })
  })

  test('a service token is nobody by name, whoever made it', async () => {
    const at = await aContract({ people: [P.lena.userId] })
    const seen = (isServiceToken: boolean) => w.t.db.withOrg(A, async (tx) => (await tx.named('test.files')`select id from knowledge_files where id = ${at.fileId}`).length, { userId: P.editor.userId, isServiceToken })
    expect([await seen(false), await seen(true)]).toEqual([1, 0])
  })

  test('who manages the project is told that there is one and names its people; an Editor who is not on it is told nothing', async () => {
    const at = await aContract({ people: [] })
    expect((await listOf(at)).people).toEqual([{ userId: P.editor.userId, name: expect.any(String) }])
    const lists = async (who: Person) => DemandLists.parse((await w.call(who, 'GET', `${base(at.projectId)}/demand-lists`)).body)
    const { revision } = await listOf(at)
    for (const who of [P.owner, P.admin]) expect((await lists(who)).limited).toEqual([{ id: at.listId, name: 'The contract', kind: 'contract', people: [{ userId: P.editor.userId, name: expect.any(String) }], revision }])
    for (const who of [P.lena, P.commenter, P.viewer, P.editor]) expect((await lists(who)).limited).toEqual([])

    // who is not one of them and may not manage the project gets the same answer as for no list at all
    expect(problem(await setPeople(at, [P.lena], P.lena))).toEqual(problem(await w.call(P.lena, 'PUT', `${base(at.projectId)}/demand-lists/${crypto.randomUUID()}/people`, { people: [P.lena.userId], revision: 1 })))
    for (const who of [P.commenter, P.viewer]) expect((await setPeople(at, [who], who)).status).toBe(403)
    // an Admin names somebody else, and still cannot open it
    const named = await setPeople(at, [P.editor, P.lena], P.admin)
    expect([named.status, named.body]).toEqual([200, { list: null }])
    expect((await w.call(P.admin, 'GET', at.path)).status).toBe(404)
    expect((await listOf(at, P.lena)).people).toHaveLength(2)
    // one of the people takes themself off
    const left = await setPeople(at, [P.lena], P.editor)
    expect([left.status, left.body]).toEqual([200, { list: null }])
    expect((await w.call(P.editor, 'GET', at.path)).status).toBe(404)
    // the last one cannot be taken off, a stranger cannot be named, and an old page is refused
    expect((await setPeople(at, [], P.lena)).status).toBe(400)
    expect(problem(await setPeople(at, [P.lena, P.orgEditor], P.lena))).toMatchObject([400, 'validation_failed', [{ path: 'people[0]' }]])
    expect(problem(await setPeople(at, [P.lena, P.outsider], P.admin))).toMatchObject([400, 'validation_failed', [{ path: 'people[0]' }]])
    expect(problem(await setPeople(at, [P.lena, P.admin], P.lena, 1))).toEqual([409, 'stale_revision', { revision: (await listOf(at, P.lena)).revision }])
    // the same people again change nothing
    const before = (await listOf(at, P.lena)).revision
    expect((await setPeople(at, [P.lena], P.lena)).body).toMatchObject({ list: { revision: before } })
    // open to everybody again
    expect((await setPeople(at, null, P.lena)).body).toMatchObject({ list: { people: null } })
    expect((await listOf(at, P.viewer)).people).toBeNull()
    expect((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/knowledge/${at.fileId}`)).status).toBe(200)

    const verbs = await w.t.admin`select data from spec_activity where object_id = ${at.listId} and verb = 'specs.demand_list.people_changed' order by id`
    expect(verbs.map((v: { data: unknown }) => v.data)).toEqual([
      { project_id: at.projectId, is_limited: true, people: 2, added: 1, removed: 0 },
      { project_id: at.projectId, is_limited: true, people: 1, added: 0, removed: 1 },
      { project_id: at.projectId, is_limited: false, people: 0, added: 0, removed: 0 },
    ])
  })

  test('a list whose people all left the project or the organisation can be given to others', async () => {
    const at = await aContract({ people: [] }, undefined, P.lena)
    await w.t.admin`delete from spec_project_members where project_id = ${at.projectId} and user_id = ${P.lena.userId}`
    expect((await setPeople(at, [P.lena, P.editor], P.admin)).status).toBe(200)
    expect((await setPeople(at, [P.editor], P.admin)).status).toBe(200)
    expect((await listOf(at)).people).toEqual([{ userId: P.editor.userId, name: expect.any(String) }])
  })

  test('a file is kept from others only by who manages it, and lists of the same file go together', async () => {
    const projectId = await aProject()
    const shared = await aFile(null)
    // an Editor of one project hides no file of the whole organisation, and nothing is stored
    expect(problem(await create(projectId, [shared], { people: [P.lena.userId] }))).toMatchObject([422, 'demands_refused', { problem: 'file_shared' }])
    expect(await w.t.admin`select id from demand_lists where project_id = ${projectId}`).toHaveLength(0)
    const open = await aList(projectId, [shared])
    expect(problem(await setPeople(open, [P.editor]))).toMatchObject([422, 'demands_refused', { problem: 'file_shared' }])
    // its owner can, and the list that was open goes with it
    const kept = await aList(projectId, [shared], { name: 'For two', people: [P.lena.userId] }, P.owner)
    expect((await w.call(P.editor, 'GET', open.path)).status).toBe(404)
    expect((await listOf(open, P.owner)).people!.map((p) => p.userId).sort()).toEqual([P.owner.userId, P.lena.userId].sort())

    // a further list of the file begins with the people who can read it
    const further = await aList(projectId, [shared], { name: 'Read again' }, P.lena)
    expect((await listOf(further, P.lena)).people!.map((p) => p.userId).sort()).toEqual([P.owner.userId, P.lena.userId].sort())
    // somebody who sees only one of them cannot open the file to everybody
    expect((await setPeople(kept, [P.owner], P.owner)).status).toBe(200)
    expect(problem(await setPeople(open, null, P.lena))).toMatchObject([422, 'demands_refused', { problem: 'file_limited' }])
    expect((await setPeople(open, null, P.owner)).status).toBe(200)
    for (const at of [open, kept, further]) expect((await listOf(at, P.viewer)).people).toBeNull()

    // a file added to a limited list is read by its people alone from then on
    const annex = await aFile(projectId, '# Annex\n\n9.1 The supplier must train the users.')
    const own = await aList(projectId, [await aFile(projectId, '# Letter\n\n8.1 The supplier must be on site.')], { people: [] })
    expect((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/knowledge/${annex}`)).status).toBe(200)
    const files = (await listOf(own)).files.map((f) => f.fileId)
    expect((await w.call(P.editor, 'POST', `${own.path}/editions`, { fileIds: [...files, annex], revision: (await listOf(own)).revision })).status).toBe(200)
    expect((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/knowledge/${annex}`)).status).toBe(404)
    // deleted, its files are there for everybody again
    expect((await setPeople(own, [P.editor, P.admin])).status).toBe(200)
    expect((await w.call(P.admin, 'DELETE', own.path)).status).toBe(204)
    expect((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/knowledge/${annex}`)).status).toBe(200)
  })

  test('two people who limit and make lists of one file in the same moment leave none open', async () => {
    const projectId = await aProject()
    const fileId = await aFile(projectId)
    const first = await aList(projectId, [fileId])
    const made = await Promise.all([setPeople(first, [P.editor]), create(projectId, [fileId], { name: 'B' }), create(projectId, [fileId], { name: 'C' }, P.lena), create(projectId, [fileId], { name: 'D', people: [] })])
    // whoever came after the limit no longer has the file
    expect(made.map((r) => r.status).filter((s) => ![200, 201, 422, 409].includes(s))).toEqual([])
    expect(await w.t.admin`select name from demand_lists where project_id = ${projectId} and not is_limited`).toHaveLength(0)
    expect(DemandLists.parse((await w.call(P.viewer, 'GET', `${base(projectId)}/demand-lists`)).body).items).toEqual([])
  })

  test('a clause of it is looked after by one of its people alone', async () => {
    const at = await aContract({ people: [P.lena.userId] })
    const d = await clause(at, '2.1')
    expect(problem(await save(at, d, { ownerUserId: P.admin.userId }))).toMatchObject([400, 'validation_failed', [{ path: 'ownerUserId', message: 'is not one of the people the list is for' }]])
    expect((await w.call(P.editor, 'POST', `${at.path}/changes`, { changes: [{ demandId: d.id, revision: 0, ownerUserId: P.viewer.userId }] })).status).toBe(400)
    expect((await saved(at, '2.1', { ownerUserId: P.lena.userId })).ownerUserId).toBe(P.lena.userId)
  })
})

describe('what stands outside the contract', () => {
  const scope = async (projectId: string, query = '', who = P.viewer) => ContractScope.parse((await w.call(who, 'GET', `${base(projectId)}/contract-scope${query}`)).body)
  const titles = (items: ContractScopeItem[]) => items.map((i) => [i.type, i.title])
  const mark = (projectId: string, items: Array<{ type: string; id: string }>, kind: string | null, more: Record<string, unknown> = {}, who = P.editor) => w.call(who, 'PUT', `${base(projectId)}/contract-scope/marks`, { items, mark: kind, ...more })

  test('a spec without a clause is there until a person says why it is done', async () => {
    const projectId = await aProject()
    const [asked, extra] = [await aSpec(projectId), await aSpec(projectId)]
    // without a contract nothing is outside of one
    expect(await scope(projectId)).toEqual({ enabled: true, hasContract: false, counts: { open: 0, goodwill: 0, change_request: 0, internal: 0 }, items: [], total: 0, nextCursor: null })
    const at = await aContract({}, projectId)
    expect(titles((await scope(projectId)).items)).toEqual([['spec', extra.title], ['spec', asked.title]])
    await link(at, '2.10', asked.requirements, '1.1')
    await item(projectId, 'Build it', { specId: extra.id, requirementIds: ['1.1'] })
    const open = await scope(projectId)
    expect(open.items).toEqual([{ type: 'spec', id: extra.id, title: extra.title, ref: extra.slug, openItems: 1, mark: null }])
    expect(open).toMatchObject({ counts: { open: 1 }, total: 1 })

    expect((await mark(projectId, [{ type: 'spec', id: extra.id }], 'goodwill')).body).toMatchObject({ marked: 1, skipped: 0 })
    expect((await scope(projectId)).items).toEqual([])
    expect((await scope(projectId, '?view=goodwill')).items).toMatchObject([{ id: extra.id, mark: { kind: 'goodwill', changeRequest: null, byName: expect.any(String) } }])
    // the same again is skipped, another reason replaces it, and it can be taken back
    expect((await mark(projectId, [{ type: 'spec', id: extra.id }], 'goodwill')).body).toEqual({ marked: 0, skipped: 1, changed: [] })
    expect((await mark(projectId, [{ type: 'spec', id: extra.id }], 'internal')).body).toMatchObject({ marked: 1, skipped: 0 })
    expect((await scope(projectId)).counts).toEqual({ open: 0, goodwill: 0, change_request: 0, internal: 1 })
    expect((await mark(projectId, [{ type: 'spec', id: extra.id }], null)).body).toMatchObject({ marked: 1, skipped: 0 })
    expect((await scope(projectId)).total).toBe(1)

    // a refused clause asks for nothing, and one that is no demand or has no requirement neither
    for (const [state, total] of [['refused', 2], ['partly_met', 1], ['not_a_demand', 2], ['open', 1]] as const) {
      await saved(at, '2.10', { state, reason: 'Said so.' })
      expect([state, (await scope(projectId)).total]).toEqual([state, total])
    }
    const clause = (await clauses(at, 'view=listed&q=2.10')).find((d) => d.number === '2.10')!
    expect((await w.call(P.editor, 'DELETE', `${base(projectId)}/demand-lists/${at.listId}/demands/${clause.id}/requirements/${clause.requirements[0]!.id}`)).status).toBeLessThan(300)
    expect((await scope(projectId)).total).toBe(2)
  })

  test('a change request brings it: the mark names one of the project', async () => {
    const at = await aContract()
    const spec = await aSpec(at.projectId)
    const items = [{ type: 'spec', id: spec.id }]
    const made = await w.call(P.editor, 'POST', `${base(at.projectId)}/change-requests`, { title: 'Sort by date', why: 'They asked.' })
    expect(made.status).toBe(201)
    const number = made.body.request.number as number
    expect((await mark(at.projectId, items, 'change_request', { changeRequest: number })).body).toMatchObject({ marked: 1, skipped: 0 })
    expect((await scope(at.projectId, '?view=change_request')).items).toMatchObject([{ mark: { kind: 'change_request', changeRequest: { number, title: 'Sort by date' } } }])
    expect(problem(await mark(at.projectId, items, 'change_request', { changeRequest: 99 }))).toMatchObject([400, 'validation_failed', [{ path: 'changeRequest' }]])
    expect(problem(await mark(at.projectId, items, 'goodwill', { changeRequest: number }))).toMatchObject([400, 'validation_failed', [{ path: 'changeRequest' }]])
    // without a number the request is still to be written
    expect((await mark(at.projectId, items, 'change_request')).body).toMatchObject({ marked: 1, skipped: 0 })
    expect((await scope(at.projectId, '?view=change_request')).items).toMatchObject([{ mark: { changeRequest: null } }])
  })

  test('features: a clause asks for what is below a feature, not for its neighbours; a spec for the features it changes, not for their other specs', async () => {
    const at = await aContract()
    const shop = await aFeature(at.projectId, 'Shop')
    const orders = await aFeature(at.projectId, 'Orders', shop)
    await aFeature(at.projectId, 'Order export', orders)
    await aFeature(at.projectId, 'Newsletter', shop)
    const search = await aFeature(at.projectId, 'Search')
    const [byFeature, byClause, neighbour] = [await aSpec(at.projectId), await aSpec(at.projectId), await aSpec(at.projectId)]
    await inA(async (tx) => {
      await setSpecFeatures(tx, sctx, actorOf(P.owner), byFeature.id, [orders])
      await setSpecFeatures(tx, sctx, actorOf(P.owner), byClause.id, [search])
      await setSpecFeatures(tx, sctx, actorOf(P.owner), neighbour.id, [search])
    })
    expect((await scope(at.projectId)).counts.open).toBe(8)
    await link(at, '2.10', orders, '#rules')
    await link(at, '2.12', byClause.requirements, '1.1')
    expect(titles((await scope(at.projectId)).items)).toEqual([['feature', 'Newsletter'], ['spec', neighbour.title]])
    expect(titles((await scope(at.projectId, '?type=feature')).items)).toEqual([['feature', 'Newsletter']])
  })

  test('work items without a spec stand for themselves; those of a spec or below another one do not', async () => {
    const at = await aContract()
    const spec = await aSpec(at.projectId)
    const own = await item(at.projectId, 'Clean up the wiki')
    const part = await item(at.projectId, 'Part of it')
    await w.t.admin`update work_items set parent_id = ${own.id} where id = ${part.id}`
    await item(at.projectId, 'Of the spec', { specId: spec.id })
    await setStatus((await item(at.projectId, 'Dropped')).id, 'canceled')
    const { items } = await scope(at.projectId, '?type=work_item')
    expect(items).toMatchObject([{ type: 'work_item', id: own.id, title: 'Clean up the wiki', openItems: 0 }])
    expect(items[0]!.ref).toMatch(/^CS\w+-\d+$/)
  })

  test('a mark is taken back from what still has it: what a colleague marked before or since stays', async () => {
    const at = await aContract()
    const [mine, before, since, gone] = [await aSpec(at.projectId), await aSpec(at.projectId), await aSpec(at.projectId), await aSpec(at.projectId)]
    const ref = (s: { id: string }) => ({ type: 'spec', id: s.id })
    const all = [mine, before, since, gone].map(ref)
    const kinds = async () => {
      const found = await Promise.all((['open', 'goodwill', 'change_request', 'internal'] as const).map(async (view) => (await scope(at.projectId, `?view=${view}`)).items.map((i) => [i.id, i.mark?.kind ?? null] as const)))
      const byId = new Map(found.flat())
      return [mine, before, since, gone].map((s) => byId.get(s.id))
    }
    await mark(at.projectId, [ref(before)], 'goodwill', {}, P.admin)
    const done = await mark(at.projectId, all, 'goodwill')
    expect(done.body).toMatchObject({ marked: 3, skipped: 1 })
    const changed = done.body.changed as Array<{ type: string; id: string }>
    expect(changed.map((c) => c.id).sort()).toEqual([mine.id, since.id, gone.id].sort())

    await mark(at.projectId, [ref(since)], 'internal', {}, P.admin)
    await mark(at.projectId, [ref(gone)], null, {}, P.admin)
    const asLeft = { onlyIf: { mark: 'goodwill', changeRequest: null } }
    expect((await mark(at.projectId, changed, null, asLeft)).body).toEqual({ marked: 1, skipped: 2, changed: [ref(mine)] })
    expect(await kinds()).toEqual([null, 'goodwill', 'internal', null])
    // back to another mark: neither what has a third one now nor what has none any more
    expect((await mark(at.projectId, [ref(before), ref(since), ref(gone)], 'change_request', asLeft)).body).toEqual({ marked: 1, skipped: 2, changed: [ref(before)] })
    expect(await kinds()).toEqual([null, 'change_request', 'internal', null])
    // a mark that was taken away comes back where nobody made another one
    expect((await mark(at.projectId, all, 'goodwill', { onlyIf: { mark: null, changeRequest: null } })).body).toMatchObject({ marked: 2, skipped: 2 })
    expect(await kinds()).toEqual(['goodwill', 'change_request', 'internal', 'goodwill'])
  })

  test('hundreds are read page by page and marked in one step; what is not of the project is skipped', async () => {
    const at = await aContract()
    const other = await aSpec(await aProject())
    await w.t.admin`insert into work_items (id, org_id, project_id, number, title, status, created_by, order_key)
      select gen_random_uuid(), ${A}, ${at.projectId}, 1000 + n, 'Item ' || n, 'ready', ${P.owner.userId}, 'a' || n from generate_series(1, 250) n`
    const seen: string[] = []
    for (let cursor = ''; ; ) {
      const page = await scope(at.projectId, `?limit=40${cursor && `&cursor=${cursor}`}`)
      seen.push(...page.items.map((i) => i.id))
      if (page.nextCursor === null) break
      cursor = encodeURIComponent(page.nextCursor)
    }
    expect([seen.length, new Set(seen).size]).toEqual([250, 250])
    const items = [...seen.slice(0, 198).map((id) => ({ type: 'work_item', id })), { type: 'spec', id: other.id }, { type: 'work_item', id: crypto.randomUUID() }]
    expect((await mark(at.projectId, items, 'internal')).body).toMatchObject({ marked: 198, skipped: 2 })
    expect((await mark(at.projectId, [...items, { type: 'spec', id: crypto.randomUUID() }], 'internal')).status).toBe(400)
    expect((await scope(at.projectId)).counts).toEqual({ open: 52, goodwill: 0, change_request: 0, internal: 198 })
    // a cursor that is none is refused, also where there is no contract
    for (const bad of ['nonsense', '3~x', `0~${'-'.repeat(36)}`]) expect((await w.call(P.viewer, 'GET', `${base(at.projectId)}/contract-scope?cursor=${bad}`)).status).toBe(400)
    const [activity] = await w.t.admin`select data from spec_activity where project_id = ${at.projectId} and verb = 'specs.contract_scope.marked'`
    expect(activity.data).toEqual({ project_id: at.projectId, mark: 'internal', features: 0, specs: 0, work_items: 198 })
  })

  test('the clauses of a list for named people count for everybody', async () => {
    const at = await aContract({ people: [] })
    const [asked, extra] = [await aSpec(at.projectId), await aSpec(at.projectId)]
    await link(at, '2.10', asked.requirements, '1.1')
    for (const who of [P.viewer, P.owner, P.editor]) expect(titles((await scope(at.projectId, '', who)).items)).toEqual([['spec', extra.title]])
  })
})

describe("a clause that is due is on its owner's home", () => {
  test('within 14 days or overdue, with work still to do', async () => {
    const at = await aContract()
    const day = (n: number) => new Date(w.clock.now + n * 86_400_000).toISOString().slice(0, 10)
    const due = { '2.1': day(14), '2.2': day(15), '2.3': day(-3), '2.4': day(1), '2.5': day(2), '2.6': day(3) }
    for (const [number, dueOn] of Object.entries(due)) await saved(at, number, { dueOn, ownerUserId: number === '2.6' ? P.editor.userId : P.lena.userId })
    const spec = await aSpec(at.projectId)
    await link(at, '2.4', spec.requirements, '1.1')
    const work = await item(at.projectId, 'Security concept', { specId: spec.id, requirementIds: ['1.1'] })
    await setStatus(work.id, 'in_progress')
    await saved(at, '2.5', { accepted: { on: day(0), proof: 'Protocol 7' } })
    const home = async (who: Person) => ProjectHome.parse((await w.call(who, 'GET', `${base(at.projectId)}/home`)).body).needsAttention.contractClauses
    expect(await home(P.lena)).toEqual({
      count: 3,
      items: [
        { demandId: expect.any(String), listId: at.listId, listName: 'The contract', number: '2.3', text: 'Description of the interfaces', dueOn: day(-3), delivery: 'not_started' },
        expect.objectContaining({ number: '2.4', dueOn: day(1), delivery: 'in_work' }),
        expect.objectContaining({ number: '2.1', dueOn: day(14), delivery: 'not_started' }),
      ],
    })
    expect((await home(P.editor)).items.map((i) => i.number)).toEqual(['2.6'])
    expect(await home(P.owner)).toEqual({ count: 0, items: [] })
    // done, it leaves the list
    await setStatus(work.id, 'done')
    expect((await home(P.lena)).items.map((i) => i.number)).toEqual(['2.3', '2.1'])
    // taken off the list of people, its clauses are nobody's to see
    expect((await setPeople(at, [P.editor])).status).toBe(200)
    expect(await home(P.lena)).toEqual({ count: 0, items: [] })
  })
})

describe('rights, the switch and the records', () => {
  test('every role, another organisation and signed out, on every route', async () => {
    const at = await aContract()
    const spec = await aSpec(at.projectId)
    const people = { people: null, revision: (await listOf(at)).revision }
    const reads: Array<[string, string, unknown?]> = [['GET', `${base(at.projectId)}/contract-scope`]]
    const writes: Array<[string, string, unknown?]> = [
      ['PUT', `${base(at.projectId)}/contract-scope/marks`, { items: [{ type: 'spec', id: spec.id }], mark: 'internal' }],
      ['PUT', `${at.path}/people`, people],
    ]
    const statuses = async (who: Person | null, routes: typeof reads) => {
      const out = []
      for (const [method, path, body] of routes) out.push((await w.call(who, method, path, body)).status)
      return out
    }
    for (const who of [P.owner, P.admin, P.editor, P.commenter, P.viewer]) expect(await statuses(who, reads)).toEqual([200])
    for (const who of [P.commenter, P.viewer]) expect(await statuses(who, writes)).toEqual([403, 403])
    for (const who of [P.owner, P.admin, P.editor]) expect(await statuses(who, writes)).toEqual([200, 200])
    for (const who of [P.orgEditor, P.outsider]) expect([await statuses(who, reads), await statuses(who, writes)]).toEqual([[404], [404, 404]])
    expect([await statuses(null, reads), await statuses(null, writes)]).toEqual([[401], [401, 401]])
  })

  test('while the switch is off nothing of it changes; a limited list stays limited', async () => {
    const at = await aContract({ people: [P.lena.userId] })
    const d = await clause(at, '2.1')
    const spec = await aSpec(at.projectId)
    const set = async (denyOrgs: string[]) => {
      await changeFlag(w.t.db, 'specs.contract_scope', () => ({ enabled: true, denyOrgs }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-2 test' })
      await w.deps.flags.refresh()
    }
    await set([A])
    try {
      const refused = [
        await setPeople(at, null),
        await create(at.projectId, [await aFile(at.projectId)], { people: [P.lena.userId] }),
        await save(at, d, { deliverable: 'x' }),
        await save(at, d, { accepted: { on: '2026-12-01', proof: 'x' } }),
        await w.call(P.editor, 'PUT', `${base(at.projectId)}/contract-scope/marks`, { items: [{ type: 'spec', id: spec.id }], mark: 'internal' }),
      ]
      expect(refused.map((r) => problem(r))).toEqual(refused.map(() => [403, 'feature_disabled', { flag: 'specs.contract_scope' }]))
      expect((await w.call(P.owner, 'GET', at.path)).status).toBe(404)
      expect((await clause(at, '2.1')).clause).toMatchObject({ deliverable: 'Project plan' })
      const scope = ContractScope.parse((await w.call(P.viewer, 'GET', `${base(at.projectId)}/contract-scope`)).body)
      expect(scope).toMatchObject({ enabled: false, hasContract: true, total: 1 })
      // the answer itself, and lists for everybody, are not of this switch
      expect((await save(at, d, { answer: 'We do.', dueOn: '2027-01-14' })).status).toBe(200)
      expect((await create(at.projectId, [await aFile(at.projectId)])).status).toBe(201)
    } finally {
      await set([])
    }
  })

  test('what is said of a clause is in the activity with the names of its fields, never a word', async () => {
    const at = await aContract()
    await saved(at, '2.1', { deliverable: 'Order pages', acceptance: 'Exampleville signs', hasPenalty: false, accepted: { on: '2026-12-01', proof: 'Protocol 7' } })
    const rows = await w.t.admin`select data from spec_activity where project_id = ${at.projectId} and verb = 'specs.demand.updated'`
    expect(rows.map((r: { data: unknown }) => r.data)).toEqual([{ project_id: at.projectId, list_id: at.listId, state: 'open', fields: ['deliverable', 'acceptance', 'has_penalty', 'accepted'] }].map((x) => expect.objectContaining({ ...x, fields: expect.arrayContaining(['deliverable', 'accepted']) })))
  })
})
