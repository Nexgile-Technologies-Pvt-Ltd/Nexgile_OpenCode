/**
 * EAS-1 and DPH-6 on PostgreSQL, through HTTP and the co-editing service: how complete each feature of a project is and what is open on it.
 * The counts stand against an independent count of the pages (`specs.caseStates.get`), and stay so after an edit, an answer of a person and
 * of an agent, an own case, a requirement that is moved to another page and a delete. Then the state of the work, the code, the tests and who
 * looks after a feature; the same numbers in the tree and on the home; who sees what; the switch; and what a project of 1,000 features costs. How a feature with sub-features adds up is in
 * packages/spec-model/src/__tests__/page-depth.test.ts.
 * Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DocumentCaseStates, FeaturesNumbers, PAGE_DEPTH_STATES, ProjectDocumentSummary, ProjectHome, RequirementCaseList, SpecTree, type FeatureNumbers } from '@nexgile/platform-client'
import type { FinishItemStatus } from '@nexgile/spec-model/features'
import { DEPTH_STATES } from '@nexgile/spec-model/page-depth'
import { REQUIREMENT_CASE_IDS } from '@nexgile/spec-model/requirement-cases'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { setSpecFeatures } from '../../features.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { recordFoundCases, type FoundCase } from '../../requirement-cases/states.ts'
import { featureNext } from '../../one-page/next.ts'
import { pageSteps } from '../../one-page/steps.ts'
import { draftFeatures, roundsOf, stagesOfPages, workOf } from '../../one-page/work.ts'
import { countFresh } from '../fresh.ts'
import { featureNumbers, featuresTotal, pageDepths } from '../numbers.ts'
import { pagesOfProject } from '../../recovery/planned-pages.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let service: CollabService
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'supplier' | 'nobody' | 'outsider', Person>

const flip = async (on: boolean) => {
  await changeFlag(w.t.db, 'specs.full_depth', () => ({ enabled: true, percent: 100, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'EAS-1 test' })
  await Promise.all([w.deps.flags.refresh(), app.deps.flags.refresh()])
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'depth')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'viewer', 'supplier', 'nobody'] as const) {
    P[who] = await w.signIn(`depth-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => (w.clock.now += 1_000) }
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
  await flip(true)
}, 120_000)

afterAll(async () => {
  await service?.close()
  await w?.close()
}, 60_000)

// Creates are 30 an hour for each person
beforeEach(() => {
  w.clock.now += 3_601_000
})

const ownerActor = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], userId = P.owner.userId) => w.t.db.withOrg(A, fn, { userId })

let keys = 0
async function aProject(): Promise<string> {
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, ownerActor(), { name: 'Office', key: `DN${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: '', visibility: 'private' }, { builtinSkills: false })
    for (const who of ['editor', 'viewer'] as const) await putMember(tx, sctx, ownerActor(), project.id, P[who].userId, who)
    return project.id
  })
}

interface Req {
  title: string
  criteria: string[]
}
const VAT: Req = { title: 'Compute the tax', criteria: ['WHEN a line is stored THE SYSTEM SHALL compute its tax.', 'IF the rate is missing THEN THE SYSTEM SHALL ask for it.'] }
const REMIND: Req = { title: 'Send a reminder', criteria: ['WHEN 14 days are over THE SYSTEM SHALL send a reminder.'] }
const page = (letters: string, requirements: readonly Req[], says = 'What the office does with it.') =>
  `# Title\n\n${says}\n\n## Requirements\n\n${requirements.map((r, i) => `### REQ-${letters}-${String(i + 1).padStart(3, '0')}: ${r.title}\n\n**User Story:** As a clerk, I want this, so that nobody waits.\n\n#### Acceptance Criteria\n\n${r.criteria.map((t, n) => `${n + 1}. ${t}`).join('\n')}\n`).join('\n')}`

const of = (projectId: string, more = '', orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${projectId}${more}`
const write = (id: string, markdown: string) => applyServerChange(A, id, { kind: 'suggestions', actorUserId: P.editor.userId, ref: 'test' }, ({ doc, adapter }) => adapter.applyMarkdown(doc, markdown, 'feature', 'test'))

async function aFeature(projectId: string, name: string, text?: string, parentId?: string): Promise<string> {
  const res = await w.call(P.editor, 'POST', of(projectId, '/documents'), { kind: 'feature', name, title: name })
  expect(res.status).toBe(201)
  const { id } = ProjectDocumentSummary.parse(res.body)
  if (text !== undefined) await write(id, text)
  if (parentId) expect((await w.call(P.editor, 'PATCH', `/api/v1/orgs/${A}/documents/${id}/position`, { parentId })).status).toBe(200)
  return id
}
const removed = async (projectId: string, id: string) => expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/documents/${id}`)).status).toBe(204)

const read = (projectId: string, who: Person | null = P.viewer, orgId = A) => w.call(who, 'GET', of(projectId, '/features/numbers', orgId))
async function numbers(projectId: string, who: Person = P.viewer): Promise<FeaturesNumbers & { by: Record<string, FeatureNumbers> }> {
  const res = await read(projectId, who)
  expect({ status: res.status, error: (res.body as { error?: unknown }).error }).toEqual({ status: 200, error: undefined })
  const all = FeaturesNumbers.parse(res.body)
  return { ...all, by: Object.fromEntries(all.items.map((f) => [f.name, f])) }
}

/** The same numbers, counted one by one from what the page itself says. */
async function counted(documentId: string) {
  const res = await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-documents/${documentId}/cases`)
  expect(res.status).toBe(200)
  const { requirements } = DocumentCaseStates.parse(res.body)
  const states = requirements.flatMap((r) => r.cases.map((x) => x.state))
  return {
    requirements: requirements.length,
    criteria: requirements.reduce((n, r) => n + r.criteria, 0),
    open: states.filter((s) => s === 'missing' || s === 'question').length,
    unchecked: states.filter((s) => s === 'unchecked').length,
  }
}
const found = (documentId: string, list: FoundCase[]) => inA((tx) => recordFoundCases(tx, sctx, { userId: P.editor.userId, source: 'agent' }, documentId, list))
/** A person says it of the first requirement, having seen what stands there now. */
const say = async (documentId: string, caseId: string, title: string, body: Record<string, unknown>) => {
  const path = `/api/v1/orgs/${A}/spec-documents/${documentId}/cases`
  const { requirements } = DocumentCaseStates.parse((await w.call(P.editor, 'GET', path)).body)
  const from = requirements[0]!.cases.find((x) => x.caseId === caseId)!.at
  const res = await w.call(P.editor, 'PUT', `${path}/${caseId}`, { requirement: { anchor: requirements[0]!.anchor, title }, from, ...body })
  expect({ status: res.status, error: (res.body as { error?: unknown }).error }).toEqual({ status: 200, error: undefined })
}
const ALL = REQUIREMENT_CASE_IDS.length
const answered = (anchor: string, criterion: string): FoundCase[] => REQUIREMENT_CASE_IDS.map((caseId) => ({ anchor, caseId, state: 'answered', criteria: [criterion] }))

describe('how complete a feature is', () => {
  test('WLK-1: the letters of a page are the ones of its own requirements, not of another page that its first sentence names', async () => {
    const projectId = await aProject()
    await aFeature(projectId, 'lists', page('FIND', [VAT]))
    await aFeature(projectId, 'year', page('FIND-YEAR', [REMIND], 'Each entry shows what REQ-FIND-001 and AC-FIND-001.1 set for a list.'))
    await aFeature(projectId, 'told', 'What REQ-FIND-001 sets holds here too.\n\n## Requirements\n')
    // numbers of this kind have no letters, whatever the text names
    await aFeature(projectId, 'numbered', '# Numbered\n\nAs REQ-FIND-001 says.\n\n## Requirements\n\n### Requirement 1: Send it\n\n#### Acceptance Criteria\n\n1. WHEN it is due THE SYSTEM SHALL send it.\n')
    const { by } = await numbers(projectId)
    expect(['lists', 'year', 'told', 'numbered'].map((name) => by[name]!.letters)).toEqual(['FIND', 'FIND-YEAR', null, null])
    const codes = async () => Object.fromEntries((await inA((tx) => pagesOfProject(tx, projectId))).map((x) => [x.name, x.code]))
    const all = { lists: 'FIND', year: 'FIND-YEAR', told: null, numbered: null }
    expect(await codes()).toEqual(all)
    // and before anybody worked them out
    await w.t.admin`update spec_documents set depth_revision = null, id_letters = null where project_id = ${projectId}`
    expect(await codes()).toEqual(all)
  })

  test('its numbers are the ones of its page: new, after an agent looked, after a person said something, and after an edit', async () => {
    const projectId = await aProject()
    expect(await numbers(projectId)).toEqual({ items: [], total: { features: 0, complete: 0, requirements: 0, criteria: 0, open: 0, unchecked: 0, flags: 0 }, by: {} })
    const id = await aFeature(projectId, 'master-data', page('BAS', [VAT, REMIND], 'Customers, sites and suppliers. Each once.'))
    await aFeature(projectId, 'empty', '# Empty\n\n## Requirements\n')

    let now = await numbers(projectId)
    expect(now.by['master-data']).toMatchObject({ id, title: 'master-data', parentId: null, letters: 'BAS', sentence: 'Customers, sites and suppliers.', depth: { requirements: 2, criteria: 3, open: 0, unchecked: 2 * ALL, state: 'unchecked' }, flags: 0 })
    expect(now.by['empty']).toMatchObject({ letters: null, sentence: null, depth: { requirements: 0, criteria: 0, open: 0, unchecked: 0, state: 'empty' } })
    expect(now.total).toEqual({ features: 2, complete: 0, requirements: 2, criteria: 3, open: 0, unchecked: 2 * ALL, flags: 0 })

    const same = async () => {
      const { depth } = (await numbers(projectId)).by['master-data']!
      const { state, ...rest } = depth
      expect(rest).toEqual(await counted(id))
      return depth
    }
    // an agent looked at both: one case of the first is missing, one asks, all the rest has an answer
    await found(id, [...answered('REQ-BAS-001', 'AC-BAS-001.1'), ...answered('REQ-BAS-002', 'AC-BAS-002.1')].map((f) => (f.anchor === 'REQ-BAS-001' && f.caseId === 'limits' ? { ...f, state: 'missing', criteria: [] } : f.anchor === 'REQ-BAS-001' && f.caseId === 'taken_back' ? { ...f, state: 'question', criteria: [], reason: 'Can it be taken back?' } : f)))
    expect(await same()).toEqual({ requirements: 2, criteria: 3, open: 2, unchecked: 0, state: 'open' })

    // a person says that two of them are not needed: complete
    await say(id, 'limits', VAT.title, { state: 'not_needed', reason: 'A rate has none.' })
    expect(await same()).toMatchObject({ open: 1, state: 'open' })
    await say(id, 'taken_back', VAT.title, { state: 'not_needed', reason: 'It is computed again.' })
    expect(await same()).toEqual({ requirements: 2, criteria: 3, open: 0, unchecked: 0, state: 'complete' })
    now = await numbers(projectId)
    expect([now.total.complete, now.total.features]).toEqual([1, 2])

    // the criterion that answered the first is taken out: what it answered is open again; and a third requirement nobody looked at
    await write(id, page('BAS', [{ title: VAT.title, criteria: [VAT.criteria[1]!] }, REMIND, { title: 'New', criteria: ['THE SYSTEM SHALL be new.'] }]))
    expect(await same()).toEqual({ requirements: 3, criteria: 3, open: ALL - 2, unchecked: ALL, state: 'open' })
    // and back
    await write(id, page('BAS', [VAT, REMIND]))
    expect(await same()).toMatchObject({ requirements: 2, open: 0, unchecked: 0, state: 'complete' })
  })

  test('a case that is switched off counts nowhere, an own one everywhere, without reading a page again', async () => {
    const projectId = await aProject()
    const id = await aFeature(projectId, 'tax', page('TAX', [VAT]))
    await found(id, answered('REQ-TAX-001', 'AC-TAX-001.1').map((f) => (f.caseId === 'limits' ? { ...f, state: 'missing', criteria: [] } : f)))
    expect((await numbers(projectId)).by.tax!.depth).toMatchObject({ open: 1, unchecked: 0, state: 'open' })
    const [before] = await w.t.admin`select depth_revision, updated_at from spec_documents where id = ${id}`
    const path = `/api/v1/orgs/${A}/spec-projects/${projectId}/requirement-cases`
    const save = async (change: (cases: Array<{ id: string; on: boolean; name?: string; question?: string }>) => unknown[]) => {
      const list = RequirementCaseList.parse((await w.call(P.owner, 'GET', path)).body)
      const res = await w.call(P.owner, 'PUT', path, { version: list.version, cases: change(list.cases.map((x) => ({ id: x.id, on: x.on, ...(x.isOwn ? { name: x.name, question: x.question } : {}) }))) })
      expect(res.status).toBe(200)
    }
    await save((cases) => cases.map((x) => (x.id === 'limits' ? { ...x, on: false } : x)))
    expect((await numbers(projectId)).by.tax!.depth).toEqual({ ...(await counted(id)), state: 'complete' })
    await save((cases) => [...cases, { id: crypto.randomUUID(), on: true, name: 'Without a network', question: 'What then?' }])
    expect((await numbers(projectId)).by.tax!.depth).toEqual({ ...(await counted(id)), state: 'unchecked' })
    expect((await numbers(projectId)).by.tax!.depth.unchecked).toBe(1)
    const [after] = await w.t.admin`select depth_revision, updated_at from spec_documents where id = ${id}`
    expect(after).toEqual(before)
  })

  test('a requirement that is moved to another page takes its answers along, whichever page is stored first', async () => {
    for (const first of ['cut', 'put'] as const) {
      const projectId = await aProject()
      const from = await aFeature(projectId, 'from', page('BAS', [VAT, REMIND]))
      const to = await aFeature(projectId, 'to', page('REM', [{ title: 'Pay', criteria: ['WHEN the day comes THE SYSTEM SHALL pay.'] }]))
      await found(from, [...answered('REQ-BAS-001', 'AC-BAS-001.1'), ...answered('REQ-BAS-002', 'AC-BAS-002.1')])
      expect((await numbers(projectId)).total.complete).toBe(1)
      const cut = () => write(from, page('BAS', [VAT]))
      const put = () => write(to, page('REM', [{ title: 'Pay', criteria: ['WHEN the day comes THE SYSTEM SHALL pay.'] }, REMIND]))
      if (first === 'cut') { await cut(); await put() } else { await put(); await cut() }
      const { by } = await numbers(projectId)
      expect({ first, from: by.from!.depth, to: by.to!.depth }).toEqual({ first, from: { ...(await counted(from)), state: 'complete' }, to: { ...(await counted(to)), state: 'unchecked' } })
      expect(by.to!.depth.unchecked).toBe(ALL)
    }
  })

  test('sub-features, a delete and a page that no job counted yet', async () => {
    const projectId = await aProject()
    const parent = await aFeature(projectId, 'billing', '# Billing\n\nAll about invoices.\n')
    const sub = await aFeature(projectId, 'tax', page('TAX', [VAT]), parent)
    await aFeature(projectId, 'reminders', page('REM', [REMIND]), parent)
    await found(sub, answered('REQ-TAX-001', 'AC-TAX-001.1'))
    let now = await numbers(projectId)
    expect(now.by.tax!.parentId).toBe(parent)
    expect(now.by.billing!.depth.state).toBe('empty')
    expect(now.total).toMatchObject({ features: 3, complete: 1, requirements: 2 })
    // the parent is gone: its sub-features move up, and the sum has what is left
    await removed(projectId, parent)
    now = await numbers(projectId)
    expect(now.items.map((f) => [f.name, f.parentId]).sort()).toEqual([['reminders', null], ['tax', null]])

    // as after a failure, a copy, or a time before the numbers were kept: whoever asks first counts
    await w.t.admin`update spec_documents set depth_revision = null, requirement_count = null, criterion_count = null, case_counts = null, id_letters = null, opening_sentence = null where project_id = ${projectId}`
    const again = await numbers(projectId)
    expect(again).toEqual(now)
    const [left] = await w.t.admin`select count(*)::int as n from spec_documents where project_id = ${projectId} and kind = 'feature' and deleted_at is null and depth_revision is distinct from revision`
    expect(left!.n).toBe(0)
  })

  test('the states of the client are the ones of the model', () => {
    expect<readonly string[]>(PAGE_DEPTH_STATES).toEqual(DEPTH_STATES)
  })
})

describe('what is open on a feature, and how far its work is', () => {
  test('flags count until they are decided', async () => {
    const projectId = await aProject()
    const id = await aFeature(projectId, 'tax', page('TAX', [VAT]))
    const now = new Date(w.clock.now)
    const thread = async (kind: string | null, resolved = false) => {
      const t = Bun.randomUUIDv7()
      await w.t.admin`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, status, created_by, created_at, updated_at, kind, resolved_at, resolved_by)
        values (${t}, ${A}, ${projectId}, ${id}, '{"type":"document"}', ${resolved ? 'resolved' : 'open'}, ${P.editor.userId}, ${now}, ${now}, ${kind}, ${resolved ? now : null}, ${resolved ? P.editor.userId : null})`
    }
    await thread('contradicts')
    await thread('missing')
    await thread('unclear', true)
    await thread(null)
    expect((await numbers(projectId)).by.tax!.flags).toBe(2)
    expect((await numbers(projectId)).total.flags).toBe(2)
  })

  test('not built, planned, in work, built: from its changes and the code that is named for it', async () => {
    const projectId = await aProject()
    const id = await aFeature(projectId, 'tax', page('TAX', [VAT]))
    const work = async () => {
      const f = (await numbers(projectId)).by.tax!
      return [f.work, f.isBuilt]
    }
    expect(await work()).toEqual(['not_built', false])
    const spec = await inA(async (tx) => {
      const { spec } = await createSpec(tx, sctx, ownerActor(), projectId, { name: 'Compute it', type: 'feature', flow: 'quick', description: '' })
      await setSpecFeatures(tx, sctx, ownerActor(), spec.id, [id])
      return spec
    })
    expect(await work()).toEqual(['planned', false])
    const item = (status: string, n: number) => w.t.admin`insert into work_items (id, org_id, project_id, spec_id, number, title, status) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${spec.id}, ${900 + n}, 'Do it', ${status})`
    await item('ready', 1)
    expect(await work()).toEqual(['planned', false])
    await item('in_progress', 2)
    expect(await work()).toEqual(['doing', false])
    await w.t.admin`update work_items set status = 'done' where spec_id = ${spec.id}`
    expect(await work()).toEqual(['built', true])
  })

  test('DPH-7: work items that were made from the page itself count as a change does', async () => {
    const projectId = await aProject()
    const id = await aFeature(projectId, 'tax', page('TAX', [VAT]))
    const other = await aFeature(projectId, 'other', page('OTH', [VAT]))
    const work = async () => {
      const { by } = await numbers(projectId)
      const drafts = await inA((tx) => draftFeatures(tx, projectId, [id, other]))
      expect([by.other!.work, drafts.has(other)]).toEqual(['not_built', true])
      return [by.tax!.work, by.tax!.isBuilt, drafts.has(id)]
    }
    const item = async (status: string, n: number, about = id) => {
      const itemId = Bun.randomUUIDv7()
      await w.t.admin`insert into work_items (id, org_id, project_id, number, title, status, created_at) values (${itemId}, ${A}, ${projectId}, ${900 + n}, 'Do it', ${status}, ${new Date((w.clock.now += 1_000))})`
      await w.t.admin`insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${itemId}, 'document', ${about})`
      return itemId
    }
    expect(await work()).toEqual(['not_built', false, true])
    // canceled work is no work
    await item('canceled', 1)
    expect(await work()).toEqual(['not_built', false, true])
    const [first, second] = [await item('ready', 2), await item('backlog', 3)]
    expect(await work()).toEqual(['planned', false, true])
    const move = async (itemId: string, status: string) => {
      await w.t.admin`update work_items set status = ${status} where id = ${itemId}`
      await w.t.admin`insert into work_item_events (id, org_id, project_id, item_id, source, field, new, at) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${itemId}, 'person', 'status', to_jsonb(${status}::text), ${new Date((w.clock.now += 1_000))})`
    }
    await move(first, 'in_progress')
    expect(await work()).toEqual(['doing', false, true])
    await move(first, 'done')
    expect(await work()).toEqual(['doing', false, true])
    await move(second, 'done')
    expect(await work()).toEqual(['built', true, false])
    // new work on it: what is built stays built
    const third = await item('ready', 4)
    expect(await work()).toEqual(['planned', true, false])
    await move(third, 'in_progress')
    expect(await work()).toEqual(['doing', true, false])
  })

  test('PAS: a feature that finished work from the past made is shown as built, stays a draft, and nobody is offered to split it; without that work it is as before', async () => {
    const projectId = await aProject()
    // the first steps offer the page that changed last
    const other = await aFeature(projectId, 'other', page('OTH', [VAT]))
    const id = await aFeature(projectId, 'tax', page('TAX', [VAT]))
    await w.t.admin`update spec_documents set updated_at = updated_at - interval '1 hour' where id = ${other}`
    const work = async () => {
      const { by } = await numbers(projectId)
      const stages = await inA((tx) => stagesOfPages(tx, projectId, [id, other]))
      const steps = await inA((tx) => pageSteps(tx, projectId))
      const { next } = await inA((tx) => featureNext(tx, id))
      expect([by.other!.work, by.other!.isBuilt, stages.get(other)]).toEqual(['not_built', false, { isDraft: true, hasWork: false }])
      // its page and the list of features say the same
      expect([next.work, next.isDraft]).toEqual([by.tax!.work, stages.get(id)!.isDraft])
      return [by.tax!.work, by.tax!.isBuilt, next.isDraft, next.counts.items, steps.toSplit?.slug]
    }
    const item = async (status: string, n: number, isPast: boolean) => {
      const itemId = Bun.randomUUIDv7()
      await w.t.admin`insert into work_items (id, org_id, project_id, number, title, status, from_past) values (${itemId}, ${A}, ${projectId}, ${900 + n}, 'Do it', ${status}, ${isPast})`
      await w.t.admin`insert into work_item_context_links (id, org_id, project_id, item_id, kind, document_id) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${itemId}, 'document', ${id})`
      return itemId
    }
    expect(await work()).toEqual(['not_built', false, true, 0, 'tax'])
    const [first, second] = [await item('done', 1, true), await item('done', 2, true)]
    // it is there, and none of it is an item of today
    expect(await work()).toEqual(['built', true, true, 0, 'other'])
    const today = await item('ready', 3, false)
    expect(await work()).toEqual(['planned', true, true, 1, 'other'])
    await w.t.admin`delete from work_items where id in (${today}, ${first})`
    expect(await work()).toEqual(['built', true, true, 0, 'other'])
    // taken back
    await w.t.admin`delete from work_items where id = ${second}`
    expect(await work()).toEqual(['not_built', false, true, 0, 'tax'])
  })

  test('DPH-7: a feature is no draft once somebody approved its page, or code is named for it', async () => {
    const projectId = await aProject()
    const id = await aFeature(projectId, 'tax', page('TAX', [VAT]))
    const isDraft = async () => (await inA((tx) => draftFeatures(tx, projectId, [id]))).has(id)
    expect(await isDraft()).toBe(true)
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${id}`
    expect(await isDraft()).toBe(false)
    await w.t.admin`update spec_documents set lock = 'none' where id = ${id}`
    await w.t.admin`insert into spec_document_links (id, org_id, project_id, document_id, position, kind, href, target_path, status) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${id}, 0, 'code', 'src/tax.ts', 'src/tax.ts', 'ok')`
    expect(await isDraft()).toBe(false)
    expect((await inA((tx) => draftFeatures(tx, projectId, []))).size).toBe(0)
  })

  test('the first three places in the code, by name, and how many there are; one that turned out wrong is none', async () => {
    const projectId = await aProject()
    const id = await aFeature(projectId, 'tax', page('TAX', [VAT]))
    const now = new Date(w.clock.now)
    const code = async (path: string, state = 'checked') => {
      const source = Bun.randomUUIDv7()
      await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
        values (${source}, ${A}, ${projectId}, ${id}, 'REQ-TAX-001', ${VAT.title}, 'code', ${'b'.repeat(64)}, 'agent', ${now}, ${now})`
      await w.t.admin`insert into requirement_source_code (source_id, org_id, project_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
        values (${source}, ${A}, ${projectId}, 'octo/shop', ${path}, 1, 2, ${'a'.repeat(40)}, 'x', ${state}, ${now})`
    }
    for (const path of ['src/d.ts', 'src/b.ts', 'src/a.ts', 'src/c.ts', 'src/a.ts']) await code(path)
    await code('src/0-wrong.ts', 'wrong')
    await code('src/0-gone.ts', 'gone')
    const f = (await numbers(projectId)).by.tax!
    expect([f.code, f.work, f.isBuilt]).toEqual([{ paths: ['src/a.ts', 'src/b.ts', 'src/c.ts'], count: 4 }, 'built', true])
  })

  test('who looks after it, and whether a test case checks one of its rules', async () => {
    const projectId = await aProject()
    const mine = await aFeature(projectId, 'tax', page('TAX', [VAT]))
    const theirs = await w.call(P.owner, 'POST', of(projectId, '/documents'), { kind: 'feature', name: 'other', title: 'Other' })
    expect(theirs.status).toBe(201)
    const [before, asOwner] = [await numbers(projectId, P.editor), await numbers(projectId, P.owner)]
    expect([before.by.tax!.isMine, before.by.other!.isMine, asOwner.by.tax!.isMine, asOwner.by.other!.isMine]).toEqual([true, false, false, true])
    expect(before.by.tax!.hasTests).toBe(false)

    expect((await w.call(P.editor, 'GET', `/api/v1/orgs/${A}/documents/${mine}/rules`)).status).toBe(200)
    const [rule] = await w.t.admin`select id, text_key from feature_rules where document_id = ${mine} and gone_at is null order by position limit 1`
    const test = Bun.randomUUIDv7()
    await w.t.admin`insert into test_cases (id, org_id, project_id, number, title, steps, status) values (${test}, ${A}, ${projectId}, 1, 'It is computed', '[{"action":"a","expected":"b"}]', 'active')`
    await w.t.admin`insert into test_case_rules (id, org_id, project_id, case_id, rule_id, rule_key, status, source, created_at, decided_at) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${test}, ${rule!.id}, ${rule!.text_key}, 'accepted', 'person', now(), now())`
    expect((await numbers(projectId)).by.tax!.hasTests).toBe(true)
    await w.t.admin`update test_cases set deleted_at = now() where id = ${test}`
    expect((await numbers(projectId)).by.tax!.hasTests).toBe(false)
  })

  test('work: the rounds in which a page was built', () => {
    const item = (status: FinishItemStatus, createdAt: number, since = createdAt) => ({ status, createdAt, since })
    expect(roundsOf([])).toEqual([])
    expect(roundsOf([item('canceled', 1)])).toEqual([])
    expect(roundsOf([item('done', 1, 5), item('ready', 2)])).toEqual([['done', 'ready']])
    // made after everything before was done; one that was made at that very moment belongs to it
    expect(roundsOf([item('ready', 9), item('done', 1, 5), item('done', 2, 8)])).toEqual([['done'], ['ready']])
    expect(roundsOf([item('done', 1, 5), item('done', 5, 6)])).toEqual([['done']])
    expect(roundsOf([item('done', 1, 5), item('done', 6, 7), item('in_progress', 8), item('ready', 9)])).toEqual([['done'], ['done'], ['in_progress', 'ready']])
  })

  test('work: every mix of changes', () => {
    const change = (approved: boolean, ...statuses: FinishItemStatus[]) => ({ workflow: { flow: 'requirements-first' as const, approvals: approved ? { requirements: {}, design: {}, tasks: {} } : {} }, statuses })
    expect(workOf([], false)).toEqual({ work: 'not_built', isBuilt: false })
    expect(workOf([], true)).toEqual({ work: 'built', isBuilt: true })
    expect(workOf([change(false)], true)).toEqual({ work: 'planned', isBuilt: true })
    expect(workOf([change(true, 'done', 'ready')], false)).toEqual({ work: 'doing', isBuilt: false })
    // its items are done, and nobody approved its documents
    expect(workOf([change(false, 'done')], false)).toEqual({ work: 'doing', isBuilt: false })
    expect(workOf([change(true, 'done', 'canceled'), change(false, 'ready', 'backlog')], false)).toEqual({ work: 'planned', isBuilt: true })
    expect(workOf([change(true, 'canceled')], false)).toEqual({ work: 'planned', isBuilt: false })
    expect(workOf([change(true, 'done')], false)).toEqual({ work: 'built', isBuilt: true })
  })
})

describe('the same numbers in the tree beside a document and on the home of the project', () => {
  const treeOf = async (projectId: string, who: Person = P.viewer) => {
    const res = await w.call(who, 'GET', of(projectId, '/contents/tree'))
    expect(res.status).toBe(200)
    return SpecTree.parse(res.body)
  }
  const homeOf = async (projectId: string, who: Person = P.viewer) => {
    const res = await w.call(who, 'GET', of(projectId, '/home'))
    expect(res.status).toBe(200)
    return ProjectHome.parse(res.body)
  }

  test('a feature, the requirements of a change and all features together say what the page says, right after each change', async () => {
    const projectId = await aProject()
    expect((await homeOf(projectId)).depth).toEqual({ features: 0, requirements: 0, criteria: 0, open: 0, unchecked: 0 })
    const id = await aFeature(projectId, 'tax', page('TAX', [VAT, REMIND]))
    const other = await aFeature(projectId, 'pay', page('PAY', [REMIND]))
    await aFeature(projectId, 'empty', '# Empty\n')
    const change = await inA(async (tx) => {
      const { documents } = await createSpec(tx, sctx, ownerActor(), projectId, { name: 'Faster', type: 'feature', flow: 'requirements-first', markdown: { requirements: page('FAS', [VAT]) } })
      return documents.find((d) => d.kind === 'requirements')!.id
    })
    const same = async () => {
      const tree = await treeOf(projectId)
      const [mine, theirs, changed] = await Promise.all([counted(id), counted(other), counted(change)])
      const depthOf = (documentId: string) => {
        const { state, ...depth } = [...tree.features, ...tree.specs.flatMap((s) => s.documents)].find((d) => d.id === documentId)!.depth!
        return depth
      }
      expect([depthOf(id), depthOf(other), depthOf(change)]).toEqual([mine, theirs, changed])
      const sum = (key: keyof typeof mine) => mine[key] + theirs[key]
      // the home counts the features, as the top of their page does
      const { total } = await numbers(projectId)
      const { depth } = await homeOf(projectId)
      expect(depth).toEqual({ features: 3, requirements: sum('requirements'), criteria: sum('criteria'), open: sum('open'), unchecked: sum('unchecked') })
      expect(total).toMatchObject(depth!)
      return tree
    }
    const tree = await same()
    expect(tree.features.find((f) => f.name === 'empty')!.depth).toEqual({ requirements: 0, criteria: 0, open: 0, unchecked: 0, state: 'empty' })
    // a design, tasks and a product page have no cases
    expect(tree.specs[0]!.documents.filter((d) => d.kind !== 'requirements').map((d) => d.depth)).toEqual([undefined, undefined])
    expect(tree.documents.every((d) => d.depth === undefined)).toBe(true)

    const missing = (list: FoundCase[]): FoundCase[] => list.map((f) => (f.caseId === 'limits' ? { ...f, state: 'missing', criteria: [] } : f))
    await found(id, missing([...answered('REQ-TAX-001', 'AC-TAX-001.1'), ...answered('REQ-TAX-002', 'AC-TAX-002.1')]))
    await found(change, missing(answered('REQ-FAS-001', 'AC-FAS-001.1')))
    expect((await same()).features.find((f) => f.id === id)!.depth).toMatchObject({ open: 2, unchecked: 0, state: 'open' })
    await say(id, 'limits', VAT.title, { state: 'not_needed', reason: 'A rate has none.' })
    expect((await same()).features.find((f) => f.id === id)!.depth).toMatchObject({ open: 1 })
    await write(id, page('TAX', [VAT]))
    expect((await same()).features.find((f) => f.id === id)!.depth).toMatchObject({ requirements: 1, open: 0, state: 'complete' })
    // a deleted feature counts nowhere
    await removed(projectId, other)
    expect((await homeOf(projectId)).depth).toMatchObject({ features: 2, requirements: 1 })
  })

  test('somebody with a part of the project gets the numbers of that part; with the switch off nobody gets any, and the rest is as before', async () => {
    const projectId = await aProject()
    const secret = await aFeature(projectId, 'pricing', page('PRI', [VAT, REMIND]))
    const theirs = await aFeature(projectId, 'shipping', page('SHI', [REMIND]), secret)
    expect((await w.call(P.owner, 'PUT', of(projectId, `/area-members/${P.supplier.userId}`), { role: 'viewer', documentIds: [theirs] })).status).toBe(200)
    expect((await treeOf(projectId, P.supplier)).features.map((f) => [f.name, f.depth!.requirements])).toEqual([['shipping', 1]])
    expect((await homeOf(projectId, P.supplier)).depth).toMatchObject({ features: 1, requirements: 1, criteria: 1 })
    for (const path of ['/contents/tree', '/home']) expect([(await w.call(P.outsider, 'GET', of(projectId, path))).status, (await w.call(P.nobody, 'GET', of(projectId, path))).status]).toEqual([404, 404])
    const { features } = await treeOf(projectId)
    await flip(false)
    try {
      const off = await treeOf(projectId)
      expect(off.features).toEqual(features.map(({ depth: _, ...rest }) => rest))
      expect((await homeOf(projectId)).depth).toBeUndefined()
    } finally {
      await flip(true)
    }
  })

  test('when they cannot be counted, the tree and the home are there without them', async () => {
    const projectId = await aProject()
    await aFeature(projectId, 'tax', page('TAX', [VAT]))
    const broken = w.app({
      deps: {
        db: { ...w.t.db, withOrg: (orgId, run, options) => (options?.name === 'specs.contents.tree.depth' || options?.name === 'specs.projects.home.depth' ? Promise.reject(new Error('The database is away')) : w.t.db.withOrg(orgId, run, options)) },
      },
    })
    const tree = await broken.call(P.viewer, 'GET', of(projectId, '/contents/tree'))
    expect([tree.status, SpecTree.parse(tree.body).features.map((f) => [f.name, f.depth])]).toEqual([200, [['tax', undefined]]])
    const home = await broken.call(P.viewer, 'GET', of(projectId, '/home'))
    expect([home.status, ProjectHome.parse(home.body).depth, ProjectHome.parse(home.body).stages?.requirements.state]).toEqual([200, undefined, 'counted'])
  })
})

describe('who sees it', () => {
  test('everybody of the project; nobody else learns that it is there; a token reads it too', async () => {
    const projectId = await aProject()
    await aFeature(projectId, 'tax', page('TAX', [VAT]))
    for (const who of [P.owner, P.editor, P.viewer]) expect((await read(projectId, who)).status).toBe(200)
    expect([(await read(projectId, null)).status, (await read(projectId, P.nobody)).status, (await read(projectId, P.outsider)).status, (await read(projectId, P.outsider, c.orgB.id)).status]).toEqual([401, 404, 404, 404])
  })

  test('somebody with a part of the project sees the numbers of that part, and no sum tells about the rest', async () => {
    const projectId = await aProject()
    const secret = await aFeature(projectId, 'pricing', page('PRI', [VAT, REMIND], 'The secret of our prices.'))
    const theirs = await aFeature(projectId, 'shipping', page('SHI', [REMIND]), secret)
    expect((await w.call(P.owner, 'PUT', of(projectId, `/area-members/${P.supplier.userId}`), { role: 'viewer', documentIds: [theirs] })).status).toBe(200)
    const res = await read(projectId, P.supplier)
    expect(res.status).toBe(200)
    const body = FeaturesNumbers.parse(res.body)
    expect(body.items.map((f) => [f.name, f.parentId])).toEqual([['shipping', null]])
    expect(body.total).toMatchObject({ features: 1, requirements: 1, criteria: 1 })
    expect(JSON.stringify(res.body)).not.toMatch(/pricing|secret|PRI/)
    // the case list that counts is the project's for them too
    expect(body.items[0]!.depth.unchecked).toBe(ALL)
    // the code is not theirs to see: that there is some makes a feature built, for them as for everybody
    const stage = async () => {
      const { items } = FeaturesNumbers.parse((await read(projectId, P.supplier)).body)
      const drafts = await w.t.db.withOrg(A, (tx) => draftFeatures(tx, projectId, [theirs]), { userId: P.supplier.userId, areas: true })
      return [items[0]!.work, items[0]!.isBuilt, items[0]!.code, drafts.size]
    }
    expect(await stage()).toEqual(['not_built', false, { paths: [], count: 0 }, 1])
    await w.t.admin`with s as (insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
        values (gen_random_uuid(), ${A}, ${projectId}, ${theirs}, 'REQ-SHI-001', 'A place', 'code', ${'b'.repeat(64)}, 'agent', now(), now()) returning id, org_id, project_id)
      insert into requirement_source_code (source_id, org_id, project_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
        select id, org_id, project_id, 'octo/shop', 'src/secret-place.ts', 1, 2, ${'a'.repeat(40)}, 'x', 'checked', now() from s`
    expect(await stage()).toEqual(['built', true, { paths: [], count: 0 }, 0])
    expect(JSON.stringify((await read(projectId, P.supplier)).body)).not.toContain('secret-place')
  })

  test('while the switch is off nobody gets them, and the list of features is as before', async () => {
    const projectId = await aProject()
    await aFeature(projectId, 'tax', page('TAX', [VAT]))
    const tree = async () => (await w.call(P.viewer, 'GET', of(projectId, '/features/tree'))).body
    const before = await tree()
    await flip(false)
    try {
      const res = await read(projectId)
      expect([res.status, (res.body as { error: { code: string } }).error.code]).toEqual([403, 'feature_disabled'])
      expect(await tree()).toEqual(before)
    } finally {
      await flip(true)
    }
    expect((await read(projectId)).status).toBe(200)
  })
})

describe('a large project', () => {
  test('1,000 features with 4,000 requirements: the queries are the same as for one, under 50 ms', async () => {
    const [small, large] = [await aProject(), await aProject()]
    const caseCounts = JSON.stringify(Object.fromEntries(REQUIREMENT_CASE_IDS.map((id) => [id, [3, 0, 1]])))
    const fill = async (projectId: string, n: number) => {
      await w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, position, revision, facts_revision, is_written, criterion_ids, depth_revision, requirement_count, criterion_count, case_counts, id_letters, opening_sentence)
        select gen_random_uuid(), ${A}, ${projectId}, 'feature', 'feature-' || g, 'Feature ' || g, ${page('BAS', [VAT, REMIND, VAT, REMIND])}, ${'0'.repeat(64)}, 900, 'a' || lpad(g::text, 5, '0') || 'b', 1, 1, true, '{}', 1, 4, 6, ${caseCounts}::text::jsonb, 'F' || g, 'What it does.' from generate_series(1, ${n}::int) g`
      await w.t.admin`update spec_documents d set parent_id = (select p.id from spec_documents p where p.project_id = d.project_id and p.name = 'feature-' || (1 + substr(d.name, 9)::int % 40)) where d.project_id = ${projectId} and substr(d.name, 9)::int > 40`
    }
    await fill(small, 1)
    await fill(large, 1_000)
    await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
      select gen_random_uuid(), org_id, project_id, id, 'REQ-BAS-00' || g, 'A place', 'code', repeat('b', 64), 'agent', now(), now() from spec_documents, generate_series(1, 4) g where project_id = ${large}`
    await w.t.admin`insert into requirement_source_code (source_id, org_id, project_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
      select id, org_id, project_id, 'octo/shop', 'src/' || id || '.ts', 1, 2, repeat('a', 40), 'x', 'checked', now() from requirement_sources where project_id = ${large}`
    await w.t.admin`analyze spec_documents, requirement_sources, requirement_source_code`
    const run = async (projectId: string, times = 1) => {
      let queries = 0
      const took: number[] = []
      await inA(async (tx) => {
        const seen = new Proxy(tx, { get: (t, key) => (key === 'named' ? (...args: Parameters<typeof t.named>) => (queries++, t.named(...args)) : Reflect.get(t, key, t)) })
        for (let i = 0; i < times; i++) {
          const at = performance.now()
          const all = await featureNumbers(seen, projectId, { userId: P.viewer.userId, tests: true })
          took.push(performance.now() - at)
          if (projectId === large) expect(all.total).toEqual({ features: 1_000, complete: 0, requirements: 4_000, criteria: 6_000, open: 1_000 * ALL, unchecked: 0, flags: 0 })
        }
      }, P.viewer.userId)
      return { queries: queries / times, took: took.sort((a, b) => a - b) }
    }
    const one = await run(small)
    const many = await run(large, 20)
    expect(many.queries).toBe(one.queries)
    console.log(`[EAS-1] numbers of 1,000 features: ${many.queries} queries, median ${many.took[10]!.toFixed(1)} ms, p95 ${many.took[18]!.toFixed(1)} ms`)
    // the quickest quarter: beside other suites the rest measures the machine
    expect(many.took[5]!).toBeLessThan(50)
    const res = await read(large)
    expect(res.status).toBe(200)
    expect(FeaturesNumbers.parse(res.body).items).toHaveLength(1_000)

    // DPH-6: what the tree and the home need more than before
    const extra = async (count: (projectId: string) => Promise<unknown>) => {
      const took: number[] = []
      for (let i = 0; i < 20; i++) {
        const at = performance.now()
        await count(large)
        took.push(performance.now() - at)
      }
      return took.sort((a, b) => a - b)
    }
    const at = { orgId: A, projectId: large, userId: P.viewer.userId, name: 'test' }
    const tree = await extra(() => countFresh(w.t.db, at, (tx) => pageDepths(tx, large)))
    const home = await extra(() => countFresh(w.t.db, at, (tx) => featuresTotal(tx, large)))
    console.log(`[DPH-6] more time for 1,000 features: the tree median ${tree[10]!.toFixed(1)} ms, p95 ${tree[18]!.toFixed(1)} ms; the home median ${home[10]!.toFixed(1)} ms, p95 ${home[18]!.toFixed(1)} ms`)
    expect(tree[5]!).toBeLessThan(50)
    expect(home[5]!).toBeLessThan(50)
  })
})
