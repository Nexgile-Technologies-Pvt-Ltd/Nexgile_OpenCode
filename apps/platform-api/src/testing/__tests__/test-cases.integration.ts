/**
 * TST-1 on PostgreSQL through platform-api's routes: test cases with their numbering (concurrent creates too), field
 * limits (422 naming the field), `version_conflict`, rights per role and per token scope, organisation isolation and
 * row-level security, bulk changes (all or nothing), soft delete, labels and links, history, activity and audit rows,
 * comments with mentions, default assignees and their notifications, the list's filters and grouping, the criteria
 * counts of the requirements page, Specs search by key, and the kill switch `specs.tests`. Run by
 * `bun run test:platform testing` with TEST_DATABASE_URL.
 *
 * The world's clock does not move by itself; each describe moves it a minute on so the per-minute rate limits of the
 * people of this file start again.
 */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { SpecsActivityEntry } from '../../specs/activity.ts'
import { forgetMentions } from '../../specs/comments-privacy.ts'
import { answeredOrWaiting } from '../../../test/helpers/at-once.ts'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import { indexForActivity } from '../../specs/search/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { createWorkItem, deleteWorkItem } from '../../specs/work-items/service.ts'
import { createTestCase } from '../service.ts'

setDefaultTimeout(60_000)

const DAY_MS = 86_400_000

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
/** owner, admin: of the organisation; editor, editor2, commenter, viewer: roles on the project; stranger: an organisation editor with no role on the (private) project; outsider: B's owner. */
const P = {} as Record<'owner' | 'admin' | 'editor' | 'editor2' | 'commenter' | 'viewer' | 'stranger' | 'outsider', Person>
let keys = 0

const REQUIREMENTS = `# Requirements: Cart

## Requirement 1: Add to the cart

**User Story:** As a shopper, I want to add items, so that I can buy them.

### Acceptance Criteria

1. WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart
2. THE SYSTEM SHALL keep the cart for 30 days

## Requirement 2: Pay

**User Story:** As a shopper, I want to pay, so that I get my items.

### Acceptance Criteria

1. THE SYSTEM SHALL take cards
2. THE SYSTEM SHALL take vouchers
3. WHEN the payment fails THE SYSTEM SHALL keep the cart
`

// ---- helpers ----

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
const step = (n: number) => ({ action: `Do step ${n}`, expected: `Step ${n} works` })
const steps2 = [step(1), step(2)]

interface Project {
  id: string
  key: string
  specId: string
  specSlug: string
}

/** A private project of A with the people of this file in their roles, and a spec `cart-<n>` whose requirements have criteria 1.1, 1.2 and 2.1 to 2.3. */
async function project(): Promise<Project> {
  const key = `TS${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  const made = await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Tests ${key}`, key, description: 'TST-1', visibility: 'private' })
      for (const k of ['editor', 'editor2'] as const) await putMember(tx, sctx, actor, p.id, P[k].userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.commenter.userId, 'commenter')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      const { spec, documents } = await createSpec(tx, sctx, actor, p.id, { name: `cart ${key.toLowerCase()}`, type: 'feature', description: 'The cart' })
      return { id: p.id, specId: spec.id, specSlug: spec.slug, requirements: documents.find((d) => d.kind === 'requirements')!.id }
    },
    { userId: P.owner.userId },
  )
  const sha = createHash('sha256').update(REQUIREMENTS).digest('hex')
  await w.t.admin`update spec_documents set markdown = ${REQUIREMENTS}, markdown_sha256 = ${sha}, size_bytes = ${Buffer.byteLength(REQUIREMENTS)}, revision = revision + 1 where id = ${made.requirements}`
  return { id: made.id, key, specId: made.specId, specSlug: made.specSlug }
}

const casesPath = (p: Pick<Project, 'id'>, orgId = A) => `${org(orgId)}/spec-projects/${p.id}/test-cases`
const casePath = (id: string, orgId = A) => `${org(orgId)}/test-cases/${id}`

async function create(who: Person, p: Project, body: Record<string, unknown>, headers?: Record<string, string>): Promise<Answer> {
  return call(who, 'POST', casesPath(p), body, headers)
}

/** A case made by the editor through the route; the answer's `testCase`. */
async function made(p: Project, body: Record<string, unknown> = {}): Promise<{ id: string; key: string; number: number; version: number; status: string }> {
  const res = await create(P.editor, p, { title: 'A case', steps: steps2, ...body })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return res.body.testCase
}

const get = (who: Person | null, id: string, headers?: Record<string, string>) => call(who, 'GET', casePath(id), undefined, headers)
const patch = (who: Person | null, id: string, body: Record<string, unknown>, headers?: Record<string, string>) => call(who, 'PATCH', casePath(id), body, headers)
const list = (who: Person | null, p: Project, query: Record<string, string> = {}, headers?: Record<string, string>) => call(who, 'GET', `${casesPath(p)}?${new URLSearchParams(query)}`, undefined, headers)
const keysOf = (res: Answer) => (res.body.items as Array<{ key: string }>).map((i) => i.key)
const errorOf = (res: Answer) => [res.status, res.body.error?.code]

/** A PLT-14 token of `who` in `orgId` with `scopes`. */
async function mint(who: Person, scopes: string[], orgId = A): Promise<string> {
  const at = new Date(w.clock.now)
  const { token } = await w.t.db.withOrg(orgId, (tx) =>
    insertToken(tx, { kind: 'personal', userId: who.userId, name: `tests ${Math.random()}`, scopes, serviceRole: null, createdBy: who.userId, createdAt: at, expiresAt: new Date(at.getTime() + 30 * DAY_MS) }),
  )
  return token
}

async function setFlag(key: string, on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    key,
    (before) => {
      const { denyOrgs, enabled: _enabled, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return { ...rest, enabled: true, ...(deny.length > 0 ? { denyOrgs: deny } : {}) }
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `TST-1 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

const nextMinute = () => {
  w.clock.now += 61_000
}

const events = async (caseId: string) =>
  (await w.t.admin`select field, old, new, source, actor_user_id as "actor" from test_case_events where case_id = ${caseId} order by at, id`) as Array<{ field: string; old: unknown; new: unknown; source: string; actor: string | null }>

const notices = async (userId: string, type: string) =>
  (await w.t.admin`select payload, dedupe_key as "dedupeKey" from notifications where org_id = ${A} and user_id = ${userId} and type = ${type} order by created_at, id`) as Array<{ payload: Record<string, unknown>; dedupeKey: string }>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'tst')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const k of ['editor2', 'commenter', 'stranger'] as const) {
    P[k] = await w.signIn(uniqueEmail(`tst-${k}`))
    await addMember(w, A, P[k], 'editor')
  }
  await w.t.admin`update users set display_name = 'Eddie Editor' where id = ${P.editor.userId}`
  await w.t.admin`update users set display_name = 'Cora Commenter' where id = ${P.commenter.userId}`
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})

afterAll(async () => {
  await w?.close()
})

// ---- creating and numbering ----

describe('creating test cases', () => {
  test('an editor creates a case with a title and two steps: TC-1, Draft, in the list; the next is TC-2', async () => {
    const p = await project()
    const first = await create(P.editor, p, { title: '  Checkout with two items  ', steps: steps2 })
    expect(first.status).toBe(201)
    expect(first.body.testCase).toMatchObject({ key: 'TC-1', number: 1, title: 'Checkout with two items', status: 'draft', version: 1, stepCount: 2, source: 'person', defaultAssignee: null, labels: [], workItems: [], criteria: [] })
    expect(first.body.testCase.createdBy).toEqual({ id: P.editor.userId, name: 'Eddie Editor' })
    expect(first.body.allowed).toEqual(['tests.read', 'tests.comment', 'tests.write'])
    const second = await create(P.editor, p, { title: 'Pay by card', steps: [step(1)], status: 'active' })
    expect([second.status, second.body.testCase.key, second.body.testCase.status]).toEqual([201, 'TC-2', 'active'])
    const page = await list(P.viewer, p)
    expect(page.status).toBe(200)
    expect(keysOf(page)).toEqual(['TC-1', 'TC-2'])
    expect(page.body.total).toBe(2)
    expect(page.body.allowed).toEqual(['tests.read'])
  })

  test('concurrent creates get different numbers; a deleted number is not reused', async () => {
    const p = await project()
    const answers = await Promise.all(Array.from({ length: 6 }, (_, i) => create(i % 2 ? P.editor : P.editor2, p, { title: `Parallel ${i}`, steps: [step(i)] })))
    expect(answers.map((a) => a.status)).toEqual(Array(6).fill(201))
    expect(answers.map((a) => a.body.testCase.number).sort((a: number, b: number) => a - b)).toEqual([1, 2, 3, 4, 5, 6])
    const last = answers.find((a) => a.body.testCase.number === 6)!.body.testCase
    expect((await call(P.admin, 'DELETE', casePath(last.id))).status).toBe(200)
    expect((await made(p)).key).toBe('TC-7')
  })

  test('with an Idempotency-Key, a retried create makes one case', async () => {
    const p = await project()
    const headers = { 'idempotency-key': `tst-${Date.now()}-${Math.random()}` }
    const a = await create(P.editor, p, { title: 'Once', steps: [step(1)] }, headers)
    const b = await create(P.editor, p, { title: 'Once', steps: [step(1)] }, headers)
    expect([a.status, b.status]).toEqual([201, 201])
    expect(b.body.testCase.id).toBe(a.body.testCase.id)
    expect((await list(P.editor, p)).body.total).toBe(1)
  })

  test('other scripts, emoji and Markdown are kept as written; the title is trimmed', async () => {
    const p = await project()
    const title = '🧪 Paiement réussi — 決済が成功する'.padEnd(300, '界')
    const res = await create(P.editor, p, { title, description: '# Why\n\n- **bold** `code`\n\t- nested', preconditions: 'Ünïcödé ✓', steps: [{ action: 'Klicken ➜ Zahlen', expected: '✅ 支払い完了' }] })
    expect(res.status).toBe(201)
    const got = await get(P.viewer, res.body.testCase.id)
    expect(got.body.testCase).toMatchObject({ title, description: '# Why\n\n- **bold** `code`\n\t- nested', preconditions: 'Ünïcödé ✓', steps: [{ action: 'Klicken ➜ Zahlen', expected: '✅ 支払い完了' }] })
  })
})

describe('field limits (422 invalid_test_case naming the field)', () => {
  beforeAll(nextMinute)
  const refused = async (p: Project, body: Record<string, unknown>) => {
    const res = await create(P.editor, p, body)
    expect(errorOf(res)).toEqual([422, 'invalid_test_case'])
    return res.body.error.details as { field: string; rule: string; max?: number }
  }

  test('no title, a blank title, no step, no steps at all', async () => {
    const p = await project()
    expect(await refused(p, { steps: steps2 })).toMatchObject({ field: 'body.title', rule: 'required' })
    expect(await refused(p, { title: '   ', steps: steps2 })).toMatchObject({ field: 'body.title', rule: 'required' })
    expect(await refused(p, { title: 'T', steps: [] })).toMatchObject({ field: 'body.steps', rule: 'min_items' })
    expect(await refused(p, { title: 'T' })).toMatchObject({ field: 'body.steps', rule: 'min_items' })
    expect(await refused(p, { title: 'T', steps: [{ action: 'Do', expected: ' ' }] })).toMatchObject({ field: 'body.steps.0.expected', rule: 'required' })
  })

  test('over-long fields: a step of 4,001 characters, a title of 301, 51 steps, 20,001 of description; a title on two lines', async () => {
    const p = await project()
    expect(await refused(p, { title: 'T', steps: [step(1), { action: 'a'.repeat(4001), expected: 'b' }] })).toMatchObject({ field: 'body.steps.1.action', rule: 'max_chars', max: 4000 })
    expect(await refused(p, { title: 'T', steps: [{ action: 'a', expected: 'b'.repeat(4001) }] })).toMatchObject({ field: 'body.steps.0.expected', rule: 'max_chars', max: 4000 })
    expect(await refused(p, { title: 'x'.repeat(301), steps: steps2 })).toMatchObject({ field: 'body.title', rule: 'max_chars', max: 300 })
    expect(await refused(p, { title: 'T', steps: Array.from({ length: 51 }, (_, i) => step(i)) })).toMatchObject({ field: 'body.steps', rule: 'max_items', max: 50 })
    expect(await refused(p, { title: 'T', steps: steps2, description: 'd'.repeat(20_001) })).toMatchObject({ field: 'body.description', rule: 'max_chars', max: 20_000 })
    expect(await refused(p, { title: 'two\nlines', steps: steps2 })).toMatchObject({ field: 'body.title', rule: 'single_line' })
    // SEC-013: it would show as "Invoice exe.png"
    expect(await refused(p, { title: 'Invoice \u202Egnp.exe', steps: steps2 })).toMatchObject({ field: 'body.title', rule: 'control_characters' })
    // at the limits it is fine
    const ok = await create(P.editor, p, { title: 'x'.repeat(300), steps: Array.from({ length: 50 }, () => ({ action: 'a'.repeat(4000), expected: 'b'.repeat(4000) })), description: 'd'.repeat(20_000) })
    expect(ok.status).toBe(201)
    // far over the limit the binder refuses the body itself
    expect(errorOf(await create(P.editor, p, { title: 'x'.repeat(5000), steps: steps2 }))).toEqual([400, 'validation_failed'])
    // nothing refused was stored
    expect((await list(P.editor, p)).body.total).toBe(1)
  })

  test('a PATCH is checked the same way', async () => {
    const p = await project()
    const tc = await made(p)
    const res = await patch(P.editor, tc.id, { version: 1, steps: [] })
    expect(errorOf(res)).toEqual([422, 'invalid_test_case'])
    expect(res.body.error.details).toMatchObject({ field: 'body.steps', rule: 'min_items' })
    expect(errorOf(await patch(P.editor, tc.id, { version: 1 }))).toEqual([400, 'validation_failed'])
    expect((await get(P.editor, tc.id)).body.testCase.version).toBe(1)
  })

  test('a project holds at most 5,000 live cases (limit_reached)', async () => {
    const p = await project()
    const env = { audit: w.deps.auditSink, now: () => w.clock.now, limits: { casesPerProject: 2 } }
    const actor = { userId: P.editor.userId, source: 'person' as const }
    await w.t.db.withOrg(A, (tx) => createTestCase(tx, env, actor, p.id, { title: 'one', steps: [step(1)] }), { userId: P.editor.userId })
    await w.t.db.withOrg(A, (tx) => createTestCase(tx, env, actor, p.id, { title: 'two', steps: [step(1)] }), { userId: P.editor.userId })
    const third = w.t.db.withOrg(A, (tx) => createTestCase(tx, env, actor, p.id, { title: 'three', steps: [step(1)] }), { userId: P.editor.userId })
    await expect(third).rejects.toMatchObject({ code: 'limit_reached', details: { limit: 'cases_per_project', max: 2 } })
  })
})

describe('changing a case', () => {
  beforeAll(nextMinute)

  test('two people edit the same case: the second save answers 409 version_conflict with the case as it is now', async () => {
    const p = await project()
    const tc = await made(p, { title: 'Original' })
    const first = await patch(P.editor, tc.id, { version: 1, title: 'Renamed by Eddie' })
    expect([first.status, first.body.testCase.version, first.body.testCase.title]).toEqual([200, 2, 'Renamed by Eddie'])
    const second = await patch(P.editor2, tc.id, { version: 1, title: 'Renamed by the other editor' })
    expect(errorOf(second)).toEqual([409, 'version_conflict'])
    expect(second.body.error.details.current).toMatchObject({ id: tc.id, title: 'Renamed by Eddie', version: 2 })
    expect((await get(P.viewer, tc.id)).body.testCase.title).toBe('Renamed by Eddie')
  })

  test('a save that changes nothing writes no history and keeps the version', async () => {
    const p = await project()
    const tc = await made(p, { title: 'Same' })
    const res = await patch(P.editor, tc.id, { version: 1, title: 'Same', steps: steps2 })
    expect([res.status, res.body.testCase.version]).toEqual([200, 1])
    expect((await events(tc.id)).map((e) => e.field)).toEqual(['created'])
  })

  test('history: one row per field; Markdown and steps without their text; activity and audit rows with ids only', async () => {
    const p = await project()
    const tc = await made(p, { title: 'History' })
    const res = await patch(P.editor, tc.id, { version: 1, status: 'active', description: 'secret words in the description', steps: [step(1), step(2), step(3)] })
    expect(res.status).toBe(200)
    const rows = await events(tc.id)
    expect(rows.map((r) => [r.field, r.old, r.new])).toEqual([
      ['created', null, { status: 'draft', fields: ['title', 'steps', 'status'] }],
      ['description', { chars: 0 }, { chars: 'secret words in the description'.length }],
      ['steps', { count: 2 }, { count: 3 }],
      ['status', 'draft', 'active'],
    ])
    expect(rows.every((r) => r.source === 'person' && r.actor === P.editor.userId)).toBe(true)
    const history = await call(P.viewer, 'GET', `${casePath(tc.id)}/history`)
    expect(history.status).toBe(200)
    expect(history.body.items.map((e: { field: string }) => e.field)).toEqual(['created', 'description', 'steps', 'status'])
    expect(history.body.items[1]).toMatchObject({ actorUserId: P.editor.userId, actorName: 'Eddie Editor', source: 'person' })
    const updated = (await auditRows(w.t.admin, A, 'specs.test_case.updated')).filter((r) => r.details.caseId === tc.id)
    expect(updated.map((r) => [r.actor_type, r.actor_id, r.target_type, r.target_id, r.details])).toEqual([
      ['user', P.editor.userId, 'test_case', tc.id, { projectId: p.id, caseId: tc.id, case: tc.key, fields: ['description', 'steps', 'status'], statusFrom: 'draft', statusTo: 'active' }],
    ])
    const activity = (await w.t.admin`select verb, object_type, object_id, source from spec_activity where org_id = ${A} and object_id = ${tc.id} order by id`) as Array<Record<string, string>>
    expect(activity.map((a) => [a.verb, a.object_type, a.source])).toEqual([
      ['specs.test_case.created', 'test_case', 'person'],
      ['specs.test_case.updated', 'test_case', 'person'],
    ])
    // no text of the case in any audit row
    const all = (await w.t.admin`select details::text as d from audit_events where org_id = ${A} and target_id = ${tc.id}`) as Array<{ d: string }>
    expect(all.some((r) => r.d.includes('secret words') || r.d.includes('Do step'))).toBe(false)
  })

  test('a case takes 100 criteria with the longest ids, and the history names all of them', async () => {
    const p = await project()
    const refs = (part: string) => Array.from({ length: 100 }, (_, i) => `${p.specSlug}:${part}.${String(i).padStart(3, '0')}${'x'.repeat(26)}`)
    const tc = (await create(P.editor, p, { title: 'Everything at once', steps: steps2, criteria: refs('1') })).body.testCase
    expect(tc.criteria).toHaveLength(100)
    const changed = await patch(P.editor, tc.id, { version: 1, criteria: refs('2') })
    expect(changed.status).toBe(200)
    const history = await call(P.viewer, 'GET', `${casePath(tc.id)}/history`)
    const row = history.body.items.find((e: { field: string }) => e.field === 'criteria')
    expect([row.old, row.new].map((names: string[]) => [...names].sort())).toEqual([refs('1'), refs('2')])
  })

  test('labels by name (a new one joins the project, case-insensitive reuse), work items and criteria of the project only', async () => {
    const p = await project()
    const other = await project()
    const items = await w.t.db.withOrg(
      A,
      async (tx) => ({
        mine: await createWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, { userId: P.owner.userId, source: 'person' }, p.id, { title: 'Cart page' }),
        theirs: await createWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, { userId: P.owner.userId, source: 'person' }, other.id, { title: 'Elsewhere' }),
      }),
      { userId: P.owner.userId },
    )
    const mineKey = `${p.key}-${items.mine.number}`
    const res = await create(P.editor, p, { title: 'Linked', steps: steps2, labels: ['Smoke', 'checkout'], workItems: [mineKey], criteria: [`${p.specSlug}:2.3`, `${p.specSlug}:7.7`] })
    expect(res.status).toBe(201)
    const tc = res.body.testCase
    expect(tc.labels.map((l: { name: string }) => l.name).sort()).toEqual(['Smoke', 'checkout'])
    expect(tc.workItems).toEqual([{ id: items.mine.id, key: mineKey, title: 'Cart page', status: expect.any(String) }])
    expect(tc.criteria).toEqual([
      { ref: `${p.specSlug}:2.3`, specId: p.specId, specSlug: p.specSlug, criterionId: '2.3', text: 'WHEN the payment fails THE SYSTEM SHALL keep the cart', changed: false },
      { ref: `${p.specSlug}:7.7`, specId: p.specId, specSlug: p.specSlug, criterionId: '7.7', text: null, changed: false },
    ])
    // "smoke" is the project's "Smoke"
    const again = await create(P.editor, p, { title: 'Same label', steps: steps2, labels: ['SMOKE'] })
    expect(again.body.testCase.labels.map((l: { id: string }) => l.id)).toEqual([tc.labels.find((l: { name: string }) => l.name === 'Smoke').id])
    // by lower(name), as the routes list them: a plain `order by name` follows the database's collation, which puts
    // `Smoke` first under "C" (a local cluster) and last under en_US (CI's) (#818)
    const labelRows = (await w.t.admin`select name from work_item_labels where project_id = ${p.id} order by lower(name)`) as Array<{ name: string }>
    expect(labelRows.map((r) => r.name)).toEqual(['checkout', 'Smoke'])
    // another project's work item or spec, an unknown spec, a work item of another organisation's key form
    const theirs = `${other.key}-${items.theirs.number}`
    expect((await create(P.editor, p, { title: 'x', steps: steps2, workItems: [theirs] })).body.error.details).toMatchObject({ field: 'body.workItems.0', rule: 'not_in_project' })
    expect((await create(P.editor, p, { title: 'x', steps: steps2, criteria: [`${other.specSlug}:1.1`] })).body.error.details).toMatchObject({ field: 'body.criteria.0', rule: 'not_in_project' })
    expect((await create(P.editor, p, { title: 'x', steps: steps2, criteria: ['no-such-spec:1.1'] })).body.error.details).toMatchObject({ field: 'body.criteria.0', rule: 'not_in_project' })
    expect((await create(P.editor, p, { title: 'x', steps: steps2, workItems: [`${p.key}-9999`] })).body.error.details).toMatchObject({ field: 'body.workItems.0', rule: 'not_in_project' })
    // the list's lists are replaced by a PATCH
    const replaced = await patch(P.editor, tc.id, { version: 1, labels: ['checkout'], workItems: [], criteria: [`${p.specSlug}:1.1`] })
    expect(replaced.body.testCase.labels.map((l: { name: string }) => l.name)).toEqual(['checkout'])
    expect(replaced.body.testCase.workItems).toEqual([])
    expect(replaced.body.testCase.criteria.map((x: { ref: string }) => x.ref)).toEqual([`${p.specSlug}:1.1`])
    expect((await events(tc.id)).slice(1).map((e) => [e.field, e.old, e.new])).toEqual([
      // the old list as the case showed it (by name, case-insensitive), the new one as sent
      ['labels', ['checkout', 'Smoke'], ['checkout']],
      ['workItems', [mineKey], []],
      ['criteria', [`${p.specSlug}:2.3`, `${p.specSlug}:7.7`], [`${p.specSlug}:1.1`]],
    ])
  })

  test('a case names a work item that somebody deletes at that moment: it is not in the project, and the case stays as it was', async () => {
    const p = await project()
    const ctx = { audit: w.deps.auditSink, now: () => w.clock.now }
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const item = await w.t.db.withOrg(A, (tx) => createWorkItem(tx, ctx, owner, p.id, { title: 'Cart page' }), { userId: P.owner.userId })
    const tc = await made(p)
    let named: Promise<Answer> | undefined
    await w.t.db.withOrg(
      A,
      async (tx) => {
        await deleteWorkItem(tx, ctx, owner, item.id)
        named = patch(P.editor, tc.id, { version: 1, title: 'Another', workItems: [item.id] })
        expect(await answeredOrWaiting(w, named)).toBe('waiting')
      },
      { userId: P.owner.userId },
    )
    const answer = await named!
    expect(errorOf(answer)).toEqual([422, 'invalid_test_case'])
    expect(answer.body.error.details).toMatchObject({ field: 'body.workItems.0', rule: 'not_in_project' })
    expect((await get(P.editor, tc.id)).body.testCase).toMatchObject({ version: 1, workItems: [] })
  })

  test('a default assignee must be able to write; a new one is told, once per window; the one who sets themselves is not', async () => {
    const p = await project()
    expect((await create(P.editor, p, { title: 'x', steps: steps2, defaultAssigneeId: P.viewer.userId })).body.error.details).toMatchObject({ field: 'body.defaultAssigneeId', rule: 'not_a_writer' })
    expect((await create(P.editor, p, { title: 'x', steps: steps2, defaultAssigneeId: P.stranger.userId })).body.error.details).toMatchObject({ rule: 'not_a_writer' })
    const before = (await notices(P.editor2.userId, 'specs.test_case.assigned')).length
    const tc = await made(p, { defaultAssigneeId: P.editor2.userId })
    const after = await notices(P.editor2.userId, 'specs.test_case.assigned')
    expect(after.length).toBe(before + 1)
    expect(after.at(-1)!.payload).toEqual({ projectId: p.id, projectKey: p.key, caseId: tc.id, caseKey: tc.key, actorName: 'Eddie Editor' })
    // assigning yourself tells nobody
    const self = await made(p, { defaultAssigneeId: P.editor.userId })
    expect(self.status).toBe('draft')
    expect((await notices(P.editor.userId, 'specs.test_case.assigned')).filter((n) => n.payload.caseId === self.id)).toEqual([])
    // the list's filter by assignee
    expect(keysOf(await list(P.editor, p, { assignee: P.editor2.userId }))).toEqual([tc.key])
    expect(keysOf(await list(P.editor, p, { assignee: 'me' }))).toEqual([self.key])
    expect(keysOf(await list(P.editor, p, { assignee: 'none' }))).toEqual([])
    // unassigning
    const cleared = await patch(P.editor, tc.id, { version: 1, defaultAssigneeId: null })
    expect(cleared.body.testCase.defaultAssignee).toBeNull()
  })

  test('a member removed from the project, or made a viewer, stops being the default assignee (history source system)', async () => {
    const p = await project()
    const tc = await made(p, { defaultAssigneeId: P.editor2.userId })
    const demoted = await call(P.owner, 'PUT', `${org()}/spec-projects/${p.id}/members/${P.editor2.userId}`, { role: 'viewer' })
    expect(demoted.status).toBe(200)
    const after = await get(P.editor, tc.id)
    expect(after.body.testCase.defaultAssignee).toBeNull()
    expect(after.body.testCase.version).toBe(2)
    expect((await events(tc.id)).at(-1)).toMatchObject({ field: 'defaultAssignee', old: P.editor2.userId, new: null, source: 'system', actor: null })
    // removal
    await call(P.owner, 'PUT', `${org()}/spec-projects/${p.id}/members/${P.editor2.userId}`, { role: 'editor' })
    const again = await made(p, { defaultAssigneeId: P.editor2.userId })
    expect((await call(P.owner, 'DELETE', `${org()}/spec-projects/${p.id}/members/${P.editor2.userId}`)).status).toBe(204)
    expect((await get(P.editor, again.id)).body.testCase.defaultAssignee).toBeNull()
  })
})

describe('who may do what', () => {
  beforeAll(nextMinute)

  test('a commenter reads and comments but cannot edit; a viewer reads only; no role is 404; only an admin or owner deletes', async () => {
    const p = await project()
    const tc = await made(p)
    // commenter
    expect((await get(P.commenter, tc.id)).body.allowed).toEqual(['tests.read', 'tests.comment'])
    expect((await call(P.commenter, 'POST', `${casePath(tc.id)}/comments`, { body: 'Looks right' })).status).toBe(201)
    expect(errorOf(await patch(P.commenter, tc.id, { version: 1, title: 'No' }))).toEqual([403, 'forbidden'])
    expect(errorOf(await create(P.commenter, p, { title: 'No', steps: steps2 }))).toEqual([403, 'forbidden'])
    // viewer
    expect((await get(P.viewer, tc.id)).status).toBe(200)
    expect((await call(P.viewer, 'GET', `${casePath(tc.id)}/comments`)).body.items.map((x: { body: string }) => x.body)).toEqual(['Looks right'])
    expect(errorOf(await call(P.viewer, 'POST', `${casePath(tc.id)}/comments`, { body: 'Me too' }))).toEqual([403, 'forbidden'])
    expect(errorOf(await patch(P.viewer, tc.id, { version: 1, title: 'No' }))).toEqual([403, 'forbidden'])
    expect(errorOf(await call(P.viewer, 'POST', `${casesPath(p)}/bulk`, { ids: [tc.id], status: 'active' }))).toEqual([403, 'forbidden'])
    // no role on the private project: 404 everywhere, the same as an id that does not exist
    for (const res of [await get(P.stranger, tc.id), await list(P.stranger, p), await patch(P.stranger, tc.id, { version: 1, title: 'No' }), await call(P.stranger, 'GET', `${casePath(tc.id)}/history`)]) {
      expect(errorOf(res)).toEqual([404, 'not_found'])
    }
    expect(errorOf(await get(P.editor, Bun.randomUUIDv7()))).toEqual([404, 'not_found'])
    expect(errorOf(await get(P.editor, 'not-a-uuid'))).toEqual([400, 'validation_failed'])
    // signed out
    expect((await get(null, tc.id)).status).toBe(401)
    // delete: not an editor; an admin (of the organisation) may, then the case is gone
    expect(errorOf(await call(P.editor, 'DELETE', casePath(tc.id)))).toEqual([403, 'forbidden'])
    expect((await call(P.admin, 'DELETE', casePath(tc.id))).body).toEqual({ deleted: true })
    expect(errorOf(await get(P.editor, tc.id))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.admin, 'DELETE', casePath(tc.id)))).toEqual([404, 'not_found'])
    expect(keysOf(await list(P.editor, p))).toEqual([])
    // the owner may delete too; the history of a deleted case stays in the database
    const tc2 = await made(p)
    expect((await call(P.owner, 'DELETE', casePath(tc2.id))).status).toBe(200)
    expect((await events(tc2.id)).map((e) => e.field)).toEqual(['created', 'deleted'])
    expect((await auditRows(w.t.admin, A, 'specs.test_case.deleted')).filter((r) => r.target_id === tc2.id).map((r) => r.actor_id)).toEqual([P.owner.userId])
  })

  test('another organisation: a globex token and its owner get 404 for A\'s case; row-level security hides the rows', async () => {
    const p = await project()
    const tc = await made(p, { title: 'Only for A' })
    const token = await mint(P.outsider, ['specs:read', 'specs:write'], B)
    expect(errorOf(await get(null, tc.id, bearer(token)))).toEqual([404, 'not_found'])
    expect(errorOf(await call(null, 'GET', casePath(tc.id, B), undefined, bearer(token)))).toEqual([404, 'not_found'])
    expect(errorOf(await list(null, p, {}, bearer(token)))).toEqual([404, 'not_found'])
    expect(errorOf(await get(P.outsider, tc.id))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.outsider, 'GET', casePath(tc.id, B)))).toEqual([404, 'not_found'])
    const seen = await w.t.db.withOrg(B, async (tx) => {
      const cases = await tx.sql`select id from test_cases where id = ${tc.id}`
      const evs = await tx.sql`select id from test_case_events where case_id = ${tc.id}`
      return cases.length + evs.length
    })
    expect(seen).toBe(0)
  })

  test('API tokens: specs:read reads, specs:write writes and comments, nothing deletes; a token without a specs scope is refused', async () => {
    const p = await project()
    const tc = await made(p)
    const read = await mint(P.editor, ['specs:read'])
    const write = await mint(P.editor, ['specs:write'])
    const both = await mint(P.admin, ['specs:read', 'specs:write'])
    const other = await mint(P.editor, ['org:read'])
    const got = await get(null, tc.id, bearer(read))
    expect([got.status, got.body.allowed]).toEqual([200, ['tests.read']])
    expect(errorOf(await patch(null, tc.id, { version: 1, title: 'By token' }, bearer(read)))).toEqual([403, 'forbidden'])
    const changed = await patch(null, tc.id, { version: 1, title: 'By token' }, bearer(write))
    expect([changed.status, changed.body.testCase.title]).toEqual([200, 'By token'])
    expect((await events(tc.id)).at(-1)).toMatchObject({ field: 'title', source: 'api', actor: P.editor.userId })
    const viaApi = await call(null, 'POST', casesPath(p), { title: 'From CI', steps: steps2 }, bearer(write))
    expect([viaApi.status, viaApi.body.testCase.source]).toEqual([201, 'api'])
    expect((await call(null, 'POST', `${casePath(tc.id)}/comments`, { body: 'From CI' }, bearer(write))).status).toBe(201)
    // delete is a person's, in the web app
    expect((await call(null, 'DELETE', casePath(tc.id), undefined, bearer(both))).status).toBe(401)
    expect(errorOf(await call(null, 'POST', `${casesPath(p)}/bulk`, { ids: [tc.id], delete: true }, bearer(both)))).toEqual([403, 'forbidden'])
    expect(errorOf(await get(null, tc.id, bearer(other)))).toEqual([403, 'forbidden'])
    expect((await get(P.editor, tc.id)).status).toBe(200)
  })

  test("a service token has its own role and none on a project, whoever made it: the creator's rights are not the token's (dev177, #1121)", async () => {
    const service = async (role: 'admin' | 'editor' | 'viewer', createdBy = P.owner) => {
      const at = new Date(w.clock.now)
      const { token } = await w.t.db.withOrg(A, (tx) => insertToken(tx, { kind: 'service', userId: null, name: `ci ${role}`, scopes: ['specs:read', 'specs:write', 'feedback:write'], serviceRole: role, createdBy: createdBy.userId, createdAt: at, expiresAt: new Date(at.getTime() + DAY_MS) }))
      return bearer(token)
    }
    const [admin, editor, viewer] = [await service('admin'), await service('editor'), await service('viewer')]
    const p = await project()
    const tc = await made(p)
    const paths = [casesPath(p), casePath(tc.id), `${org()}/spec-projects/${p.id}/test-runs`, `${org()}/spec-projects/${p.id}/test-bugs`, `${org()}/spec-projects/${p.id}/releases`]
    const statuses = async (headers: Record<string, string>) => [...(await Promise.all(paths.map(async (path) => (await call(null, 'GET', path, undefined, headers)).status))), (await create2(p, headers)).status]
    const create2 = (project: Project, headers: Record<string, string>) => call(null, 'POST', casesPath(project), { title: 'From CI', steps: steps2 }, headers)
    // the project is private: an owner made the tokens, and yet only the admin's is let in
    expect(await statuses(admin)).toEqual([200, 200, 200, 200, 200, 201])
    for (const token of [editor, viewer]) {
      expect(await statuses(token)).toEqual([404, 404, 404, 404, 404, 404])
      expect((await call(null, 'POST', `${org()}/spec-projects/${p.id}/feedback`, { title: 'From CI', body: 'It is slow' }, token)).status).toBe(404)
    }
    // for the whole organisation: read, not written
    await w.t.admin`update spec_projects set visibility = 'organisation' where id = ${p.id}`
    for (const token of [editor, viewer]) {
      expect(await statuses(token)).toEqual([200, 200, 200, 200, 200, 403])
      expect((await get(null, tc.id, token)).body.allowed).toEqual(['tests.read'])
    }
    // whoever made it is not a member any more: the token goes on with its own role
    const leaver = await w.signIn(uniqueEmail('tst-leaver'))
    await addMember(w, A, leaver, 'admin')
    const kept = await service('admin', leaver)
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${leaver.userId}`
    expect(await statuses(kept)).toEqual([200, 200, 200, 200, 200, 201])
  })
})

describe('bulk changes', () => {
  beforeAll(nextMinute)

  test('three cases set Active with one history event each; if one was deleted meanwhile nothing changes and the answer names it', async () => {
    const p = await project()
    const cases = [await made(p), await made(p), await made(p)]
    const ids = cases.map((x) => x.id)
    const res = await call(P.editor, 'POST', `${casesPath(p)}/bulk`, { ids, status: 'active' })
    expect([res.status, res.body]).toEqual([200, { changed: 3, deleted: 0, before: ids.map((id) => ({ id, version: 2, status: 'draft' })) }])
    for (const id of ids) expect((await events(id)).filter((e) => e.field === 'status').map((e) => [e.old, e.new])).toEqual([['draft', 'active']])
    const bulkAudit = (await auditRows(w.t.admin, A, 'specs.test_cases.bulk_updated')).filter((r) => r.details.projectId === p.id)
    expect(bulkAudit.map((r) => r.details)).toEqual([{ projectId: p.id, count: 3, changed: 3, fields: ['status'] }])
    // the same again changes nothing
    expect((await call(P.editor, 'POST', `${casesPath(p)}/bulk`, { ids, status: 'active' })).body).toEqual({ changed: 0, deleted: 0, before: [] })
    // one is deleted meanwhile: 404 naming it, and the other two keep their status
    expect((await call(P.admin, 'DELETE', casePath(ids[1]!))).status).toBe(200)
    const refused = await call(P.editor, 'POST', `${casesPath(p)}/bulk`, { ids, status: 'deprecated' })
    expect(errorOf(refused)).toEqual([404, 'not_found'])
    expect(refused.body.error.details).toEqual({ missing: [ids[1]] })
    for (const id of [ids[0]!, ids[2]!]) expect((await get(P.editor, id)).body.testCase.status).toBe('active')
    // a case of another project is missing too
    const other = await project()
    const foreign = await made(other)
    expect((await call(P.editor, 'POST', `${casesPath(p)}/bulk`, { ids: [ids[0], foreign.id], status: 'draft' })).body.error.details).toEqual({ missing: [foreign.id] })
  })

  test('many cases given to somebody in one go are one notice, which names the first and says how many more; one alone names itself', async () => {
    const p = await project()
    const cases = [await made(p), await made(p), await made(p)]
    const give = async (ids: string[]) => expect((await call(P.editor, 'POST', `${casesPath(p)}/bulk`, { ids, defaultAssigneeId: P.admin.userId })).status).toBe(200)
    const told = async () =>
      ((await w.t.admin`select payload from notifications where user_id = ${P.admin.userId} and type = 'specs.test_case.assigned' and payload ->> 'projectId' = ${p.id} order by created_at, id`) as Array<{ payload: { caseKey: string; more?: number } }>).map((n) => [n.payload.caseKey, n.payload.more])
    await give([cases[1]!.id, cases[0]!.id])
    expect(await told()).toEqual([[cases[1]!.key, 1]])
    // the third is the only one that is new to them
    await give(cases.map((x) => x.id))
    expect(await told()).toEqual([[cases[1]!.key, 1], [cases[2]!.key, undefined]])
  })

  test('Undo (#1865): with versions only the cases that nobody touched since change, and the others are named', async () => {
    const p = await project()
    const cases = [await made(p), await made(p), await made(p)]
    const [a, b, c] = cases.map((x) => x.id) as [string, string, string]
    const url = `${casesPath(p)}/bulk`
    const { before } = (await call(P.editor, 'POST', url, { ids: [a, b, c], status: 'active' })).body
    const versions = Object.fromEntries(before.map((x: { id: string; version: number }) => [x.id, x.version]))
    // a colleague edits one and deletes another meanwhile
    expect((await call(P.editor2, 'POST', url, { ids: [b], status: 'deprecated' })).body.changed).toBe(1)
    expect((await call(P.admin, 'DELETE', casePath(c))).status).toBe(200)
    const back = await call(P.editor, 'POST', url, { ids: [a, b, c], versions, status: 'draft' })
    expect([back.status, back.body]).toEqual([200, { changed: 1, deleted: 0, before: [{ id: a, version: 3, status: 'active' }], kept: [b, c] }])
    expect((await get(P.editor, a)).body.testCase.status).toBe('draft')
    expect((await get(P.editor, b)).body.testCase.status).toBe('deprecated')
    // pressed twice: nothing is taken back a second time
    expect((await call(P.editor, 'POST', url, { ids: [a], versions: { [a]: 2 }, status: 'draft' })).body).toEqual({ changed: 0, deleted: 0, before: [], kept: [a] })
    // a version for each case and no other; never with a delete; not for a person who only reads
    for (const bad of [{ ids: [a, b], versions: { [a]: 3 }, status: 'draft' }, { ids: [a], versions: { [a]: 3, [b]: 3 }, status: 'draft' }, { ids: [a], versions: { [a]: 3 }, delete: true }]) {
      expect(errorOf(await call(P.admin, 'POST', url, bad))).toEqual([400, 'validation_failed'])
    }
    expect(errorOf(await call(P.viewer, 'POST', url, { ids: [a], versions: { [a]: 3 }, status: 'draft' }))).toEqual([403, 'forbidden'])
  })

  test('labels added and removed, a default assignee; delete needs an admin and goes alone', async () => {
    const p = await project()
    const a = await made(p, { labels: ['old'] })
    const b = await made(p)
    const ids = [a.id, b.id]
    const res = await call(P.editor, 'POST', `${casesPath(p)}/bulk`, { ids, labelsAdd: ['regression'], labelsRemove: ['OLD'], defaultAssigneeId: P.editor2.userId })
    expect(res.body).toEqual({ changed: 2, deleted: 0, before: [{ id: a.id, version: 2, defaultAssigneeId: null, labels: ['old'] }, { id: b.id, version: 2, defaultAssigneeId: null, labels: [] }] })
    for (const id of ids) {
      const tc = (await get(P.editor, id)).body.testCase
      expect([tc.labels.map((l: { name: string }) => l.name), tc.defaultAssignee?.id]).toEqual([['regression'], P.editor2.userId])
    }
    expect(errorOf(await call(P.editor, 'POST', `${casesPath(p)}/bulk`, { ids, defaultAssigneeId: P.viewer.userId }))).toEqual([422, 'invalid_test_case'])
    expect(errorOf(await call(P.editor, 'POST', `${casesPath(p)}/bulk`, { ids, delete: true }))).toEqual([403, 'forbidden'])
    expect(errorOf(await call(P.admin, 'POST', `${casesPath(p)}/bulk`, { ids, delete: true, status: 'active' }))).toEqual([400, 'validation_failed'])
    expect((await call(P.admin, 'POST', `${casesPath(p)}/bulk`, { ids, delete: true })).body).toEqual({ changed: 0, deleted: 2 })
    expect((await list(P.editor, p)).body.total).toBe(0)
  })
})

describe('the list: filters, grouping, search and paging', () => {
  beforeAll(nextMinute)

  test('filters and grouping return the expected cases; groups count the whole filtered list', async () => {
    const p = await project()
    const one = await made(p, { title: 'Pay by card', status: 'active', labels: ['pay', 'smoke'], defaultAssigneeId: P.editor.userId, criteria: [`${p.specSlug}:2.1`] })
    const two = await made(p, { title: 'Pay by voucher', status: 'draft', labels: ['pay'] })
    const three = await made(p, { title: 'Cart keeps items', status: 'deprecated', defaultAssigneeId: P.editor2.userId })
    const fromGet = (await get(P.editor, one.id)).body.testCase.labels as Array<{ id: string; name: string }>
    const pay = fromGet.find((l) => l.name === 'pay')!.id
    expect(keysOf(await list(P.viewer, p, { status: 'active' }))).toEqual([one.key])
    expect(keysOf(await list(P.viewer, p, { label: pay }))).toEqual([one.key, two.key])
    expect(keysOf(await list(P.viewer, p, { criterion: `${p.specSlug}:2.1` }))).toEqual([one.key])
    expect(keysOf(await list(P.viewer, p, { criterion: 'no-such-spec:2.1' }))).toEqual([])
    expect(keysOf(await list(P.viewer, p, { q: 'pay' }))).toEqual([one.key, two.key])
    expect(keysOf(await list(P.viewer, p, { q: 'VOUCHER' }))).toEqual([two.key])
    expect(keysOf(await list(P.viewer, p, { q: 'voucher  pay' }))).toEqual([two.key])
    expect(keysOf(await list(P.viewer, p, { q: 'cart card' }))).toEqual([])
    expect(keysOf(await list(P.viewer, p, { q: two.key }))).toEqual([two.key])
    expect(keysOf(await list(P.viewer, p, { q: '%' }))).toEqual([])
    expect(keysOf(await list(P.viewer, p, { q: 'pay', status: 'draft' }))).toEqual([two.key])
    // grouping
    const byStatus = await list(P.viewer, p, { groupBy: 'status' })
    expect(keysOf(byStatus)).toEqual([two.key, one.key, three.key])
    expect(byStatus.body.groups).toEqual([
      { value: 'draft', count: 1 },
      { value: 'active', count: 1 },
      { value: 'deprecated', count: 1 },
    ])
    const byLabel = await list(P.viewer, p, { groupBy: 'label' })
    expect(byLabel.body.groups).toEqual(expect.arrayContaining([{ value: pay, count: 2 }, { value: null, count: 1 }]))
    const byAssignee = await list(P.viewer, p, { groupBy: 'assignee' })
    expect(byAssignee.body.groups).toEqual(expect.arrayContaining([{ value: P.editor.userId, count: 1 }, { value: P.editor2.userId, count: 1 }, { value: null, count: 1 }]))
    // paging
    const first = await list(P.viewer, p, { limit: '2' })
    expect([keysOf(first), first.body.total]).toEqual([[one.key, two.key], 3])
    const next = await list(P.viewer, p, { limit: '2', cursor: first.body.nextCursor })
    expect([keysOf(next), next.body.nextCursor]).toEqual([[three.key], null])
    // the first page names every label of the project's cases, whatever the filters show: the web's filter offers them
    const labelled = byLabel.body.groups.flatMap((g: { value: string | null }) => (g.value ? [g.value] : [])).sort()
    expect((await list(P.viewer, p, { limit: '1', q: 'nothing like it' })).body.labels.map((l: { id: string }) => l.id).sort()).toEqual(labelled)
    expect(next.body.labels).toBeUndefined()
    expect(errorOf(await list(P.viewer, p, { cursor: 'nonsense' }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await list(P.viewer, p, { limit: '101' }))).toEqual([400, 'validation_failed'])
  })

  test('drafts that are made active while they are read page by page: each is read once, in every order; a cursor of an earlier release still goes on (#2538)', async () => {
    for (const groupBy of ['none', 'status', 'assignee', 'label']) {
      const p = await project()
      const all: string[] = []
      for (let i = 0; i < 5; i++) all.push((await made(p, { title: `Draft ${i}`, status: 'draft', labels: ['pay'], ...(i % 2 === 1 && { defaultAssigneeId: (i === 1 ? P.editor2 : P.editor).userId }) })).key)
      const seen: string[] = []
      for (let cursor: string | null = null; ;) {
        const page = await list(P.viewer, p, { status: 'draft', groupBy, limit: '2', ...(cursor && { cursor }) })
        seen.push(...keysOf(page))
        for (const one of page.body.items) expect((await patch(P.editor, one.id, { version: 1, status: 'active' })).status).toBe(200)
        cursor = page.body.nextCursor
        if (!cursor) break
      }
      expect([groupBy, seen.toSorted()]).toEqual([groupBy, all])
      expect(keysOf(await list(P.viewer, p, { groupBy: 'none', limit: '2', cursor: Buffer.from('o.3').toString('base64url') }))).toEqual(all.slice(3))
      // a cursor says a place in one order only
      const first = await list(P.viewer, p, { groupBy, limit: '2' })
      const other = groupBy === 'status' ? 'assignee' : 'status'
      expect(errorOf(await list(P.viewer, p, { groupBy: other, limit: '2', cursor: first.body.nextCursor }))).toEqual([400, 'validation_failed'])
    }
  })

  test('Specs search finds a case by its key and its title, as the person may see it; a deleted case leaves search', async () => {
    const p = await project()
    const first = await made(p, { title: 'Refund a gift voucher' })
    const tc = await made(p, { title: 'Quokka marmalade checkout' })
    // the search index follows the activity (the job the worker runs)
    const entries = (await w.t.admin`select id::text as id, verb, object_type as "objectType", object_id as "objectId", data, at, source from spec_activity where org_id = ${A} and object_id = any(${`{${first.id},${tc.id}}`}::text[]) order by id`) as Array<Record<string, unknown>>
    for (const e of entries) await indexForActivity({ db: w.t.db, logger: w.deps.logger }, { ...e, orgId: A, projectId: p.id } as unknown as SpecsActivityEntry)
    const search = (who: Person, q: string) => call(who, 'GET', `${org()}/specs-search?${new URLSearchParams({ q })}`)
    const byKey = await search(P.viewer, tc.key)
    expect(byKey.status).toBe(200)
    const hit = (byKey.body.items as Array<{ objectType: string; objectId: string; title: string; url: string; anchor: { key?: string } }>).find((i) => i.objectId === tc.id)
    expect(hit).toMatchObject({ objectType: 'test_case', title: 'Quokka marmalade checkout', anchor: { key: tc.key }, url: `/o/${c.orgA.slug}/specs/${p.key}/tests/cases/${tc.number}` })
    expect(byKey.body.items[0].objectId).toBe(tc.id)
    expect((await search(P.viewer, 'quokka marmalade')).body.items.map((i: { objectId: string }) => i.objectId)).toEqual([tc.id])
    expect((await search(P.viewer, 'in:tests quokka')).body.items.map((i: { objectId: string }) => i.objectId)).toEqual([tc.id])
    expect((await search(P.viewer, 'in:items quokka')).body.items).toEqual([])
    // not for someone without a role on the project
    expect((await search(P.stranger, 'quokka marmalade')).body.items).toEqual([])
    // the kill switch leaves test cases out
    await setFlag('specs.tests', false)
    try {
      expect((await search(P.viewer, 'quokka marmalade')).body.items).toEqual([])
    } finally {
      await setFlag('specs.tests', true)
    }
    // deleted: the chunks go in the same transaction
    expect((await call(P.admin, 'DELETE', casePath(tc.id))).status).toBe(200)
    expect((await search(P.viewer, 'quokka marmalade')).body.items).toEqual([])
    expect(((await w.t.admin`select count(*)::int as n from spec_search_chunks where object_id = ${tc.id}`) as Array<{ n: number }>)[0]!.n).toBe(0)
  })
})

describe('criteria counts (the requirements page)', () => {
  beforeAll(nextMinute)

  test('a case linked to criterion 2.3 counts once it is Active, not while Draft or Deprecated, nor once deleted', async () => {
    const p = await project()
    const counts = async () => {
      const res = await call(P.viewer, 'GET', `${casesPath(p).replace('/test-cases', '/test-criteria')}?specId=${p.specId}`)
      expect(res.status).toBe(200)
      expect([res.body.specId, res.body.specSlug]).toEqual([p.specId, p.specSlug])
      return res.body.counts as Array<{ criterionId: string; active: number; changed: number }>
    }
    // TST-1.2: the spec's criteria with their text, in the document's order (the case page's picker)
    const listed = await call(P.viewer, 'GET', `${casesPath(p).replace('/test-cases', '/test-criteria')}?specId=${p.specId}`)
    expect(listed.body.criteria).toEqual([
      { id: '1.1', text: 'WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart' },
      { id: '1.2', text: 'THE SYSTEM SHALL keep the cart for 30 days' },
      { id: '2.1', text: 'THE SYSTEM SHALL take cards' },
      { id: '2.2', text: 'THE SYSTEM SHALL take vouchers' },
      { id: '2.3', text: 'WHEN the payment fails THE SYSTEM SHALL keep the cart' },
    ])
    const tc = await made(p, { criteria: [`${p.specSlug}:2.3`] })
    expect(await counts()).toEqual([])
    await patch(P.editor, tc.id, { version: 1, status: 'active' })
    expect(await counts()).toEqual([{ criterionId: '2.3', active: 1, changed: 0 }])
    const two = await made(p, { status: 'active', criteria: [`${p.specSlug}:2.3`, `${p.specSlug}:1.1`] })
    expect(await counts()).toEqual([
      { criterionId: '1.1', active: 1, changed: 0 },
      { criterionId: '2.3', active: 2, changed: 0 },
    ])
    await patch(P.editor, two.id, { version: 1, status: 'deprecated' })
    expect(await counts()).toEqual([{ criterionId: '2.3', active: 1, changed: 0 }])
    await call(P.admin, 'DELETE', casePath(tc.id))
    expect(await counts()).toEqual([])
    // another project's spec, or one that does not exist: 404
    const other = await project()
    expect(errorOf(await call(P.viewer, 'GET', `${casesPath(p).replace('/test-cases', '/test-criteria')}?specId=${other.specId}`))).toEqual([404, 'not_found'])
  })

  test('a criterion gets other words: its cases say so, and count as to check, until somebody looks at each', async () => {
    const p = await project()
    const say = async (from: string, to: string) => {
      await w.t.admin`
        update spec_documents set markdown = replace(markdown, ${from}, ${to}), markdown_sha256 = encode(sha256(convert_to(replace(markdown, ${from}, ${to}), 'UTF8')), 'hex'), revision = revision + 1
        where spec_id = ${p.specId} and kind = 'requirements'`
    }
    const counts = async () => (await call(P.viewer, 'GET', `${casesPath(p).replace('/test-cases', '/test-criteria')}?specId=${p.specId}`)).body.counts
    const changed = async (id: string) => Object.fromEntries((await call(P.viewer, 'GET', casePath(id))).body.testCase.criteria.map((c: { criterionId: string; changed: boolean }) => [c.criterionId, c.changed]))
    const [keeps, both] = `${p.specSlug}:1.2 ${p.specSlug}:2.1`.split(' ') as [string, string]
    const one = await made(p, { status: 'active', criteria: [keeps] })
    const two = await made(p, { status: 'active', criteria: [keeps, both] })
    // a link from before this was kept says nothing
    const old = await made(p, { status: 'active', criteria: [keeps] })
    await w.t.admin`update test_case_criteria set criterion_key = null where case_id = ${old.id}`

    // other spaces and capital letters are the same words
    await say('keep the cart for 30 days', 'KEEP the  cart for 30 days')
    expect([await changed(one.id), await changed(two.id)]).toEqual([{ '1.2': false }, { '1.2': false, '2.1': false }])
    await say('KEEP the  cart for 30 days', 'keep the cart for 90 days')
    expect([await changed(one.id), await changed(two.id), await changed(old.id)]).toEqual([{ '1.2': true }, { '1.2': true, '2.1': false }, { '1.2': false }])
    // an agent that reads the case over MCP is told the same (#1121: the tool failed for every case with a criterion)
    const agent = new Client({ name: 'an agent', version: '1' })
    const headers = bearer(await mint(P.viewer, ['specs:read']))
    await agent.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers } }))
    const read = (await agent.callTool({ name: 'get_test_case', arguments: { case: two.id } })) as { isError?: boolean; structuredContent?: { case: { criteria: unknown } }; content: Array<{ text: string }> }
    await agent.close()
    expect([read.isError ?? false, read.structuredContent?.case.criteria]).toEqual([false, [
      { ref: keeps, text: 'THE SYSTEM SHALL keep the cart for 90 days', changed: true },
      { ref: both, text: 'THE SYSTEM SHALL take cards', changed: false },
    ]])
    expect(read.content[0]!.text).toContain('(the criterion had other words when this case was linked to it)')
    expect(await counts()).toEqual([
      { criterionId: '1.2', active: 3, changed: 2 },
      { criterionId: '2.1', active: 1, changed: 0 },
    ])

    // the same criteria sent again, or one more, do not say that somebody looked
    expect((await patch(P.editor, two.id, { version: 1, criteria: [keeps, both, `${p.specSlug}:1.1`] })).body.testCase.criteria.map((c: { criterionId: string; changed: boolean }) => [c.criterionId, c.changed])).toEqual([
      ['1.1', false],
      ['1.2', true],
      ['2.1', false],
    ])
    // who may only read may not say it; a criterion that the case does not check is refused; not with the list in one request
    expect(errorOf(await patch(P.viewer, one.id, { version: 1, criteriaFit: [keeps] }))).toEqual([403, 'forbidden'])
    expect((await patch(P.editor, one.id, { version: 1, criteriaFit: [both] })).body.error.details).toMatchObject({ field: 'body.criteriaFit.0', rule: 'not_a_criterion' })
    expect((await patch(P.editor, one.id, { version: 1, criteriaFit: [keeps], criteria: [] })).status).toBe(400)

    const looked = await patch(P.editor, one.id, { version: 1, criteriaFit: [keeps] })
    expect([looked.status, looked.body.testCase.version, looked.body.testCase.criteria[0].changed]).toEqual([200, 2, false])
    const again = await patch(P.editor, one.id, { version: 2, criteriaFit: [keeps] })
    expect([again.status, again.body.testCase.version]).toEqual([200, 2])
    const history = (await call(P.viewer, 'GET', `${casePath(one.id)}/history`)).body.items
    expect(history.slice(1).map((e: { field: string; old: unknown; new: unknown }) => [e.field, e.old, e.new])).toEqual([['criteria', [keeps], [keeps]]])
    expect(await counts()).toContainEqual({ criterionId: '1.2', active: 3, changed: 1 })
    // the words it was linked to come back: nothing to look at
    await say('keep the cart for 90 days', 'keep the cart for 30 days')
    expect([await changed(one.id), (await changed(two.id))['1.2']]).toEqual([{ '1.2': true }, false])
    // the criterion leaves the document: the case says that it is gone, not that it changed
    await say('2. THE SYSTEM SHALL keep the cart for 30 days', '')
    expect((await changed(one.id))['1.2']).toBe(false)
  })
})

describe('the discussion', () => {
  beforeAll(nextMinute)

  test('mentions of project members are told; a person who cannot read the tests, a credential, eleven mentions are refused', async () => {
    const p = await project()
    const tc = await made(p)
    const mention = (who: Person, name: string) => `@[${name}](user:${who.userId})`
    const posted = await call(P.commenter, 'POST', `${casePath(tc.id)}/comments`, { body: `Can ${mention(P.editor2, 'Ed')} and ${mention(P.viewer, 'Vic')} check step 2?` })
    expect(posted.status).toBe(201)
    expect(posted.body.comment).toMatchObject({ authorUserId: P.commenter.userId, source: 'person', mentions: [P.editor2.userId, P.viewer.userId] })
    for (const who of [P.editor2, P.viewer]) {
      const got = (await notices(who.userId, 'specs.test_case.mentioned')).filter((n) => n.payload.caseId === tc.id)
      expect(got.map((n) => n.payload)).toEqual([{ projectId: p.id, projectKey: p.key, caseId: tc.id, caseKey: tc.key, actorName: 'Cora Commenter' }])
    }
    const commented = (await auditRows(w.t.admin, A, 'specs.test_case.commented')).filter((r) => r.details.caseId === tc.id)
    expect(commented.map((r) => r.details)).toEqual([{ projectId: p.id, caseId: tc.id, case: tc.key, commentId: posted.body.comment.id, source: 'person', body_chars: expect.any(Number), mentions: 2 }])
    expect(JSON.stringify(commented)).not.toContain('check step 2')
    // when an account is deleted, its mention says "Deleted user"; the other one stays
    const commentOf = async () => ((await w.t.admin`select body, mentions::text[] as mentions from test_comments where id = ${posted.body.comment.id}`) as Array<{ body: string; mentions: string[] }>)[0]
    expect(await forgetMentions(w.t.db, P.editor2.userId)).toBe(1)
    expect(await commentOf()).toEqual({ body: `Can @Deleted user and ${mention(P.viewer, 'Vic')} check step 2?`, mentions: [P.viewer.userId] })
    expect(await forgetMentions(w.t.db, P.editor2.userId)).toBe(0)
    // someone without a role on the private project
    expect(errorOf(await call(P.commenter, 'POST', `${casePath(tc.id)}/comments`, { body: `Hey ${mention(P.stranger, 'S')}` }))).toEqual([422, 'mention_not_member'])
    // a credential
    expect(errorOf(await call(P.commenter, 'POST', `${casePath(tc.id)}/comments`, { body: 'the key is AKIAIOSFODNN7EXAMPLE and ghp_0123456789abcdefghijklmnopqrstuvwxyzAB' }))).toEqual([422, 'secret_in_comment'])
    // eleven mentions
    const many = Array.from({ length: 11 }, () => `@[X](user:${Bun.randomUUIDv7()})`).join(' ')
    expect(errorOf(await call(P.commenter, 'POST', `${casePath(tc.id)}/comments`, { body: many }))).toEqual([422, 'too_many_mentions'])
    // blank, over 4,000 characters
    expect(errorOf(await call(P.commenter, 'POST', `${casePath(tc.id)}/comments`, { body: '  ' }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await call(P.commenter, 'POST', `${casePath(tc.id)}/comments`, { body: 'x'.repeat(4001) }))).toEqual([400, 'validation_failed'])
    const page = await call(P.viewer, 'GET', `${casePath(tc.id)}/comments`)
    expect(page.body.items.length).toBe(1)
  })

  test('30 comments a minute per person, then 429', async () => {
    nextMinute()
    const p = await project()
    const tc = await made(p)
    const answers: number[] = []
    for (let i = 0; i < 31; i++) answers.push((await call(P.editor2, 'POST', `${casePath(tc.id)}/comments`, { body: `note ${i}` })).status)
    expect(answers.slice(0, 30).every((s) => s === 201)).toBe(true)
    expect(answers[30]).toBe(429)
  })
})

describe('the kill switch specs.tests', () => {
  beforeAll(nextMinute)

  test('off: every route answers 403 feature_disabled and nothing changes; on again: the cases are back as they were', async () => {
    const p = await project()
    const tc = await made(p, { title: 'Survives the switch' })
    await setFlag('specs.tests', false)
    try {
      const answers = [
        await list(P.editor, p),
        await get(P.editor, tc.id),
        await create(P.editor, p, { title: 'No', steps: steps2 }),
        await patch(P.editor, tc.id, { version: 1, title: 'No' }),
        await call(P.editor, 'POST', `${casesPath(p)}/bulk`, { ids: [tc.id], status: 'active' }),
        await call(P.admin, 'DELETE', casePath(tc.id)),
        await call(P.editor, 'GET', `${casePath(tc.id)}/history`),
        await call(P.editor, 'GET', `${casePath(tc.id)}/comments`),
        await call(P.editor, 'POST', `${casePath(tc.id)}/comments`, { body: 'No' }),
        await call(P.editor, 'GET', `${casesPath(p).replace('/test-cases', '/test-criteria')}?specId=${p.specId}`),
      ]
      for (const res of answers) expect(errorOf(res)).toEqual([403, 'feature_disabled'])
    } finally {
      await setFlag('specs.tests', true)
    }
    const back = await get(P.editor, tc.id)
    expect([back.status, back.body.testCase.title, back.body.testCase.version]).toEqual([200, 'Survives the switch', 1])
  })
})

describe('notifications use the right links and rights', () => {
  test("the notifier's resource is the project's tests: a person who lost the project gets nothing", async () => {
    const p = await project()
    const notifier = createSpecsNotifier(w.deps.notifier)
    const tc = await made(p)
    // editor2 leaves the project before the notice is sent
    await call(P.owner, 'DELETE', `${org()}/spec-projects/${p.id}/members/${P.editor2.userId}`)
    const before = (await notices(P.editor2.userId, 'specs.test_case.mentioned')).length
    await w.t.db.withOrg(
      A,
      (tx) =>
        notifier.notify(tx, {
          type: 'specs.test_case.mentioned',
          orgId: A,
          recipients: [P.editor2.userId],
          payload: { projectId: p.id, projectKey: p.key, caseId: tc.id, caseKey: tc.key, actorName: null },
          actorId: P.editor.userId,
          dedupeKey: `test:${tc.id}`,
        }),
      { userId: P.editor.userId },
    )
    expect((await notices(P.editor2.userId, 'specs.test_case.mentioned')).length).toBe(before)
  })
})
