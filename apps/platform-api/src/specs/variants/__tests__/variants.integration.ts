/**
 * SCP-10 on PostgreSQL, through HTTP and the co-editing service: a project's list of variants, who may read and change
 * it, two people who change it at once, how each variant stands, the text of one variant in every download, a test case
 * for some variants and a run for one, the copy of a project, the switch, and the records (never a name or a code: a
 * variant can be a customer). What marks say is tested in packages/spec-model/src/__tests__/variants.test.ts.
 * Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SPEC_VARIANT_LIMITS, SpecVariantCode, SpecVariantStates, SpecVariants, variantCodeKey, type SpecVariantDimension } from '@nexgile/platform-client'
import { isVariantCode, VARIANT_LIMITS, VARIANT_WORDS, variantKey } from '@nexgile/spec-model/variant-marks'
import { writeMarkdown } from '../../../../test/helpers/feature-rules.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

setDefaultTimeout(60_000)

const run = Date.now().toString(36)
/** The name of a customer: in no line of the log and in no record. */
const CUSTOMER = `Falcon ${run}`

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'orgEditor' | 'outsider' | 'supplier', Person>
type Who = keyof typeof P

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'variants')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.orgEditor = c.members.A.editor
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer', 'supplier'] as const) {
    P[who] = await w.signIn(`variants-${who}-${run}@a.test`)
    await addMember(w, A, P[who], who === 'admin' ? 'admin' : who === 'supplier' ? 'viewer' : 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  const logs = w?.lines.join('\n') ?? ''
  const records = (await w.t.admin`select action, details::text as details from audit_events where org_id = ${A} and action like 'specs.variants%'`) as Array<{ action: string; details: string }>
  const events = (await w.t.admin`select data::text as data from spec_activity where org_id = ${A} and verb = 'specs.variants.changed'`) as Array<{ data: string }>
  await w?.close()
  expect(records.length).toBeGreaterThan(2)
  for (const said of [logs, ...records.map((r) => r.details), ...events.map((e) => e.data)]) expect(said).not.toContain(CUSTOMER)
}, 60_000)

const owner = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

let keys = 0
async function aProject(): Promise<{ id: string; key: string }> {
  const key = `VA${(++keys).toString(36).toUpperCase().padStart(3, '0')}`
  const id = await inA(async (tx) => {
    const project = await createProject(tx, sctx, owner(), { name: 'Shop', key, description: '', visibility: 'private' }, { builtinSkills: false })
    for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner(), project.id, P[who].userId, who)
    return project.id
  })
  return { id, key }
}

const COUNTRIES: SpecVariantDimension = { name: 'Country', variants: [{ code: 'DE', name: 'Germany' }, { code: 'AT', name: CUSTOMER }, { code: 'FR', name: 'France' }] }
const EDITIONS: SpecVariantDimension = { name: 'Edition', variants: [{ code: 'STD', name: 'Standard' }, { code: 'PRO', name: 'Professional' }] }

const path = (projectId: string, more = '', orgId = A) => `${org(orgId)}/spec-projects/${projectId}/variants${more}`
const list = async (projectId: string, who: Who = 'viewer') => SpecVariants.parse((await w.call(P[who], 'GET', path(projectId))).body)
const put = (projectId: string, dimensions: unknown, version = 0, who: Person | null = P.editor) => w.call(who, 'PUT', path(projectId), { dimensions, version })
async function withVariants(...dimensions: SpecVariantDimension[]): Promise<{ id: string; key: string }> {
  const project = await aProject()
  expect((await put(project.id, dimensions.length > 0 ? dimensions : [COUNTRIES])).status).toBe(200)
  return project
}
const states = async (projectId: string, who: Who = 'viewer') => {
  const res = await w.call(P[who], 'GET', path(projectId, '/state'))
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
  return SpecVariantStates.parse(res.body)
}
const errorOf = (res: { status: number; body: { error?: { code: string } } }) => [res.status, res.body.error?.code]

const RULES = `# Requirements Document

### Requirement 1: Returns

**User Story:** As a customer, I want to return goods, so that I get my money back.

#### Acceptance Criteria

1. WHEN goods come back within {Days} THEN THE shop SHALL pay the price back
   _Value: Days: 14 days; DE: 30 days_
2. THE shop SHALL send a letter
   _Variants: AT_
3. THE shop SHALL charge {Fee} for the parcel
   _Value: Fee: DE: EUR 5_
4. THE shop SHALL answer
`
async function aSpec(projectId: string, markdown = RULES): Promise<{ id: string; slug: string; documentId: string }> {
  return inA(async (tx) => {
    const made = await createSpec(tx, sctx, owner(), projectId, { name: `Returns ${Bun.randomUUIDv7().slice(-5)}`, type: 'feature', flow: 'requirements-first', markdown: { requirements: markdown } })
    return { id: made.spec.id, slug: made.spec.slug, documentId: made.documents.find((d) => d.kind === 'requirements')!.id }
  })
}

async function setFlag(on: boolean): Promise<void> {
  await changeFlag(w.t.db, 'specs.variants', (before) => ({ ...(before ?? {}), enabled: true, denyOrgs: on ? [] : [A] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-10 test' })
  await w.deps.flags.refresh()
}

test('the client knows the same codes and limits as the marks', () => {
  expect(VARIANT_LIMITS).toMatchObject(SPEC_VARIANT_LIMITS)
  const words = Object.values(VARIANT_WORDS).flatMap((v) => [v.not, v.all])
  for (const text of ['DE', 'de', 'at-1', 'A.B_c', '日本', 'Österreich', 'é', '1', '-a', 'a-', 'a b', '', 'a,b', 'a+b', 'a:b', '🙂', 'x'.repeat(20), 'x'.repeat(21), 'tous', 'except', 'Außer', 'NOT', 'nothing', ...words, ...words.map((x) => x.toUpperCase())]) {
    expect([text, SpecVariantCode.safeParse(text).success]).toEqual([text, isVariantCode(text)])
    expect(variantCodeKey(` ${text}  x`)).toBe(variantKey(` ${text}  x`))
  }
})

describe('the list', () => {
  test('a project has none at first; an editor writes it, everyone with a role reads it', async () => {
    const project = await aProject()
    expect(await list(project.id)).toEqual({ enabled: true, dimensions: [], version: 0 })
    const saved = await put(project.id, [{ name: '  Country ', variants: [{ code: ' DE ', name: ' Germany  (north) ' }] }, EDITIONS])
    expect(saved.body).toEqual({ enabled: true, dimensions: [{ name: 'Country', variants: [{ code: 'DE', name: 'Germany (north)' }] }, EDITIONS], version: 1 })
    for (const who of ['owner', 'admin', 'editor', 'commenter', 'viewer'] as const) expect((await list(project.id, who)).version).toBe(1)
    // an empty list takes them away
    expect((await put(project.id, [], 1)).body).toEqual({ enabled: true, dimensions: [], version: 2 })
    expect(await states(project.id)).toEqual({ items: [], documents: [], unread: 0 })
  })

  test('who may do what', async () => {
    const project = await withVariants()
    const seen: Record<string, unknown[]> = {}
    for (const who of ['owner', 'admin', 'editor', 'commenter', 'viewer', 'orgEditor', 'outsider'] as const) {
      const read = await w.call(P[who], 'GET', path(project.id))
      const state = await w.call(P[who], 'GET', path(project.id, '/state'))
      const changed = await put(project.id, [COUNTRIES, EDITIONS], (await list(project.id)).version, P[who])
      seen[who] = [read.status, state.status, changed.status]
    }
    const no = await Promise.all([w.call(null, 'GET', path(project.id)), w.call(null, 'GET', path(project.id, '/state')), put(project.id, [], 1, null)])
    expect(seen).toEqual({
      owner: [200, 200, 200],
      admin: [200, 200, 200],
      editor: [200, 200, 200],
      commenter: [200, 200, 403],
      viewer: [200, 200, 403],
      orgEditor: [404, 404, 404],
      outsider: [404, 404, 404],
    })
    expect(no.map((r) => r.status)).toEqual([401, 401, 401])
    // under their own organisation somebody else's project is not there either
    expect((await w.call(P.outsider, 'GET', path(project.id, '', c.orgB.id))).status).toBe(404)
  })

  test('two people who change it at once: the second is told what it is now, and the same list again is no change', async () => {
    const project = await withVariants()
    expect((await put(project.id, [EDITIONS], 1, P.owner)).body.version).toBe(2)
    const late = await put(project.id, [COUNTRIES, EDITIONS], 1)
    expect(errorOf(late)).toEqual([409, 'version_conflict'])
    expect(late.body.error.details.current).toEqual({ dimensions: [EDITIONS], version: 2 })
    // a second click, or a request that is sent again
    expect((await put(project.id, [EDITIONS], 1, P.owner)).body).toMatchObject({ version: 2, dimensions: [EDITIONS] })
    const both = await Promise.all([put(project.id, [COUNTRIES], 2), put(project.id, [COUNTRIES, EDITIONS], 2, P.owner)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect((await list(project.id)).version).toBe(3)
  })

  test('what is no list', async () => {
    const project = await aProject()
    const one = (variants: unknown, name: unknown = 'Country') => [{ name, variants }]
    const many = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ code: `C${from + i}`, name: `Country ${from + i}` }))
    for (const [why, dimensions] of [
      ['three dimensions', [COUNTRIES, EDITIONS, { name: 'Size', variants: many(1) }]],
      ['a dimension without variants', one([])],
      ['two of one name', [COUNTRIES, { name: 'COUNTRY', variants: many(1) }]],
      ['a code twice', one([{ code: 'DE', name: 'Germany' }, { code: 'de', name: 'Dresden' }])],
      ['a name twice in one list', one([{ code: 'DE', name: 'Germany' }, { code: 'D2', name: ' GERMANY' }])],
      ['a code in both dimensions', [COUNTRIES, { name: 'Edition', variants: [{ code: 'De', name: 'Deluxe' }] }]],
      ['51 variants', one(many(51))],
      ['51 variants in two dimensions', [{ name: 'Country', variants: many(26) }, { name: 'Edition', variants: many(25, 30) }]],
      ['a code with a comma', one([{ code: 'DE,AT', name: 'Both' }])],
      ['a word of the marks', one([{ code: 'Not', name: 'Norway' }])],
      ['a long code', one([{ code: 'x'.repeat(21), name: 'x' }])],
      ['no name', one([{ code: 'DE', name: '  ' }])],
      ['a long name', one([{ code: 'DE', name: 'x'.repeat(101) }])],
      ['two lines', one([{ code: 'DE', name: 'Ger\nmany' }])],
      ['a hidden direction', one([{ code: 'DE', name: 'Ger\u202emany' }])],
      ['a long dimension', one(many(1), 'x'.repeat(61))],
    ] as const) expect([why, errorOf(await put(project.id, dimensions))]).toEqual([why, [400, 'validation_failed']])
    expect((await list(project.id)).version).toBe(0)
    // the most there can be, in other scripts
    const most = [{ name: '国'.repeat(60), variants: Array.from({ length: 50 }, (_, i) => ({ code: `${'国'.repeat(17)}${i + 10}`, name: `${'🙂'.repeat(40)} Ö ${i}` })) }]
    expect((await put(project.id, most)).status).toBe(200)
    expect((await list(project.id)).dimensions).toEqual(most)
  })
})

describe('how each variant stands', () => {
  test('its rules, the values it lacks, and the documents with marks', async () => {
    const project = await withVariants()
    const spec = await aSpec(project.id)
    await aSpec(project.id, '# Requirements\n\nNo marks: _Variants_ and {x}.\n')
    const now = await states(project.id)
    expect(now.items.map(({ code, rulesOnly, rulesNot, missing }) => ({ code, rulesOnly, rulesNot, missing }))).toEqual([
      { code: 'DE', rulesOnly: 0, rulesNot: 1, missing: 0 },
      { code: 'AT', rulesOnly: 1, rulesNot: 0, missing: 1 },
      { code: 'FR', rulesOnly: 0, rulesNot: 1, missing: 1 },
    ])
    expect(now.documents).toMatchObject([{ id: spec.documentId, kind: 'requirements', specSlug: spec.slug, name: null, rules: 3, errors: 1 }])
    expect(now.unread).toBe(0)
  })

  test('a document that nobody may see any more is not counted', async () => {
    const project = await withVariants()
    const spec = await aSpec(project.id)
    await w.t.admin`update specs set deleted_at = now() where id = ${spec.id}`
    expect((await states(project.id)).documents).toEqual([])
    // IMP-11: a retired feature is no part of a variant
    const id = await inA(async (tx) => {
      const doc = await createProjectDoc(tx, sctx, owner(), project.id, { kind: 'feature', name: 'returns', title: 'Returns' })
      await writeMarkdown(tx, doc.id, '# Returns\n\n## Requirements\n\n- REQ-RET-001 THE shop SHALL send a letter\n  _Variants: AT_\n')
      return doc.id
    })
    expect((await states(project.id)).documents).toHaveLength(1)
    await w.t.admin`update spec_documents set retired_at = now(), lock = 'approved' where id = ${id}`
    expect(await states(project.id)).toMatchObject({ documents: [], items: [{ rulesNot: 0, missing: 0 }, { rulesOnly: 0, missing: 0 }, { rulesNot: 0, missing: 0 }] })
  })
})

describe('the text of one variant', () => {
  const markdown = (documentId: string, query = '', who: Person | null = P.viewer) => w.call(who, 'GET', `${org()}/documents/${documentId}/markdown${query}`)

  test('its own rules and values; the whole text stays byte for byte as it is written', async () => {
    const project = await withVariants(COUNTRIES, EDITIONS)
    const { documentId } = await aSpec(project.id)
    const whole = await markdown(documentId)
    expect(whole.text).toBe(RULES)
    const de = await markdown(documentId, '?variant=DE&download=1')
    expect(de.text).toContain('within 30 days THEN')
    expect(de.text).toContain('charge EUR 5 for the parcel')
    expect(de.text).not.toMatch(/letter|_Variants|_Value/)
    // after a rule that is left out the numbers go on as they are
    expect(de.text).toContain('\n3) THE shop SHALL charge')
    expect(de.headers.get('content-disposition')).toContain('-de.md')
    expect(de.headers.get('etag')).not.toBe(whole.headers.get('etag'))
    const both = await markdown(documentId, '?variant=pro,at&download=1')
    expect(both.text).toContain('within 14 days THEN')
    expect(both.text).toContain('SHALL send a letter')
    expect(both.text).toContain('charge [Fee: no value for AT · PRO] for')
    expect(both.headers.get('content-disposition')).toContain('-at-pro.md')
  })

  test('the file of a feature is called like the feature, with the code in the letters it is written in', async () => {
    const project = await withVariants({ name: 'Country', variants: [{ code: 'DE', name: 'Germany' }, { code: '日本', name: 'Japan' }] })
    const id = await inA(async (tx) => (await createProjectDoc(tx, sctx, owner(), project.id, { kind: 'feature', name: 'returns', title: 'Returns' })).id)
    const nameOf = async (query: string) => (await markdown(id, query)).headers.get('content-disposition')
    expect(await nameOf('?download=1')).toBe(`attachment; filename="returns.md"; filename*=UTF-8''returns.md`)
    expect(await nameOf('?variant=DE&download=1')).toBe(`attachment; filename="returns-de.md"; filename*=UTF-8''returns-de.md`)
    expect(await nameOf(`?variant=${encodeURIComponent('日本')}&download=1`)).toBe(`attachment; filename="returns-__.md"; filename*=UTF-8''returns-${encodeURIComponent('日本')}.md`)
  })

  test('a variant that the project does not have, and more than one of a dimension', async () => {
    const project = await withVariants(COUNTRIES, EDITIONS)
    const { documentId } = await aSpec(project.id)
    for (const query of ['XX', 'DE,AT', 'DE,PRO,FR', ',', '%F0%9F%99%82']) expect([query, errorOf(await markdown(documentId, `?variant=${query}`))]).toEqual([query, [400, 'validation_failed']])
    const without = await aSpec((await aProject()).id)
    expect(errorOf(await markdown(without.documentId, '?variant=DE'))).toEqual([400, 'validation_failed'])
  })

  test('one file with every document of a spec', async () => {
    const project = await withVariants()
    const { id } = await aSpec(project.id)
    const combined = (more: string) => w.call(P.viewer, 'GET', `${org()}/spec-projects/${project.id}/download/combined?module=specs&specIds=${id}${more}`)
    const [whole, at] = [await combined(''), await combined('&variant=AT')]
    expect([whole.status, at.status]).toEqual([200, 200])
    expect(whole.text).toContain('_Variants: AT_')
    expect(at.text).toContain('SHALL send a letter')
    expect(at.text).not.toContain('_Variants')
    expect(at.headers.get('content-disposition')).toContain('-at.md')
    expect(errorOf(await combined('&variant=XX'))).toEqual([400, 'validation_failed'])
  })

  test('somebody with a part of the project reads the documents of the part, and learns of no variant', async () => {
    const project = await withVariants()
    const feature = await inA((tx) => createProjectDoc(tx, sctx, owner(), project.id, { kind: 'feature', name: 'returns', title: 'Returns', markdown: '# Returns\n\n## Requirements\n\n- A letter.\n  _Variants: AT_\n' }))
    const given = await w.call(P.owner, 'PUT', `${org()}/spec-projects/${project.id}/area-members/${P.supplier.userId}`, { role: 'viewer', documentIds: [feature.id] })
    expect({ status: given.status, error: given.body.error }).toEqual({ status: 200, error: undefined })
    expect((await markdown(feature.id, '', P.supplier)).status).toBe(200)
    expect((await markdown(feature.id, '?variant=AT')).text).not.toContain('_Variants')
    // the names can be of other customers: for them the project has none
    expect(errorOf(await markdown(feature.id, '?variant=AT', P.supplier))).toEqual([400, 'validation_failed'])
    for (const more of ['', '/state']) expect((await w.call(P.supplier, 'GET', path(project.id, more))).status).toBe(404)
    const rows = await w.t.db.withOrg(A, (tx) => tx.named('test.rows')`select 1 from spec_project_variants where project_id = ${project.id}`, { userId: P.supplier.userId })
    expect(rows).toHaveLength(0)
  })
})

describe('test cases and runs', () => {
  const casesPath = (projectId: string) => `${org()}/spec-projects/${projectId}/test-cases`
  const aCase = async (projectId: string, title: string, variants?: unknown) => {
    const res = await w.call(P.editor, 'POST', casesPath(projectId), { title, steps: [{ action: 'Go', expected: 'It works' }], status: 'active', ...(variants === undefined ? {} : { variants }) })
    expect({ status: res.status, error: res.body.error }).toEqual({ status: 201, error: undefined })
    return res.body.testCase as { id: string; key: string; version: number; variants: unknown; variantResults: unknown[] }
  }
  const aRun = (projectId: string, body: Record<string, unknown>) => w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/test-runs`, { name: 'Release', ...body })
  const executions = async (runId: string) => (await w.call(P.viewer, 'GET', `${org()}/test-runs/${runId}/executions`)).body.items as Array<{ id: string; caseTitle: string; version: number }>

  test('a case is for all, for some or for all but some; the codes are written as the project has them', async () => {
    const project = await withVariants(COUNTRIES, EDITIONS)
    const all = await aCase(project.id, 'Everywhere')
    const some = await aCase(project.id, 'A letter', { kind: 'only', codes: ['pro', 'at'] })
    const not = await aCase(project.id, 'No letter', { kind: 'not', codes: ['AT'] })
    expect([all.variants, some.variants, not.variants]).toEqual([null, { kind: 'only', codes: ['AT', 'PRO'] }, { kind: 'not', codes: ['AT'] }])
    const refused = await w.call(P.editor, 'POST', casesPath(project.id), { title: 'x', variants: { kind: 'only', codes: ['XX'] } })
    expect(errorOf(refused)).toEqual([422, 'invalid_test_case'])
    const listed = async (query: string) => ((await w.call(P.viewer, 'GET', `${casesPath(project.id)}?${query}`)).body.items as Array<{ title: string }>).map((x) => x.title).sort()
    expect(await listed('')).toHaveLength(3)
    expect(await listed('variant=AT')).toEqual(['A letter', 'Everywhere'])
    expect(await listed('variant=DE')).toEqual(['Everywhere', 'No letter'])
    expect(await listed('variant=AT,STD')).toEqual(['Everywhere'])
    expect(errorOf(await w.call(P.viewer, 'GET', `${casesPath(project.id)}?variant=XX`))).toEqual([400, 'validation_failed'])
    // changed, taken away, and in the history
    const change = (variants: unknown, version: number) => w.call(P.editor, 'PATCH', `${org()}/test-cases/${some.id}`, { variants, version })
    const changed = await change({ kind: 'only', codes: ['FR'] }, some.version)
    expect(changed.body.testCase?.variants ?? changed.body).toEqual({ kind: 'only', codes: ['FR'] })
    const cleared = await change(null, changed.body.testCase.version)
    expect(cleared.body.testCase?.variants).toBeNull()
    const history = (await w.call(P.viewer, 'GET', `${org()}/test-cases/${some.id}/history`)).body.items as Array<{ field: string }>
    expect(history.filter((h) => h.field === 'variants')).toHaveLength(2)
  })

  test('a run for one variant takes its cases and names the others, and each case has a result for each variant', async () => {
    const project = await withVariants()
    const everywhere = await aCase(project.id, 'Everywhere')
    const letter = await aCase(project.id, 'A letter', { kind: 'only', codes: ['AT'] })
    const caseIds = [everywhere.id, letter.id]
    const inDe = await aRun(project.id, { caseIds, variant: ['de'] })
    expect(inDe.status).toBe(201)
    expect(inDe.body.run.variant).toEqual(['DE'])
    expect(inDe.body.skipped).toEqual([{ caseId: letter.id, key: letter.key, reason: 'other_variant' }])
    const inAt = await aRun(project.id, { caseIds, variant: ['AT'] })
    expect(inAt.body.skipped).toEqual([])
    const plain = await aRun(project.id, { caseIds })
    expect(plain.body.run.variant).toEqual([])
    const result = async (runId: string, caseTitle: string, value: 'pass' | 'fail') => {
      const e = (await executions(runId)).find((x) => x.caseTitle === caseTitle)!
      const res = await w.call(P.editor, 'PATCH', `${org()}/test-executions/${e.id}`, { result: value, version: e.version, ...(value === 'fail' ? { comment: 'It breaks' } : {}) })
      expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
    }
    await result(inDe.body.run.id, 'Everywhere', 'pass')
    await result(inAt.body.run.id, 'Everywhere', 'fail')
    await result(inAt.body.run.id, 'A letter', 'pass')
    await result(plain.body.run.id, 'Everywhere', 'pass')
    const read = (await w.call(P.viewer, 'GET', `${org()}/test-cases/${everywhere.id}`)).body.testCase as { variantResults: Array<{ variant: string[]; result: string; runId: string }> }
    expect(read.variantResults.map((r) => [r.variant, r.result, r.runId]).sort()).toEqual([[['AT'], 'fail', inAt.body.run.id], [['DE'], 'pass', inDe.body.run.id]])
    const tests = Object.fromEntries((await states(project.id)).items.map((i) => [i.code, i.tests]))
    expect(tests).toEqual({
      DE: { cases: 1, pass: 1, fail: 0, other: 0, untested: 0 },
      AT: { cases: 2, pass: 1, fail: 1, other: 0, untested: 0 },
      FR: { cases: 1, pass: 0, fail: 0, other: 0, untested: 1 },
    })
    // the newer run counts
    w.clock.now += 61_000
    const again = await aRun(project.id, { caseIds, variant: ['AT'] })
    await result(again.body.run.id, 'Everywhere', 'pass')
    expect((await states(project.id)).items[1]!.tests).toEqual({ cases: 2, pass: 2, fail: 0, other: 0, untested: 0 })
    expect(errorOf(await aRun(project.id, { caseIds, variant: ['XX'] }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await aRun(project.id, { caseIds, variant: ['DE', 'AT'] }))).toEqual([400, 'validation_failed'])
    // later cases follow the run's variant too
    const added = await w.call(P.editor, 'POST', `${org()}/test-runs/${inDe.body.run.id}/cases`, { caseIds: [letter.id] })
    expect(added.body.skipped ?? added.body).toEqual([{ caseId: letter.id, key: letter.key, reason: 'other_variant' }])
  })
})

test('a copied project has the variants that the marks of its documents name', async () => {
  const project = await withVariants(COUNTRIES, EDITIONS)
  const marked = '# Rules\n\n## Rules\n\n- REQ-RUL-001: A shop opens at nine.\n\n  _Variants: DE_\n'
  await inA((tx) => createProjectDoc(tx, sctx, owner(), project.id, { kind: 'feature', name: 'rules', title: 'Rules', markdown: marked }))
  const copy = async (parts: string[], key: string) => {
    const res = await w.call(P.owner, 'POST', `${org()}/spec-projects/${project.id}/copy`, { name: 'Copy', key, visibility: 'private', parts })
    expect({ status: res.status, error: res.body.error }).toEqual({ status: 201, error: undefined })
    return (res.body.project ?? res.body).id as string
  }
  const listOf = async (parts: string[], key: string) => list(await copy(parts, key), 'owner')
  const features = await copy(['features'], 'VCA')
  expect(await list(features, 'owner')).toEqual({ enabled: true, dimensions: [COUNTRIES, EDITIONS], version: 1 })
  const [text] = await inA((tx) => tx.named('test.copied_feature')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and project_id = ${features} and kind = 'feature'`)
  expect(text!.markdown).toContain('  _Variants: DE_')
  expect((await listOf(['settings', 'product'], 'VCB')).dimensions).toEqual([COUNTRIES, EDITIONS])
  expect((await listOf(['labels'], 'VCC')).dimensions).toEqual([])
})

test('while the switch is off the list and the marks stay, and nobody changes or uses them', async () => {
  const project = await withVariants()
  const { id, documentId } = await aSpec(project.id)
  await setFlag(false)
  try {
    expect(await list(project.id)).toEqual({ enabled: false, dimensions: [COUNTRIES], version: 1 })
    const off = [403, 'feature_disabled']
    expect(errorOf(await put(project.id, [], 1))).toEqual(off)
    expect(errorOf(await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/markdown?variant=DE`))).toEqual(off)
    expect(errorOf(await w.call(P.viewer, 'GET', `${org()}/spec-projects/${project.id}/download/combined?module=specs&specIds=${id}&variant=DE`))).toEqual(off)
    expect(errorOf(await w.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/test-cases`, { title: 'x', variants: { kind: 'only', codes: ['DE'] } }))).toEqual(off)
    expect(errorOf(await w.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/test-runs`, { name: 'x', caseIds: [crypto.randomUUID()], variant: ['DE'] }))).toEqual(off)
    expect((await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/markdown`)).text).toBe(RULES)
    // the checks take the marks for words
    const checks = await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/checks`)
    expect(checks.status).toBe(200)
    expect(checks.text).not.toContain('specs.variants.checks')
  } finally {
    await setFlag(true)
  }
  const checks = await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/checks`)
  expect(checks.text).toContain('specs.variants.checks.missing')
})
