/**
 * SCP-1 through HTTP and the co-editing service on PostgreSQL: which requirement answers a demand. Links that follow
 * their requirement through a document's changes, demands that are open again when it is deleted and as before when it
 * comes back, what the agent proposes, many demands changed in one step with its undo, and the two exports: CSV, and
 * the customer's Excel file filled in. Who may do what, the switch, and the records (never a word of a document).
 * Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  ChangeDemandsResult,
  Demand,
  DEMAND_LIMITS,
  DEMAND_WORKBOOK_MEDIA_TYPE,
  DemandList,
  DemandPage,
  DemandWorkbook,
  DocumentDemandList,
  FoundRequirementList,
  type DemandState,
  type FillDemandWorkbookBody,
} from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { chunkMarkdown } from '../../../knowledge/chunker.ts'
import { convertXlsx } from '@nexgile/file-readers/xlsx'
import { replaceChunks } from '../../../knowledge/ingest.ts'
import { OriginalAway } from '../../../knowledge/originals.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, deleteSpec, putMember, restoreSpec, type SpecsContext } from '../../store.ts'
import { proposeRequirements, type NamedLink } from '../links.ts'
import { requireList } from '../store.ts'
import { FIRST_ROW, tenderDemands, tenderExcel } from './tender-file.ts'
import { sameTable } from '../../../../test/helpers/spreadsheet-tables.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let service: CollabService
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'orgEditor' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'dlinks')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.orgEditor = c.members.A.editor
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`dlinks-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  app = w.app({ config: { port: 0, internalPort: 0 } })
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
}, 120_000)

afterAll(async () => {
  await service?.close()
  await w?.close()
}, 60_000)

const ownerActor = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })

let keys = 0
async function aProject(): Promise<string> {
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, ownerActor(), { name: 'Tenders', key: `DL${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: 'SCP-1', visibility: 'private' })
    for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, ownerActor(), project.id, P[who].userId, who)
    return project.id
  })
}

const CRITERIA = {
  list: 'WHEN a person opens the page Orders THE SYSTEM SHALL list the orders of the last 24 months.',
  sort: 'WHEN a person presses a heading THE SYSTEM SHALL sort the orders by it.',
  keep: 'THE SYSTEM SHALL keep an order for ten years.',
}
const requirements = (criteria: string[], intro = 'Words.') =>
  `# Requirements: Orders\n\n## Introduction\n\n${intro}\n\n## Requirements\n\n### Requirement 1: Orders\n\n**User Story:** As a buyer, I want to see my orders.\n\n#### Acceptance Criteria\n\n${criteria.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n`

let specs = 0
async function aSpec(projectId: string, markdown = requirements([CRITERIA.list, CRITERIA.sort, CRITERIA.keep])): Promise<{ id: string; specId: string; title: string }> {
  return inA(async (tx) => {
    const title = `Order pages ${++specs}`
    const made = await createSpec(tx, sctx, ownerActor(), projectId, { name: title, type: 'feature', description: '', markdown: { requirements: markdown } })
    return { id: made.documents.find((d) => d.kind === 'requirements')!.id, specId: made.spec.id, title }
  })
}
const rewrite = (documentId: string, markdown: string, kind: SpecDocumentKind = 'requirements') =>
  applyServerChange(A, documentId, { kind: 'suggestions', actorUserId: P.editor.userId, ref: 'test' }, ({ doc, adapter }) => adapter.applyMarkdown(doc, markdown, kind, 'test'))

interface At {
  projectId: string
  listId: string
  path: string
}
const base = (projectId: string, orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${projectId}`
const TEXTS = ['The system must list orders.', 'The system should sort orders by date.', 'Orders shall be kept for ten years.']
/** A list whose demands are listed at once, without a reading. */
async function aList(projectId: string, texts: readonly string[] = TEXTS, over: { fileId?: string; rows?: number[]; numbers?: Array<string | null> } = {}): Promise<{ at: At; ids: string[] }> {
  const listId = crypto.randomUUID()
  await w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind) values (${listId}, ${A}, ${projectId}, 'The tender', 'tender')`
  const rows = texts.map((text, i) => ({ id: crypto.randomUUID(), i, text, number: over.numbers ? over.numbers[i] : `1.${i + 1}`, row: over.rows?.[i] ?? null }))
  await w.t.admin`
    insert into demands (id, org_id, list_id, edition, position, number, number_key, body, text_key, kind, heading_path, file_id, file_version, sheet_row, status, source)
    select r.id, ${A}, ${listId}, 1, r.i, r.number, coalesce(r.number, ''), r.text, encode(sha256(convert_to(r.text || r.i, 'UTF8')), 'hex'), 'must', '{Demands}', ${over.fileId ?? null}, ${over.fileId ? 1 : null}, r.row, 'listed', 'agent'
    from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as r(id uuid, i int, number text, text text, row int)`
  return { at: { projectId, listId, path: `${base(projectId)}/demand-lists/${listId}` }, ids: rows.map((r) => r.id) }
}
const demands = async (at: At, query = 'view=listed') => DemandPage.parse((await w.call(P.viewer, 'GET', `${at.path}/demands?${query}`)).body).items
const demand = async (at: At, id: string) => (await demands(at)).find((d) => d.id === id)!
const listOf = async (at: At) => DemandList.parse((await w.call(P.viewer, 'GET', at.path)).body)
const answer = (at: At, id: string, body: Record<string, unknown>, who = P.editor) => w.call(who, 'PATCH', `${at.path}/demands/${id}`, body)
const link = (at: At, id: string, documentId: string, anchor: string, who: Person | null = P.editor) => w.call(who, 'POST', `${at.path}/demands/${id}/requirements`, { documentId, anchor })
const unlink = (at: At, id: string, linkId: string) => w.call(P.editor, 'DELETE', `${at.path}/demands/${id}/requirements/${linkId}`)
const change = (at: At, changes: Array<Record<string, unknown>>, more: Record<string, unknown> = {}) => w.call(P.editor, 'POST', `${at.path}/changes`, { changes, ...more })
const propose = (at: At, named: NamedLink[]) => inA(async (tx) => proposeRequirements(tx, sctx, { userId: P.editor.userId, source: 'agent' }, await requireList(tx, at.projectId, at.listId), named))
const decideLinks = (at: At, decision: 'accept' | 'decline', linkIds: string[]) => w.call(P.editor, 'POST', `${at.path}/requirements/decisions`, { decision, linkIds })
/** A demand linked to a place and met with it. */
async function metWith(at: At, id: string, documentId: string, anchor: string, state: DemandState = 'met', reason = ''): Promise<Demand> {
  expect((await link(at, id, documentId, anchor)).status).toBe(200)
  const res = await answer(at, id, { revision: 0, state, reason, answer: 'Yes, today.' })
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
  return Demand.parse(res.body)
}

describe('a requirement that answers a demand', () => {
  test('is found by its words, its ID and its title, in this project only', async () => {
    const [projectId, other] = [await aProject(), await aProject()]
    const spec = await aSpec(projectId)
    await aSpec(other)
    const gone = await aSpec(projectId)
    await inA((tx) => deleteSpec(tx, sctx, ownerActor(), gone.specId))
    const search = async (q: string) => FoundRequirementList.parse((await w.call(P.viewer, 'GET', `${base(projectId)}/demand-requirements?q=${encodeURIComponent(q)}`)).body)
    expect((await search('ten YEARS')).items).toEqual([{ documentId: spec.id, documentKind: 'requirements', title: spec.title, specSlug: expect.any(String), documentName: null, anchor: '1.3', text: CRITERIA.keep }])
    expect((await search('1.2 order')).items.map((r) => r.anchor)).toEqual(['1.2'])
    // the title of the spec, and no words at all: everything of the project
    const all = await search(spec.title)
    expect(all).toEqual(await search(''))
    expect(all).toMatchObject({ isMore: false, items: [{ anchor: '1' }, { anchor: '1.1' }, { anchor: '1.2' }, { anchor: '1.3' }] })
    for (const q of ['100%', '_', 'no such words', '\\']) expect((await search(q)).items).toEqual([])
    expect((await w.call(P.viewer, 'GET', `${base(projectId)}/demand-requirements?q=${'x'.repeat(201)}`)).status).toBe(400)
  })

  test('is never one of the template that nobody filled in', async () => {
    const projectId = await aProject()
    const template = '### Requirement 2: <requirement title>\n\n#### Acceptance Criteria\n\n1. WHILE <state> THE <system> SHALL <response>\n'
    await aSpec(projectId, `${requirements(['WHEN <trigger> THEN THE <system> SHALL <response>', CRITERIA.keep])}\n${template}`)
    const found = FoundRequirementList.parse((await w.call(P.viewer, 'GET', `${base(projectId)}/demand-requirements`)).body)
    expect(found.items.map((r) => r.anchor)).toEqual(['1', '1.2'])
  })

  test('a demand with a requirement is met without a reason, and open again without it', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    expect((await answer(at, ids[0]!, { revision: 0, state: 'met' })).body.error).toMatchObject({ code: 'validation_failed', details: [{ path: 'reason' }] })
    const linked = Demand.parse((await link(at, ids[0]!, spec.id, '1.1')).body)
    expect(linked.requirements).toMatchObject([{ documentId: spec.id, title: spec.title, anchor: '1.1', text: CRITERIA.list, status: 'accepted', source: 'person', isGone: false }])
    // twice changes nothing
    expect(Demand.parse((await link(at, ids[0]!, spec.id, '1.1')).body).requirements).toEqual(linked.requirements)
    expect((await answer(at, ids[0]!, { revision: 0, state: 'met' })).body).toMatchObject({ state: 'met', reason: '' })
    // partly met still says what is missing
    expect((await answer(at, ids[0]!, { revision: 1, state: 'partly_met' })).status).toBe(400)
    expect((await listOf(at)).counts).toMatchObject({ met: 1, open: 2, linked: 1, proposed: 0 })
    expect((await demands(at, 'view=listed&requirement=linked')).map((d) => d.id)).toEqual([ids[0]!])
    expect((await demands(at, 'view=listed&requirement=none')).map((d) => d.id)).toEqual([ids[1]!, ids[2]!])

    expect(Demand.parse((await unlink(at, ids[0]!, linked.requirements[0]!.id)).body)).toMatchObject({ state: 'open', note: 'requirement_gone', noteDetail: `1.1 ${CRITERIA.list}`, requirements: [], revision: 2 })
    expect((await unlink(at, ids[0]!, linked.requirements[0]!.id)).status).toBe(404)
    // with a reason of its own it stays met
    await metWith(at, ids[1]!, spec.id, '1.2', 'met', 'The product sorts them today.')
    const [r] = (await demand(at, ids[1]!)).requirements
    expect((await unlink(at, ids[1]!, r!.id)).body).toMatchObject({ state: 'met', requirements: [] })
  })

  test('what is no requirement of the project is refused by its field', async () => {
    const [projectId, other] = [await aProject(), await aProject()]
    const [spec, foreign, gone] = [await aSpec(projectId), await aSpec(other), await aSpec(projectId)]
    await inA((tx) => deleteSpec(tx, sctx, ownerActor(), gone.specId))
    const { at, ids } = await aList(projectId)
    for (const [documentId, anchor, path] of [
      [spec.id, '9.9', 'anchor'],
      [spec.id, '#introduction', 'anchor'],
      [foreign.id, '1.1', 'documentId'],
      [gone.id, '1.1', 'documentId'],
      [crypto.randomUUID(), '1.1', 'documentId'],
    ] as const) {
      expect({ anchor, error: (await link(at, ids[0]!, documentId, anchor)).body.error }).toMatchObject({ anchor, error: { code: 'validation_failed', details: [{ path }] } })
    }
    expect((await link(at, crypto.randomUUID(), spec.id, '1.1')).status).toBe(404)
    // a demand of another list is not linked through this one
    expect((await link((await aList(projectId)).at, ids[0]!, spec.id, '1.1')).status).toBe(404)
    for (const body of [{}, { documentId: spec.id }, { documentId: spec.id, anchor: '' }, { documentId: 'x', anchor: '1' }]) expect((await w.call(P.editor, 'POST', `${at.path}/demands/${ids[0]}/requirements`, body)).status).toBe(400)
  })

  test('one demand has at most 20', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId, requirements(Array.from({ length: 21 }, (_, i) => `THE SYSTEM SHALL show order page ${i + 1}.`)))
    const { at, ids } = await aList(projectId)
    for (let i = 1; i <= DEMAND_LIMITS.linksPerDemand; i++) expect((await link(at, ids[0]!, spec.id, `1.${i}`)).status).toBe(200)
    expect((await link(at, ids[0]!, spec.id, '1.21')).body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'requirements_per_demand', max: 20 } })
    expect((await demand(at, ids[0]!)).requirements).toHaveLength(20)
  })

  test('a document shows the demands its requirements answer', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId, ['x'.repeat(DEMAND_LIMITS.shortTextChars + 1), ...TEXTS])
    await metWith(at, ids[0]!, spec.id, '1.1')
    await propose(at, [{ demandId: ids[1]!, documentId: spec.id, anchor: '1.1', reason: 'It lists them.' }])
    const own = async (who: Person | null, documentId = spec.id) => w.call(who, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/demands`)
    expect(DocumentDemandList.parse((await own(P.viewer)).body).items).toEqual([
      { anchor: '1.1', anchorText: CRITERIA.list, status: 'accepted', demandId: ids[0]!, listId: at.listId, listName: 'The tender', number: '1.1', text: `${'x'.repeat(DEMAND_LIMITS.shortTextChars)}…`, state: 'met', control: null },
      { anchor: '1.1', anchorText: CRITERIA.list, status: 'proposed', demandId: ids[1]!, listId: at.listId, listName: 'The tender', number: '1.2', text: TEXTS[0]!, state: 'open', control: null },
    ])
    expect([(await own(P.orgEditor)).status, (await own(P.outsider)).status, (await own(null)).status]).toEqual([404, 404, 401])
  })
})

describe('a requirement that changes', () => {
  test('the link follows a requirement that is numbered anew, moved or reworded', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    await metWith(at, ids[2]!, spec.id, '1.3')
    const at13 = async () => (await demand(at, ids[2]!)).requirements.map((r) => [r.anchor, r.text, r.isGone])
    await rewrite(spec.id, requirements([CRITERIA.keep, CRITERIA.list, CRITERIA.sort]))
    expect(await at13()).toEqual([['1.1', CRITERIA.keep, false]])
    const reworded = CRITERIA.keep.replace('ten', 'twelve')
    await rewrite(spec.id, requirements([reworded, CRITERIA.list, CRITERIA.sort]))
    expect(await at13()).toEqual([['1.1', reworded, false]])
    expect((await demand(at, ids[2]!)).state).toBe('met')
  })

  test('deleting it opens its demands again and says why; an undo brings them back', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId, [...TEXTS, 'Refused.', 'Its answer changes meanwhile.'])
    await metWith(at, ids[0]!, spec.id, '1.3')
    await metWith(at, ids[1]!, spec.id, '1.3', 'partly_met', 'Only nine years.')
    await metWith(at, ids[2]!, spec.id, '1.1')
    await metWith(at, ids[3]!, spec.id, '1.3', 'refused', 'Too costly.')
    await metWith(at, ids[4]!, spec.id, '1.3')
    await rewrite(spec.id, requirements([CRITERIA.list, CRITERIA.sort]))
    const states = async () => Object.fromEntries((await demands(at)).map((d) => [ids.indexOf(d.id), [d.state, d.note]]))
    expect(await states()).toEqual({ 0: ['open', 'requirement_gone'], 1: ['open', 'requirement_gone'], 2: ['met', null], 3: ['refused', null], 4: ['open', 'requirement_gone'] })
    const opened = await demand(at, ids[0]!)
    // the answer is still there to read, and the lost requirement with its words
    expect(opened).toMatchObject({ answer: 'Yes, today.', noteDetail: `1.3 ${CRITERIA.keep}`, requirements: [{ anchor: '1.3', isGone: true }], revision: 2 })
    expect((await listOf(at)).counts).toMatchObject({ open: 3, met: 1, refused: 1, linked: 1 })
    expect((await answer(at, ids[0]!, { revision: 2, state: 'met' })).status).toBe(400)
    // somebody answers one of them, and opens another themselves
    expect((await answer(at, ids[4]!, { revision: 2, state: 'refused', reason: 'Not any more.' })).status).toBe(200)

    await rewrite(spec.id, requirements([CRITERIA.list, CRITERIA.sort, CRITERIA.keep]))
    expect(await states()).toEqual({ 0: ['met', null], 1: ['partly_met', null], 2: ['met', null], 3: ['refused', null], 4: ['refused', null] })
    expect((await demand(at, ids[0]!)).requirements).toMatchObject([{ anchor: '1.3', isGone: false }])
  })

  test('a demand with two requirements comes back once both are there again', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    await link(at, ids[0]!, spec.id, '1.2')
    await metWith(at, ids[0]!, spec.id, '1.3')
    const state = async () => (await demand(at, ids[0]!)).state
    await rewrite(spec.id, requirements([CRITERIA.list, CRITERIA.sort]))
    expect(await state()).toBe('open')
    await rewrite(spec.id, requirements([CRITERIA.list]))
    await rewrite(spec.id, requirements([CRITERIA.list, CRITERIA.keep]))
    expect(await state()).toBe('open')
    await rewrite(spec.id, requirements([CRITERIA.list, CRITERIA.sort, CRITERIA.keep]))
    expect(await state()).toBe('met')
  })

  test('a deleted spec opens them again, a restored one brings them back; so does a feature document', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const feature = (await w.call(P.owner, 'POST', `${base(projectId)}/documents`, { kind: 'feature', name: `orders-${keys}`, title: 'Orders' })).body
    await rewrite(feature.id, '# Orders\n\n## Rules\n\nOrders are kept for ten years.\n', 'feature')
    const { at, ids } = await aList(projectId)
    await metWith(at, ids[0]!, spec.id, '1.1')
    await metWith(at, ids[1]!, feature.id, '#rules')
    expect((await demand(at, ids[1]!)).requirements).toMatchObject([{ documentKind: 'feature', title: 'Orders', specSlug: null, documentName: `orders-${keys}`, anchor: '#rules', text: 'Rules' }])
    await inA((tx) => deleteSpec(tx, sctx, ownerActor(), spec.specId))
    expect(await demand(at, ids[0]!)).toMatchObject({ state: 'open', note: 'requirement_gone', requirements: [{ isGone: true }] })
    await inA((tx) => restoreSpec(tx, sctx, ownerActor(), spec.specId))
    expect(await demand(at, ids[0]!)).toMatchObject({ state: 'met', note: null, requirements: [{ isGone: false }] })
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/documents/${feature.id}`)).status).toBeLessThan(300)
    expect(await demand(at, ids[1]!)).toMatchObject({ state: 'open', note: 'requirement_gone', noteDetail: 'Rules' })
    expect((await w.call(P.owner, 'POST', `${base(projectId)}/deleted-documents/${feature.id}/restore`)).status).toBe(200)
    expect(await demand(at, ids[1]!)).toMatchObject({ state: 'met', note: null, requirements: [{ isGone: false, anchor: '#rules' }] })
  })

  test('people who link and edit in the same moment do not wait for each other forever', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId, Array.from({ length: 12 }, (_, i) => `Demand ${i}.`))
    for (const round of [1, 2, 3]) {
      const done = await Promise.all([
        ...ids.map((id, i) => link(at, id, spec.id, `1.${(i % 3) + 1}`).then((r) => r.status)),
        rewrite(spec.id, requirements([CRITERIA.keep, CRITERIA.list, CRITERIA.sort], `Round ${round}.`)).then(() => 200),
        change(at, [...ids].reverse().map((demandId) => ({ demandId, revision: 0, kind: 'should' }))).then((r) => r.status),
        rewrite(spec.id, requirements([CRITERIA.list, CRITERIA.sort, CRITERIA.keep], `Again ${round}.`)).then(() => 200),
      ])
      expect(done.every((s) => s === 200)).toBe(true)
    }
    for (const d of await demands(at)) for (const r of d.requirements) expect(r).toMatchObject({ isGone: false, text: { '1.1': CRITERIA.list, '1.2': CRITERIA.sort, '1.3': CRITERIA.keep }[r.anchor]! })
  })
})

describe('what the agent proposes', () => {
  test('waits for a person, who accepts or declines it; what was declined is not proposed again', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    const named = (demandId: string, anchor: string, documentId = spec.id): NamedLink => ({ demandId, documentId, anchor, reason: 'It says the same.' })
    expect(await propose(at, [named(ids[0]!, '1.1'), named(ids[1]!, '1.2'), named(ids[0]!, '1.1'), named(ids[2]!, '7'), named(crypto.randomUUID(), '1.1'), named(ids[2]!, '1.1', crypto.randomUUID())])).toEqual([
      { result: 'added', problem: null },
      { result: 'added', problem: null },
      { result: 'exists', problem: null },
      { result: 'refused', problem: 'place_not_found' },
      { result: 'refused', problem: 'demand_not_found' },
      { result: 'refused', problem: 'document_not_found' },
    ])
    expect((await listOf(at)).counts).toMatchObject({ linked: 0, proposed: 2 })
    const waiting = await demands(at, 'view=listed&requirement=proposed')
    expect(waiting.map((d) => d.requirements[0])).toMatchObject([{ status: 'proposed', source: 'agent', reason: 'It says the same.', anchor: '1.1' }, { anchor: '1.2' }])
    // a proposal is no answer
    expect((await answer(at, ids[0]!, { revision: 0, state: 'met' })).status).toBe(400)
    const [first, second] = waiting.map((d) => d.requirements[0]!.id)
    expect((await decideLinks(at, 'accept', [first!, first!, crypto.randomUUID()])).body).toEqual({ decided: 1, skipped: 1 })
    expect((await decideLinks(at, 'decline', [first!, second!])).body).toEqual({ decided: 1, skipped: 1 })
    expect((await demand(at, ids[1]!)).requirements).toEqual([])
    expect(await propose(at, [named(ids[1]!, '1.2'), named(ids[0]!, '1.1')])).toEqual([{ result: 'declined', problem: null }, { result: 'exists', problem: null }])
    // a person may still link it
    expect(Demand.parse((await link(at, ids[1]!, spec.id, '1.2')).body).requirements).toMatchObject([{ status: 'accepted' }])
    // taking a proposal away from its demand declines it
    await propose(at, [named(ids[2]!, '1.3')])
    const [third] = (await demand(at, ids[2]!)).requirements
    expect((await unlink(at, ids[2]!, third!.id)).body).toMatchObject({ requirements: [], state: 'open', note: null })
    expect(await propose(at, [named(ids[2]!, '1.3')])).toEqual([{ result: 'declined', problem: null }])
    // a link of another list is not decided through this one
    const other = await aList(projectId)
    await propose(other.at, [named(other.ids[0]!, '1.1')])
    expect((await decideLinks(at, 'accept', [(await demand(other.at, other.ids[0]!)).requirements[0]!.id])).body).toEqual({ decided: 0, skipped: 1 })
  })

  test('SCP-7: for a whole requirement or a heading, the sentence that led to it, in the words of the document', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    const named = (i: number, anchor: string, quote?: string): NamedLink => ({ demandId: ids[i]!, documentId: spec.id, anchor, reason: 'It says the same.', quote })
    // without its sentence, with an invented one, and with one that stands somewhere else, nothing is proposed
    expect(await propose(at, [named(0, '1'), named(0, '1', 'The system deletes every order.'), named(0, '1', 'Words.'), named(0, '1', '')])).toEqual([
      { result: 'refused', problem: 'quote_missing' },
      { result: 'refused', problem: 'quote_not_found' },
      { result: 'refused', problem: 'quote_not_found' },
      { result: 'refused', problem: 'quote_not_found' },
    ])
    // a criterion is a sentence itself: what the agent adds to it is not kept
    expect(await propose(at, [named(0, '1', 'as a buyer,  i want to see my orders'), named(1, '1.2', 'Something invented.')])).toEqual([
      { result: 'added', problem: null },
      { result: 'added', problem: null },
    ])
    const [first, second] = await demands(at)
    expect(first!.requirements).toMatchObject([{ anchor: '1', status: 'proposed', quote: 'As a buyer, I want to see my orders' }])
    expect(second!.requirements).toMatchObject([{ anchor: '1.2', status: 'proposed', quote: null }])
    // a person who links a requirement needs no sentence
    expect(Demand.parse((await link(at, ids[2]!, spec.id, '1')).body).requirements).toMatchObject([{ anchor: '1', status: 'accepted', quote: null }])
  })

  test('is not shown and cannot be accepted while its requirement is gone', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    await propose(at, [{ demandId: ids[0]!, documentId: spec.id, anchor: '1.3', reason: '' }])
    const [r] = (await demand(at, ids[0]!)).requirements
    await rewrite(spec.id, requirements([CRITERIA.list]))
    expect((await demand(at, ids[0]!)).requirements).toEqual([])
    expect((await listOf(at)).counts.proposed).toBe(0)
    expect((await decideLinks(at, 'accept', [r!.id])).body).toEqual({ decided: 0, skipped: 1 })
  })
})

describe('many demands at once', () => {
  test('50 demands are changed in one step, and one step takes it back', async () => {
    const projectId = await aProject()
    const { at, ids } = await aList(projectId, Array.from({ length: 60 }, (_, i) => `Demand ${i}.`))
    await answer(at, ids[0]!, { revision: 0, state: 'refused', reason: 'Too costly.', ownerUserId: P.admin.userId, answer: 'Our own words' })
    const before = await demands(at)
    const fifty = ids.slice(0, 50)
    const res = ChangeDemandsResult.parse((await change(at, fifty.map((demandId, i) => ({ demandId, revision: i === 0 ? 1 : 0, state: 'met', reason: 'The product does it today.', ownerUserId: P.editor.userId, dueOn: '2027-03-01' })))).body)
    expect({ changed: res.changed.length, skipped: res.skipped }).toEqual({ changed: 50, skipped: [] })
    expect((await listOf(at)).counts).toMatchObject({ listed: 60, met: 50, open: 10 })
    expect(await demand(at, ids[0]!)).toMatchObject({ state: 'met', answer: 'Our own words', ownerUserId: P.editor.userId, dueOn: '2027-03-01', revision: 2 })
    expect(res.changed[0]).toEqual({ demandId: ids[0]!, revision: 2, state: 'refused', reason: 'Too costly.', ownerUserId: P.admin.userId, dueOn: null })

    // somebody answers one of them in the meantime: the undo leaves that one alone
    await answer(at, ids[7]!, { revision: 1, answer: 'Meanwhile' }, P.admin)
    const undone = ChangeDemandsResult.parse((await change(at, res.changed, { isUndo: true })).body)
    expect(undone.skipped).toEqual([{ demandId: ids[7]!, why: 'stale' }])
    // the state is as before; who said it is the person who took the change back
    const bare = (d: Demand) => ({ ...d, revision: 0, updatedAt: '', stateBy: null, stateByName: null, stateAt: null })
    const after = await demands(at)
    expect(after.filter((d) => d.id !== ids[7]).map(bare)).toEqual(before.filter((d) => d.id !== ids[7]).map(bare))
    expect(after.find((d) => d.id === ids[7])).toMatchObject({ state: 'met', answer: 'Meanwhile' })
    // and an undo is taken back like any other change
    expect((await change(at, undone.changed)).body.changed).toHaveLength(49)
    const verbs = await w.t.admin`select data from spec_activity where project_id = ${projectId} and verb = 'specs.demands.changed' order by id`
    expect(verbs.map((v: { data: unknown }) => v.data)).toEqual([
      { project_id: projectId, demands: 50, fields: ['state', 'reason', 'owner', 'due_on'], is_undo: false },
      { project_id: projectId, demands: 49, fields: ['state', 'reason', 'owner', 'due_on'], is_undo: true },
      { project_id: projectId, demands: 49, fields: ['state', 'reason', 'owner', 'due_on'], is_undo: false },
    ])
  })

  test('what cannot be changed is named, and the rest is changed', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    await link(at, ids[0]!, spec.id, '1.1')
    await answer(at, ids[2]!, { revision: 0, answer: 'Mine' })
    const gone = crypto.randomUUID()
    const res = await change(at, [...ids, gone].map((demandId) => ({ demandId, revision: 0, state: 'met' })))
    expect(res.body).toEqual({
      changed: [{ demandId: ids[0]!, revision: 1, state: 'open' }],
      skipped: [
        { demandId: ids[1]!, why: 'needs_reason' },
        { demandId: ids[2]!, why: 'stale' },
        { demandId: gone, why: 'not_listed' },
      ],
    })
    // the same again changes nothing and records nothing
    expect((await change(at, [{ demandId: ids[0]!, revision: 1, state: 'met' }])).body).toEqual({ changed: [], skipped: [] })
    expect((await change(at, [{ demandId: ids[0]!, revision: 1, ownerUserId: P.outsider.userId }])).body.error).toMatchObject({ code: 'validation_failed', details: [{ path: 'ownerUserId' }] })
    expect((await change(at, [])).status).toBe(400)
    expect((await change(at, Array.from({ length: DEMAND_LIMITS.changeMany + 1 }, () => ({ demandId: crypto.randomUUID(), revision: 0, state: 'open' })))).status).toBe(400)
  })

  test('the reason of one state is not the reason of the next one', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    const linked = ids[0]!
    await link(at, linked, spec.id, '1.1')
    for (const id of ids.slice(0, 3)) await answer(at, id, { revision: 0, state: 'partly_met', reason: 'The bank transfer is missing.' })
    const say = (demandIds: readonly string[], revision: number, state: string, more = {}) => change(at, demandIds.map((demandId) => ({ demandId, revision, state, ...more })))
    // nobody said why they are refused, so they are left as they are
    expect((await say(ids.slice(0, 3), 1, 'refused')).body).toEqual({ changed: [], skipped: ids.slice(0, 3).map((demandId) => ({ demandId, why: 'needs_reason' })) })
    // a requirement answers one of them, and the old reason does not stand beside it; an undo brings it back
    const met = ChangeDemandsResult.parse((await say(ids.slice(0, 2), 1, 'met')).body)
    expect(met).toEqual({ changed: [{ demandId: linked, revision: 2, state: 'partly_met', reason: 'The bank transfer is missing.' }], skipped: [{ demandId: ids[1]!, why: 'needs_reason' }] })
    expect(await demand(at, linked)).toMatchObject({ state: 'met', reason: '' })
    await change(at, met.changed, { isUndo: true })
    expect(await demand(at, linked)).toMatchObject({ state: 'partly_met', reason: 'The bank transfer is missing.' })
    // the same state keeps its reason, and one that is said counts
    expect((await say([ids[1]!], 1, 'partly_met', { dueOn: '2027-03-01' })).body.skipped).toEqual([])
    expect(await demand(at, ids[1]!)).toMatchObject({ state: 'partly_met', reason: 'The bank transfer is missing.' })
    expect((await say([ids[2]!], 1, 'refused', { reason: 'Too costly.' })).body.skipped).toEqual([])
    expect(await demand(at, ids[2]!)).toMatchObject({ state: 'refused', reason: 'Too costly.' })
  })

  test('taking back an answer to a demand that was open again shows why it was', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    await metWith(at, ids[0]!, spec.id, '1.3')
    await rewrite(spec.id, requirements([CRITERIA.list, CRITERIA.sort]))
    const res = ChangeDemandsResult.parse((await change(at, [{ demandId: ids[0]!, revision: 2, state: 'refused', reason: 'Not needed.' }])).body)
    expect(await demand(at, ids[0]!)).toMatchObject({ state: 'refused', note: null })
    await change(at, res.changed, { isUndo: true })
    expect(await demand(at, ids[0]!)).toMatchObject({ state: 'open', note: 'requirement_gone', reason: '' })
    await rewrite(spec.id, requirements([CRITERIA.list, CRITERIA.sort, CRITERIA.keep]))
    expect((await demand(at, ids[0]!)).state).toBe('met')
  })

  test('a declined demand is taken back, and only then: accepting what waits does not override somebody who declined it', async () => {
    const projectId = await aProject()
    const { at, ids } = await aList(projectId)
    await w.t.admin`update demands set status = 'declined' where id = any(${`{${ids.slice(0, 2).join(',')}}`}::uuid[])`
    expect((await demands(at, 'view=declined')).map((d) => d.id)).toEqual(ids.slice(0, 2))
    const decide = async (decision: string) => (await w.call(P.editor, 'POST', `${at.path}/decisions`, { decision, demandIds: [ids[0]!, ids[2]!] })).body
    expect(await decide('accept')).toEqual({ decided: 0, skipped: 2 })
    expect(await decide('restore')).toEqual({ decided: 1, skipped: 1 })
    expect(await decide('restore')).toEqual({ decided: 0, skipped: 2 })
    expect((await demands(at)).map((d) => d.id)).toEqual([ids[0]!, ids[2]!])
  })
})

/** Stores the made-up tender as a knowledge file with its bytes, and a list of its demands. */
async function anExcelList(projectId: string, bytes = tenderExcel(), name = 'Anhang A (Exampleville).xlsx', contentType: string = DEMAND_WORKBOOK_MEDIA_TYPE) {
  const object = await w.deps.objects.putFromServer({ orgId: A, class: 'knowledge', fileName: name, contentType, body: bytes, createdBy: P.owner.userId })
  const fileId = crypto.randomUUID()
  await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by) values (${fileId}, ${A}, ${projectId}, ${name}, 'file', 1, 'ready', ${P.owner.userId})`
  await w.t.admin`
    insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256, uploaded_by) values (${A}, ${fileId}, 1, ${object.id}, ${contentType}, ${bytes.length}, ${'0'.repeat(64)}, ${P.owner.userId})`
  await inA(async (tx) => replaceChunks(tx, { fileId, version: 1, projectId, chunks: chunkMarkdown(convertXlsx(tenderExcel(), { maxChars: 2_000_000 }).markdown) }))
  const made = DemandList.parse((await w.call(P.editor, 'POST', `${base(projectId)}/demand-lists`, { name: 'Angebot 🏛️', fileIds: [fileId] })).body)
  const at: At = { projectId, listId: made.id, path: `${base(projectId)}/demand-lists/${made.id}` }
  await w.call(P.editor, 'POST', `${at.path}/sections/read`, { sectionIds: null, take: 'places' })
  for (;;) {
    const waiting = await demands(at, 'view=waiting')
    if (waiting.length === 0) break
    await w.call(P.editor, 'POST', `${at.path}/decisions`, { decision: 'accept', demandIds: waiting.map((d) => d.id) })
  }
  return { at, fileId, made }
}
/** A file answer: its bytes, which `w.call` would read as a text. */
async function download(who: Person, method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; headers: Headers; bytes: Uint8Array }> {
  const headers: Record<string, string> = method === 'GET' ? { cookie: who.cookie } : { ...authHeaders(who, w.app().config.publicOrigin), 'content-type': 'application/json' }
  const res = await w.fetch(`${BASE}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { status: res.status, headers: res.headers, bytes: new Uint8Array(await res.arrayBuffer()) }
}

describe('the exports', () => {
  let at: At
  let fileId = ''
  let projectId = ''
  const all = tenderDemands()
  /** The row of a demand in the file, by its place in the tender. */
  const rowOf = (i: number) => FIRST_ROW + i + all[i]!.chapter
  beforeAll(async () => {
    projectId = await aProject()
    ;({ at, fileId } = await anExcelList(projectId))
    const spec = await aSpec(projectId)
    const byRow = new Map((await everyDemand(at)).map((d) => [d.row, d.id]))
    await metWith(at, byRow.get(rowOf(0))!, spec.id, '1.1')
    expect((await answer(at, byRow.get(rowOf(1))!, { revision: 0, state: 'refused', answer: '=HYPERLINK("http://example.test")', reason: 'Not planned' })).status).toBe(200)
    expect((await answer(at, byRow.get(rowOf(299))!, { revision: 0, state: 'partly_met', answer: 'Ja 🎉', reason: 'Only at night' })).status).toBe(200)
  }, 120_000)

  async function everyDemand(of: At): Promise<Demand[]> {
    const out: Demand[] = []
    for (let cursor = ''; ; ) {
      const page = DemandPage.parse((await w.call(P.viewer, 'GET', `${of.path}/demands?view=listed${cursor && `&cursor=${cursor}`}`)).body)
      out.push(...page.items)
      if (page.nextCursor === null) return out
      cursor = page.nextCursor
    }
  }

  test('CSV: every demand with its answer, and no cell that starts a formula', async () => {
    const res = await download(P.viewer, 'GET', `${at.path}/export.csv`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(res.headers.get('content-disposition')).toContain("filename*=UTF-8''Angebot%20%F0%9F%8F%9B%EF%B8%8F.csv")
    expect([res.headers.get('cache-control'), res.headers.get('x-content-type-options')]).toEqual(['private, no-store', 'nosniff'])
    // the text begins with a byte order mark
    expect([...res.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const rows = new TextDecoder().decode(res.bytes).split('\r\n')
    expect(rows).toHaveLength(302)
    expect(rows[1]).toMatch(/^'1\.1,.*,Must,Met,"Yes, today\.",,Order pages \d+ 1\.1,,,Demands,Anhang A \(Exampleville\)\.xlsx,4$/)
    expect(rows[2]).toContain(`,Refused,"'=HYPERLINK(""http://example.test"")",Not planned,`)
    for (const row of rows.slice(1)) expect(row).not.toMatch(/(^|,)"?\s*[=+@-]/)
    const german = await download(P.viewer, 'GET', `${at.path}/export.csv?separator=semicolon`)
    expect(sameTable(new TextDecoder('utf-8', { ignoreBOM: true }).decode(german.bytes), new TextDecoder().decode(res.bytes))).toHaveLength(301)
  })

  test("the customer's file: its columns are named, and the answers stand in the rows of their demands", async () => {
    const seen = DemandWorkbook.parse((await w.call(P.viewer, 'GET', `${at.path}/workbook?fileId=${fileId}`)).body)
    expect(seen).toMatchObject({ fileId, withoutRow: 0, sheets: [{ name: 'Demands', demands: 300, suggested: { state: null, answer: 5, reason: null, requirement: null } }] })
    expect(seen.words).toEqual({ open: '', met: 'Met', partly_met: 'Partly met', refused: 'Refused', not_a_demand: '' })
    const body: FillDemandWorkbookBody = { fileId, sheets: [{ name: 'Demands', columns: { state: 5, answer: 6, requirement: 7, reason: 8 } }], words: { ...seen.words, met: 'Yes' } }
    const res = await download(P.viewer, 'POST', `${at.path}/workbook`, body)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe(DEMAND_WORKBOOK_MEDIA_TYPE)
    expect(res.headers.get('content-disposition')).toContain("filename*=UTF-8''Anhang%20A%20(Exampleville).xlsx")
    const read = convertXlsx(res.bytes, { maxChars: 2_000_000 }).markdown
    expect(read).toMatch(/\| 1\.1 \| [^|]+ \| Must \| 3 \| Yes \| Yes, today\. \| Order pages \d+ 1\.1 \|/)
    expect(read).toMatch(/\| 1\.2 \| [^|]+ \| Must \| 3 \| Refused \| =HYPERLINK\("http:\/\/example\.test"\) \|/)
    expect(read).toContain('| Partly met | Ja 🎉 |')
    // the file that was uploaded is as it was
    expect((await download(P.viewer, 'POST', `${at.path}/workbook`, { ...body, sheets: [{ name: 'Demands', columns: { state: null, answer: null, requirement: null, reason: null } }] })).bytes).toEqual(tenderExcel())
  })

  test('what cannot be filled in is said, and a request that names a column twice is refused', async () => {
    const other = await aProject()
    const words = { open: '', met: 'Yes', partly_met: 'Partly', refused: 'No', not_a_demand: '' }
    const columns = { state: 5, answer: 6, requirement: null, reason: null }
    const fill = (path: string, body: Record<string, unknown>) => w.call(P.admin, 'POST', `${path}/workbook`, { fileId, sheets: [{ name: 'Demands', columns }], words, ...body })
    expect((await fill(at.path, { sheets: [{ name: 'Demands', columns: { ...columns, answer: 5 } }] })).status).toBe(400)
    expect((await fill(at.path, { sheets: [{ name: 'Demands', columns }, { name: 'Demands', columns }] })).status).toBe(400)
    expect((await fill(at.path, { sheets: [{ name: 'Demands', columns: { ...columns, answer: 16_385 } }] })).status).toBe(400)
    // a file the list was not made from, and one of a list without files
    for (const res of [await fill(at.path, { fileId: crypto.randomUUID() }), await fill((await aList(projectId)).at.path, {})]) expect(res.body.error).toMatchObject({ code: 'demands_refused', details: { problem: 'not_found' } })
    // a list whose sections nobody read yet: the file is there, and there is nothing to write into it
    const unread = DemandList.parse((await w.call(P.admin, 'POST', `${base(projectId)}/demand-lists`, { name: 'Not read yet', fileIds: [fileId] })).body)
    const unreadPath = `${base(projectId)}/demand-lists/${unread.id}`
    for (const res of [await w.call(P.admin, 'GET', `${unreadPath}/workbook?fileId=${fileId}`), await fill(unreadPath, {})]) expect(res.body.error).toMatchObject({ code: 'demands_refused', details: { problem: 'none_taken' } })
    // a text file, and a file that only says it is one of Excel
    const text = await anExcelList(other, new TextEncoder().encode('No.,Requirement'), 'list.csv', 'text/csv')
    expect((await fill(text.at.path, { fileId: text.fileId })).body.error).toMatchObject({ code: 'demands_refused', details: { problem: 'not_excel' } })
    expect(text.made.files).toMatchObject([{ isWorkbook: false }])
    const damaged = await anExcelList(other, tenderExcel().slice(0, 2_000), 'damaged.xlsx')
    expect(damaged.made.files).toMatchObject([{ isWorkbook: true }])
    expect((await w.call(P.admin, 'GET', `${damaged.at.path}/workbook?fileId=${damaged.fileId}`)).body.error).toMatchObject({ code: 'demands_refused', details: { problem: 'not_excel' } })
    await w.t.admin`update knowledge_versions set size_bytes = ${DEMAND_LIMITS.workbookBytes + 1} where file_id = ${damaged.fileId}`
    expect((await w.call(P.admin, 'GET', `${damaged.at.path}/workbook?fileId=${damaged.fileId}`)).body.error).toMatchObject({ code: 'demands_refused', details: { problem: 'too_large', max: DEMAND_LIMITS.workbookBytes } })
  })

  test('a demand whose row is of an older version of the file is not written into another row', async () => {
    const own = await anExcelList(await aProject(), tenderExcel(), 'versions.xlsx')
    const [kept] = await demands(own.at)
    await w.t.admin`update demands set file_version = 2 where list_id = ${own.at.listId} and id <> ${kept!.id}`
    const object = await w.deps.objects.putFromServer({ orgId: A, class: 'knowledge', fileName: 'versions.xlsx', contentType: DEMAND_WORKBOOK_MEDIA_TYPE, body: tenderExcel(), createdBy: P.owner.userId })
    await w.t.admin`insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256, uploaded_by) select org_id, file_id, 2, ${object.id}, content_type, size_bytes, ${'1'.repeat(64)}, uploaded_by from knowledge_versions where file_id = ${own.fileId}`
    await w.t.admin`update knowledge_files set current_version = 2 where id = ${own.fileId}`
    const seen = DemandWorkbook.parse((await w.call(P.owner, 'GET', `${own.at.path}/workbook?fileId=${own.fileId}`)).body)
    expect(seen).toMatchObject({ withoutRow: 1, sheets: [{ demands: 299 }] })
  })

  test('a file that stays in its document system is read there, or the person hears why not (SRC-11)', async () => {
    const own = await anExcelList(await aProject(), tenderExcel(), 'at the source.xlsx')
    const [stored] = (await w.t.admin`select object_id as id from knowledge_versions where file_id = ${own.fileId}`) as Array<{ id: string }>
    await w.t.admin`update knowledge_versions set object_id = null, original_ref = 'tender', text_bytes = 10 where file_id = ${own.fileId}`
    const asked: unknown[] = []
    let answer: () => Promise<Uint8Array> = async () => tenderExcel()
    const app = w.app({
      deps: {
        originals: {
          keep: () => undefined,
          read(_db, at) {
            asked.push(at)
            return answer()
          },
        },
      },
    })
    const read = () => app.call(P.viewer, 'GET', `${own.at.path}/workbook?fileId=${own.fileId}`)
    expect(DemandWorkbook.parse((await read()).body)).toMatchObject({ withoutRow: 0, sheets: [{ demands: 300 }] })
    expect(asked).toEqual([expect.objectContaining({ orgId: A, fileId: own.fileId, version: 1 })])
    for (const [problem, said] of [['changed', 'changed'], ['unavailable', 'source_away'], ['waiting', 'source_away'], ['gone', 'source_away']] as const) {
      answer = () => Promise.reject(new OriginalAway(problem))
      expect((await read()).body.error).toMatchObject({ code: 'demands_refused', details: { problem: said } })
    }
    await w.t.admin`update knowledge_versions set object_id = ${stored!.id}, original_ref = null, text_bytes = null where file_id = ${own.fileId}`
  })

  test('a person exports 10 times a minute', async () => {
    const own = await aList(await aProject())
    const statuses = []
    for (let i = 0; i <= DEMAND_LIMITS.exportsPerMinute; i++) statuses.push((await download(P.commenter, 'GET', `${own.at.path}/export.csv`)).status)
    expect(statuses).toEqual([...Array.from({ length: DEMAND_LIMITS.exportsPerMinute }, () => 200), 429])
  })
})

describe('who may do what', () => {
  test('every role, another organisation and signed out, on every route', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    const linked = Demand.parse((await link(at, ids[0]!, spec.id, '1.1')).body).requirements[0]!.id
    const file = crypto.randomUUID()
    const words = { open: '', met: 'Yes', partly_met: 'Partly', refused: 'No', not_a_demand: '' }
    // 422: the list has no such file
    const reads: Array<[method: string, path: string, status: number, body?: unknown]> = [
      ['GET', `${base(projectId)}/demand-requirements`, 200],
      ['GET', `/api/v1/orgs/${A}/documents/${spec.id}/demands`, 200],
      ['GET', `${at.path}/export.csv`, 200],
      ['GET', `${at.path}/workbook?fileId=${file}`, 422],
      ['POST', `${at.path}/workbook`, 422, { fileId: file, sheets: [{ name: 'Demands', columns: { state: 1, answer: null, requirement: null, reason: null } }], words }],
    ]
    const writes: Array<[method: string, path: string, status: number, body?: unknown]> = [
      ['POST', `${at.path}/changes`, 200, { changes: [{ demandId: ids[1]!, revision: 0, state: 'open' }] }],
      ['POST', `${at.path}/demands/${ids[0]}/requirements`, 200, { documentId: spec.id, anchor: '1.1' }],
      ['POST', `${at.path}/requirements/decisions`, 200, { decision: 'accept', linkIds: [linked] }],
      ['DELETE', `${at.path}/demands/${ids[0]}/requirements/${linked}`, 200],
    ]
    const statuses = async (who: Person | null, routes: typeof reads) => {
      const out = []
      for (const [method, path, , body] of routes) out.push((await w.call(who, method, path, body)).status)
      return out
    }
    const same = (status: number, routes: typeof reads) => routes.map(() => status)
    const reader = await w.signIn(`dlinks-reader-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, reader, 'viewer')
    await inA((tx) => putMember(tx, sctx, ownerActor(), projectId, reader.userId, 'viewer'))
    expect(await statuses(reader, reads)).toEqual(reads.map((r) => r[2]))
    for (const who of [reader, P.viewer, P.commenter]) expect(await statuses(who, writes)).toEqual(same(403, writes))
    for (const who of [P.orgEditor, P.outsider]) expect({ who: who.email, r: await statuses(who, reads), w: await statuses(who, writes) }).toEqual({ who: who.email, r: same(404, reads), w: same(404, writes) })
    expect([await statuses(null, reads), await statuses(null, writes)]).toEqual([same(401, reads), same(401, writes)])
    expect(await statuses(P.editor, writes)).toEqual(writes.map((r) => r[2]))
  })

  test('while the switch is off nothing is changed; what is there is read, exported, and still follows its requirement', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    const met = await metWith(at, ids[0]!, spec.id, '1.3')
    const setFlag = async (on: boolean) => {
      await changeFlag(w.t.db, 'specs.demands', () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-1 test' })
      await w.deps.flags.refresh()
    }
    await setFlag(false)
    try {
      for (const res of [await change(at, [{ demandId: ids[1]!, revision: 0, kind: 'should' }]), await link(at, ids[1]!, spec.id, '1.1'), await unlink(at, ids[0]!, met.requirements[0]!.id), await decideLinks(at, 'accept', [crypto.randomUUID()])]) {
        expect({ status: res.status, error: res.body.error }).toMatchObject({ status: 403, error: { code: 'feature_disabled', details: { flag: 'specs.demands' } } })
      }
      await rewrite(spec.id, requirements([CRITERIA.list]))
      expect(await demand(at, ids[0]!)).toMatchObject({ state: 'open', note: 'requirement_gone' })
      expect((await download(P.editor, 'GET', `${at.path}/export.csv`)).status).toBe(200)
    } finally {
      await setFlag(true)
    }
  })

  test('each step is in the activity and the audit log, with ids and counts and never a word', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    await propose(at, [{ demandId: ids[1]!, documentId: spec.id, anchor: '1.2', reason: 'Secret reason of the agent about orders' }])
    await decideLinks(at, 'accept', [(await demand(at, ids[1]!)).requirements[0]!.id])
    await metWith(at, ids[0]!, spec.id, '1.3')
    await rewrite(spec.id, requirements([CRITERIA.list, CRITERIA.sort]))
    await rewrite(spec.id, requirements([CRITERIA.list, CRITERIA.sort, CRITERIA.keep]))
    await unlink(at, ids[0]!, (await demand(at, ids[0]!)).requirements[0]!.id)
    await download(P.editor, 'GET', `${at.path}/export.csv`)
    const own = { project_id: projectId }
    const expected = [
      ['specs.demands.requirements_proposed', { ...own, proposed: 1 }],
      ['specs.demands.requirements_decided', { ...own, decision: 'accept', requirements: 1 }],
      ['specs.demand.requirement_linked', { ...own, list_id: at.listId, document_id: spec.id }],
      ['specs.demand.updated', { ...own, list_id: at.listId, state: 'met', fields: ['state', 'answer'] }],
      ['specs.demands.reopened', { ...own, opened: 1, restored: 0 }],
      ['specs.demands.reopened', { ...own, opened: 0, restored: 1 }],
      ['specs.demand.requirement_unlinked', { ...own, list_id: at.listId, document_id: spec.id }],
      ['specs.demand_list.exported', { ...own, format: 'csv', demands: 3 }],
    ]
    const activity = await w.t.admin`select verb, data, document_id as document from spec_activity where project_id = ${projectId} and verb like 'specs.demand%' order by id`
    expect(activity.map((a: { verb: string; data: unknown }) => [a.verb, a.data])).toEqual(expected)
    expect(activity[4]).toMatchObject({ document: spec.id })
    const audit = await w.t.admin`select action, details from audit_events where org_id = ${A} and action like 'specs.demand%' and details->>'project_id' = ${projectId} order by occurred_at, id`
    expect(audit.map((a: { action: string; details: unknown }) => [a.action, a.details])).toEqual(expected)
    expect(JSON.stringify([...audit, ...activity])).not.toMatch(/secret|orders|years/i)
  })
})
