/**
 * SPC-08 step 8 through HTTP on PostgreSQL: the checks routes. For every requirements and bugfix sample of SPC-15's
 * corpus, stored as a spec's document, the route returns the same codes and lines as `runSpecChecks` on the text the
 * browser serializes from it (AC10); the roles and another organisation (AC11, AC16); the 61st call of a minute (AC16);
 * hostile front matter answered in time (AC14, C20); the credential check naming the rule, never the value; the cache
 * by revision; a run stopped after 2 s answering 503 with `Retry-After: 5` and nothing kept; and the time of a 200 KB
 * document on a cache miss (p95 under 300 ms over 20 calls). The traceability route (step 7): "12 of 14 criteria
 * covered" with the two others the `SPEC104` findings (AC9), its readers, another organisation's 404 and its own 61st
 * call (AC16), and one run answering both routes. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { SpecChecksResult, SpecTraceabilityResult } from '@nexgile/platform-client'
import { roundTrip } from '@nexgile/spec-editor'
import { runSpecChecks, type SpecCheckDocumentKind } from '@nexgile/spec-model/checks'
import { newProjectDocMarkdown } from '@nexgile/spec-model/project-docs'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { closeSpecsChecks } from '../checks/handlers.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

const CORPUS = join(import.meta.dir, '../../../../../packages/spec-editor/src/__fixtures__/corpus')

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'chk')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`chk-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  closeSpecsChecks()
  await w?.close()
})

// 60 calls a minute a person: every test starts in a new minute
beforeEach(() => {
  w.clock.now += 61_000
})

let keys = 0
const nextKey = () => `CK${(++keys).toString(36).toUpperCase().padStart(3, '0')}`
const owner = () => ({ userId: P.owner.userId, source: 'person' as const })

async function aProject(): Promise<string> {
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner(), { name: 'Checks', key: nextKey(), description: 'SPC-08', visibility: 'private' })
      for (const who of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner(), project.id, P[who].userId, who)
      return project.id
    },
    { userId: P.owner.userId },
  )
}

async function aSpec(projectId: string, type: 'feature' | 'bugfix', name = `Spec ${type} ${Date.now().toString(36)}`) {
  w.clock.now += 3_601_000
  return w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, owner(), projectId, { name, type }), { userId: P.owner.userId })
}

/** Writes a document's Markdown as the co-editing write path stores it: a new revision. */
async function store(documentId: string, markdown: string) {
  const sha = new Bun.CryptoHasher('sha256').update(markdown).digest('hex')
  await w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sha}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${documentId}`
}

async function storedDocs(specId: string) {
  return (await w.t.admin`select id, kind, markdown from spec_documents where spec_id = ${specId} and deleted_at is null and kind <> 'system_design'`) as Array<{ id: string; kind: SpecCheckDocumentKind; markdown: string }>
}

const checksOf = (who: Person | null, specId: string, headers?: Record<string, string>) => w.call(who, 'GET', `${org()}/specs/${specId}/checks`, undefined, headers)
const traceOf = (who: Person | null, specId: string) => w.call(who, 'GET', `${org()}/specs/${specId}/traceability`)
const docChecksOf = (who: Person | null, documentId: string, headers?: Record<string, string>) => w.call(who, 'GET', `${org()}/documents/${documentId}/checks`, undefined, headers)
const codesAndLines = (findings: Array<{ code: string; line: number; file: string; source: string }>) => findings.filter((f) => f.source !== 'secret').map((f) => `${f.file}:${f.line}:${f.code}`)

function corpus(kind: 'requirements' | 'bugfix'): Array<{ name: string; markdown: string }> {
  const out: Array<{ name: string; markdown: string }> = []
  for (const folder of readdirSync(CORPUS).sort()) {
    const path = join(CORPUS, folder, `${kind}.md`)
    try {
      if (statSync(path).isFile()) out.push({ name: `${folder}/${kind}.md`, markdown: readFileSync(path, 'utf8') })
    } catch {
      // no such file in this folder
    }
  }
  return out
}

describe('the checks route gives what the browser gives (AC10)', () => {
  test('for every requirements and bugfix sample of the corpus: the same codes and lines', async () => {
    const projectId = await aProject()
    let compared = 0
    for (const type of ['feature', 'bugfix'] as const) {
      const kind = type === 'feature' ? 'requirements' : 'bugfix'
      const { spec, documents } = await aSpec(projectId, type)
      const target = documents.find((d) => d.kind === kind)!
      for (const sample of corpus(kind)) {
        await store(target.id, sample.markdown)
        w.clock.now += 1_100
        const res = await checksOf(P.viewer, spec.id)
        expect({ sample: sample.name, status: res.status }).toEqual({ sample: sample.name, status: 200 })
        expect(SpecChecksResult.safeParse(res.body).success).toBe(true)
        // the browser checks the text its editor serializes from the stored Markdown
        const browser = runSpecChecks(
          (await storedDocs(spec.id)).map((d) => ({ kind: d.kind, markdown: roundTrip(d.markdown, d.kind) })),
          { name: spec.slug, type },
        )
        expect({ sample: sample.name, findings: codesAndLines(res.body.findings) }).toEqual({ sample: sample.name, findings: codesAndLines(browser.findings) })
        expect(res.body.documents.find((d: { id: string }) => d.id === target.id)).toBeDefined()
        compared++
      }
    }
    expect(compared).toBeGreaterThan(30)
  })
})

describe('who may read the checks (AC11, AC16)', () => {
  test('every role of the project reads them; another organisation gets 404; no session 401', async () => {
    const projectId = await aProject()
    const { spec, documents } = await aSpec(projectId, 'feature')
    for (const who of ['owner', 'editor', 'commenter', 'viewer'] as const) {
      expect({ who, status: (await checksOf(P[who], spec.id)).status }).toEqual({ who, status: 200 })
      expect({ who, status: (await docChecksOf(P[who], documents[0]!.id)).status }).toEqual({ who, status: 200 })
    }
    const outsider = await checksOf(P.outsider, spec.id)
    expect({ status: outsider.status, code: outsider.body.error?.code }).toEqual({ status: 404, code: 'not_found' })
    expect((await docChecksOf(P.outsider, documents[0]!.id)).status).toBe(404)
    // B's own organisation in the address, A's spec: still not found
    expect((await w.call(P.outsider, 'GET', `${org(c.orgB.id)}/specs/${spec.id}/checks`)).status).toBe(404)
    expect((await checksOf(null, spec.id)).status).toBe(401)
    expect((await w.call(P.viewer, 'GET', `${org()}/specs/00000000-0000-4000-8000-000000000000/checks`)).status).toBe(404)
  })

  test('the 61st call of a minute by one person answers 429 with Retry-After; the next minute answers again', async () => {
    const projectId = await aProject()
    const { spec } = await aSpec(projectId, 'feature')
    w.clock.now += 61_000
    const statuses: number[] = []
    let last: Awaited<ReturnType<typeof checksOf>> | null = null
    for (let i = 0; i < 61; i++) {
      last = await checksOf(P.editor, spec.id)
      statuses.push(last.status)
    }
    expect(statuses.slice(0, 60).every((s) => s === 200)).toBe(true)
    expect(last!.status).toBe(429)
    expect(last!.body.error.code).toBe('rate_limited')
    expect(Number(last!.headers.get('retry-after'))).toBeGreaterThan(0)
    // another person has their own minute
    expect((await checksOf(P.viewer, spec.id)).status).toBe(200)
    w.clock.now += 61_000
    expect((await checksOf(P.editor, spec.id)).status).toBe(200)
  })
})

describe('product and steering documents', () => {
  async function aSteeringDoc(projectId: string, markdown: string) {
    const doc = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, owner(), projectId, { kind: 'steering', name: `s-${Date.now().toString(36)}-${++keys}`, title: 'Steering' }), { userId: P.owner.userId })
    await store(doc.id, markdown)
    return doc.id
  }

  test('AC14 and C20: an alias chain, 20 KB of front matter and hostile YAML answer in under 2 s with the front matter warning', async () => {
    const projectId = await aProject()
    const anchors = ['a: &a0 [x, x, x, x, x, x, x, x, x, x]']
    for (let i = 1; i < 10; i++) anchors.push(`b${i}: &a${i} [${Array.from({ length: 10 }, () => `*a${i - 1}`).join(', ')}]`)
    const chain = `---\ninclusion: always\n${anchors.join('\n')}\n---\n\n# Tech\n`
    const big = `---\ninclusion: always\ndescription: "${'x'.repeat(20_000)}"\n---\n\n# Tech\n`
    // a tag the YAML must not run and 500 nested lists: under 16 KB, so it is parsed (and found not to be front matter)
    const hostile = `---\ninclusion: auto\nrun: !!js/function 'function () { return 1 }'\ndeep: ${'['.repeat(500)}${']'.repeat(500)}\n---\n\n# Tech\n`
    // the same with a 250 KB line (a product document holds at most 256 KB): past 16 KB, so it is never parsed
    const long = `---\ninclusion: auto\nrun: !!js/function 'function () { return 1 }'\ndeep: ${'['.repeat(500)}${']'.repeat(500)}\nlong: ${'y'.repeat(250_000)}\n---\n\n# Tech\n`
    for (const [name, markdown, code] of [
      ['alias chain', chain, 'SPEC_FRONT_MATTER_COMPLEX'],
      ['20 KB', big, 'SPEC_FRONT_MATTER_COMPLEX'],
      ['hostile', hostile, 'SPEC_FRONT_MATTER_INVALID'],
      ['hostile with a 250 KB line', long, 'SPEC_FRONT_MATTER_COMPLEX'],
    ] as const) {
      const id = await aSteeringDoc(projectId, markdown)
      const started = performance.now()
      const res = await docChecksOf(P.viewer, id)
      const ms = performance.now() - started
      expect({ name, status: res.status, fast: ms < 2000 }).toEqual({ name, status: 200, fast: true })
      expect({ name, codes: res.body.findings.map((f: { code: string }) => f.code) }).toEqual({ name, codes: expect.arrayContaining([code]) })
      expect(res.text.length).toBeLessThan(20_000)
    }
  })

  test('auto without a description, the starter text, and a credential named by its rule only', async () => {
    const projectId = await aProject()
    const auto = await aSteeringDoc(projectId, '---\ninclusion: auto\n---\n\n# Tech\n')
    expect((await docChecksOf(P.commenter, auto)).body.findings.map((f: { code: string }) => f.code)).toEqual(['SPEC_FRONT_MATTER_DESCRIPTION'])
    const clean = await aSteeringDoc(projectId, newProjectDocMarkdown('steering', 'Tech'))
    expect((await docChecksOf(P.commenter, clean)).body.findings).toEqual([])
    const token = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'
    const leaky = await aSteeringDoc(projectId, `---\ninclusion: always\n---\n\n# Tech\n\nDeploy with ${token}.\n`)
    const res = await docChecksOf(P.commenter, leaky)
    expect(res.body.findings.map((f: { code: string; line: number }) => `${f.code}@${f.line}`)).toEqual(['SPEC_SECRET@7'])
    expect(res.text).not.toContain(token)
    expect(res.text).not.toContain(token.slice(4, 20))
  })
})

describe('the page of a feature (DPH-1)', () => {
  const flip = async (isOn: boolean) => {
    await changeFlag(w.t.db, 'specs.full_depth', () => ({ enabled: true, percent: 100, ...(isOn ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'DPH-1 test' })
    await w.deps.flags.refresh()
  }

  test('its requirements are checked as those of a spec where the switch is on, and not where it is off, also right after it was turned', async () => {
    const projectId = await aProject()
    const doc = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, owner(), projectId, { kind: 'feature', name: `f-${++keys}`, title: 'Reserve a tool' }), { userId: P.owner.userId })
    await store(doc.id, '# Reserve a tool\n\n## Requirements\n\n### REQ-RT-001: Reserve a tool\n\n**User Story:** As a customer, I want to reserve a tool, so that it is there when I come.\n\n#### Acceptance Criteria\n\n1. WHEN a customer reserves a tool THEN THE shop SHALL quickly confirm it\n2. IF the tool is out THEN the shop refuses, etc.\n')
    const said = async () => {
      const res = await docChecksOf(P.viewer, doc.id)
      expect(res.status).toBe(200)
      return SpecChecksResult.parse(res.body).findings.map((f) => `${f.code} ${f.file}@${f.line}`)
    }
    try {
      await flip(true)
      expect(await said()).toEqual(expect.arrayContaining(['ANALYZE_AMBIGUITY feature@11', 'EARS_FORM feature@12', 'ANALYZE_AMBIGUITY feature@12']))
      await flip(false)
      expect(await said()).toEqual([])
      await flip(true)
      expect((await said()).length).toBeGreaterThan(2)
    } finally {
      await flip(true)
    }
  })
})

describe('the cache and the 2 s stop', () => {
  const metric = (name: string) => {
    const m = new RegExp(`^${name.replace(/[{}"=]/g, (ch) => `\\${ch}`)} (\\d+)$`, 'm').exec(w.deps.metrics.registry.render())
    return m ? Number(m[1]) : 0
  }

  test('a revision is checked once; a new revision is checked again', async () => {
    const projectId = await aProject()
    const { spec, documents } = await aSpec(projectId, 'feature')
    const hits = () => metric('specs_checks_cache_total{result="hit"}')
    const misses = () => metric('specs_checks_cache_total{result="miss"}')
    const [h0, m0] = [hits(), misses()]
    await checksOf(P.viewer, spec.id)
    await checksOf(P.editor, spec.id)
    expect([hits() - h0, misses() - m0]).toEqual([1, 1])
    const requirements = documents.find((d) => d.kind === 'requirements')!
    await store(requirements.id, '# Requirements Document\n\n### Requirement 1: X\n\n#### Acceptance Criteria\n\n1. the system should respond fast\n')
    const after = await checksOf(P.viewer, spec.id)
    expect(misses() - m0).toBe(2)
    expect(after.body.findings.some((f: { code: string; line: number }) => f.code === 'EARS_FORM' && f.line === 7)).toBe(true)
    expect(after.body.documents.find((d: { id: string }) => d.id === requirements.id).revision).toBe(requirements.revision + 1)
  })

  test('a run that never ends is stopped after 2 s: 503 unavailable with Retry-After 5, counted, logged, nothing kept', async () => {
    const projectId = await aProject()
    const { spec } = await aSpec(projectId, 'feature')
    const stopped = metric('specs_checks_runs_stopped_total')
    const started = performance.now()
    const res = await checksOf(P.viewer, spec.id, { 'x-nexgile-test-checks-fault': 'hang' })
    const ms = performance.now() - started
    expect({ status: res.status, code: res.body.error?.code, retryAfter: res.headers.get('retry-after'), reason: res.body.error?.details?.reason }).toEqual({ status: 503, code: 'unavailable', retryAfter: '5', reason: 'checks_stopped' })
    expect(ms).toBeGreaterThanOrEqual(1900)
    expect(ms).toBeLessThan(5000)
    expect(metric('specs_checks_runs_stopped_total') - stopped).toBe(1)
    // nothing was kept: the next call runs and answers
    const misses = metric('specs_checks_cache_total{result="miss"}')
    expect((await checksOf(P.viewer, spec.id)).status).toBe(200)
    expect(metric('specs_checks_cache_total{result="miss"}') - misses).toBe(1)
    // a run that throws is 503 too
    const thrown = await checksOf(P.viewer, (await aSpec(projectId, 'feature')).spec.id, { 'x-nexgile-test-checks-fault': 'throw' })
    expect({ status: thrown.status, reason: thrown.body.error?.details?.reason }).toEqual({ status: 503, reason: 'checks_unavailable' })
  })

  test('E4: a 200 KB requirements document answers in under 300 ms at the 95th percentile on a cache miss (20 calls)', async () => {
    const projectId = await aProject()
    const { spec, documents } = await aSpec(projectId, 'feature')
    const requirements = documents.find((d) => d.kind === 'requirements')!
    const head = '# Requirements Document\n\n## Introduction\n\nItems.\n'
    const body = Array.from({ length: 800 }, (_, i) => `\n### Requirement ${i + 1}: Item ${i}\n\n**User Story:** As a user, I want item ${i}, so that it works.\n\n#### Acceptance Criteria\n\n1. WHEN the user opens item ${i} THEN THE system SHALL show it within 2 seconds\n2. IF item ${i} is missing THEN THE system SHALL show an error\n`).join('')
    const times: number[] = []
    for (let run = 0; run < 20; run++) {
      await store(requirements.id, `${head}${body}\n<!-- run ${run} -->\n`)
      w.clock.now += 1_100
      const started = performance.now()
      const res = await checksOf(P.viewer, spec.id)
      times.push(performance.now() - started)
      expect(res.status).toBe(200)
    }
    times.sort((a, b) => a - b)
    const p95 = times[Math.ceil(0.95 * times.length) - 1]!
    console.log(`[checks] 200 KB on a cache miss, 20 calls: p50 ${times[9]!.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms`)
    expect(p95).toBeLessThan(300)
  })
})

/** Two requirements of seven criteria each (1.1 to 2.7). */
const TRACE_REQUIREMENTS = [
  '# Requirements Document',
  '',
  '## Introduction',
  '',
  'People sign in and see their work.',
  '',
  ...[1, 2].flatMap((r) => [
    `### Requirement ${r}: Part ${r}`,
    '',
    `**User Story:** As a user, I want part ${r}, so that I can work.`,
    '',
    '#### Acceptance Criteria',
    '',
    ...Array.from({ length: 7 }, (_, i) => `${i + 1}. WHEN the user opens page ${r}${i + 1} THEN THE system SHALL show page ${r}${i + 1}`),
    '',
  ]),
].join('\n')

/** One task per criterion but `skip`, the first three done. */
function traceTasks(skip: readonly string[]): string {
  const ids = [1, 2].flatMap((r) => Array.from({ length: 7 }, (_, i) => `${r}.${i + 1}`)).filter((id) => !skip.includes(id))
  return ['# Implementation Plan', '', ...ids.flatMap((id, i) => [`- [${i < 3 ? 'x' : ' '}] ${i + 1}. Build ${id}`, `  - _Requirements: ${id}_`]), ''].join('\n')
}

describe('traceability (step 7)', () => {
  test('AC9: 14 criteria and tasks naming 12: 12 of 14 covered, the two others are the SPEC104 findings, from one run', async () => {
    const projectId = await aProject()
    const { spec, documents } = await aSpec(projectId, 'feature')
    const id = (kind: string) => documents.find((d) => d.kind === kind)!.id
    await store(id('requirements'), TRACE_REQUIREMENTS)
    await store(id('tasks'), traceTasks(['1.5', '2.7']))
    const res = await traceOf(P.commenter, spec.id)
    expect(res.status).toBe(200)
    expect(SpecTraceabilityResult.safeParse(res.body).success).toBe(true)
    expect({ hasCriteria: res.body.hasCriteria, total: res.body.total, covered: res.body.covered, tasks: res.body.tasks, omitted: res.body.omitted }).toEqual({ hasCriteria: true, total: 14, covered: 12, tasks: 12, omitted: 0 })
    const uncovered = res.body.criteria.filter((c: { tasks: unknown[] }) => c.tasks.length === 0)
    expect(uncovered.map((c: { id: string }) => c.id)).toEqual(['1.5', '2.7'])
    expect(res.body.criteria.find((c: { id: string }) => c.id === '1.1').tasks).toEqual([{ id: '1', title: 'Build 1.1', state: 'done', line: 3 }])
    // the checks of the same revisions: their SPEC104 findings are the uncovered criteria, and the run was shared
    const checks = await checksOf(P.commenter, spec.id)
    const spec104 = checks.body.findings.filter((f: { code: string }) => f.code === 'SPEC104')
    expect(spec104.map((f: { file: string; line: number }) => `${f.file}:${f.line}`)).toEqual(uncovered.map((c: { file: string; line: number }) => `${c.file}:${c.line}`))
    expect(checks.body.documents).toEqual(res.body.documents)
    // a task for 1.5: a new revision, 13 of 14
    await store(id('tasks'), traceTasks(['2.7']))
    expect((await traceOf(P.viewer, spec.id)).body.covered).toBe(13)
  })

  test('a spec without tasks: nothing covered and nothing uncovered reported; a bugfix spec traces its E and U items', async () => {
    const projectId = await aProject()
    const feature = await aSpec(projectId, 'feature')
    await store(feature.documents.find((d) => d.kind === 'requirements')!.id, TRACE_REQUIREMENTS)
    const res = await traceOf(P.viewer, feature.spec.id)
    expect({ total: res.body.total, covered: res.body.covered, tasks: res.body.tasks }).toEqual({ total: 14, covered: 0, tasks: 0 })
    expect((await checksOf(P.viewer, feature.spec.id)).body.findings.filter((f: { code: string }) => f.code === 'SPEC104')).toEqual([])

    const bug = await aSpec(projectId, 'bugfix')
    const bugfix = ['# Bugfix Requirements Document', '', '## Introduction', '', 'The total is wrong.', '', '## Bug Analysis', '', '### Current Behavior (Defect)', '', '- C1: WHEN the cart has two items THEN the system shows the wrong total', '', '### Expected Behavior (Correct)', '', '- E1: WHEN the cart has two items THEN the system SHALL show the sum', '', '### Unchanged Behavior (Regression Prevention)', '', '- U1: WHEN the cart has one item THEN the system SHALL CONTINUE TO show its price', ''].join('\n')
    await store(bug.documents.find((d) => d.kind === 'bugfix')!.id, bugfix)
    const tasksDoc = bug.documents.find((d) => d.kind === 'tasks')
    if (tasksDoc) await store(tasksDoc.id, '# Implementation Plan\n\n- [ ] 1. Fix the sum\n  - _Requirements: E1_\n')
    const traced = await traceOf(P.viewer, bug.spec.id)
    expect(traced.body.criteria.map((c: { id: string; file: string }) => `${c.file}:${c.id}`)).toEqual(['bugfix:E1', 'bugfix:U1'])
    expect(traced.body.covered).toBe(tasksDoc ? 1 : 0)
  })

  test('AC11 and AC16: every role reads it; another organisation 404; no session 401; the 61st call of a minute 429', async () => {
    const projectId = await aProject()
    const { spec } = await aSpec(projectId, 'feature')
    for (const who of ['owner', 'editor', 'commenter', 'viewer'] as const) expect({ who, status: (await traceOf(P[who], spec.id)).status }).toEqual({ who, status: 200 })
    const outsider = await traceOf(P.outsider, spec.id)
    expect({ status: outsider.status, code: outsider.body.error?.code }).toEqual({ status: 404, code: 'not_found' })
    expect((await w.call(P.outsider, 'GET', `${org(c.orgB.id)}/specs/${spec.id}/traceability`)).status).toBe(404)
    expect((await traceOf(null, spec.id)).status).toBe(401)
    // two minutes on: the limiter weighs the previous minute's calls too
    w.clock.now += 121_000
    let last: Awaited<ReturnType<typeof traceOf>> | null = null
    const statuses: number[] = []
    for (let i = 0; i < 61; i++) {
      last = await traceOf(P.editor, spec.id)
      statuses.push(last.status)
    }
    expect(statuses.slice(0, 60).filter((s) => s !== 200)).toEqual([])
    expect({ status: last!.status, code: last!.body.error?.code, retry: Number(last!.headers.get('retry-after')) > 0 }).toEqual({ status: 429, code: 'rate_limited', retry: true })
  })
})
