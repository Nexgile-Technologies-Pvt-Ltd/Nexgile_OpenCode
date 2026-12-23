/**
 * TRC-7 on PostgreSQL, through the routes: the requirements that nobody named a source for.
 *
 * - One number everywhere: the project's home, the list, the checks, the approval and what `read_spec_document` tells the
 *   agent; with both ID styles; it changes with a source that is added, named for one criterion, or taken away.
 * - What is no source: one that waits with a suggestion, one whose place is gone, the agent's own conclusion.
 * - The setting "Every requirement needs a source": who may change it, what it changes, and that nothing but the number
 *   is there while it is off.
 * - The list: the newest spec first, page by page, one document; a deleted spec; who may read it.
 * - 5,000 criteria in under 300 ms. The kill switch.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ProjectHome, RequirementsWithoutSource, SpecApprovals, SpecChecksResult, WritingStandard } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { forgetRequirementPlaces, requirementsWithoutSource, withoutSourceNote, withoutSourceText } from '../source-coverage.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let sctx: SpecsContext
let service: CollabService
let A = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'stranger' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'scov')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`scov-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  // a source is added at a place of the live text
  const app = w.app({ config: { port: 0, internalPort: 0 } })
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
})

beforeEach(() => {
  w.clock.now += 3_601_000
  forgetRequirementPlaces()
})

const owner = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(work: Parameters<OrgsWorld['t']['db']['withOrg']>[1]) => w.t.db.withOrg(A, work, { userId: P.owner.userId }) as Promise<T>

let keys = 0
async function newProject(): Promise<string> {
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, owner(), { name: 'Coverage', key: `SC${(++keys).toString(36).toUpperCase().padStart(2, '0')}`, description: '', visibility: 'private' })
    for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner(), project.id, P[who].userId, who)
    return project.id
  })
}

const text = (head: (r: number) => string, requirements: number, criteria: number) =>
  `# Requirements: Refunds\n\n## Introduction\n\nRefunds.\n\n## Requirements\n\n${Array.from({ length: requirements }, (_, r) => `${head(r + 1)}: Case ${r + 1}\n\n#### Acceptance Criteria\n\n${Array.from({ length: criteria }, (__, i) => `${i + 1}. WHEN case ${r + 1} reaches step ${i + 1} THEN THE shop SHALL write it down.`).join('\n')}\n`).join('\n')}`
const numbered = (requirements = 3, criteria = 2) => text((r) => `### Requirement ${r}`, requirements, criteria)
const stable = (requirements = 3, criteria = 2) => text((r) => `### REQ-REF-${String(r).padStart(3, '0')}`, requirements, criteria)

interface Doc {
  id: string
  specId: string
}
let specs = 0
async function newSpec(projectId: string, markdown?: string): Promise<Doc> {
  w.clock.now += 1000
  return inA(async (tx) => {
    const made = await createSpec(tx, sctx, owner(), projectId, { name: `Coverage ${++specs}`, type: 'feature', flow: 'requirements-first', ...(markdown === undefined ? {} : { markdown: { requirements: markdown } }) })
    return { id: made.documents.find((d) => d.kind === 'requirements')!.id, specId: made.spec.id }
  })
}

const list = async (who: Person | null, projectId: string, query = '', orgId = A) => w.call(who, 'GET', `${org(orgId)}/spec-projects/${projectId}/requirements-without-source${query}`)
async function listOf(projectId: string, query = ''): Promise<RequirementsWithoutSource> {
  const res = await list(P.viewer, projectId, query)
  expect([res.status, res.body?.error]).toEqual([200, undefined])
  return RequirementsWithoutSource.parse(res.body)
}
const home = async (projectId: string) => ProjectHome.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/home`)).body).sources
const findings = async (doc: Doc) => SpecChecksResult.parse((await w.call(P.viewer, 'GET', `${org()}/specs/${doc.specId}/checks`)).body).findings.flatMap((f) => (f.code === 'SPEC_NO_SOURCE' ? [`${f.severity} ${f.anchor}`] : []))
const inApproval = async (doc: Doc) => SpecApprovals.parse((await w.call(P.viewer, 'GET', `${org()}/specs/${doc.specId}/approvals`)).body).phases.map((p) => p.withoutSource)
const agent = (projectId: string, doc: Doc, kind = 'requirements') => inA<Awaited<ReturnType<typeof withoutSourceNote>>>((tx) => withoutSourceNote(tx, { id: doc.id, kind, projectId }))
const add = async (doc: Doc, anchor: string, statement = 'Asked for by Sales, workshop of 3 March.') => {
  const res = await w.call(P.editor, 'POST', `${org()}/documents/${doc.id}/sources`, { anchor, target: { kind: 'statement', statement } })
  expect([res.status, res.body?.error]).toEqual([201, undefined])
  return res.body.id as string
}
const remove = async (doc: Doc, id: string) => expect((await w.call(P.editor, 'DELETE', `${org()}/documents/${doc.id}/sources/${id}`)).status).toBe(204)

const STANDARD = { requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'en' } as const
const ask = async (projectId: string, sourceRequired: boolean, who = P.admin) => w.call(who, 'PUT', `${org()}/spec-projects/${projectId}/writing-standard`, { ...STANDARD, sourceRequired })

describe('requirements without a source', () => {
  for (const [style, markdown, ids, criterion] of [
    ['numbers', numbered(), ['1', '2', '3'], '2.2'],
    ['stable IDs', stable(), ['REQ-REF-001', 'REQ-REF-002', 'REQ-REF-003'], 'AC-REF-002.2'],
  ] as const) {
    test(`one number on the home, in the list, in the checks, before the approval and for the agent (${style})`, async () => {
      const projectId = await newProject()
      const doc = await newSpec(projectId, markdown)
      expect((await ask(projectId, true)).status).toBe(200)
      const everywhere = async () => {
        const { counts, items, required } = await listOf(projectId)
        expect(required).toBe(true)
        expect(await home(projectId)).toEqual(counts)
        const missing = items.map((i) => i.anchor)
        expect(counts.requirements - counts.withSource).toBe(missing.length)
        expect(await findings(doc)).toEqual(missing.map((id) => `warning ${id}`))
        expect(await inApproval(doc)).toEqual([missing.length || undefined, undefined, undefined])
        const note = await agent(projectId, doc)
        expect(note).toEqual(missing.length === 0 ? null : { requirements: missing, total: missing.length, of: 3 })
        if (note) expect(withoutSourceText(note)).toContain(`${missing.length} of these 3 come from: ${missing.join(', ')}.`)
        return missing
      }
      expect(await everywhere()).toEqual([...ids])
      // a source on one criterion is one of its requirement
      const second = await add(doc, criterion)
      expect(await everywhere()).toEqual([ids[0], ids[2]])
      const first = await add(doc, ids[0])
      await add(doc, ids[2])
      expect(await everywhere()).toEqual([])
      expect(await home(projectId)).toEqual({ requirements: 3, withSource: 3 })
      // taking the last one away brings it back
      await remove(doc, first)
      expect(await everywhere()).toEqual([ids[0]])
      const third = await add(doc, criterion.replace(/2$/, '1'))
      await remove(doc, second)
      expect(await everywhere()).toEqual([ids[0]])
      await remove(doc, third)
      expect(await everywhere()).toEqual([ids[0], ids[1]])
    })
  }

  test('while the project does not ask, only the number and the list are there', async () => {
    const projectId = await newProject()
    const doc = await newSpec(projectId, numbered())
    const before = await w.call(P.viewer, 'GET', `${org()}/specs/${doc.specId}/checks`)
    expect(await home(projectId)).toEqual({ requirements: 3, withSource: 0 })
    expect(await listOf(projectId)).toMatchObject({ required: false, counts: { requirements: 3, withSource: 0 } })
    expect(await findings(doc)).toEqual([])
    expect(await inApproval(doc)).toEqual([undefined, undefined, undefined])
    expect(await agent(projectId, doc)).toBeNull()
    // on, and off again: the same answer as before
    expect((await ask(projectId, true)).status).toBe(200)
    expect(await findings(doc)).toHaveLength(3)
    expect((await ask(projectId, false)).status).toBe(200)
    expect((await w.call(P.viewer, 'GET', `${org()}/specs/${doc.specId}/checks`)).body).toEqual(before.body)
    // the other documents of the spec, and a bug report, are not asked for a source
    await ask(projectId, true)
    expect(await agent(projectId, doc, 'design')).toBeNull()
  })

  test('the setting is changed by the project\'s admins, recorded, and kept by a page that does not know it', async () => {
    const projectId = await newProject()
    for (const who of [P.editor, P.commenter, P.viewer]) expect((await ask(projectId, true, who)).status).toBe(403)
    for (const who of [P.stranger, P.outsider]) expect((await ask(projectId, true, who)).status).toBe(404)
    const get = async () => WritingStandard.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/writing-standard`)).body)
    expect(await get()).toEqual(STANDARD)
    expect((await ask(projectId, true)).body).toEqual({ ...STANDARD, sourceRequired: true })
    const old = await w.call(P.admin, 'PUT', `${org()}/spec-projects/${projectId}/writing-standard`, { ...STANDARD, terminology: true })
    expect(old.body).toEqual({ ...STANDARD, terminology: true, sourceRequired: true })
    expect(await get()).toEqual({ ...STANDARD, terminology: true, sourceRequired: true })
    expect((await ask(projectId, false)).body).toEqual(STANDARD)
    const rows = (await w.t.admin`select data from spec_activity where project_id = ${projectId} and verb = 'specs.writing_standard.updated' order by id`) as Array<{ data: Record<string, unknown> }>
    expect(rows.map((r) => [r.data.changed, r.data.source_required])).toEqual([[['source_required'], true], [['terminology'], true], [['terminology', 'source_required'], false]])
  })

  test('a source that waits, one whose place is gone and the agent\'s own conclusion do not count; the text decides what is a requirement', async () => {
    const projectId = await newProject()
    const doc = await newSpec(projectId, numbered(4, 1))
    const ids = [await add(doc, '1'), await add(doc, '2.1'), await add(doc, '3')]
    expect((await listOf(projectId)).items.map((i) => i.anchor)).toEqual(['4'])
    await w.t.admin`update requirement_sources set activated_at = null, suggestion_id = null where id = ${ids[0]!}`
    await w.t.admin`update requirement_sources set anchor_gone_at = now() where id = ${ids[1]!}`
    await w.t.admin`update requirement_sources set kind = 'conclusion' where id = ${ids[2]!}`
    expect((await listOf(projectId)).items.map((i) => i.anchor)).toEqual(['1', '2', '3', '4'])
    // a new revision is read again
    const next = numbered(4, 1).replace('### Requirement 4: Case 4', '### Requirement 4: <requirement title>').replace('WHEN case 4 reaches step 1 THEN THE shop', 'WHEN <trigger> THEN THE <system>')
    await w.t.admin`update spec_documents set markdown = ${next}, revision = revision + 1 where id = ${doc.id}`
    expect((await listOf(projectId)).items.map((i) => i.anchor)).toEqual(['1', '2', '3'])
  })

  test('the list: the newest spec first, page by page, one document; a deleted spec and an untouched one are not in it', async () => {
    const projectId = await newProject()
    expect(await home(projectId)).toBeNull()
    const old = await newSpec(projectId, numbered(3, 1))
    const newer = await newSpec(projectId, stable(3, 1))
    await newSpec(projectId)
    const gone = await newSpec(projectId, numbered(5, 1))
    expect((await home(projectId))?.requirements).toBe(11)
    await w.t.admin`update specs set deleted_at = now() where id = ${gone.specId}`
    await add(newer, 'REQ-REF-002')
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${old.id}`

    const all = await listOf(projectId)
    expect(all.items.map((i) => `${i.documentId === newer.id ? 'newer' : 'old'} ${i.anchor} ${i.title}`)).toEqual(['newer REQ-REF-001 Case 1', 'newer REQ-REF-003 Case 3', 'old 1 Case 1', 'old 2 Case 2', 'old 3 Case 3'])
    expect(all.documents.map((d) => [d.id, d.approved, d.counts])).toEqual([
      [newer.id, false, { requirements: 3, withSource: 1 }],
      [old.id, true, { requirements: 3, withSource: 0 }],
    ])
    expect(all).toMatchObject({ counts: { requirements: 6, withSource: 1 }, nextCursor: null })

    const pages: string[][] = []
    let cursor: string | null = null
    do {
      const page: RequirementsWithoutSource = await listOf(projectId, `?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
      expect(page.counts).toEqual(all.counts)
      expect(page.documents.map((d) => d.id)).toEqual([...new Set(page.items.map((i) => i.documentId))])
      pages.push(page.items.map((i) => i.anchor))
      cursor = page.nextCursor
    } while (cursor)
    expect(pages).toEqual([['REQ-REF-001', 'REQ-REF-003'], ['1', '2'], ['3']])

    expect(await listOf(projectId, `?document=${old.id}`)).toMatchObject({ counts: { requirements: 3, withSource: 0 }, items: [{ anchor: '1' }, { anchor: '2' }, { anchor: '3' }] })
    expect((await listOf(projectId, `?document=${crypto.randomUUID()}`)).items).toEqual([])
    for (const query of ['?cursor=nothing', `?cursor=${Buffer.from('["x",1]').toString('base64url')}`, '?limit=0', '?limit=101', '?document=1']) expect((await list(P.viewer, projectId, query)).status).toBe(400)
  })

  test('everybody of the project reads it, nobody else', async () => {
    const projectId = await newProject()
    await newSpec(projectId, numbered(1, 1))
    for (const who of [P.owner, P.admin, P.editor, P.commenter, P.viewer]) expect((await list(who, projectId)).status).toBe(200)
    expect((await list(P.stranger, projectId)).status).toBe(404)
    expect((await list(P.outsider, projectId)).status).toBe(404)
    expect((await list(P.outsider, projectId, '', c.orgB.id)).status).toBe(404)
    expect((await list(null, projectId)).status).toBe(401)
  })

  test('5,000 criteria in under 300 ms', async () => {
    const projectId = await newProject()
    const docs: Doc[] = []
    for (let i = 0; i < 25; i++) docs.push(await newSpec(projectId, i % 2 ? numbered(40, 5) : stable(40, 5)))
    await w.t.admin`
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, quote, quote_sha256, origin, source, activated_at)
      select gen_random_uuid(), ${A}, ${projectId}, d.id, r || '.' || c, 'x', 'statement', 'Said', repeat('a', 64), 'named', 'person', now()
      from spec_documents d, generate_series(1, 39) r, generate_series(1, 5) c where d.project_id = ${projectId} and d.kind = 'requirements' and d.markdown like '%### Requirement 1%'`
    await w.t.admin.unsafe('analyze requirement_sources')
    const timed = async () => {
      const started = performance.now()
      const page = await inA<RequirementsWithoutSource>((tx) => requirementsWithoutSource(tx, { projectId, limit: 100 }))
      return { ms: performance.now() - started, counts: page.counts }
    }
    await timed()
    forgetRequirementPlaces()
    const [first, again] = [await timed(), await timed()]
    console.log(`TRC-7: 5,000 criteria in 25 documents: ${Math.round(first.ms)} ms when no text was read yet, ${Math.round(again.ms)} ms after`)
    for (const { ms, counts } of [first, again]) {
      expect(counts).toEqual({ requirements: 1000, withSource: 12 * 39 })
      expect(ms).toBeLessThan(300)
    }
  })

  test('with specs.source_coverage or specs.requirement_sources off nothing is counted, listed or said; the setting stays', async () => {
    const projectId = await newProject()
    const doc = await newSpec(projectId, numbered())
    await ask(projectId, true)
    for (const flag of ['specs.source_coverage', 'specs.requirement_sources'] as const) {
      const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([[flag, { enabled: false }]])), logger: w.deps.logger })
      await flags.refresh()
      const app: WorldApp = w.app({ deps: { flags } })
      const get = (path: string) => app.call(P.viewer, 'GET', `${org()}${path}`)
      expect((await get(`/spec-projects/${projectId}/home`)).body.sources).toBeNull()
      const off = await get(`/spec-projects/${projectId}/requirements-without-source`)
      expect([off.status, off.body.error.code]).toEqual([403, 'feature_disabled'])
      expect((await get(`/specs/${doc.specId}/checks`)).body.findings.some((f: { code: string }) => f.code === 'SPEC_NO_SOURCE')).toBe(false)
      expect((await get(`/specs/${doc.specId}/approvals`)).body.phases.some((p: object) => 'withoutSource' in p)).toBe(false)
      expect((await get(`/spec-projects/${projectId}/writing-standard`)).body.sourceRequired).toBe(true)
    }
    w.app()
    expect(await home(projectId)).toEqual({ requirements: 3, withSource: 0 })
  })
})
