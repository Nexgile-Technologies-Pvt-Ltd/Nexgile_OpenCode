/**
 * WRK-3 on PostgreSQL through platform-api's routes: the tests at each line of what a work item is done when (states and numbers,
 * the last result with its version and evidence, the same numbers as the requirements document and the list of cases), linking and
 * taking off, a line that is worded anew, who ticks a line, the brief for a coding agent, rights, other organisations, a part of
 * the project, the switch `specs.tests`, and the time that 40 lines take. Run by `bun run test:platform line-tests` with
 * TEST_DATABASE_URL.
 */
import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ItemLineTests, LineTests } from '@nexgile/platform-client'
import { answeredOrWaiting } from '../../../test/helpers/at-once.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { guestRows } from '../../../test/helpers/guests.ts'
import { changeFlag } from '../../flags/store.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { writeAreaMember } from '../../specs/areas/store.ts'
import { setSpecFeatures } from '../../specs/features.ts'
import { createProjectDoc } from '../../specs/project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { lineTestsOf } from '../line-tests.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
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
`

interface Project {
  id: string
  key: string
  specId: string
  slug: string
  documentId: string
}

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
const errorOf = (res: Answer) => [res.status, res.body.error?.code]
function good<T extends Answer>(res: T): T {
  if (res.status >= 300) throw new Error(`answered ${res.status} ${res.text}`)
  return res
}
const nextMinute = () => {
  w.clock.now += 61_000
}

async function setMarkdown(documentId: string, markdown: string): Promise<void> {
  const sha = createHash('sha256').update(markdown).digest('hex')
  await w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sha}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${documentId}`
}

/** A private project of A with the people of this file in their roles, and a spec with the criteria 1.1, 1.2, 2.1 and 2.2. */
async function project(markdown = REQUIREMENTS): Promise<Project> {
  const key = `LT${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  const made = await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Lines ${key}`, key, description: 'WRK-3', visibility: 'private' })
      for (const k of ['editor', 'editor2'] as const) await putMember(tx, sctx, actor, p.id, P[k].userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.commenter.userId, 'commenter')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      const { spec, documents } = await createSpec(tx, sctx, actor, p.id, { name: `cart ${key.toLowerCase()}`, type: 'feature', description: 'The cart' })
      return { id: p.id, key, specId: spec.id, slug: spec.slug, documentId: documents.find((d) => d.kind === 'requirements')!.id }
    },
    { userId: P.owner.userId },
  )
  await setMarkdown(made.documentId, markdown)
  return made
}

interface Item {
  id: string
  key: string
  version: number
}
async function item(p: Project, { acceptance, ...body }: { acceptance?: string[] } & Record<string, unknown> = {}): Promise<Item> {
  return good(await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/work-items`, { title: 'Cart page', ...(acceptance ? { description: { acceptance } } : {}), ...body })).body
}
const itemPath = (key: string, orgId = A) => `${org(orgId)}/work-items/${key}`
const readItem = async (who: Person, key: string) => good(await call(who, 'GET', itemPath(key))).body
const own = (text: string) => ({ criterion: null, text })

async function aCase(p: Project, body: Record<string, unknown> = {}): Promise<{ id: string; key: string; version: number }> {
  return good(await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-cases`, { title: 'A case', steps: [{ action: 'Do it', expected: 'It works' }], status: 'active', ...body })).body.testCase
}

const linesPath = (p: Pick<Project, 'id'>, orgId = A) => `${org(orgId)}/spec-projects/${p.id}/line-tests`
const list = (who: Person | null, p: Project, items: string[], headers?: Record<string, string>) => call(who, 'GET', `${linesPath(p)}?${new URLSearchParams(items.map((i): [string, string] => ['item', i]))}`, undefined, headers)
const change = (who: Person | null, p: Project, body: Record<string, unknown>, headers?: Record<string, string>) => call(who, 'POST', linesPath(p), body, headers)
const linesOf = async (who: Person, p: Project, key: string): Promise<LineTests[]> => (good(await list(who, p, [key])).body.items as ItemLineTests[])[0]!.lines
const short = (l: LineTests) => [l.criterion ?? l.text, l.state, l.tests.map((t) => t.key)]

/** A run of these cases with these results; the first one begins it. */
async function run(p: Project, results: Record<string, 'pass' | 'fail' | 'blocked' | 'skipped' | null>, body: Record<string, unknown> = {}): Promise<{ id: string; executions: Record<string, string> }> {
  const made = good(await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-runs`, { name: 'Release 2.4', environment: 'staging, build 2.4.1', caseIds: Object.keys(results), ...body })).body.run
  const executions = good(await call(P.editor, 'GET', `${org()}/test-runs/${made.id}/executions`)).body.items as Array<{ id: string; version: number; caseId: string }>
  const byCase: Record<string, string> = {}
  for (const e of executions) {
    byCase[e.caseId] = e.id
    const result = results[e.caseId]
    w.clock.now += 1000
    if (result) good(await call(P.editor, 'PATCH', `${org()}/test-executions/${e.id}`, { version: e.version, result, ...(result === 'pass' ? {} : { comment: 'It shows an error' }) }))
  }
  return { id: made.id, executions: byCase }
}

async function evidence(p: Project, executionId: string): Promise<void> {
  await w.t.admin`
    insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, created_by, ready_at)
    values (${Bun.randomUUIDv7()}, ${A}, ${p.id}, 'test_execution', ${executionId}, null, ${`shot-${Math.random()}.png`}, 'image/png', 64, ${'a'.repeat(64)}, 'ready', ${P.editor.userId}, now())`
}

const events = async (caseId: string) =>
  (await w.t.admin`select field, old, new, source from test_case_events where case_id = ${caseId} order by at, id`) as Array<{ field: string; old: unknown; new: unknown; source: string }>
const itemEvents = async (itemId: string) =>
  (await w.t.admin`select field, old, new, source, actor_user_id as actor from work_item_events where item_id = ${itemId} and field = 'ticked' order by at, id`) as Array<Record<string, unknown>>

async function mint(who: Person, scopes: string[], orgId = A): Promise<Record<string, string>> {
  const at = new Date(w.clock.now)
  const { token } = await w.t.db.withOrg(orgId, (tx) =>
    insertToken(tx, { kind: 'personal', userId: who.userId, name: `lines ${Math.random()}`, scopes, serviceRole: null, createdBy: who.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }),
  )
  return { authorization: `Bearer ${token}` }
}

async function setTests(on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    'specs.tests',
    (before) => {
      const { denyOrgs, enabled: _enabled, ...rest } = before ?? { enabled: true }
      const deny = [...(denyOrgs ?? []).filter((id) => id !== A), ...(on ? [] : [A])]
      return { ...rest, enabled: true, ...(deny.length > 0 ? { denyOrgs: deny } : {}) }
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `WRK-3 test: ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'lnt')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const k of ['editor2', 'commenter', 'stranger'] as const) {
    P[k] = await w.signIn(uniqueEmail(`lnt-${k}`))
    await addMember(w, A, P[k], 'editor')
  }
  await w.t.admin`update users set display_name = 'Eddie Editor' where id = ${P.editor.userId}`
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})

afterAll(async () => {
  await w?.close()
})

describe('the tests at each line', () => {
  beforeAll(nextMinute)

  test('own lines first, then the criteria, each with its state: no test, a draft, never run, failed, blocked, passed', async () => {
    const p = await project()
    const lines = ['Shows the price', 'Shows the tax', 'Shows the sum']
    const it = await item(p, { acceptance: lines, specId: p.specId, requirementIds: ['1.1', '1.2', '2.1'] })
    const before = good(await list(P.viewer, p, [it.key])).body
    expect([before.runs, before.allowed]).toEqual([true, ['tests.read']])
    expect(before.items[0].lines.map(short)).toEqual([...lines, '1.1', '1.2', '2.1'].map((name) => [name, 'none', []]))
    expect(before.items[0].lines[3].text).toBe('WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart')

    const [draft, never, fails, blocked, passes, sums] = [
      await aCase(p, { status: 'draft', title: 'Price' }),
      await aCase(p, { title: 'Tax' }),
      await aCase(p, { criteria: [`${p.slug}:1.1`] }),
      await aCase(p, { criteria: [`${p.slug}:1.2`] }),
      await aCase(p, { criteria: [`${p.slug}:1.1`, `${p.slug}:1.2`, `${p.slug}:2.1`] }),
      await aCase(p, { title: 'Sum' }),
    ]
    good(await change(P.editor, p, { item: it.key, line: own('Shows the price'), add: [draft.key] }))
    good(await change(P.editor, p, { item: it.key, line: own('Shows the tax'), add: [never.id] }))
    const linked = good(await change(P.editor, p, { item: it.id, line: own('Shows the sum'), add: [sums.key, passes.key] })).body
    expect(linked.items[0].lines.map(short).slice(0, 3)).toEqual([['Shows the price', 'draft', [draft.key]], ['Shows the tax', 'not_run', [never.key]], ['Shows the sum', 'not_run', [passes.key, sums.key]]])

    const first = await run(p, { [fails.id]: 'fail', [blocked.id]: 'blocked', [passes.id]: 'pass', [sums.id]: 'skipped' })
    await evidence(p, first.executions[fails.id]!)
    await evidence(p, first.executions[fails.id]!)
    const after = await linesOf(P.viewer, p, it.key)
    expect(after.map(short)).toEqual([
      ['Shows the price', 'draft', [draft.key]],
      ['Shows the tax', 'not_run', [never.key]],
      ['Shows the sum', 'not_run', [passes.key, sums.key]],
      ['1.1', 'failed', [fails.key, passes.key]],
      ['1.2', 'blocked', [blocked.key, passes.key]],
      ['2.1', 'passed', [passes.key]],
    ])
    expect(after[3]!.counts).toEqual({ active: 2, drafts: 0, failed: 1, blocked: 0, passed: 1, toCheck: 0, notRun: 0 })
    expect(after[2]!.counts).toEqual({ active: 2, drafts: 0, failed: 0, blocked: 0, passed: 1, toCheck: 0, notRun: 1 })
    expect(after[3]!.tests[0]!.last).toEqual({ result: 'fail', finishedAt: expect.any(String), executionId: first.executions[fails.id]!, runId: first.id, runName: 'Release 2.4', environment: 'staging, build 2.4.1', evidence: 2 })
    expect(after[1]!.tests[0]!.last).toBeNull()

    // the newest result counts; a run of the old system, and one that was deleted, do not
    const second = await run(p, { [fails.id]: 'pass' }, { name: 'Release 2.5' })
    expect((await linesOf(P.viewer, p, it.key))[3]).toMatchObject({ state: 'passed', tests: [{ last: { result: 'pass', runName: 'Release 2.5' } }, {}] })
    const old = await run(p, { [fails.id]: 'fail' }, { name: 'The old shop' })
    await w.t.admin`update test_runs set system = 'old' where id = ${old.id}`
    expect((await linesOf(P.viewer, p, it.key))[3]!.state).toBe('passed')
    good(await call(P.admin, 'DELETE', `${org()}/test-runs/${second.id}`))
    expect((await linesOf(P.viewer, p, it.key))[3]!.state).toBe('failed')
    // a deprecated case and a deleted one check nothing
    good(await call(P.editor, 'PATCH', `${org()}/test-cases/${fails.id}`, { version: fails.version, status: 'deprecated' }))
    good(await call(P.admin, 'DELETE', `${org()}/test-cases/${passes.id}`))
    expect((await linesOf(P.viewer, p, it.key)).map(short).slice(3)).toEqual([['1.1', 'none', []], ['1.2', 'blocked', [blocked.key]], ['2.1', 'none', []]])
  })

  test('the numbers are those of the requirements document and of the list of cases, for every criterion', async () => {
    const p = await project()
    const it = await item(p, { specId: p.specId, requirementIds: ['1.1', '1.2', '2.1', '2.2'] })
    const refs = ['1.1', '1.2', '2.1', '2.2'].map((id) => `${p.slug}:${id}`)
    const cases = []
    for (let i = 0; i < 8; i++) cases.push(await aCase(p, { title: `Case ${i}`, status: i === 7 ? 'draft' : 'active', criteria: refs.filter((_, at) => (i + 1) & (1 << at)) }))
    await run(p, Object.fromEntries(cases.slice(0, 6).map((x, i) => [x.id, (['pass', 'fail', 'blocked'] as const)[i % 3]!])))
    await w.t.admin`update spec_documents set markdown = replace(markdown, 'take cards', 'take cards of banks') where id = ${p.documentId}`
    const lines = await linesOf(P.viewer, p, it.key)
    const counted = good(await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/test-criteria?specId=${p.specId}`)).body.counts as Array<{ criterionId: string; active: number; changed: number }>
    expect(lines.flatMap((l) => (l.counts.active > 0 ? [{ criterionId: l.criterion!, active: l.counts.active, changed: l.counts.toCheck }] : []))).toEqual(counted)
    expect(lines[2]!.counts.toCheck).toBeGreaterThan(0)
    const tests = new Map(lines.flatMap((l) => l.tests).map((t) => [t.key, t.last?.result ?? 'untested']))
    expect(tests.size).toBe(8)
    for (const result of ['pass', 'fail', 'blocked', 'untested']) {
      const listed = good(await call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/test-cases?result=${result}`)).body.items as Array<{ key: string }>
      expect([...tests].flatMap(([key, last]) => (last === result ? [key] : [])).sort()).toEqual(listed.map((x) => x.key).sort())
    }
  })

  test('a criterion that the item names with its spec has the same tests; one that its document lost says so and keeps them out', async () => {
    const p = await project()
    const it = await item(p, { specId: p.specId, requirementIds: ['1.1', '2.2'] })
    await w.t.admin`update work_items set requirement_ids = ${w.t.admin.array([`${p.slug}:1.1`, '2.2'], 'text')} where id = ${it.id}`
    const tc = await aCase(p, { criteria: [`${p.slug}:1.1`, `${p.slug}:2.2`] })
    expect((await linesOf(P.viewer, p, it.key)).map(short)).toEqual([[`${p.slug}:1.1`, 'not_run', [tc.key]], ['2.2', 'not_run', [tc.key]]])
    await setMarkdown(p.documentId, REQUIREMENTS.replace('2. THE SYSTEM SHALL take vouchers\n', ''))
    const [, lost] = await linesOf(P.viewer, p, it.key)
    expect(lost).toMatchObject({ criterion: '2.2', text: null })
    expect(errorOf(await change(P.editor, p, { item: it.key, line: { criterion: '2.2', text: 'THE SYSTEM SHALL take vouchers' }, add: [tc.key] }))).toEqual([409, 'conflict'])
  })

  test('up to 50 items in one question; one of another project or that is not there is left out; none, 51 and nonsense are refused', async () => {
    const [p, other] = [await project(), await project()]
    const items = [await item(p, { acceptance: ['One'] }), await item(p), await item(p, { acceptance: ['Three'] })]
    const theirs = await item(other, { acceptance: ['Other'] })
    const res = good(await list(P.viewer, p, [items[2]!.key, items[0]!.id, theirs.key, `${p.key}-999`, items[1]!.key, items[0]!.key]))
    expect((res.body.items as ItemLineTests[]).map((i) => [i.key, i.lines.map((l) => l.text)])).toEqual([[items[2]!.key, ['Three']], [items[0]!.key, ['One']], [items[1]!.key, []]])
    expect(errorOf(await call(P.viewer, 'GET', linesPath(p)))).toEqual([400, 'validation_failed'])
    expect(errorOf(await list(P.viewer, p, Array.from({ length: 51 }, (_, i) => `${p.key}-${i + 1}`)))).toEqual([400, 'validation_failed'])
    expect(errorOf(await list(P.viewer, p, ["1' or 1=1"]))).toEqual([400, 'validation_failed'])
  })
})

describe('linking a case to a line', () => {
  beforeAll(nextMinute)

  test('a line of its own: the case gets the item too, says it once in its history and in the activity, twice is once, and taking off leaves the item', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['Shows the price', 'Shows the tax'] })
    const tc = await aCase(p)
    good(await change(P.editor, p, { item: it.key, line: own('shows  the PRICE'), add: [tc.key] }))
    good(await change(P.editor, p, { item: it.key, line: own('Shows the price'), add: [tc.key, tc.id, tc.id.toUpperCase()] }))
    const read = good(await call(P.viewer, 'GET', `${org()}/test-cases/${tc.id}`)).body.testCase
    expect(read.workItems.map((x: { key: string }) => x.key)).toEqual([it.key])
    const said = (await events(tc.id)).filter((e) => e.field !== 'created')
    expect(said).toHaveLength(1)
    expect(said[0]!.source).toBe('person')
    expect(JSON.stringify(said[0]!.new)).toContain(it.key)
    const rows = await auditRows(w.t.admin, A, 'specs.test_case.updated')
    expect(rows.filter((r) => r.details.caseId === tc.id)).toHaveLength(1)
    // no text of the item in the audit
    expect(JSON.stringify(rows)).not.toContain('Shows the price')

    good(await change(P.editor, p, { item: it.key, line: own('Shows the tax'), add: [tc.key] }))
    good(await change(P.editor, p, { item: it.key, line: own('Shows the price'), remove: [tc.key] }))
    expect((await linesOf(P.viewer, p, it.key)).map(short)).toEqual([['Shows the price', 'none', []], ['Shows the tax', 'not_run', [tc.key]]])
    // taking off what is not there says nothing
    const count = (await events(tc.id)).length
    good(await change(P.editor, p, { item: it.key, line: own('Shows the price'), remove: [tc.key] }))
    expect(await events(tc.id)).toHaveLength(count)
    expect(good(await call(P.viewer, 'GET', `${org()}/test-cases/${tc.id}`)).body.testCase.workItems).toHaveLength(1)
  })

  test('a criterion: the link is the one of the case page, and comes off there too', async () => {
    const p = await project()
    const it = await item(p, { specId: p.specId, requirementIds: ['1.1'] })
    const tc = await aCase(p)
    const line = { criterion: '1.1', text: 'WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart' }
    good(await change(P.editor, p, { item: it.key, line, add: [tc.key] }))
    const read = async () => good(await call(P.viewer, 'GET', `${org()}/test-cases/${tc.id}`)).body.testCase
    expect((await read()).criteria.map((x: { ref: string }) => x.ref)).toEqual([`${p.slug}:1.1`])
    good(await change(P.editor, p, { item: it.key, line, remove: [tc.key] }))
    expect((await read()).criteria).toEqual([])
    good(await change(P.editor, p, { item: it.key, line, add: [tc.key] }))
    good(await call(P.editor, 'PATCH', `${org()}/test-cases/${tc.id}`, { version: (await read()).version, criteria: [] }))
    expect((await linesOf(P.viewer, p, it.key)).map(short)).toEqual([['1.1', 'none', []]])
  })

  test('the page of the case: another work item added keeps the lines, the item taken off takes them away', async () => {
    const p = await project()
    const [it, second] = [await item(p, { acceptance: ['Shows the price'] }), await item(p)]
    const tc = await aCase(p)
    good(await change(P.editor, p, { item: it.key, line: own('Shows the price'), add: [tc.key] }))
    const version = async () => good(await call(P.viewer, 'GET', `${org()}/test-cases/${tc.id}`)).body.testCase.version
    good(await call(P.editor, 'PATCH', `${org()}/test-cases/${tc.id}`, { version: await version(), workItems: [it.key, second.key] }))
    expect((await linesOf(P.viewer, p, it.key)).map(short)).toEqual([['Shows the price', 'not_run', [tc.key]]])
    good(await call(P.editor, 'PATCH', `${org()}/test-cases/${tc.id}`, { version: await version(), workItems: [second.key] }))
    expect((await linesOf(P.viewer, p, it.key)).map(short)).toEqual([['Shows the price', 'none', []]])
  })

  test('all or nothing: a case of another project, one that is gone, a deprecated one, no case at all, a line that is not there', async () => {
    const [p, other] = [await project(), await project()]
    const it = await item(p, { acceptance: ['Shows the price'] })
    const [mine, theirs, over] = [await aCase(p), await aCase(other), await aCase(p, { status: 'deprecated' })]
    const line = own('Shows the price')
    expect(errorOf(await change(P.editor, p, { item: it.key, line, add: [mine.key, theirs.id] }))).toEqual([404, 'not_found'])
    expect(errorOf(await change(P.editor, p, { item: it.key, line, add: [mine.key, 'TC-9999'] }))).toEqual([404, 'not_found'])
    expect(errorOf(await change(P.editor, p, { item: it.key, line, add: [mine.key, over.key] }))).toEqual([422, 'invalid_test_case'])
    expect(errorOf(await change(P.editor, p, { item: it.key, line }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await change(P.editor, p, { item: it.key, line, add: [] }))).toEqual([400, 'validation_failed'])
    const gone = await change(P.editor, p, { item: it.key, line: own('Shows another price'), add: [mine.key] })
    expect([...errorOf(gone), gone.body.error.details]).toEqual([409, 'conflict', { reason: 'reworded' }])
    expect(errorOf(await change(P.editor, p, { item: it.key, line: { criterion: '1.1', text: 'Shows the price' }, add: [mine.key] }))).toEqual([409, 'conflict'])
    expect(errorOf(await change(P.editor, p, { item: `${other.key}-1`, line, add: [mine.key] }))).toEqual([404, 'not_found'])
    expect((await linesOf(P.viewer, p, it.key)).map(short)).toEqual([['Shows the price', 'none', []]])
  })

  test('linked while somebody has the item and comes to its test next, as when a decision is taken back: neither waits for the other (#2487)', async () => {
    const p = await project()
    const i = await item(p, { acceptance: ['The cart opens'] })
    const tc = await aCase(p)
    let linked: Promise<Answer>
    await w.t.admin.begin(async (tx) => {
      await tx`set local lock_timeout = '500ms'`
      await tx`select 1 from work_items where id = ${i.id} for no key update`
      linked = change(P.editor, p, { item: i.key, line: own('The cart opens'), add: [tc.key] })
      expect(await answeredOrWaiting(w, linked)).toBe('waiting')
      await tx`select 1 from test_cases where id = ${tc.id} for no key update`
    })
    expect((await linked!).status).toBe(200)
  })

  test('two people link and take off at the same time: nobody is refused, and the last one stands', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['One', 'Two'] })
    const cases = [await aCase(p), await aCase(p), await aCase(p)]
    const all = cases.map((x) => x.key)
    const answers = await Promise.all([
      change(P.editor, p, { item: it.key, line: own('One'), add: all }),
      change(P.editor2, p, { item: it.key, line: own('One'), add: [...all].reverse() }),
      change(P.editor2, p, { item: it.key, line: own('Two'), add: all }),
      change(P.editor, p, { item: it.key, line: own('Two'), add: [all[1]!] }),
    ])
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200])
    expect((await linesOf(P.viewer, p, it.key)).map(short)).toEqual([['One', 'not_run', all], ['Two', 'not_run', all]])
    for (const x of cases) expect((await events(x.id)).filter((e) => e.field !== 'created')).toHaveLength(2)
  })
})

describe('a line that is worded anew', () => {
  beforeAll(nextMinute)
  const word = async (key: string, acceptance: string[]) => good(await call(P.editor, 'PATCH', itemPath(key), { version: (await readItem(P.editor, key)).version, description: { acceptance } }))

  test('its tests go with it and say that they are to check, until somebody says that they still fit; its old words again are its old tests', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['Shows the price of each item', 'Keeps the cart'] })
    const tc = await aCase(p)
    good(await change(P.editor, p, { item: it.key, line: own('Shows the price of each item'), add: [tc.key] }))
    await run(p, { [tc.id]: 'pass' })
    await word(it.key, ['Keeps the cart', 'Shows the price of each item in euros'])
    const [, moved] = await linesOf(P.viewer, p, it.key)
    expect(moved).toMatchObject({ text: 'Shows the price of each item in euros', state: 'to_check', counts: { active: 1, toCheck: 1, passed: 1 }, tests: [{ key: tc.key, changed: true }] })
    // the words it had: nothing to check
    await word(it.key, ['Shows the price of each item', 'Keeps the cart'])
    expect((await linesOf(P.viewer, p, it.key))[0]).toMatchObject({ state: 'passed', tests: [{ changed: false }] })
    // worded anew and looked at
    await word(it.key, ['Shows the price of each item in euros', 'Keeps the cart'])
    good(await change(P.editor, p, { item: it.key, line: own('Shows the price of each item in euros'), add: [tc.key] }))
    expect((await linesOf(P.viewer, p, it.key))[0]).toMatchObject({ state: 'passed', tests: [{ changed: false }] })
  })

  test('the only line that changed keeps its tests, whatever it says; other spaces and capital letters are the same line', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['One', 'Shows the price', 'Three'] })
    const tc = await aCase(p)
    good(await change(P.editor, p, { item: it.key, line: own('Shows the price'), add: [tc.key] }))
    await word(it.key, ['One', 'shows the  Price', 'Three'])
    expect((await linesOf(P.viewer, p, it.key))[1]).toMatchObject({ state: 'not_run', tests: [{ changed: false }] })
    await word(it.key, ['One', 'Zeigt etwas ganz anderes 🧾', 'Three'])
    expect((await linesOf(P.viewer, p, it.key))[1]).toMatchObject({ state: 'to_check', tests: [{ key: tc.key, changed: true }] })
  })

  test('a line taken out takes no other line with it, and has its tests again when it comes back', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['Shows the price', 'Keeps the cart'] })
    const tc = await aCase(p)
    good(await change(P.editor, p, { item: it.key, line: own('Shows the price'), add: [tc.key] }))
    await word(it.key, ['Keeps the cart'])
    expect((await linesOf(P.viewer, p, it.key)).map(short)).toEqual([['Keeps the cart', 'none', []]])
    await word(it.key, ['Keeps the cart', 'Sends a mail to the shopper'])
    expect((await linesOf(P.viewer, p, it.key)).map(short)).toEqual([['Keeps the cart', 'none', []], ['Sends a mail to the shopper', 'none', []]])
    await word(it.key, ['Keeps the cart', 'Shows the price'])
    expect((await linesOf(P.viewer, p, it.key)).map(short)).toEqual([['Keeps the cart', 'none', []], ['Shows the price', 'not_run', [tc.key]]])
  })

  test('two lines in the same words are one line with the same tests', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['Shows the price', 'shows the price'] })
    const tc = await aCase(p)
    good(await change(P.editor, p, { item: it.key, line: own('Shows the price'), add: [tc.key] }))
    expect((await linesOf(P.viewer, p, it.key)).map((l) => l.tests.map((t) => t.key))).toEqual([[tc.key], [tc.key]])
  })
})

describe('who ticks a line', () => {
  beforeAll(nextMinute)
  const tick = (who: Person | null, key: string, line: Record<string, unknown>, ticked = true, headers?: Record<string, string>) => call(who, 'PUT', `${itemPath(key)}/ticks`, { line, ticked }, headers)

  test('a person: with the name and the day, in the history, once; the version stays, and nothing else changes', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['One', 'Two'], specId: p.specId, requirementIds: ['1.2'] })
    expect((await readItem(P.viewer, it.key)).ticks).toBeUndefined()
    const res = good(await tick(P.editor, it.key, own('Two')))
    expect(res.body.ticks).toEqual([{ criterion: null, text: 'Two', by: { id: P.editor.userId, name: 'Eddie Editor' }, at: expect.any(String) }])
    good(await tick(P.editor2, it.key, own('Two')))
    const seen = await readItem(P.viewer, it.key)
    expect([seen.ticks[0].by.id, seen.version, seen.status]).toEqual([P.editor.userId, it.version, 'backlog'])
    good(await tick(P.editor2, it.key, { criterion: '1.2', text: 'THE SYSTEM SHALL keep the cart for 30 days' }))
    expect((await readItem(P.viewer, it.key)).ticks.map((t: { criterion: string | null }) => t.criterion)).toEqual([null, '1.2'])
    expect((await linesOf(P.viewer, p, it.key)).map((l) => l.ticked)).toEqual([false, true, true])
    good(await tick(P.editor, it.key, own('Two'), false))
    good(await tick(P.editor, it.key, own('Two'), false))
    expect((await readItem(P.viewer, it.key)).ticks).toHaveLength(1)
    expect((await itemEvents(it.id)).map((e) => [e.old, e.new, e.source, e.actor])).toEqual([
      [null, '#2', 'person', P.editor.userId],
      [null, '1.2', 'person', P.editor2.userId],
      ['#2', null, 'person', P.editor.userId],
    ])
  })

  test('who has a part of a project ticks the items of it, and those of a project they have a role on', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['One'], specId: p.specId })
    const outside = await item(p, { acceptance: ['Not theirs'] })
    const somebody = await w.signIn(uniqueEmail('part'))
    await addMember(w, A, somebody, 'editor')
    const other = await project()
    const there = await item(other, { acceptance: ['One'] })
    await w.t.db.withOrg(
      A,
      async (tx) => {
        const actor = { userId: P.owner.userId, source: 'person' as const }
        const feature = await createProjectDoc(tx, sctx, actor, p.id, { kind: 'feature', name: 'cart', title: 'Cart' })
        await setSpecFeatures(tx, sctx, actor, p.specId, [feature.id])
        await writeAreaMember(tx, { projectId: p.id, userId: somebody.userId, role: 'editor', documentIds: [feature.id], by: P.owner.userId, at: new Date(w.clock.now) })
        await putMember(tx, sctx, actor, other.id, somebody.userId, 'editor')
      },
      { userId: P.owner.userId },
    )
    good(await tick(P.editor, there.key, own('One')))
    expect((await readItem(somebody, there.key)).ticks).toHaveLength(1)
    good(await tick(somebody, there.key, own('One'), false))
    expect(good(await tick(somebody, there.key, own('One'))).body.ticks[0].by.id).toBe(somebody.userId)
    expect(good(await tick(somebody, it.key, own('One'))).body.ticks[0].by.id).toBe(somebody.userId)
    good(await tick(P.editor, outside.key, own('Not theirs')))
    expect((await tick(somebody, outside.key, own('Not theirs'), false)).status).toBe(404)
    const seen = await w.t.db.withOrg(A, (tx) => tx.named('test.ticks')<{ id: string }>`select work_item_id as id from work_item_ticks`, { userId: somebody.userId, areas: true })
    expect(seen.map((r) => r.id)).toContain(it.id)
    expect(seen.map((r) => r.id)).not.toContain(outside.id)
  })

  test('a guest of the whole project ticks a line as its Editor, and reads who ticked as its Viewer', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['One', 'Two'] })
    const [editor, viewer] = [await w.signIn(uniqueEmail('guest-editor')), await w.signIn(uniqueEmail('guest-viewer'))]
    for (const [who, role] of [[editor, 'editor'], [viewer, 'viewer']] as const)
      await guestRows(w.t.admin, { orgId: A, projectId: p.id, by: P.owner.userId, userId: who.userId, email: who.email, role, now: w.clock.now })
    expect(good(await tick(editor, it.key, own('Two'))).body.ticks[0].by.id).toBe(editor.userId)
    good(await tick(P.editor, it.key, own('One')))
    expect((await readItem(viewer, it.key)).ticks.map((t: { by: { id: string } }) => t.by.id)).toEqual([P.editor.userId, editor.userId])
    expect((await tick(viewer, it.key, own('One'), false)).status).toBe(403)
    expect(good(await tick(editor, it.key, own('Two'), false)).body.ticks).toHaveLength(1)
  })

  test('nobody else: a token of any kind, a commenter, a viewer, another organisation; and no test that passes', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['One'] })
    expect((await tick(null, it.key, own('One'), true, await mint(P.editor, ['specs:read', 'specs:write']))).status).toBe(401)
    expect((await tick(P.commenter, it.key, own('One'))).status).toBe(403)
    expect((await tick(P.viewer, it.key, own('One'))).status).toBe(403)
    expect((await tick(P.stranger, it.key, own('One'))).status).toBe(404)
    expect((await tick(P.outsider, it.key, own('One'))).status).toBe(404)
    const tc = await aCase(p)
    good(await change(P.editor, p, { item: it.key, line: own('One'), add: [tc.key] }))
    await run(p, { [tc.id]: 'pass' })
    expect((await linesOf(P.viewer, p, it.key))[0]!.state).toBe('passed')
    expect((await readItem(P.viewer, it.key)).ticks).toBeUndefined()
  })

  test('for the words that were read: other words are not ticked, the old words again are, and a line that is not there is refused', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['One', 'Two'] })
    good(await tick(P.editor, it.key, own('One')))
    const word = async (acceptance: string[]) => good(await call(P.editor, 'PATCH', itemPath(it.key), { version: (await readItem(P.editor, it.key)).version, description: { acceptance } })).body
    expect((await word(['One and a half', 'Two'])).ticks).toBeUndefined()
    expect(errorOf(await tick(P.editor, it.key, own('One')))).toEqual([409, 'conflict'])
    expect((await word(['one', 'Two'])).ticks).toHaveLength(1)
    expect(errorOf(await tick(P.editor, it.key, { criterion: '9.9', text: 'Two' }))).toEqual([409, 'conflict'])
    expect(errorOf(await tick(P.editor, it.key, own('  ')))).toEqual([400, 'validation_failed'])
  })

  test('two people at once: one tick, one line in the history', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['One'] })
    const answers = await Promise.all([tick(P.editor, it.key, own('One')), tick(P.editor2, it.key, own('One')), tick(P.owner, it.key, own('One'))])
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200])
    expect((await readItem(P.viewer, it.key)).ticks).toHaveLength(1)
    expect(await itemEvents(it.id)).toHaveLength(1)
  })
})

describe('what Cowork tried of a criterion that another item does the rest of', () => {
  test('is said to an app that asks for parts, after a change too, and to nobody else (QAL-1)', async () => {
    const p = await project()
    const it = await item(p, { specId: p.specId, requirementIds: ['1.1', '1.2'] })
    const rest = await item(p, { specId: p.specId, requirementIds: ['1.1'] })
    const [inst, repo, workspace, run, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(w.clock.now)]
    const line = (n: number, text: string) => ({ line: n, text, result: 'holds', sentence: `Saw ${n}.` })
    const lines = [line(1, `1.1 (only this item's part: ${rest.key} does the rest) WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart`), line(2, '1.2 THE SYSTEM SHALL keep the cart for 30 days')]
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type) values (${inst}, ${A}, 'github', ${`i-${inst}`}, 'acme', 'Organization')`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, private, html_url, clone_url, synced_at)
      values (${repo}, ${A}, ${inst}, 'github', ${`r-${repo}`}, ${`acme/c-${repo.slice(-8)}`}, true, 'https://github.com/acme/c', 'https://github.com/acme/c.git', now())`
    await w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
      values (${workspace}, ${A}, ${`tried-${run.slice(-8)}`}, ${P.editor.userId}, 'interactive', 'stopped', 'stopped', ${now}, 'fake', ${now})`
    await w.t.admin`
      insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, status, created_at, started_at, updated_at, finished_at)
      values (${run}, ${A}, ${p.id}, ${it.id}, ${workspace}, ${repo}, ${P.editor.userId}, 5, 'finished', ${now}, ${now}, ${now}, ${now})`
    await w.t.admin`insert into work_item_run_steps (org_id, run_id, round, step, state) values (${A}, ${run}, 1, 'try', 'done')`
    await w.t.admin`insert into work_item_run_tries (org_id, run_id, round, time, state, kind, lines, tried_at) values (${A}, ${run}, 1, 1, 'tried', 'web', ${lines}::jsonb, ${now})`

    const tried = (res: Answer) => (good(res).body.items as ItemLineTests[])[0]!.lines.map((l) => l.tried && [l.tried.result, l.tried.sentence, l.tried.part ?? false])
    expect(tried(await list(P.editor, p, [it.key]))).toEqual([null, ['holds', 'Saw 2.', false]])
    const [part, whole] = [['holds', 'Saw 1.', true], ['holds', 'Saw 2.', false]]
    expect(tried(await call(P.viewer, 'GET', `${linesPath(p)}?item=${it.key}&parts=true`))).toEqual([part, whole])
    const theCase = await aCase(p)
    const link = { item: it.key, line: { criterion: '1.2', text: 'THE SYSTEM SHALL keep the cart for 30 days' } }
    expect(tried(await change(P.editor, p, { ...link, add: [theCase.key], parts: true }))).toEqual([part, whole])
    expect(tried(await change(P.editor, p, { ...link, remove: [theCase.key] }))).toEqual([null, whole])
    // the item that does the rest was tried by nobody
    expect(tried(await call(P.editor, 'GET', `${linesPath(p)}?item=${rest.key}&parts=true`))).toEqual([null])
    expect(errorOf(await call(P.editor, 'GET', `${linesPath(p)}?item=${it.key}&parts=yes`))[0]).toBe(400)
  })
})

describe('the brief for a coding agent', () => {
  beforeAll(nextMinute)
  const brief = async (key: string) => good(await call(P.viewer, 'GET', `${itemPath(key)}?include=brief`)).body.brief as string

  test('names the tests of each line, with their last result, and those of its sub-tasks', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['Shows the price', 'Shows the tax'], specId: p.specId, requirementIds: ['1.1'] })
    const sub = await item(p, { title: 'The tax', parent: it.key, acceptance: ['Tax by country'] })
    expect(await brief(it.key)).not.toContain('Tests:')
    const [price, cart, tax] = [await aCase(p, { title: 'Price is there' }), await aCase(p, { title: 'Cart shows it', criteria: [`${p.slug}:1.1`] }), await aCase(p, { title: 'Tax', status: 'draft' })]
    good(await change(P.editor, p, { item: it.key, line: own('Shows the price'), add: [price.key] }))
    good(await change(P.editor, p, { item: sub.key, line: own('Tax by country'), add: [tax.key] }))
    await run(p, { [cart.id]: 'fail' })
    const text = await brief(it.key)
    expect(text).toContain(`- Shows the price\n  - Tests: ${price.key} Price is there (not run yet)\n- Shows the tax\n  - Tests: none yet`)
    expect(text).toContain(`show it in the cart\n  - Tests: ${cart.key} Cart shows it (failed)`)
    expect(text).toContain(`- Tax by country\n  - Tests: ${tax.key} Tax (a draft)`)
    await setTests(false)
    try {
      expect(await brief(it.key)).not.toContain('Tests:')
    } finally {
      await setTests(true)
    }
  })
})

describe('who may see and change', () => {
  beforeAll(nextMinute)

  test('viewers read; commenters too; editors link; a stranger and another organisation get 404; tokens by their scope', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['One'] })
    const tc = await aCase(p)
    const body = { item: it.key, line: own('One'), add: [tc.key] }
    for (const who of [P.viewer, P.commenter]) {
      expect((await list(who, p, [it.key])).status).toBe(200)
      expect((await change(who, p, body)).status).toBe(403)
    }
    for (const who of [P.stranger, P.outsider]) {
      expect((await list(who, p, [it.key])).status).toBe(404)
      expect((await change(who, p, body)).status).toBe(404)
    }
    expect((await call(P.outsider, 'GET', `${linesPath(p, B)}?item=${it.key}`)).status).toBe(404)
    expect((await list(null, p, [it.key])).status).toBe(401)
    const [reads, writes] = [await mint(P.editor, ['specs:read']), await mint(P.editor, ['specs:read', 'specs:write'])]
    expect((await list(null, p, [it.key], reads)).status).toBe(200)
    expect((await change(null, p, body, reads)).status).toBe(403)
    expect((await change(null, p, body, writes)).status).toBe(200)
    expect((await events(tc.id)).at(-1)!.source).not.toBe('person')
    // no row of the two tables without the organisation
    good(await call(P.editor, 'PUT', `${itemPath(it.key)}/ticks`, { line: own('One'), ticked: true }))
    const rowsOf = (orgId: string, who: Person) =>
      w.t.db.withOrg(orgId, async (tx) => [...(await tx.named('test.lines')`select org_id from test_case_item_lines`), ...(await tx.named('test.ticks')`select org_id from work_item_ticks`)], { userId: who.userId })
    expect((await rowsOf(A, P.editor)).length).toBeGreaterThan(1)
    expect(await rowsOf(B, P.outsider)).toHaveLength(0)
  })

  test('somebody with a part of the project sees how many tests a line has, and no result', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['One'], specId: p.specId, requirementIds: ['1.1'] })
    const outside = await item(p, { acceptance: ['Not theirs'] })
    const tc = await aCase(p, { criteria: [`${p.slug}:1.1`] })
    good(await change(P.editor, p, { item: it.key, line: own('One'), add: [tc.key] }))
    await run(p, { [tc.id]: 'fail' })
    await w.t.db.withOrg(
      A,
      async (tx) => {
        const actor = { userId: P.owner.userId, source: 'person' as const }
        const feature = await createProjectDoc(tx, sctx, actor, p.id, { kind: 'feature', name: 'cart', title: 'Cart' })
        await setSpecFeatures(tx, sctx, actor, p.specId, [feature.id])
        await writeAreaMember(tx, { projectId: p.id, userId: P.stranger.userId, role: 'viewer', documentIds: [feature.id], by: P.owner.userId, at: new Date(w.clock.now) })
      },
      { userId: P.owner.userId },
    )
    const res = good(await list(P.stranger, p, [it.key, outside.key]))
    expect(res.body.runs).toBe(false)
    expect((res.body.items as ItemLineTests[]).map((i) => i.key)).toEqual([it.key])
    expect((res.body.items as ItemLineTests[])[0]!.lines.map((l) => [l.state, l.counts.active, l.counts.failed, l.tests.map((t) => t.last)])).toEqual([['hidden', 1, 0, [null]], ['hidden', 1, 0, [null]]])
  })

  test('tests are off: both routes say so, the item is whole without them, and the links are there when they are on again', async () => {
    const p = await project()
    const it = await item(p, { acceptance: ['One'] })
    const tc = await aCase(p)
    good(await change(P.editor, p, { item: it.key, line: own('One'), add: [tc.key] }))
    await setTests(false)
    try {
      expect(errorOf(await list(P.editor, p, [it.key]))).toEqual([403, 'feature_disabled'])
      expect(errorOf(await change(P.editor, p, { item: it.key, line: own('One'), add: [tc.key] }))).toEqual([403, 'feature_disabled'])
      expect((await call(P.editor, 'GET', itemPath(it.key))).status).toBe(200)
      expect((await call(P.editor, 'PUT', `${itemPath(it.key)}/ticks`, { line: own('One'), ticked: true })).body.ticks).toHaveLength(1)
    } finally {
      await setTests(true)
    }
    expect((await linesOf(P.viewer, p, it.key)).map(short)).toEqual([['One', 'not_run', [tc.key]]])
  })
})

describe('forty lines', () => {
  beforeAll(nextMinute)

  test('are read in less than 50 ms, with 400 cases and 10 runs in the project', async () => {
    const criteria = Array.from({ length: 40 }, (_, i) => `${i + 1}. THE SYSTEM SHALL keep promise ${i + 1}`).join('\n')
    const p = await project(`# Requirements: Promises\n\n## Requirement 1: Promises\n\n**User Story:** As a shopper, I want promises, so that I trust the shop.\n\n### Acceptance Criteria\n\n${criteria}\n`)
    const ids = Array.from({ length: 40 }, (_, i) => `1.${i + 1}`)
    const it = await item(p, { specId: p.specId, requirementIds: ids })
    const seed = await aCase(p)
    await w.t.admin`
      insert into test_cases (id, org_id, project_id, number, title, steps, status, created_by)
      select gen_random_uuid(), ${A}, ${p.id}, 1000 + n, 'Promise ' || n, '[{"action": "Do it", "expected": "It works"}]', 'active', ${P.editor.userId} from generate_series(1, 400) n`
    await w.t.admin`
      insert into test_case_criteria (org_id, case_id, spec_id, criterion_id)
      select org_id, id, ${p.specId}, '1.' || (1 + number % 40) from test_cases where project_id = ${p.id} and id <> ${seed.id}`
    const all = (await w.t.admin`select id from test_cases where project_id = ${p.id} and id <> ${seed.id} order by number`) as Array<{ id: string }>
    for (let n = 0; n < 10; n++) {
      const made = good(await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-runs`, { name: `Run ${n}`, caseIds: all.map((x) => x.id) })).body.run
      await w.t.admin`update test_executions set result = case when random() < 0.9 then 'pass' else 'fail' end, finished_at = now() - make_interval(hours => ${10 - n}) where run_id = ${made.id}`
    }
    await w.t.admin.unsafe('analyze test_cases, test_case_criteria, test_executions, test_runs')
    const read = () => w.t.db.withOrg(A, (tx) => lineTestsOf(tx, [{ id: it.id, key: it.key, specId: p.specId, acceptance: [], requirementIds: ids }], true), { userId: P.viewer.userId })
    const answer = (await read())[0]!
    expect(answer.lines.map((l) => l.counts.active)).toEqual(Array(40).fill(10))
    const times: number[] = []
    for (let i = 0; i < 15; i++) {
      const at = performance.now()
      await read()
      times.push(performance.now() - at)
    }
    times.sort((a, b) => a - b)
    console.info(`40 lines, 400 tests, 4,000 results: median ${times[7]!.toFixed(1)} ms, slowest ${times.at(-1)!.toFixed(1)} ms`)
    expect(times[7]!).toBeLessThan(50)
  })
})
