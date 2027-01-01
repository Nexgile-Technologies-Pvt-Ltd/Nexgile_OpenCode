/**
 * SCP-7.1 through HTTP on PostgreSQL: the controls of a regulation and the state that is worked out for each from its
 * requirements, their test cases with the last result of each, and the proofs a person added (a link, a document, a
 * file). A list of the organisation that several projects use, who may do what, the job that tells an owner when a
 * control goes back, the switch, and the records (never a word of a proof). Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { strFromU8, unzipSync } from 'fflate'
import {
  CONTROL_LIMITS,
  Control,
  ControlPage,
  CreateAttachmentResponse,
  CreateControlProofResponse,
  Demand,
  DemandList,
  DemandLists,
  DocumentDemandList,
  OrgControlLists,
  OrgControlPage,
  ReleaseContents,
  type ControlState,
} from '@nexgile/platform-client'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { createAttachmentMetrics, inspectAttachmentJob, sweepAttachments, type AttachmentJobsEnv } from '../../attachments.ts'
import { png } from '../../__tests__/attachment-fixtures.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, deleteSpec, putMember, removeMember, restoreSpec, type SpecsContext } from '../../store.ts'
import { dayOf, loadControls } from '../chain.ts'
import { proposeRequirements } from '../../demands/links.ts'
import { requireList } from '../../demands/store.ts'
import { followControls, followControlsEnv } from '../follow.ts'
import { sameTable } from '../../../../test/helpers/spreadsheet-tables.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000
const run = Date.now().toString(36)
let w: OrgsWorld
let c: TwoOrgContext
let service: CollabService
let A = ''
let sctx: SpecsContext
/** `owner`, `orgAdmin`: of the organisation. `admin` … `viewer`: roles on each project of this file. `orgEditor`: an organisation editor without a role on a project. */
const P = {} as Record<'owner' | 'orgAdmin' | 'admin' | 'editor' | 'second' | 'commenter' | 'viewer' | 'orgEditor' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'controls')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.orgAdmin = c.members.A.admin
  P.orgEditor = c.members.A.editor
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'second', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`controls-${who}-${run}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  service = await startCollab({
    db: w.t.db,
    config: { ...w.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: w.deps.logger,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
}, 120_000)

afterAll(async () => {
  await service?.close()
  // the words of a control, a proof and a reason are in no audit event, activity row, notification or log line
  const kept = ((await w.t.admin`
    select details::text as t from audit_events where action like 'specs.%' union all select data::text from spec_activity union all select payload::text from notifications where type like 'specs.controls.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = w.lines.join('\n')
  await w.close()
  for (const secret of ['quarterly', 'Pentest report', 'pentest.example', 'We hold no cards']) {
    expect({ secret, kept: kept.includes(secret), logged: logs.includes(secret) }).toEqual({ secret, kept: false, logged: false })
  }
}, 60_000)

beforeEach(() => {
  // the rate limits of a minute begin again
  w.clock.now += 61_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const base = (projectId: string, orgId = A) => `${org(orgId)}/spec-projects/${projectId}`
const ownerActor = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })
const today = () => dayOf(new Date(w.clock.now))
const inDays = (n: number) => dayOf(new Date(w.clock.now + n * DAY))

let keys = 0
async function aProject(): Promise<string> {
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, ownerActor(), { name: 'Payments', key: `CT${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: 'SCP-7', visibility: 'private' })
    for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, ownerActor(), project.id, P[who].userId, who)
    await putMember(tx, sctx, ownerActor(), project.id, P.second.userId, 'editor')
    return project.id
  })
}

const requirements = (criteria: readonly string[]) =>
  `# Requirements: Access\n\n## Introduction\n\nWords.\n\n## Requirements\n\n### Requirement 1: Access\n\n**User Story:** As a person, I want access.\n\n#### Acceptance Criteria\n\n${criteria.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n`
const THREE = ['WHEN a person signs in THE SYSTEM SHALL ask for a second factor.', 'THE SYSTEM SHALL record each sign-in.', 'THE SYSTEM SHALL lock an account after five failures.']

interface SpecAt {
  /** The requirements document. */
  id: string
  specId: string
  slug: string
}
let specs = 0
async function aSpec(projectId: string, criteria: readonly string[] = THREE): Promise<SpecAt> {
  return inA(async (tx) => {
    const made = await createSpec(tx, sctx, ownerActor(), projectId, { name: `Access ${++specs}`, type: 'feature', description: '', markdown: { requirements: requirements(criteria) } })
    return { id: made.documents.find((d) => d.kind === 'requirements')!.id, specId: made.spec.id, slug: made.spec.slug }
  })
}

interface At {
  projectId: string
  listId: string
  path: string
}
const TEXTS = ['Access rights are reviewed quarterly.', 'Every sign-in is recorded.', 'Accounts are locked after failed sign-ins.']
/** The listed controls of a list, at once. */
async function controlsOf(listId: string, texts: readonly string[], kind = 'must'): Promise<string[]> {
  const rows = texts.map((text, i) => ({ id: crypto.randomUUID(), i, text }))
  await w.t.admin`
    insert into demands (id, org_id, list_id, edition, position, number, number_key, title, body, text_key, kind, heading_path, status, source)
    select r.id, ${A}, ${listId}, 1, r.i, 'A.' || (r.i + 1), 'a.' || (r.i + 1), 'Control ' || (r.i + 1), r.text, encode(sha256(convert_to(r.text || r.i, 'UTF8')), 'hex'), ${kind}, '{Controls}', 'listed', 'agent'
    from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as r(id uuid, i int, text text)`
  return rows.map((r) => r.id)
}
/** A regulation of a project, made through the route, with its controls. */
async function aList(projectId: string, texts: readonly string[] = TEXTS): Promise<{ at: At; ids: string[] }> {
  const res = await w.call(P.editor, 'POST', `${base(projectId)}/demand-lists`, { name: 'ISO 27001', kind: 'regulation', fileIds: [] })
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 201, error: undefined })
  const { id: listId } = DemandList.parse(res.body)
  return { at: { projectId, listId, path: `${base(projectId)}/demand-lists/${listId}` }, ids: await controlsOf(listId, texts) }
}
const usedBy = (at: Pick<At, 'listId'>, projectId: string): At => ({ projectId, listId: at.listId, path: `${base(projectId)}/demand-lists/${at.listId}` })

const page = async (at: At, query = '', who: Person = P.viewer) => {
  const res = await w.call(who, 'GET', `${at.path}/controls${query && `?${query}`}`)
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
  return ControlPage.parse(res.body)
}
const control = async (at: At, id: string, who: Person = P.viewer) => (await page(at, `demandId=${id}`, who)).items[0]!
const standing = async (at: At, id: string) => {
  const { state, reasons } = await control(at, id)
  return [state, ...reasons]
}
async function link(at: At, id: string, spec: SpecAt, anchor: string): Promise<string> {
  const res = await w.call(P.editor, 'POST', `${at.path}/demands/${id}/requirements`, { documentId: spec.id, anchor })
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
  return Demand.parse(res.body).requirements.find((r) => r.documentId === spec.id && r.anchor === anchor)!.id
}
const answer = (at: At, id: string, body: Record<string, unknown>, who = P.editor) => w.call(who, 'PATCH', `${at.path}/demands/${id}`, body)
const prove = (at: At, id: string, body: Record<string, unknown> = {}, who: Person | null = P.editor) =>
  w.call(who, 'POST', `${at.path}/demands/${id}/proofs`, { kind: 'link', title: 'Pentest report', url: 'https://pentest.example/2026', goodUntil: inDays(30), ...body })
const proved = async (at: At, id: string, body: Record<string, unknown> = {}) => {
  const res = await prove(at, id, body)
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 201, error: undefined })
  return CreateControlProofResponse.parse(res.body)
}

/** An Active case of the project that checks these criteria (`<criterion>` of the spec). */
async function aCase(projectId: string, spec: SpecAt, criteria: readonly string[], status = 'active'): Promise<string> {
  const res = await w.call(P.editor, 'POST', `${base(projectId)}/test-cases`, { title: `Checks ${criteria.join(', ')}`, steps: [{ action: 'Do it', expected: 'It works' }], status, criteria: criteria.map((id) => `${spec.slug}:${id}`) })
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 201, error: undefined })
  return res.body.testCase.id
}
/** A run of cases, with a result for each. */
async function aRun(projectId: string, results: Record<string, string>, more: Record<string, unknown> = {}): Promise<string> {
  const res = await w.call(P.editor, 'POST', `${base(projectId)}/test-runs`, { name: 'Release', caseIds: Object.keys(results), ...more })
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 201, error: undefined })
  const runId: string = res.body.run.id
  w.clock.now += 1_000
  for (const [caseId, result] of Object.entries(results)) await record(runId, caseId, result)
  return runId
}
async function record(runId: string, caseId: string, result: string): Promise<void> {
  const [execution] = (await w.t.admin`select id, version from test_executions where run_id = ${runId} and case_id = ${caseId}`) as Array<{ id: string; version: number }>
  const res = await w.call(P.editor, 'PATCH', `${org()}/test-executions/${execution!.id}`, { version: execution!.version, result, comment: 'Seen.' })
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
}

async function setFlag(key: string, on: boolean): Promise<void> {
  await changeFlag(w.t.db, key, () => (on ? { enabled: true } : { enabled: true, denyOrgs: [A] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `SCP-7 test: ${key} ${on ? 'on' : 'off'}` })
  await w.deps.flags.refresh()
}

// ── the state ───────────────────────────────────────────────────────────────

describe('the state of a control', () => {
  test('follows its requirements, their tests and the last result of each', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    expect(await page(at)).toMatchObject({ enabled: true, total: 3, nextCursor: null, counts: { covered_proved: 0, covered_no_proof: 0, proof_too_old: 0, not_covered: 3, not_relevant: 0 } })
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'not_covered', reasons: ['no_requirement'], since: null, notRelevant: null, requirements: [], proofs: [], demand: { number: 'A.1', title: 'Control 1', text: TEXTS[0] } })

    // what the agent proposed covers nothing until a person takes it
    await w.t.admin`
      insert into demand_requirements (id, org_id, project_id, demand_id, document_id, anchor, anchor_text, status, reason, source)
      values (${crypto.randomUUID()}, ${A}, ${projectId}, ${ids[0]!}, ${spec.id}, '1.1', ${THREE[0]!}, 'proposed', 'Both ask for it.', 'agent')`
    expect(await standing(at, ids[0]!)).toEqual(['not_covered', 'no_requirement'])
    const linkId = await link(at, ids[0]!, spec, '1.1')
    expect(await standing(at, ids[0]!)).toEqual(['covered_no_proof', 'not_tested'])
    // a Draft case checks nothing yet
    const draft = await aCase(projectId, spec, ['1.1'], 'draft')
    expect((await control(at, ids[0]!)).requirements).toEqual([{ linkId, tested: 'open', testCases: 0, tests: [] }])
    const caseId = await aCase(projectId, spec, ['1.1'])
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'covered_no_proof', reasons: ['not_tested'], requirements: [{ linkId, tested: 'open', testCases: 1, tests: [{ caseId, result: null, resultAt: null, runId: null }] }] })

    // RUL-8: what the system that runs today does proves nothing of the new one
    const today = await aRun(projectId, { [caseId]: 'pass' }, { system: 'old' })
    expect(await standing(at, ids[0]!)).toEqual(['covered_no_proof', 'not_tested'])

    const first = await aRun(projectId, { [caseId]: 'pass' })
    w.clock.now += 1_000
    await record(today, caseId, 'fail')
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'covered_proved', reasons: [], requirements: [{ tested: 'passed', tests: [{ caseId, key: expect.stringMatching(/^TC-\d+$/), title: 'Checks 1.1', result: 'pass', runId: first }] }] })
    // a later run without a result, or with one that says nothing, changes nothing
    const second = await aRun(projectId, { [caseId]: 'skipped' })
    expect(await standing(at, ids[0]!)).toEqual(['covered_proved'])
    await record(second, caseId, 'invalid')
    expect(await standing(at, ids[0]!)).toEqual(['covered_proved'])
    w.clock.now += 1_000
    await record(second, caseId, 'fail')
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'covered_no_proof', reasons: ['test_failed'], requirements: [{ tested: 'failed', tests: [{ result: 'fail', runId: second }] }] })
    // the run is deleted: the result before it is the last one again
    expect((await w.call(P.admin, 'DELETE', `${org()}/test-runs/${second}`)).status).toBeLessThan(300)
    expect(await standing(at, ids[0]!)).toEqual(['covered_proved'])
    w.clock.now += 1_000
    await aRun(projectId, { [caseId]: 'blocked' })
    expect(await standing(at, ids[0]!)).toEqual(['covered_no_proof', 'not_tested'])
    await aRun(projectId, { [caseId]: 'pass' })
    expect(await standing(at, ids[0]!)).toEqual(['covered_proved'])

    // the case is Deprecated, then Active again, then deleted
    const set = (status: string) => w.t.admin`update test_cases set status = ${status} where id = ${caseId}`
    await set('deprecated')
    expect(await standing(at, ids[0]!)).toEqual(['covered_no_proof', 'not_tested'])
    await set('active')
    expect(await standing(at, ids[0]!)).toEqual(['covered_proved'])
    expect((await w.call(P.admin, 'DELETE', `${org()}/test-cases/${caseId}`)).status).toBeLessThan(300)
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'covered_no_proof', reasons: ['not_tested'], requirements: [{ testCases: 0 }] })
    expect(draft).not.toBe(caseId)

    // the link goes: nothing covers the control
    expect((await w.call(P.editor, 'DELETE', `${at.path}/demands/${ids[0]}/requirements/${linkId}`)).status).toBe(200)
    expect(await standing(at, ids[0]!)).toEqual(['not_covered', 'no_requirement'])
  })

  test('a whole requirement needs a test for each of its criteria, as its text stands now', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    await link(at, ids[0]!, spec, '1')
    const [one, two] = [await aCase(projectId, spec, ['1.1', '1.2']), await aCase(projectId, spec, ['1.3'])]
    await aRun(projectId, { [one]: 'pass' })
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'covered_no_proof', reasons: ['not_tested'], requirements: [{ tested: 'open', testCases: 2, tests: [{ caseId: two, result: null }, { caseId: one, result: 'pass' }] }] })
    await aRun(projectId, { [two]: 'pass' })
    expect(await standing(at, ids[0]!)).toEqual(['covered_proved'])
    // a fourth criterion has no test
    await applyServerChange(A, spec.id, { kind: 'suggestions', actorUserId: P.editor.userId, ref: 'test' }, ({ doc, adapter }) => adapter.applyMarkdown(doc, requirements([...THREE, 'THE SYSTEM SHALL tell the person.']), 'requirements', 'test'))
    expect(await standing(at, ids[0]!)).toEqual(['covered_no_proof', 'not_tested'])
    // two requirements: each must be proved
    await link(at, ids[1]!, spec, '1.1')
    await link(at, ids[1]!, spec, '1.4')
    expect(await control(at, ids[1]!)).toMatchObject({ state: 'covered_no_proof', requirements: [{ tested: 'passed' }, { tested: 'open', testCases: 0 }] })
  })

  test('a requirement that is deleted covers nothing, and does again when it comes back', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    await link(at, ids[0]!, spec, '1.1')
    const caseId = await aCase(projectId, spec, ['1.1'])
    await aRun(projectId, { [caseId]: 'pass' })
    expect(await standing(at, ids[0]!)).toEqual(['covered_proved'])
    await inA((tx) => deleteSpec(tx, sctx, ownerActor(), spec.specId))
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'not_covered', reasons: ['requirement_gone'], requirements: [] })
    await inA((tx) => restoreSpec(tx, sctx, ownerActor(), spec.specId))
    expect(await standing(at, ids[0]!)).toEqual(['covered_proved'])
  })

  test('a rule of a feature is proved by the tests of the specs that changed it', async () => {
    const projectId = await aProject()
    const [spec, canceled] = [await aSpec(projectId), await aSpec(projectId)]
    const { at, ids } = await aList(projectId)
    const feature = crypto.randomUUID()
    const rule = crypto.randomUUID()
    const text = '# Sign-in\n\n## Requirements\n\n- REQ-SIG-001 The system shall ask for a second factor.\n'
    await w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (${feature}, ${A}, ${projectId}, 'feature', 'sign-in', 'Sign-in', ${text}, ${'0'.repeat(64)}, ${text.length})`
    await w.t.admin`insert into feature_rules (id, org_id, project_id, document_id, ref, section, text, position) values (${rule}, ${A}, ${projectId}, ${feature}, 'REQ-SIG-001', 'requirements', 'The system shall ask for a second factor.', 0)`
    await link(at, ids[0]!, { id: feature, specId: '', slug: '' }, 'REQ-SIG-001')
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'covered_no_proof', reasons: ['not_tested'], requirements: [{ testCases: 0 }] })
    const change = (of: SpecAt, action: string) => w.t.admin`
      insert into spec_rule_changes (id, org_id, project_id, spec_id, criterion_id, rule_id, action, status, created_by) values (${crypto.randomUUID()}, ${A}, ${projectId}, ${of.specId}, '1.1', ${rule}, ${action}, 'active', ${P.editor.userId})`
    await change(spec, 'change')
    const caseId = await aCase(projectId, spec, ['1.1'])
    await aRun(projectId, { [caseId]: 'pass' })
    expect(await standing(at, ids[0]!)).toEqual(['covered_proved'])
    // a spec without a test changes it too, until that spec is deleted
    await change(canceled, 'change')
    expect(await standing(at, ids[0]!)).toEqual(['covered_no_proof', 'not_tested'])
    await inA((tx) => deleteSpec(tx, sctx, ownerActor(), canceled.specId))
    expect(await standing(at, ids[0]!)).toEqual(['covered_proved'])
  })

  test('a requirement of a feature is proved when each of its criteria is (DPH-1)', async () => {
    const projectId = await aProject()
    const { at, ids } = await aList(projectId)
    const feature = crypto.randomUUID()
    const text = '# Sign-in\n\n## Requirements\n\n### REQ-SIG-001: Second factor\n\n**User Story:** As a person, I want to be safe.\n\n#### Acceptance Criteria\n\n1. THE SYSTEM SHALL ask for a second factor.\n2. THE SYSTEM SHALL say when it was wrong.\n\n- REQ-SIG-002 A sign-in is recorded.\n'
    await w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (${feature}, ${A}, ${projectId}, 'feature', 'sign-in-deep', 'Sign-in', ${text}, ${'0'.repeat(64)}, ${text.length})`
    const { items } = (await w.call(P.editor, 'GET', `${org()}/documents/${feature}/rules`)).body as { items: Array<{ id: string; ref: string }> }
    const rule = (ref: string) => items.find((r) => r.ref === ref)!.id
    const tested = async (ref: string) => {
      const res = await w.call(P.editor, 'POST', `${base(projectId)}/test-cases`, { title: `Checks ${ref}`, steps: [{ action: 'Do it', expected: 'It works' }], status: 'active' })
      expect(res.status).toBe(201)
      expect((await w.call(P.editor, 'PUT', `${org()}/test-cases/${res.body.testCase.id}/rules/${rule(ref)}`)).status).toBe(200)
      return res.body.testCase.id as string
    }
    const at_ = { id: feature, specId: '', slug: '' }
    await link(at, ids[0]!, at_, 'REQ-SIG-001')
    await link(at, ids[1]!, at_, 'AC-SIG-001.1')
    expect(await standing(at, ids[0]!)).toEqual(['covered_no_proof', 'not_tested'])
    const first = await tested('AC-SIG-001.1')
    await aRun(projectId, { [first]: 'pass' })
    // the one criterion holds, and the requirement waits for the other
    expect(await standing(at, ids[1]!)).toEqual(['covered_proved'])
    expect(await standing(at, ids[0]!)).toEqual(['covered_no_proof', 'not_tested'])
    const second = await tested('AC-SIG-001.2')
    await aRun(projectId, { [second]: 'pass' })
    expect(await standing(at, ids[0]!)).toEqual(['covered_proved'])
    await aRun(projectId, { [second]: 'fail' })
    expect((await control(at, ids[0]!)).state).not.toBe('covered_proved')
  })

  test('is never typed: a person says only that a control is not relevant, and why', async () => {
    const projectId = await aProject()
    const { at, ids } = await aList(projectId)
    for (const state of ['met', 'partly_met', 'refused']) {
      const res = await answer(at, ids[0]!, { revision: 0, state, reason: 'We do it.' })
      expect({ state, status: res.status, error: res.body.error }).toMatchObject({ state, status: 400, error: { code: 'validation_failed', details: [{ path: 'state' }] } })
      expect((await w.call(P.editor, 'POST', `${at.path}/changes`, { changes: [{ demandId: ids[0], revision: 0, state, reason: 'We do it.' }] })).status).toBe(400)
    }
    for (const state of ['covered_proved', 'not_relevant']) expect((await answer(at, ids[0]!, { revision: 0, state, reason: 'x' })).status).toBe(400)
    expect((await answer(at, ids[0]!, { revision: 0, state: 'not_a_demand' })).body.error).toMatchObject({ code: 'validation_failed', details: [{ path: 'reason' }] })
    expect((await answer(at, ids[0]!, { revision: 0, state: 'not_a_demand', reason: 'We hold no cards.' })).status).toBe(200)
    const said = await control(at, ids[0]!)
    expect(said).toMatchObject({ state: 'not_relevant', reasons: [], notRelevant: { by: 'project', reason: 'We hold no cards.', userId: P.editor.userId, name: expect.any(String), at: new Date(w.clock.now).toISOString() } })
    // the counts of the states add up to all controls
    const all = await page(at)
    expect(Object.values(all.counts).reduce((a, b) => a + b)).toBe(all.total)
    expect(all.counts).toMatchObject({ not_covered: 2, not_relevant: 1 })
    // open again: worked out as before
    expect((await answer(at, ids[0]!, { revision: 1, state: 'open' })).status).toBe(200)
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'not_covered', notRelevant: null })
    // only a regulation has controls; what explains the list is none
    const tender = (await w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind) values (${crypto.randomUUID()}, ${A}, ${projectId}, 'A tender', 'tender') returning id`) as Array<{ id: string }>
    expect((await w.call(P.viewer, 'GET', `${base(projectId)}/demand-lists/${tender[0]!.id}/controls`)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'not_a_regulation' } })
    const [note] = await controlsOf(at.listId, ['This annex explains the controls.'], 'information')
    expect((await page(at)).total).toBe(3)
    expect((await prove(at, note!)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'not_a_control' } })
  })

  test('new words put a control back until a person looked at it, or everything of it is newer', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    const caseId = await aCase(projectId, spec, ['1.1', '1.2'])
    await aRun(projectId, { [caseId]: 'pass' })
    const linkId = await link(at, ids[0]!, spec, '1.1')
    await proved(at, ids[1]!)
    expect([await standing(at, ids[0]!), await standing(at, ids[1]!), await standing(at, ids[2]!)]).toEqual([['covered_proved'], ['covered_proved'], ['not_covered', 'no_requirement']])
    // the newer version has other words for each of them, and a person takes them over
    w.clock.now += 61_000
    await w.t.admin`update demand_lists set edition = 2 where id = ${at.listId}`
    const found = ids.map((id, i) => ({ id: crypto.randomUUID(), of: id, i, text: `${TEXTS[i]} Since 2027.` }))
    await w.t.admin`
      insert into demands (id, org_id, list_id, edition, position, number, number_key, body, text_key, kind, heading_path, status, source, pending, replaces)
      select r.id, ${A}, ${at.listId}, 2, r.i, 'A.' || (r.i + 1), 'a.' || (r.i + 1), r.text, encode(sha256(convert_to(r.text || r.i, 'UTF8')), 'hex'), 'must', '{Controls}', 'found', 'agent', 'change', r.of
      from jsonb_to_recordset((${{ rows: found }}::jsonb) -> 'rows') as r(id uuid, of uuid, i int, text text)`
    const decided = await w.call(P.editor, 'POST', `${at.path}/decisions`, { decision: 'accept', demandIds: found.map((f) => f.id) })
    expect(decided.body).toEqual({ decided: 3, skipped: 0 })
    expect([await standing(at, ids[0]!), await standing(at, ids[1]!), await standing(at, ids[2]!)]).toEqual([['covered_no_proof', 'control_changed'], ['covered_no_proof', 'control_changed'], ['not_covered', 'no_requirement']])
    // looked at by a person
    w.clock.now += 1_000
    const checked = await w.call(P.editor, 'POST', `${at.path}/demands/${ids[0]}/checked`)
    expect(Control.parse(checked.body)).toMatchObject({ state: 'covered_proved', reasons: [], demand: { text: `${TEXTS[0]} Since 2027.` } })
    // twice changes nothing
    expect((await w.call(P.editor, 'POST', `${at.path}/demands/${ids[0]}/checked`)).body).toEqual(checked.body)
    expect((await auditRows(w.t.admin, A, 'specs.control.checked')).filter((e) => e.target_id === ids[0])).toHaveLength(1)
    // or its proof is a new one
    const old = (await control(at, ids[1]!)).proofs[0]!
    await proved(at, ids[1]!, { title: 'The new report' })
    expect(await standing(at, ids[1]!)).toEqual(['covered_no_proof', 'control_changed'])
    expect(Control.parse((await w.call(P.editor, 'DELETE', `${at.path}/demands/${ids[1]}/proofs/${old.id}`)).body)).toMatchObject({ state: 'covered_proved' })
    expect(linkId).toBeString()
  })
})

// ── proofs ──────────────────────────────────────────────────────────────────

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const jobsEnv = (): AttachmentJobsEnv => ({ db: w.t.db, objects: w.deps.objects, auditSink: w.deps.auditSink, metrics: createAttachmentMetrics(w.deps.metrics.registry) })
const quiet = createCapturingLogger({ env: 'test', version: 'test' })
const file = png(640, 480)
const startFile = (who: Person | null, projectId: string, proofId: string, over: Record<string, unknown> = {}) =>
  w.call(who, 'POST', `${base(projectId)}/attachments`, { targetType: 'control_proof', targetId: proofId, name: 'certificate.png', contentType: 'image/png', sizeBytes: file.length, sha256: sha(file), ...over })
/** Uploads the file of a proof; answers its id. */
async function uploadFile(projectId: string, proofId: string): Promise<string> {
  const res = await startFile(P.editor, projectId, proofId)
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 201, error: undefined })
  const made = CreateAttachmentResponse.parse(res.body)
  expect(new URL(made.upload.url).origin).toBe(new URL(BASE).origin)
  expect((await w.fetch(made.upload.url, { method: 'PUT', headers: made.upload.headers, body: file } as never)).status).toBe(200)
  expect((await w.call(P.editor, 'POST', `${org()}/objects/${made.objectId}/complete`)).status).toBe(200)
  expect(await w.deps.objects.verify(A, made.objectId)).toEqual({ state: 'ready' })
  return made.attachment.id
}

describe('a proof a person adds', () => {
  test('proves a control until its day, and is renewed or taken away', async () => {
    const projectId = await aProject()
    const { at, ids } = await aList(projectId)
    const { proofId, control: after } = await proved(at, ids[0]!, { goodUntil: today() })
    expect(after).toMatchObject({ state: 'covered_proved', proofs: [{ id: proofId, kind: 'link', title: 'Pentest report', url: 'https://pentest.example/2026', document: null, file: null, goodUntil: today(), isEnded: false, isThere: true, revision: 1, createdBy: P.editor.userId }] })
    const start = w.clock.now
    w.clock.now += DAY
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'proof_too_old', reasons: ['proof_ended'], proofs: [{ isEnded: true }] })
    expect((await page(at, 'state=proof_too_old')).items.map((i) => i.demand.id)).toEqual([ids[0]!])
    const change = (body: Record<string, unknown>) => w.call(P.editor, 'PATCH', `${at.path}/demands/${ids[0]}/proofs/${proofId}`, body)
    // its title alone does not renew it, and no day in the past does
    expect(Control.parse((await change({ revision: 1, title: 'Pentest report 2026' })).body)).toMatchObject({ state: 'proof_too_old', proofs: [{ revision: 2 }] })
    expect((await change({ revision: 2, goodUntil: dayOf(new Date(start - DAY)) })).body.error).toMatchObject({ code: 'validation_failed', details: [{ path: 'body.goodUntil' }] })
    expect((await change({ revision: 1, goodUntil: inDays(90) })).body.error).toMatchObject({ code: 'stale_revision', details: { revision: 2 } })
    expect(Control.parse((await change({ revision: 2, goodUntil: inDays(90) })).body)).toMatchObject({ state: 'covered_proved', proofs: [{ revision: 3, goodUntil: inDays(90) }] })
    const gone = await w.call(P.editor, 'DELETE', `${at.path}/demands/${ids[0]}/proofs/${proofId}`)
    expect(Control.parse(gone.body)).toMatchObject({ state: 'not_covered', proofs: [] })
    expect((await w.call(P.editor, 'DELETE', `${at.path}/demands/${ids[0]}/proofs/${proofId}`)).status).toBe(404)
    expect((await change({ revision: 3, title: 'x' })).status).toBe(404)
  })

  test('has a day from today on and at most ten years ahead, an https address, and a document of the project', async () => {
    const [projectId, other] = [await aProject(), await aProject()]
    const [spec, foreign, gone] = [await aSpec(projectId), await aSpec(other), await aSpec(projectId)]
    const { at, ids } = await aList(projectId)
    const tenYears = `${Number(today().slice(0, 4)) + CONTROL_LIMITS.proofYears}${today().slice(4)}`
    for (const goodUntil of [inDays(-1), dayOf(new Date(Date.parse(`${tenYears}T00:00:00Z`) + DAY)), '2027-02-30', '']) expect({ goodUntil, status: (await prove(at, ids[0]!, { goodUntil })).status }).toEqual({ goodUntil, status: 400 })
    expect((await prove(at, ids[0]!, { goodUntil: tenYears })).status).toBe(201)
    for (const url of ['http://pentest.example', 'javascript:alert(1)', 'report.pdf', '']) expect({ url, status: (await prove(at, ids[0]!, { url })).status }).toEqual({ url, status: 400 })
    for (const title of ['', '  ', 'x'.repeat(201)]) expect((await prove(at, ids[0]!, { title })).status).toBe(400)
    const byDocument = (documentId: string) => prove(at, ids[1]!, { kind: 'document', url: undefined, documentId })
    await inA((tx) => deleteSpec(tx, sctx, ownerActor(), gone.specId))
    for (const id of [foreign.id, gone.id, crypto.randomUUID()]) expect((await byDocument(id)).body.error).toMatchObject({ code: 'validation_failed', details: [{ path: 'body.documentId' }] })
    const made = CreateControlProofResponse.parse((await byDocument(spec.id)).body)
    expect(made.control).toMatchObject({ state: 'covered_proved', proofs: [{ kind: 'document', url: null, isThere: true, document: { id: spec.id, kind: 'requirements', specSlug: spec.slug } }] })
    // while the document is deleted, it proves nothing
    await inA((tx) => deleteSpec(tx, sctx, ownerActor(), spec.specId))
    expect(await control(at, ids[1]!)).toMatchObject({ state: 'not_covered', proofs: [{ isThere: false, document: null }] })
    await inA((tx) => restoreSpec(tx, sctx, ownerActor(), spec.specId))
    expect(await control(at, ids[1]!)).toMatchObject({ state: 'covered_proved', proofs: [{ isThere: true }] })
  })

  test('may be an API contract with the longest name it can have', async () => {
    const projectId = await aProject()
    const [spec, { at, ids }] = [await aSpec(projectId), await aList(projectId)]
    const long = `${'n'.repeat(94)}.yaml`
    const contract = await w.call(P.editor, 'POST', `${org()}/specs/${spec.specId}/contracts`, { name: long, text: 'openapi: 3.1.0\ninfo: { title: Orders, version: "1" }\npaths: {}\n' })
    expect({ status: contract.status, error: contract.status === 201 ? null : contract.body }).toEqual({ status: 201, error: null })
    const made = await prove(at, ids[0]!, { kind: 'document', url: undefined, documentId: contract.body.id })
    expect({ status: made.status, names: made.body.control?.proofs.map((p: { document: { name: string | null } }) => p.document.name) }).toEqual({ status: 201, names: [long] })
  })

  test('is a file with the rights of the project, and counts once it is checked', async () => {
    const projectId = await aProject()
    const { at, ids } = await aList(projectId)
    const { proofId, control: before } = await proved(at, ids[0]!, { kind: 'file', url: undefined })
    expect(before).toMatchObject({ state: 'not_covered', reasons: ['no_requirement'], proofs: [{ kind: 'file', file: null, isThere: false }] })
    const id = await uploadFile(projectId, proofId)
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'not_covered', proofs: [{ file: null }] })
    expect(await inspectAttachmentJob(jobsEnv(), quiet.logger, A, id)).toBe('ready')
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'covered_proved', proofs: [{ isThere: true, file: { id, name: 'certificate.png', contentType: 'image/png' } }] })
    // read by who reads the project, and by nobody else
    for (const who of [P.viewer, P.commenter, P.editor]) expect((await w.call(who, 'GET', `${org()}/attachments/${id}/info`)).status).toBe(200)
    for (const who of [P.orgEditor, P.outsider]) expect((await w.call(who, 'GET', `${org()}/attachments/${id}/info`)).status).toBe(who === P.outsider ? 404 : 404)
    expect((await w.call(null, 'GET', `${org()}/attachments/${id}/info`)).status).toBe(401)
    // one file for a proof, of a type a piece of evidence has, put there and taken away by who edits the project
    expect((await startFile(P.editor, projectId, proofId)).status).toBe(422)
    for (const who of [P.viewer, P.commenter]) expect((await w.call(who, 'DELETE', `${org()}/attachments/${id}`)).status).toBe(403)
    const other = (await proved(at, ids[1]!, { kind: 'file', url: undefined })).proofId
    for (const who of [P.viewer, P.commenter]) expect((await startFile(who, projectId, other)).status).toBe(403)
    expect((await startFile(P.orgEditor, projectId, other)).status).toBe(404)
    // not the proof of another project, and not one that is no file
    expect((await startFile(P.editor, await aProject(), other)).status).toBe(404)
    const linked = (await proved(at, ids[1]!)).proofId
    expect((await startFile(P.editor, projectId, linked)).status).toBeGreaterThanOrEqual(400)
    // the file goes: the control is covered by nothing
    expect((await w.call(P.second, 'DELETE', `${org()}/attachments/${id}`)).status).toBeLessThan(300)
    expect(await standing(at, ids[0]!)).toEqual(['not_covered', 'no_requirement'])
    // a proof that goes takes its file with it
    const again = await uploadFile(projectId, proofId)
    expect(await inspectAttachmentJob(jobsEnv(), quiet.logger, A, again)).toBe('ready')
    expect((await w.call(P.editor, 'DELETE', `${at.path}/demands/${ids[0]}/proofs/${proofId}`)).status).toBe(200)
    expect((await w.call(P.editor, 'GET', `${org()}/attachments/${again}/info`)).status).toBe(404)
    await sweepAttachments(jobsEnv(), w.clock.now + 40 * DAY)
    const [left] = (await w.t.admin`select deleted_at from spec_attachments where id = ${again}`) as Array<{ deleted_at: Date | null }>
    expect(left === undefined || left.deleted_at !== null).toBe(true)
  })

  test('at most 20 for a control', async () => {
    const projectId = await aProject()
    const { at, ids } = await aList(projectId)
    await w.t.admin`
      insert into control_proofs (id, org_id, project_id, demand_id, kind, title, url, good_until) select gen_random_uuid(), ${A}, ${projectId}, ${ids[0]!}, 'link', 'Report ' || n, 'https://pentest.example/' || n, '2030-01-01' from generate_series(1, 19) n`
    expect((await prove(at, ids[0]!)).status).toBe(201)
    const past = await prove(at, ids[0]!)
    expect({ status: past.status, error: past.body.error }).toMatchObject({ status: 422, error: { code: 'limit_reached', details: { limit: 'proofs_per_control', max: 20 } } })
    expect((await prove(at, ids[1]!)).status).toBe(201)
  })
})

// ── the organisation's lists ────────────────────────────────────────────────

/** A list of the organisation with its controls, used by projects. */
async function orgList(projects: readonly string[], texts: readonly string[] = TEXTS): Promise<{ at: At; ids: string[] }> {
  const res = await w.call(P.owner, 'POST', `${org()}/control-lists`, { name: 'Rules of the bank', kind: 'regulation', fileIds: [], sourceUrl: 'https://law.example/27001', sourceOn: '2026-01-15' })
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 201, error: undefined })
  const list = DemandList.parse(res.body)
  const ids = await controlsOf(list.id, texts)
  for (const projectId of projects) expect((await w.call(P.editor, 'POST', `${base(projectId)}/control-lists`, { listId: list.id })).status).toBe(200)
  const { projectId } = OrgControlLists.parse((await w.call(P.owner, 'GET', `${org()}/control-lists`)).body)
  return { at: { projectId: projectId!, listId: list.id, path: `${base(projectId!)}/demand-lists/${list.id}` }, ids }
}
const orgPage = async (listId: string, query = '', who: Person = P.owner) => {
  const res = await w.call(who, 'GET', `${org()}/control-lists/${listId}/controls${query && `?${query}`}`)
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
  return OrgControlPage.parse(res.body)
}

describe('a list of the organisation', () => {
  test('has a state for each project that uses it, and one for the organisation', async () => {
    const projects = [await aProject(), await aProject(), await aProject()]
    const { at, ids } = await orgList(projects)
    const [a, b, third] = projects.map((id) => usedBy(at, id)) as [At, At, At]
    const states = async () => {
      const { items, projects: shown } = await orgPage(at.listId)
      return items.map((i) => [i.state, ...projects.map((id) => i.projects[shown.findIndex((p) => p.id === id)]!.state)])
    }
    expect(await states()).toEqual(ids.map(() => ['not_covered', 'not_covered', 'not_covered', 'not_covered'] satisfies ControlState[]))
    const spec = await aSpec(projects[0]!)
    await link(a, ids[0]!, spec, '1.1')
    const caseId = await aCase(projects[0]!, spec, ['1.1'])
    await aRun(projects[0]!, { [caseId]: 'pass' })
    await proved(b, ids[0]!, { goodUntil: today() })
    expect((await answer(third, ids[0]!, { revision: 0, state: 'not_a_demand', reason: 'We hold no cards.' })).status).toBe(200)
    expect((await states())[0]).toEqual(['covered_proved', 'covered_proved', 'covered_proved', 'not_relevant'])
    // each project sees its own answers, requirements and proofs
    expect(await control(a, ids[0]!)).toMatchObject({ state: 'covered_proved', requirements: [{ tested: 'passed' }], proofs: [], notRelevant: null })
    expect(await control(b, ids[0]!)).toMatchObject({ state: 'covered_proved', requirements: [], proofs: [{ kind: 'link' }], demand: { state: 'open', revision: 0 } })
    expect(await control(third, ids[0]!)).toMatchObject({ state: 'not_relevant', notRelevant: { by: 'project' }, requirements: [], proofs: [] })
    // one of them goes back: so does the organisation
    w.clock.now += DAY
    expect((await states())[0]).toEqual(['proof_too_old', 'covered_proved', 'proof_too_old', 'not_relevant'])
    await aRun(projects[0]!, { [caseId]: 'fail' })
    const failed = await orgPage(at.listId, 'state=covered_no_proof')
    expect(failed).toMatchObject({ total: 1, counts: { covered_no_proof: 1, not_covered: 2 }, hiddenProjects: 0, items: [{ demandId: ids[0], state: 'covered_no_proof', reasons: ['test_failed'] }] })
    expect((await orgPage(at.listId, 'reason=proof_ended')).total).toBe(0)
    // the organisation says that a control is not relevant for any project, and why
    expect((await answer(at, ids[1]!, { revision: 0, state: 'not_a_demand', reason: 'We hold no cards.' }, P.orgAdmin)).status).toBe(200)
    expect((await orgPage(at.listId, `demandId=${ids[1]}`)).items[0]).toMatchObject({ state: 'not_relevant', reasons: ['organisation'], notRelevant: { by: 'organisation', reason: 'We hold no cards.', userId: P.orgAdmin.userId }, projects: [{ state: 'not_relevant' }, { state: 'not_relevant' }, { state: 'not_relevant' }] })
    expect(await control(a, ids[1]!)).toMatchObject({ state: 'not_relevant', reasons: ['organisation'], notRelevant: { by: 'organisation', reason: 'We hold no cards.', userId: P.orgAdmin.userId }, demand: { state: 'open' } })
  })

  test('is changed by the Owners and Admins of the organisation only; a project changes its answers', async () => {
    const projectId = await aProject()
    const { at, ids } = await orgList([projectId])
    const used = usedBy(at, projectId)
    expect(DemandList.parse((await w.call(P.viewer, 'GET', used.path)).body)).toMatchObject({ isOrganisations: true, name: 'Rules of the bank', sourceUrl: 'https://law.example/27001', sourceOn: '2026-01-15' })
    expect(DemandLists.parse((await w.call(P.viewer, 'GET', `${base(projectId)}/demand-lists`)).body).items.map((l) => l.id)).toEqual([at.listId])
    // through the project, not even an Owner changes the list
    for (const who of [P.editor, P.admin, P.owner]) {
      for (const [method, path, body] of [
        ['PATCH', '', { revision: 1, name: 'Mine' }],
        ['DELETE', '', undefined],
        ['POST', '/editions', { fileIds: [crypto.randomUUID()], revision: 1 }],
        ['POST', '/demands', { sectionId: null, number: null, text: 'Another control.', kind: 'must' }],
        ['POST', '/decisions', { decision: 'accept', demandIds: [ids[0]] }],
        ['POST', '/sections/read', { sectionIds: null, take: 'none' }],
      ] as const) {
        const res = await w.call(who, method, `${used.path}${path}`, body)
        expect({ path, status: res.status, code: res.body.error?.code }).toEqual({ path, status: 403, code: 'forbidden' })
      }
      expect((await answer(used, ids[0]!, { revision: 0, kind: 'should' }, who)).status).toBe(403)
      expect((await answer(used, ids[0]!, { revision: 0, title: 'Mine' }, who)).status).toBe(403)
    }
    expect((await answer(used, ids[0]!, { revision: 0, ownerUserId: P.second.userId, dueOn: inDays(9) })).status).toBe(200)
    // in the organisation: members read, Owners and Admins change
    for (const who of [P.orgEditor, P.viewer]) {
      expect((await w.call(who, 'GET', at.path)).status).toBe(200)
      expect((await w.call(who, 'GET', `${at.path}/demands?view=listed`)).status).toBe(200)
      expect((await w.call(who, 'POST', `${org()}/control-lists`, { name: 'Mine', kind: 'regulation', fileIds: [] })).status).toBe(403)
      expect((await w.call(who, 'PATCH', at.path, { revision: 1, name: 'Mine' })).status).toBe(403)
      expect((await answer(at, ids[0]!, { revision: 0, ownerUserId: who.userId }, who)).status).toBe(403)
      expect((await w.call(who, 'DELETE', `${org()}/control-lists/${at.listId}`)).status).toBe(403)
    }
    expect((await w.call(P.orgAdmin, 'PATCH', at.path, { revision: 1, name: 'Rules of the bank 2026', sourceOn: null })).body).toMatchObject({ name: 'Rules of the bank 2026', sourceOn: null, sourceUrl: 'https://law.example/27001' })
    expect((await answer(at, ids[0]!, { revision: 0, kind: 'should', title: 'Review', ownerUserId: P.orgAdmin.userId }, P.orgAdmin)).status).toBe(200)
    // the project keeps its own owner, and sees the title
    expect((await control(used, ids[0]!)).demand).toMatchObject({ kind: 'should', title: 'Review', ownerUserId: P.second.userId })
    // a list of the organisation is a regulation, and stays one
    expect((await w.call(P.owner, 'POST', `${org()}/control-lists`, { name: 'A tender', kind: 'tender', fileIds: [crypto.randomUUID()] })).status).toBe(400)
    expect((await w.call(P.owner, 'PATCH', at.path, { revision: 2, kind: 'tender' })).status).toBe(400)
    // another organisation sees none of it
    for (const path of [`/control-lists/${at.listId}/controls`, `/control-lists`]) expect((await w.call(P.outsider, 'GET', `${org()}${path}`)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `${org(c.orgB.id)}/control-lists/${at.listId}/controls`)).status).toBe(404)
  })

  test('shows a person only the projects they can open, and counts all of them', async () => {
    const [mine, hidden] = [await aProject(), await aProject()]
    const { at, ids } = await orgList([mine, hidden])
    await inA((tx) => removeMember(tx, sctx, ownerActor(), hidden, P.second.userId))
    await proved(usedBy(at, mine), ids[0]!)
    const seen = await orgPage(at.listId, '', P.second)
    expect(seen).toMatchObject({ hiddenProjects: 1, projects: [{ id: mine }], items: [{ state: 'not_covered', projects: [{ projectId: mine, state: 'covered_proved' }] }, {}, {}] })
    const lists = OrgControlLists.parse((await w.call(P.second, 'GET', `${org()}/control-lists`)).body)
    expect(lists).toMatchObject({ enabled: true, mayEdit: false })
    expect(lists.items.find((l) => l.list.id === at.listId)).toMatchObject({ projects: [{ id: mine }], projectCount: 2 })
    // somebody without a project sees the state of the organisation, and no name of a project
    expect(await orgPage(at.listId, '', P.orgEditor)).toMatchObject({ hiddenProjects: 2, projects: [], items: [{ state: 'not_covered', projects: [] }, {}, {}] })
    // a list no project uses is not covered
    const unused = await orgList([])
    expect(await orgPage(unused.at.listId)).toMatchObject({ counts: { not_covered: 3 }, items: [{ state: 'not_covered', reasons: ['no_requirement'] }, {}, {}] })
  })

  test('goes from a project with what the project answered, linked and proved, and from the organisation with everything', async () => {
    const [stays, leaves] = [await aProject(), await aProject()]
    const { at, ids } = await orgList([stays, leaves])
    for (const projectId of [stays, leaves]) {
      const used = usedBy(at, projectId)
      await link(used, ids[0]!, await aSpec(projectId), '1.1')
      await proved(used, ids[1]!)
      expect((await answer(used, ids[2]!, { revision: 0, state: 'not_a_demand', reason: 'We hold no cards.' })).status).toBe(200)
    }
    await followControls({ ...followControlsEnv(w.deps), db: w.t.db })
    const left = async (projectId: string) => {
      const [row] = (await w.t.admin`
        select (select count(*) from demand_answers where project_id = ${projectId})::int as answers, (select count(*) from demand_requirements where project_id = ${projectId})::int as links,
          (select count(*) from control_proofs where project_id = ${projectId})::int as proofs, (select count(*) from control_states where project_id = ${projectId})::int as states, (select count(*) from control_follows where project_id = ${projectId})::int as follows`) as Array<Record<string, number>>
      return row
    }
    expect([await left(stays), await left(leaves)]).toEqual(Array.from({ length: 2 }, () => ({ answers: 1, links: 1, proofs: 1, states: 3, follows: 1 })))
    const leave = (who: Person) => w.call(who, 'DELETE', `${base(leaves)}/control-lists/${at.listId}`)
    for (const who of [P.viewer, P.editor]) expect((await leave(who)).status).toBe(403)
    expect((await leave(P.admin)).status).toBe(204)
    expect((await leave(P.admin)).status).toBe(404)
    expect((await w.call(P.editor, 'GET', usedBy(at, leaves).path)).status).toBe(404)
    expect([await left(stays), await left(leaves)]).toEqual([{ answers: 1, links: 1, proofs: 1, states: 3, follows: 1 }, { answers: 0, links: 0, proofs: 0, states: 0, follows: 0 }])
    // used again, it begins anew
    expect((await w.call(P.editor, 'POST', `${base(leaves)}/control-lists`, { listId: at.listId })).status).toBe(200)
    expect((await page(usedBy(at, leaves))).counts).toMatchObject({ not_covered: 3 })
    // twice changes nothing
    expect((await w.call(P.editor, 'POST', `${base(leaves)}/control-lists`, { listId: at.listId })).status).toBe(200)
    expect((await auditRows(w.t.admin, A, 'specs.demand_list.taken_up')).filter((e) => e.target_id === at.listId)).toHaveLength(3)
    // only a list of the organisation is used, by who edits the project
    const own = await aList(stays)
    expect((await w.call(P.editor, 'POST', `${base(leaves)}/control-lists`, { listId: own.at.listId })).status).toBe(404)
    for (const who of [P.viewer, P.commenter]) expect((await w.call(who, 'POST', `${base(leaves)}/control-lists`, { listId: at.listId })).status).toBe(403)
    expect((await w.call(P.orgEditor, 'POST', `${base(leaves)}/control-lists`, { listId: at.listId })).status).toBe(404)

    expect((await w.call(P.orgAdmin, 'DELETE', `${org()}/control-lists/${at.listId}`)).status).toBe(204)
    expect([await left(stays), (await w.call(P.editor, 'GET', usedBy(at, stays).path)).status]).toEqual([{ answers: 0, links: 0, proofs: 0, states: 0, follows: 0 }, 404])
  })

  test('goes from a project while somebody writes in a page with a requirement of it: neither waits for the other', async () => {
    const projectId = await aProject()
    const { at, ids } = await orgList([projectId])
    const used = usedBy(at, projectId)
    const linkId = await link(used, ids[0]!, await aSpec(projectId), '1.1')
    expect((await answer(used, ids[2]!, { revision: 0, state: 'not_a_demand', reason: 'We hold no cards.' })).status).toBe(200)
    let gone: Promise<Answer> | undefined
    await w.t.admin.begin(async (theirs) => {
      await theirs`update demand_requirements set anchor = anchor where id = ${linkId}`
      gone = w.call(P.admin, 'DELETE', `${base(projectId)}/control-lists/${at.listId}`)
      expect(await answeredOrWaiting(w, gone)).toBe('waiting')
      await theirs`set local lock_timeout = '2s'`
      await theirs`update demand_answers set reason = reason where project_id = ${projectId}`
    })
    expect((await gone!).status).toBe(204)
    expect(await w.t.admin`select 1 from demand_requirements where project_id = ${projectId} union all select 1 from demand_answers where project_id = ${projectId}`).toHaveLength(0)
  })

  test('at most 50 lists for a project and 100 projects for a list', async () => {
    const [full, projectId] = [await aProject(), await aProject()]
    const { at } = await orgList([])
    await w.t.admin`with l as (insert into demand_lists (id, org_id, project_id, name, kind) select gen_random_uuid(), ${A}, ${at.projectId}, 'List ' || n, 'regulation' from generate_series(1, 50) n returning id)
      insert into demand_list_projects (org_id, list_id, project_id) select ${A}, id, ${full} from l`
    const use = (id: string) => w.call(P.editor, 'POST', `${base(id)}/control-lists`, { listId: at.listId })
    expect((await use(full)).body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'control_lists_per_project', max: 50 } })
    await w.t.admin`with p as (insert into spec_projects (id, org_id, key, name, visibility) select gen_random_uuid(), ${A}, 'LIM' || n, 'Many ' || n, 'organisation' from generate_series(1, 100) n returning id),
      m as (insert into spec_project_members (org_id, project_id, user_id, role) select ${A}, id, ${P.owner.userId}, 'owner' from p)
      insert into demand_list_projects (org_id, list_id, project_id) select ${A}, ${at.listId}, id from p`
    expect((await use(projectId)).body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'projects_per_control_list', max: 100 } })
    expect((await orgPage(at.listId)).projects).toHaveLength(100)
    await w.t.admin`delete from demand_lists where org_id = ${A} and project_id = ${at.projectId} and name like 'List %'`
  })
})

// ── rights, the page, the switch ────────────────────────────────────────────

test('who reads the project sees its controls; who edits it proves them', async () => {
  const projectId = await aProject()
  const { at, ids } = await aList(projectId)
  const { proofId } = await proved(at, ids[0]!)
  const body = { kind: 'link', title: 'Mine', url: 'https://pentest.example', goodUntil: inDays(3) }
  for (const [who, read, write] of [
    [P.viewer, 200, 403],
    [P.commenter, 200, 403],
    [P.orgEditor, 404, 404],
    [P.outsider, 404, 404],
    [null, 401, 401],
  ] as const) {
    expect((await w.call(who, 'GET', `${at.path}/controls`)).status).toBe(read)
    for (const [method, path, sent] of [
      ['POST', `/demands/${ids[0]}/proofs`, body],
      ['PATCH', `/demands/${ids[0]}/proofs/${proofId}`, { revision: 1, title: 'Mine' }],
      ['DELETE', `/demands/${ids[0]}/proofs/${proofId}`, undefined],
      ['POST', `/demands/${ids[0]}/checked`, undefined],
    ] as const) expect({ who: who?.email, path, status: (await w.call(who, method, `${at.path}${path}`, sent)).status }).toEqual({ who: who?.email, path, status: write })
  }
  // a control, a proof and a list are found only where they are
  const other = await aList(projectId)
  expect((await w.call(P.editor, 'DELETE', `${other.at.path}/demands/${ids[0]}/proofs/${proofId}`)).status).toBe(404)
  expect((await w.call(P.editor, 'DELETE', `${at.path}/demands/${ids[1]}/proofs/${proofId}`)).status).toBe(404)
  expect((await prove(other.at, ids[0]!)).status).toBe(404)
  expect(await control(at, ids[0]!)).toMatchObject({ proofs: [{ id: proofId, revision: 1 }] })
})

test('the page is read in parts, and found by state, reason, owner and words', async () => {
  const projectId = await aProject()
  const { at, ids } = await aList(projectId, Array.from({ length: 7 }, (_, i) => `Control text ${i + 1}${i === 4 ? ' about 100% backups' : ''}.`))
  const read: string[] = []
  for (let cursor: string | null = ''; cursor !== null; ) {
    const part = await page(at, `limit=3${cursor && `&cursor=${encodeURIComponent(cursor)}`}`)
    expect(part.total).toBe(7)
    read.push(...part.items.map((i) => i.demand.id))
    cursor = part.nextCursor
  }
  expect(read).toEqual(ids)
  await proved(at, ids[2]!)
  expect((await answer(at, ids[3]!, { revision: 0, ownerUserId: P.second.userId })).status).toBe(200)
  const found = async (query: string) => (await page(at, query)).items.map((i) => ids.indexOf(i.demand.id))
  expect(await found('state=covered_proved')).toEqual([2])
  expect(await found('reason=no_requirement&limit=100')).toEqual([0, 1, 3, 4, 5, 6])
  expect(await found(`ownerUserId=${P.second.userId}`)).toEqual([3])
  expect(await found('q=100%25')).toEqual([4])
  expect(await found('q=control%206')).toEqual([5])
  expect(await found('q=a.7')).toEqual([6])
  expect(await found('q=backups&state=covered_proved')).toEqual([])
  expect((await page(at, 'q=backups')).counts).toMatchObject({ covered_proved: 1, not_covered: 6 })
  // the gaps: relevant and not proved, by the reason for it
  expect((await answer(at, ids[0]!, { revision: 0, state: 'not_a_demand', reason: 'We hold no cards.' })).status).toBe(200)
  expect(await found('view=gaps')).toEqual([1, 3, 4, 5, 6])
  expect(await found(`view=gaps&ownerUserId=${P.second.userId}`)).toEqual([3])
  expect(await found('view=gaps&state=covered_proved')).toEqual([])
  expect((await page(at, 'view=gaps')).gaps).toEqual({ test_failed: 0, control_changed: 0, proof_ended: 0, not_tested: 0, requirement_gone: 0, no_requirement: 5 })
  for (const query of ['state=met', 'cursor=x', 'limit=101', 'reason=x', 'view=mine']) expect({ query, status: (await w.call(P.viewer, 'GET', `${at.path}/controls?${query}`)).status }).toEqual({ query, status: 400 })
})

test('the CSV of a list has the title of a control and the state that was worked out; of a list of the organisation, only whether it is relevant', async () => {
  const projectId = await aProject()
  const { at, ids } = await aList(projectId)
  await proved(at, ids[0]!)
  expect((await answer(at, ids[0]!, { revision: 0, title: '=Backups' })).status).toBe(200)
  expect((await answer(at, ids[1]!, { revision: 0, state: 'not_a_demand', reason: 'We hold no cards.' })).status).toBe(200)
  const csv = async (who: Person, path: string) => (await (await w.fetch(`${BASE}${path}/export.csv`, { headers: { Cookie: who.cookie } })).text()).replace(/^\uFEFF/, '').split('\r\n')
  const rows = await csv(P.viewer, at.path)
  expect(rows[0]).toStartWith('Number,Title,')
  expect(rows[1]).toContain(",'=Backups,")
  expect(rows[1]).toContain(',Covered and proved,')
  expect(rows[2]).toContain(',Not relevant,')
  expect(rows[2]).toContain('We hold no cards.')
  expect(rows[3]).toContain(',Not covered,')
  const shared = await orgList([projectId])
  expect((await answer(shared.at, shared.ids[1]!, { revision: 0, state: 'not_a_demand', reason: 'No cards.' }, P.orgAdmin)).status).toBe(200)
  expect((await csv(P.orgEditor, shared.at.path)).slice(1, 3).map((r) => /,(Relevant|Not relevant),/.exec(r)?.[1])).toEqual(['Relevant', 'Not relevant'])
})

test('who may not read tests sees how many there are and what they say, not which', async () => {
  const projectId = await aProject()
  const spec = await aSpec(projectId)
  const { at, ids } = await aList(projectId)
  await link(at, ids[0]!, spec, '1.1')
  await aRun(projectId, { [await aCase(projectId, spec, ['1.1'])]: 'pass' })
  await setFlag('specs.tests', false)
  try {
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'covered_proved', requirements: [{ tested: 'passed', testCases: 1, tests: null }] })
  } finally {
    await setFlag('specs.tests', true)
  }
})

test('the state of a control stands with the requirement it is linked to', async () => {
  const projectId = await aProject()
  const spec = await aSpec(projectId)
  const { at, ids } = await aList(projectId)
  await link(at, ids[0]!, spec, '1.1')
  const linked = DocumentDemandList.parse((await w.call(P.viewer, 'GET', `${org()}/documents/${spec.id}/demands`)).body)
  expect(linked.items).toMatchObject([{ demandId: ids[0], control: 'covered_no_proof' }])
})

test('while the switch is off the controls are read and nothing about them changes; a list is answered as any other', async () => {
  const projectId = await aProject()
  const spec = await aSpec(projectId)
  const { at, ids } = await aList(projectId)
  const { at: orgAt } = await orgList([])
  const { proofId } = await proved(at, ids[0]!)
  const file = (await proved(at, ids[2]!, { kind: 'file', url: undefined })).proofId
  await link(at, ids[1]!, spec, '1.1')
  await setFlag('specs.controls', false)
  try {
    expect(await page(at)).toMatchObject({ enabled: false, counts: { covered_proved: 1 } })
    expect((await w.call(P.owner, 'GET', `${org()}/control-lists`)).body).toMatchObject({ enabled: false })
    for (const [who, method, path, body] of [
      [P.editor, 'POST', `${at.path}/demands/${ids[0]}/proofs`, { kind: 'link', title: 'x', url: 'https://x.example', goodUntil: inDays(2) }],
      [P.editor, 'PATCH', `${at.path}/demands/${ids[0]}/proofs/${proofId}`, { revision: 1, title: 'x' }],
      [P.editor, 'DELETE', `${at.path}/demands/${ids[0]}/proofs/${proofId}`, undefined],
      [P.editor, 'POST', `${at.path}/demands/${ids[0]}/checked`, undefined],
      [P.editor, 'POST', `${base(projectId)}/control-lists`, { listId: orgAt.listId }],
      [P.admin, 'DELETE', `${base(projectId)}/control-lists/${orgAt.listId}`, undefined],
      [P.owner, 'POST', `${org()}/control-lists`, { name: 'x', kind: 'regulation', fileIds: [] }],
      [P.owner, 'DELETE', `${org()}/control-lists/${orgAt.listId}`, undefined],
    ] as const) {
      const res = await w.call(who, method, path, body)
      expect({ path, status: res.status, error: res.body.error }).toMatchObject({ path, status: 403, error: { code: 'feature_disabled', details: { flag: 'specs.controls' } } })
    }
    expect((await startFile(P.editor, projectId, file)).body.error).toMatchObject({ code: 'feature_disabled' })
    expect((await answer(at, ids[1]!, { revision: 0, state: 'met' })).status).toBe(200)
    expect(DocumentDemandList.parse((await w.call(P.viewer, 'GET', `${org()}/documents/${spec.id}/demands`)).body).items).toMatchObject([{ control: null, state: 'met' }])
    expect(await followControls({ ...followControlsEnv(w.deps), db: w.t.db })).toMatchObject({ looked: 0 })
  } finally {
    await setFlag('specs.controls', true)
  }
  // a state that was typed meanwhile does not count; it can be opened again
  expect(await standing(at, ids[1]!)).toEqual(['covered_no_proof', 'not_tested'])
  expect((await answer(at, ids[1]!, { revision: 1, answer: 'Still so.' })).status).toBe(200)
  expect((await answer(at, ids[1]!, { revision: 2, state: 'open' })).status).toBe(200)
})

// ── lists for named people (SCP-2) ──────────────────────────────────────────

/** Says who a list is for; null: everybody who reads the project. */
const forPeople = async (at: At, people: readonly Person[] | null, who: Person = P.editor) => {
  const { revision } = DemandList.parse((await w.call(who, 'GET', at.path)).body)
  return w.call(who, 'PUT', `${at.path}/people`, { people: people?.map((p) => p.userId) ?? null, revision })
}

describe('a regulation for named people', () => {
  test('shows its controls and the files of its proofs to its people alone', async () => {
    const projectId = await aProject()
    const { at, ids } = await aList(projectId)
    const proofId = (await proved(at, ids[0]!, { kind: 'file', url: undefined })).proofId
    const id = await uploadFile(projectId, proofId)
    expect(await inspectAttachmentJob(jobsEnv(), quiet.logger, A, id)).toBe('ready')
    const waiting = (await proved(at, ids[1]!, { kind: 'file', url: undefined })).proofId
    expect((await forPeople(at, [P.editor])).status).toBe(200)
    // whatever the role: the page, a proof and its file, and the ways to change them
    for (const who of [P.owner, P.admin, P.second, P.viewer]) {
      for (const [method, path, body] of [
        ['GET', `${at.path}/controls`],
        ['GET', `${org()}/attachments/${id}/info`],
        ['GET', `${org()}/attachments/${id}`],
        ['DELETE', `${org()}/attachments/${id}`],
        ['POST', `${at.path}/demands/${ids[0]}/checked`],
        ['PATCH', `${at.path}/demands/${ids[0]}/proofs/${proofId}`, { revision: 1, title: 'x' }],
      ] as const) {
        const { status } = await w.call(who, method, path, body)
        // a Viewer is told first that they change nothing here
        expect({ who: who.email, method, path, status }).toEqual({ who: who.email, method, path, status: who === P.viewer && path.startsWith(at.path) && method !== 'GET' ? 403 : 404 })
      }
      expect((await startFile(who, projectId, waiting)).status).toBe(404)
    }
    expect((await page(at, '', P.editor)).items[0]).toMatchObject({ state: 'covered_proved', proofs: [{ kind: 'file', file: { id } }] })
    expect((await w.call(P.editor, 'GET', `${org()}/attachments/${id}/info`)).status).toBe(200)
    await uploadFile(projectId, waiting)
    // for everybody again
    expect((await forPeople(at, null)).status).toBe(200)
    expect((await w.call(P.viewer, 'GET', `${org()}/attachments/${id}/info`)).status).toBe(200)
  })

  test('a list of the organisation is for every member, and so are its files', async () => {
    const make = (over: Record<string, unknown>) => w.call(P.owner, 'POST', `${org()}/control-lists`, { name: 'Rules of the bank', kind: 'regulation', fileIds: [], ...over })
    expect(await make({ people: [P.owner.userId] })).toMatchObject({ status: 400, body: { error: { code: 'validation_failed', details: [{ path: 'body.people' }] } } })
    const chunks = [{ path: ['A.5'], text: 'A.5.1 Access rights are reviewed quarterly.' }]
    const aFile = (name: string) => addKnowledgeFile(w.t.admin, { orgId: A, projectId: null, name, createdBy: P.owner.userId, chunks })
    const [shared, kept] = [await aFile('Annex A.docx'), await aFile('Annex B.docx')]
    const list = DemandList.parse((await make({ fileIds: [shared] })).body)
    // a project's list of the same file: it cannot be kept from others, or the organisation's would go with it
    const projectId = await aProject()
    const own = (fileIds: string[], over: Record<string, unknown> = {}) => w.call(P.owner, 'POST', `${base(projectId)}/demand-lists`, { name: 'Ours', kind: 'regulation', fileIds, ...over })
    const refused = { status: 422, body: { error: { code: 'demands_refused', details: { problem: 'organisations_list' } } } }
    expect(await own([shared], { people: [P.editor.userId] })).toMatchObject(refused)
    const ours = DemandList.parse((await own([shared])).body)
    expect(await forPeople({ projectId, listId: ours.id, path: `${base(projectId)}/demand-lists/${ours.id}` }, [P.owner], P.owner)).toMatchObject(refused)
    // the other way round: a file that named people read makes no list for every member
    expect((await own([kept], { people: [P.editor.userId] })).status).toBe(201)
    expect(await make({ fileIds: [kept] })).toMatchObject(refused)
    // nothing of the organisation's lists is limited by any of it
    expect((await w.t.admin`select id from demand_lists where org_id = ${A} and is_limited and project_id <> ${projectId}`) as unknown[]).toHaveLength(0)
    expect(OrgControlLists.parse((await w.call(P.orgEditor, 'GET', `${org()}/control-lists`)).body).items.map((l) => l.list.id)).toContain(list.id)
  })
})

// ── the job ─────────────────────────────────────────────────────────────────

// SCP-7.2
describe('the export of a frozen version for an auditor', () => {
  const releases = (projectId: string) => `${base(projectId)}/releases`
  const freeze = async (projectId: string, body: Record<string, unknown> = {}): Promise<string> => {
    const res = await w.call(P.admin, 'POST', releases(projectId), { name: `Audit ${++keys}`, kind: 'baseline', freeze: true, ...body })
    expect({ status: res.status, error: res.body.error }).toEqual({ status: 201, error: undefined })
    return res.body.release.id
  }
  const held = async (releaseId: string, who: Person = P.viewer) => {
    const res = await w.call(who, 'GET', `${org()}/spec-releases/${releaseId}/contents`)
    expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
    return ReleaseContents.parse(res.body).controlLists
  }
  const exported = async (releaseId: string, listId: string, format: 'csv' | 'docx', who: Person | null = P.viewer) => {
    const res = await w.fetch(`${BASE}${org()}/spec-releases/${releaseId}/control-lists/${listId}/export?format=${format}`, { headers: who ? { cookie: who.cookie } : {} })
    return { status: res.status, name: decodeURIComponent(res.headers.get('content-disposition') ?? ''), type: res.headers.get('content-type'), bytes: new Uint8Array(await res.arrayBuffer()) }
  }
  const wordsOf = (docx: Uint8Array) =>
    strFromU8(unzipSync(docx)['word/document.xml']!)
      .replace(/<\/w:p>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replaceAll('&amp;', '&')

  test('60 made-up controls have one state each, and the file of a version is the same a month later, whatever changed', async () => {
    const projectId = await aProject()
    const { at, ids } = await aList(projectId, Array.from({ length: 60 }, (_, i) => `Made-up control ${i + 1} asks for something.`))
    const spec = await aSpec(projectId)
    // ten of each kind: proved by a test, a failed test, no test, a proof, a proof that ends, not relevant; the last ones nothing
    const [good, bad] = [await aCase(projectId, spec, ['1.1']), await aCase(projectId, spec, ['1.2'])]
    const runId = await aRun(projectId, { [good]: 'pass', [bad]: 'fail' })
    for (let i = 0; i < 8; i++) {
      await link(at, ids[i]!, spec, '1.1')
      await link(at, ids[8 + i]!, spec, '1.2')
      await link(at, ids[16 + i]!, spec, '1.3')
      await proved(at, ids[24 + i]!)
      await proved(at, ids[32 + i]!, { goodUntil: today(), title: 'Certificate of the year' })
      expect((await answer(at, ids[40 + i]!, { revision: 0, state: 'not_a_demand', reason: 'We hold no cards.' })).status).toBe(200)
      w.clock.now += 61_000
    }
    expect((await answer(at, ids[0]!, { revision: 0, ownerUserId: P.second.userId })).status).toBe(200)
    w.clock.now += DAY
    const counts = { covered_proved: 16, covered_no_proof: 16, proof_too_old: 8, not_covered: 12, not_relevant: 8 }
    const now = await page(at)
    expect(now.counts).toEqual(counts)
    expect(Object.values(now.counts).reduce((a, b) => a + b, 0)).toBe(60)
    expect(now.gaps).toEqual({ test_failed: 8, control_changed: 0, proof_ended: 8, not_tested: 8, requirement_gone: 0, no_requirement: 12 })

    const releaseId = await freeze(projectId, { name: 'Audit 2027' })
    expect(await held(releaseId)).toEqual([{ listId: at.listId, name: 'ISO 27001', edition: 1, isOrganisations: false, counts }])
    const [csv, docx] = [await exported(releaseId, at.listId, 'csv'), await exported(releaseId, at.listId, 'docx')]
    expect([csv.status, csv.type, docx.status, docx.type]).toEqual([200, 'text/csv', 200, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
    expect(csv.name).toMatch(/ct[0-9a-z]+-audit-2027-iso-27001\.csv$/)
    const rows = strFromU8(csv.bytes).split('\r\n')
    expect(rows).toHaveLength(62)
    // a byte order mark, so that Excel reads the letters right
    expect([...csv.bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(rows[0]).toContain('Number,Control,Kind,State,')
    const [frozenAt] = (await w.t.admin`select to_char(frozen_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC' as at from spec_releases where id = ${releaseId}`) as Array<{ at: string }>
    for (const row of rows.slice(1, 61)) expect(row).toContain(`,Audit 2027,${frozenAt!.at},"ISO 27001, edition 1 of `)
    const states = (state: string) => rows.filter((r) => r.includes(`,${state},`)).length
    expect(['Covered and proved', 'Covered without proof', 'Proof too old', 'Not covered', 'Not relevant'].map(states)).toEqual([16, 16, 8, 12, 8])
    expect(rows[1]).toMatch(/Access \d+ 1\.1: WHEN a person signs in THE SYSTEM SHALL ask for a second factor\. \(/)
    expect(rows[1]).toMatch(/TC-\d+ Checks 1\.1 \(version 1\): Passed \(/)
    expect(rows[33]).toContain('Certificate of the year: https://pentest.example/2026, good until ')
    const words = wordsOf(docx.bytes)
    for (const text of ['Audit 2027', frozenAt!.at, 'ISO 27001', 'Control 60', 'Failed', 'We hold no cards.', 'All controls', 'THE SYSTEM SHALL record each sign-in.', 'Whether that is enough is for the auditor to say.']) expect(words).toContain(text)
    expect(words).toContain(`Frozen at\n${frozenAt!.at}\n`)
    expect(`${words}\n${strFromU8(csv.bytes)}`).not.toMatch(/complian|complies/i)

    // everything it was made from changes: the list, an answer, a test, a proof, the requirement
    await record(runId, good, 'fail')
    expect((await w.call(P.editor, 'DELETE', `${at.path}/demands/${ids[24]}/proofs/${now.items[24]!.proofs[0]!.id}`)).status).toBe(200)
    await w.t.admin`update demands set body = 'Other words.', title = 'Renamed' where list_id = ${at.listId}`
    await inA((tx) => deleteSpec(tx, sctx, ownerActor(), spec.specId))
    expect((await page(at)).counts).not.toEqual(counts)
    // a month later, when everybody has signed in again
    const before = w.clock.now
    w.clock.now += 31 * DAY
    const viewer = await w.signIn(P.viewer.email)
    expect((await exported(releaseId, at.listId, 'csv', viewer)).bytes).toEqual(csv.bytes)
    expect((await exported(releaseId, at.listId, 'docx', viewer)).bytes).toEqual(docx.bytes)
    w.clock.now = before
    // a new version says what is so now
    const later = await freeze(projectId)
    expect((await held(later))[0]!.counts).not.toEqual(counts)
    // the list itself is deleted: the version keeps it
    expect((await w.call(P.admin, 'DELETE', at.path)).status).toBe(204)
    expect((await exported(releaseId, at.listId, 'csv')).bytes).toEqual(csv.bytes)
    const audit = (await auditRows(w.t.admin, A, 'specs.release.controls_exported')).filter((r) => JSON.stringify(r).includes(releaseId))
    expect(audit).toHaveLength(5)
    expect(JSON.stringify(audit)).toContain('"controls":60')
    const german = await w.fetch(`${BASE}${org()}/spec-releases/${releaseId}/control-lists/${at.listId}/export?format=csv&separator=semicolon`, { headers: { cookie: P.viewer.cookie } })
    expect(sameTable(new TextDecoder('utf-8', { ignoreBOM: true }).decode(await german.arrayBuffer()), strFromU8(csv.bytes))).toHaveLength(61)
  })

  test('names the sentence that led to a requirement, and the file of a proof with its sum', async () => {
    const projectId = await aProject()
    const { at, ids } = await aList(projectId)
    const spec = await aSpec(projectId)
    await inA(async (tx) =>
      expect(
        await proposeRequirements(tx, sctx, { userId: P.editor.userId, source: 'agent' }, await requireList(tx, projectId, at.listId), [
          { demandId: ids[1]!, documentId: spec.id, anchor: '1', reason: 'It records them.', quote: 'the system shall record each sign-in' },
          { demandId: ids[2]!, documentId: spec.id, anchor: '1', reason: 'It locks them.' },
          { demandId: ids[2]!, documentId: spec.id, anchor: '1', reason: 'It locks them.', quote: 'It never locks anything.' },
        ]),
      ).toEqual([
        { result: 'added', problem: null },
        { result: 'refused', problem: 'quote_missing' },
        { result: 'refused', problem: 'quote_not_found' },
      ]),
    )
    const [proposed] = (await control(at, ids[1]!)).demand.requirements
    expect(proposed).toMatchObject({ status: 'proposed', anchor: '1', text: 'Access', quote: 'THE SYSTEM SHALL record each sign-in' })
    expect((await w.call(P.editor, 'POST', `${at.path}/requirements/decisions`, { decision: 'accept', linkIds: [proposed!.id] })).status).toBe(200)
    // a person needs no sentence
    await link(at, ids[0]!, spec, '1')
    expect((await control(at, ids[0]!)).demand.requirements[0]!.quote).toBeNull()
    const { proofId } = await proved(at, ids[0]!, { kind: 'file', url: undefined, title: 'The certificate' })
    expect(await inspectAttachmentJob(jobsEnv(), quiet.logger, A, await uploadFile(projectId, proofId))).toBe('ready')
    await proved(at, ids[0]!, { kind: 'document', url: undefined, documentId: spec.id, title: 'Our rules' })
    const releaseId = await freeze(projectId)
    const csv = strFromU8((await exported(releaseId, at.listId, 'csv')).bytes)
    expect(csv).toMatch(/Access \d+ 1: THE SYSTEM SHALL record each sign-in \(/)
    expect(csv).toContain(`The certificate: certificate.png (SHA-256 ${sha(file)}), good until `)
    const [document] = (await w.t.admin`select revision::int as revision from spec_documents where id = ${spec.id}`) as Array<{ revision: number }>
    expect(document!.revision).toBeGreaterThan(0)
    expect(csv).toMatch(new RegExp(`Our rules: Access \\d+, version ${document!.revision}, good until `))
    // each of the two requirements and the proof names the document with its version
    const words = wordsOf((await exported(releaseId, at.listId, 'docx')).bytes).split('\n')
    expect(words.filter((line) => new RegExp(`^Access \\d+, version ${document!.revision}$`).test(line))).toHaveLength(3)
  })

  test('no file is made of a list that holds what looks like a key', async () => {
    const projectId = await aProject()
    const { at } = await aList(projectId, ['Every sign-in is recorded.', `Use the key ${['AKIA', 'QWERTYUIOPASDFGH'].join('')}.`])
    const releaseId = await freeze(projectId)
    for (const format of ['csv', 'docx'] as const) {
      const res = await exported(releaseId, at.listId, format)
      expect(res.status).toBe(422)
      expect(strFromU8(res.bytes)).toContain('secret_in_export')
      expect(strFromU8(res.bytes)).not.toContain('QWERTY')
    }
  })

  test('only a release of the whole project has it, and only while the controls are on', async () => {
    const projectId = await aProject()
    const { at } = await aList(projectId)
    const spec = await aSpec(projectId)
    expect(await held(await freeze(projectId, { scope: { type: 'specs', specIds: [spec.specId] } }))).toEqual([])
    await setFlag('specs.controls', false)
    const without = await freeze(projectId)
    await setFlag('specs.controls', true)
    expect(await held(without)).toEqual([])
    expect((await exported(without, at.listId, 'csv')).status).toBe(404)
    const none = await freeze(await aProject())
    expect(await held(none)).toEqual([])
    expect((await exported(none, at.listId, 'csv')).status).toBe(404)
    const planned = await w.call(P.admin, 'POST', releases(projectId), { name: 'Planned', kind: 'release' })
    expect((await exported(planned.body.release.id, at.listId, 'csv')).status).toBe(409)
    // what a release holds is read while the switch is off
    const releaseId = await freeze(projectId)
    await setFlag('specs.controls', false)
    expect((await exported(releaseId, at.listId, 'csv')).status).toBe(200)
    await setFlag('specs.controls', true)
  })

  test("a project's version holds the organisation's lists it uses; nobody outside the project reads it", async () => {
    const [projectId, other] = [await aProject(), await aProject()]
    const { at, ids } = await orgList([projectId, other])
    await proved(usedBy(at, other), ids[0]!)
    await proved(usedBy(at, projectId), ids[1]!)
    const releaseId = await freeze(projectId)
    expect(await held(releaseId)).toMatchObject([{ listId: at.listId, name: 'Rules of the bank', isOrganisations: true, counts: { covered_proved: 1, not_covered: 2 } }])
    const docx = await exported(releaseId, at.listId, 'docx')
    expect(wordsOf(docx.bytes)).toContain('https://law.example/27001, as of 2026-01-15')
    for (const who of [P.orgEditor, P.outsider]) expect((await exported(releaseId, at.listId, 'csv', who)).status).toBe(404)
    expect((await exported(releaseId, at.listId, 'csv', null)).status).toBe(401)
  })

  test('a list for named people is held whoever freezes, and shown to its people alone', async () => {
    const projectId = await aProject()
    const { at } = await aList(projectId)
    const before = await freeze(projectId)
    expect((await forPeople(at, [P.editor, P.owner])).status).toBe(200)
    // P.admin freezes and may not open the list
    const releaseId = await freeze(projectId)
    for (const id of [before, releaseId]) {
      expect(await held(id, P.admin)).toEqual([])
      expect((await exported(id, at.listId, 'csv', P.admin)).status).toBe(404)
      expect((await held(id, P.editor)).map((l) => l.listId)).toEqual([at.listId])
      expect((await exported(id, at.listId, 'csv', P.editor)).status).toBe(200)
    }
    // the freeze reads on as the person who asked for it
    expect((await w.t.admin`select frozen_by from spec_releases where id = ${releaseId}`)[0]).toEqual({ frozen_by: P.admin.userId })
    expect((await w.call(P.owner, 'DELETE', at.path)).status).toBe(204)
    // its people are not known any more: what was limited stays closed, what was open before stays open
    expect(await held(releaseId, P.editor)).toEqual([])
    expect((await held(before, P.admin)).map((l) => l.listId)).toEqual([at.listId])
  })
})

describe('the job that looks at the controls', () => {
  let lastActivity = 0
  /** Runs the job. What happened since the last run has the time of the database: the clock of these tests is ahead of it. */
  const follow = async (over: Partial<Parameters<typeof followControls>[0]> = {}) => {
    const moved = (await w.t.admin`update spec_activity set at = ${new Date(w.clock.now)} where id > ${lastActivity} returning id::int as id`) as Array<{ id: number }>
    lastActivity = Math.max(lastActivity, ...moved.map((m) => m.id))
    return followControls({ ...followControlsEnv(w.deps), db: w.t.db, now: () => w.clock.now, ...over }, { batch: 2 })
  }
  const told = async (listId: string) =>
    ((await w.t.admin`select user_id as "to", payload from notifications where type = 'specs.controls.went_back' and payload ->> 'listId' = ${listId} order by created_at, id`) as Array<{ to: string; payload: { count: number; projectId: string } }>).map((n) => ({ to: n.to, count: n.payload.count, projectId: n.payload.projectId }))
  const seen = async (projectId: string) => Object.fromEntries(((await w.t.admin`select demand_id as id, state from control_states where project_id = ${projectId}`) as Array<{ id: string; state: string }>).map((r) => [r.id, r.state]))

  test('tells the owner of a control once when a test of it fails, and shows since when', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { at, ids } = await aList(projectId)
    for (const [i, anchor] of ['1.1', '1.2', '1.3'].entries()) await link(at, ids[i]!, spec, anchor)
    const caseIds = [await aCase(projectId, spec, ['1.1', '1.2']), await aCase(projectId, spec, ['1.3'])]
    await aRun(projectId, Object.fromEntries(caseIds.map((id) => [id, 'pass'])))
    expect((await answer(at, ids[0]!, { revision: 0, ownerUserId: P.second.userId })).status).toBe(200)
    expect((await answer(at, ids[1]!, { revision: 0, ownerUserId: P.second.userId })).status).toBe(200)
    // the first look only remembers
    await follow()
    expect(await told(at.listId)).toEqual([])
    const first = new Date(w.clock.now).toISOString()
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'covered_proved', since: first })
    // nothing happened since: not looked at again
    w.clock.now += 5 * 60_000
    await follow()
    w.clock.now += 5 * 60_000
    const [before] = (await w.t.admin`select checked_at from control_follows where project_id = ${projectId}`) as Array<{ checked_at: Date }>
    await follow()
    expect(((await w.t.admin`select checked_at from control_follows where project_id = ${projectId}`) as Array<{ checked_at: Date }>)[0]).toEqual(before!)

    await aRun(projectId, Object.fromEntries(caseIds.map((id) => [id, 'fail'])))
    // the page knows before the job does
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'covered_no_proof', since: null })
    w.clock.now += 1_000
    await follow()
    // the one without an owner goes to the project's Owners and Admins
    const all = await told(at.listId)
    expect(all).toHaveLength(3)
    expect(all).toContainEqual({ to: P.second.userId, count: 2, projectId })
    expect(all.filter((n) => n.count === 1).map((n) => n.to).sort()).toEqual([P.owner.userId, P.admin.userId].sort())
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'covered_no_proof', since: new Date(w.clock.now).toISOString() })
    await follow()
    expect(await told(at.listId)).toHaveLength(3)
    // good again: nobody is told, and "since" begins anew
    await aRun(projectId, Object.fromEntries(caseIds.map((id) => [id, 'pass'])))
    w.clock.now += 1_000
    await follow()
    expect(await told(at.listId)).toHaveLength(3)
    expect(await control(at, ids[0]!)).toMatchObject({ state: 'covered_proved', since: new Date(w.clock.now).toISOString() })
  })

  test('a proof that ends is noticed on the new day although nothing happened, for each project of a list', async () => {
    const [a, b] = [await aProject(), await aProject()]
    const { at, ids } = await orgList([a, b])
    await proved(usedBy(at, a), ids[0]!, { goodUntil: inDays(1) })
    await proved(usedBy(at, b), ids[0]!, { goodUntil: inDays(400) })
    // the owner in the organisation is told where the project has none
    expect((await answer(at, ids[0]!, { revision: 0, ownerUserId: P.second.userId }, P.owner)).status).toBe(200)
    await follow()
    w.clock.now += DAY
    await follow()
    expect(await told(at.listId)).toEqual([])
    w.clock.now += DAY
    await follow()
    expect(await told(at.listId)).toEqual([{ to: P.second.userId, count: 1, projectId: a }])
    expect((await seen(a))[ids[0]!]).toBe('proof_too_old')
    // the organisation says it is not relevant: no news for an owner
    expect((await answer(at, ids[0]!, { revision: 1, state: 'not_a_demand', reason: 'We hold no cards.' }, P.owner)).status).toBe(200)
    w.clock.now += 1_000
    await follow()
    expect([(await seen(a))[ids[0]!], (await seen(b))[ids[0]!], (await told(at.listId)).length]).toEqual(['not_relevant', 'not_relevant', 1])
    // a control that is dropped from the list has no state any more
    await w.t.admin`update demands set status = 'dropped' where id = ${ids[1]!}`
    w.clock.now += DAY
    await follow()
    expect(Object.keys(await seen(a)).sort()).toEqual([ids[0]!, ids[2]!].sort())
  })

  test('an owner who cannot open the project is asked nothing; a list that fails keeps no other from its turn', async () => {
    const projectId = await aProject()
    const { at, ids } = await aList(projectId)
    const { proofId } = await proved(at, ids[0]!)
    expect((await answer(at, ids[0]!, { revision: 0, ownerUserId: P.orgEditor.userId })).status).toBe(200)
    await follow()
    w.clock.now += 1_000
    expect((await w.call(P.editor, 'DELETE', `${at.path}/demands/${ids[0]}/proofs/${proofId}`)).status).toBe(200)
    // the first try fails while it tells: nothing of it is kept, and the next one does it
    const env = followControlsEnv(w.deps)
    const failed = await follow({ notifier: { notify: () => Promise.reject(new Error('no')) } as unknown as typeof env.notifier })
    expect(failed.failed).toBe(1)
    expect((await seen(projectId))[ids[0]!]).toBe('covered_proved')
    await follow()
    expect((await told(at.listId)).map((n) => n.to).sort()).toEqual([P.owner.userId, P.admin.userId].sort())
    // of a list for named people only these are told: its owner there, and its people when no Owner or Admin is among them
    const { at: kept, ids: controls } = await aList(projectId)
    const proofs = [await proved(kept, controls[0]!), await proved(kept, controls[1]!)]
    expect((await answer(kept, controls[0]!, { revision: 0, ownerUserId: P.second.userId })).status).toBe(200)
    expect((await forPeople(kept, [P.editor, P.commenter])).status).toBe(200)
    await follow()
    w.clock.now += 1_000
    for (const [i, { proofId }] of proofs.entries()) expect((await w.call(P.editor, 'DELETE', `${kept.path}/demands/${controls[i]}/proofs/${proofId}`)).status).toBe(200)
    await follow()
    expect((await told(kept.listId)).sort((a, b) => (a.to < b.to ? -1 : 1))).toEqual([P.editor, P.commenter].map((p) => ({ to: p.userId, count: 2, projectId })).sort((a, b) => (a.to < b.to ? -1 : 1)))
    // an archived project is not looked at
    await w.t.admin`update spec_projects set archived_at = now() where id = ${projectId}`
    await w.t.admin`delete from control_follows where project_id = ${projectId}`
    await follow()
    expect((await w.t.admin`select 1 from control_follows where project_id = ${projectId}`) as unknown[]).toHaveLength(0)
  })
})

// ── how fast ────────────────────────────────────────────────────────────────

test('1,000 controls with 5,000 links are worked out in under 2 seconds', async () => {
  const projectId = await aProject()
  const criteria = Array.from({ length: 100 }, (_, i) => `THE SYSTEM SHALL do ${i + 1}.`)
  const made = await Promise.all(Array.from({ length: 10 }, () => aSpec(projectId, criteria)))
  const { at, ids } = await aList(projectId, Array.from({ length: 1_000 }, (_, i) => `Control number ${i + 1} asks for something.`))
  await w.t.admin`
    insert into demand_requirements (id, org_id, project_id, demand_id, document_id, anchor, anchor_text, status, source, created_by)
    select gen_random_uuid(), ${A}, ${projectId}, d.id::uuid, s.document::uuid, '1.' || ((d.n * 7 + l * 13) % 100 + 1), 'Words', 'accepted', 'person', ${P.editor.userId}
    from jsonb_array_elements_text((${{ v: ids }}::jsonb) -> 'v') with ordinality as d(id, n) cross join generate_series(0, 4) l
    join (select t.v as document, (t.n - 1) as n from jsonb_array_elements_text((${{ v: made.map((m) => m.id) }}::jsonb) -> 'v') with ordinality as t(v, n)) s on s.n = (d.n + l) % 10`
  // two cases for each criterion, in three runs
  await w.t.admin`
    insert into test_cases (id, org_id, project_id, number, title, steps, status, created_by) select gen_random_uuid(), ${A}, ${projectId}, n, 'Case ' || n, '[{"action":"a","expected":"b"}]', 'active', ${P.editor.userId} from generate_series(1, 2000) n`
  await w.t.admin`
    insert into test_case_criteria (org_id, case_id, spec_id, criterion_id)
    select ${A}, c.id, s.id::uuid, '1.' || (((c.number - 1) / 10) % 100 + 1) from test_cases c join (select t.v as id, (t.n - 1) as n from jsonb_array_elements_text((${{ v: made.map((m) => m.specId) }}::jsonb) -> 'v') with ordinality as t(v, n)) s on s.n = (c.number - 1) % 10 where c.project_id = ${projectId}`
  await w.t.admin`with r as (insert into test_runs (id, org_id, project_id, name, status, started_at) select gen_random_uuid(), ${A}, ${projectId}, 'Run ' || n, 'in_progress', now() from generate_series(1, 3) n returning id)
    insert into test_executions (id, org_id, project_id, run_id, case_id, case_number, case_version, case_title, case_steps, result, finished_at)
    select gen_random_uuid(), ${A}, ${projectId}, r.id, c.id, c.number, 1, c.title, c.steps, 'pass', now() from r cross join test_cases c where c.project_id = ${projectId}`
  const [n] = (await w.t.admin`select count(*)::int as links from demand_requirements where project_id = ${projectId}`) as Array<{ links: number }>
  expect(n!.links).toBe(5_000)
  // as the database does by itself within a minute of so many new rows
  await w.t.admin`analyze demand_requirements, demands, test_cases, test_case_criteria, test_executions, test_runs, specs, spec_documents`
  const started = performance.now()
  const controls = (await inA((tx) => loadControls(tx, { listId: at.listId, projectIds: [projectId] }, today()))).get(projectId)!
  const took = performance.now() - started
  expect(controls.size).toBe(1_000)
  expect([...controls.values()].every((x) => x.state === 'covered_proved' && x.facts.requirements.length === 5)).toBe(true)
  const asked = performance.now()
  expect((await page(at)).counts.covered_proved).toBe(1_000)
  const answered = performance.now() - asked
  console.log(`[controls] 1,000 controls with 5,000 links and 6,000 results: ${Math.round(took)} ms, a page of 100 with the counts: ${Math.round(answered)} ms`)
  expect(took).toBeLessThan(2_000)
  expect(answered).toBeLessThan(2_000)
})
