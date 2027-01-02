/**
 * SCP-4.1 on PostgreSQL through platform-api's routes: freezing a project of 300 documents while five people type
 * (one consistent moment, under 10 seconds), what a release holds after everything changed, a failure in the middle,
 * pressing twice, scopes, warnings and the policy that stops a freeze, documents that join or leave meanwhile, a
 * deadlock with another change, the cleaning jobs one by one (version retention, the purge of deleted specs and
 * documents, the files they show, the undone skill updates), deleting a release, the deletion of a project and of an
 * organisation, rights per role and token, limits, the kill switch, and what reaches the audit log. Run by
 * `bun run test:platform releases` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { attachmentUrl, RELEASE_LIMITS, ReleaseAnswer, ReleaseCheck, ReleasePage, type Release, type ReleaseRepositoryInput } from '@nexgile/platform-client'
import { sqlState, type OrgTx } from '@nexgile/db'
import { yjsAdapter } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { whileHeld } from '../../../../test/helpers/at-once.ts'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { eraseOrgAudit } from '../../../audit/erase.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { compactDocument, docOf, loadDocument, storeUpdates } from '../../collab/persistence.ts'
import { writeDocumentVersion } from '../../collab/versions.ts'
import { setSpecFeatures } from '../../features.ts'
import { purgeSpecs } from '../../jobs.ts'
import { createProjectDoc, deleteProjectDoc } from '../../project-docs.ts'
import { archiveProject, createProject, createSpec, DEFAULT_SPECS_LIMITS, deleteSpec, putMember, type SpecsContext } from '../../store.ts'
import { DEFAULT_VERSION_RETENTION, prunableVersions, pruneVersions, type VersionFacts } from '../../versions/prune.ts'
import { createWorkItem } from '../../work-items/service.ts'
import { createTestCase } from '../../../testing/service.ts'
import { createTestRun, updateTestExecution } from '../../../testing/runs.ts'
import { createFrozenRelease, freezeRelease, type FreezeEnv } from '../freeze.ts'
import { checkDocumentsOfRef, releaseRefs } from '../../design-docs/document-release.ts'
import { releasesWithCode } from '../code.ts'
import { codeNotFound, keepBranchCommits } from '../frozen-commits.ts'
import { freezeEnv } from '../routes.ts'
import { createRelease, registerReleaseGuard } from '../store.ts'

setDefaultTimeout(120_000)

const DAY = 86_400_000
let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
/** projectOwner, admin, editor, commenter, viewer: roles on the project (organisation editors); orgOwner, orgAdmin: of the organisation, no role on the project; orgViewer: its viewer with the project role Admin; stranger: a member without a role; outsider: B's owner. */
const P = {} as Record<'projectOwner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'orgOwner' | 'orgAdmin' | 'orgViewer' | 'stranger' | 'outsider', Person>
let keys = 0

const actorOf = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const sha = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
const releasesPath = (projectId: string, org = A) => `/api/v1/orgs/${org}/spec-projects/${projectId}/releases`
const releasePath = (id: string, org = A) => `/api/v1/orgs/${org}/spec-releases/${id}`
const errorOf = (res: { status: number; body: any }) => [res.status, res.body.error?.code]

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'rel')
  A = c.orgA.id
  B = c.orgB.id
  P.orgOwner = c.members.A.owner
  P.orgAdmin = c.members.A.admin
  P.outsider = c.members.B.owner
  const run = Date.now().toString(36)
  for (const [name, role] of [['projectOwner', 'editor'], ['admin', 'editor'], ['editor', 'editor'], ['commenter', 'editor'], ['viewer', 'editor'], ['orgViewer', 'viewer'], ['stranger', 'editor']] as const) {
    P[name] = await w.signIn(`rel-${name.toLowerCase()}-${run}@a.test`)
    await addMember(w, A, P[name], role)
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => Date.now() }
})
// the world's clock does not move by itself: two minutes on, so each test's rate limits start again
beforeEach(() => {
  w.clock.now += 121_000
})
afterAll(async () => w?.close())

/** A private project of A where the people of this file have their roles, without the built-in skills (thirty-odd documents of its own). */
async function project(): Promise<string> {
  const key = `R${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + Math.floor(keys / 26))}`
  keys++
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const owner = actorOf(P.projectOwner)
      const p = await createProject(tx, sctx, owner, { name: `Releases ${key}`, key, description: 'SCP-4', visibility: 'private' }, { builtinSkills: false })
      await putMember(tx, sctx, owner, p.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, owner, p.id, P.orgViewer.userId, 'admin')
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, p.id, P.commenter.userId, 'commenter')
      await putMember(tx, sctx, owner, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.projectOwner.userId },
  )
}

const inA = <T>(fn: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(A, fn, { userId: P.projectOwner.userId })

async function spec(projectId: string, name: string): Promise<{ id: string; slug: string; documents: Record<string, string> }> {
  const made = await inA((tx) => createSpec(tx, sctx, actorOf(P.projectOwner), projectId, { name, type: 'feature', description: name }))
  return { id: made.spec.id, slug: made.spec.slug, documents: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
}
const feature = (projectId: string, name: string, parentId?: string) =>
  inA(async (tx) => {
    const doc = await createProjectDoc(tx, sctx, actorOf(P.projectOwner), projectId, { kind: 'feature', name, title: `Feature ${name}` } as never)
    if (parentId) await tx.named('test.parent')`update spec_documents set parent_id = ${parentId} where id = ${doc.id}`
    return doc.id
  })

/** One change of a live document as its room stores it: a paragraph at the end. */
async function type(documentId: string, text: string, who: Person = P.editor): Promise<void> {
  const loaded = await loadDocument(w.t.db, A, documentId)
  if (!loaded) throw new Error('no document')
  const doc = docOf(loaded)
  const before = Y.encodeStateVector(doc)
  const markdown = `${yjsAdapter.toMarkdown(doc, loaded.kind).trimEnd()}\n\n${text}\n`
  yjsAdapter.applyMarkdown(doc, markdown, loaded.kind, 'test')
  const out = await storeUpdates(w.t.db, A, documentId, [{ update: Y.encodeStateAsUpdate(doc, before), actorUserId: who.userId, source: 'person' }], [])
  if (!out.stored) throw new Error(`not stored: ${out.reason}`)
}

/** Text written outside the editor (a document nobody opened). */
const setText = (documentId: string, markdown: string) =>
  w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sha(markdown)}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${documentId}`

/** A source of a place of a document (TRC-1): what a person said. */
async function source(projectId: string, documentId: string, anchor: string, o: { waits?: boolean; removed?: boolean } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const quote = 'a private quote of a source'
  await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, kind, quote, quote_sha256, source, activated_at, removed_at)
    values (${id}, ${A}, ${projectId}, ${documentId}, ${anchor}, 'statement', ${quote}, ${sha(quote)}, 'person', ${o.waits ? null : new Date()}, ${o.removed ? new Date() : null})`
  return id
}

interface HeldRow {
  documentId: string
  versionId: string
  kind: string
  name: string | null
  title: string
  specTitle: string | null
  markdown: string
  written: boolean
  versionKind: string
  revision: string
}
const heldBy = (releaseId: string): Promise<HeldRow[]> =>
  w.t.admin`
    select h.document_id as "documentId", h.version_id as "versionId", h.kind, h.name, h.title, h.spec_title as "specTitle", v.markdown, h.written, v.kind as "versionKind", h.revision::text as revision
    from spec_release_documents h join spec_document_versions v on v.id = h.version_id where h.release_id = ${releaseId} order by h.document_id` as unknown as Promise<HeldRow[]>
const recordOf = async (releaseId: string): Promise<Record<string, any[]>> => {
  const rows = (await w.t.admin`select section, entries from spec_release_records where release_id = ${releaseId} order by section, part`) as Array<{ section: string; entries: any[] }>
  const out: Record<string, any[]> = {}
  for (const r of rows) (out[r.section] ??= []).push(...r.entries)
  return out
}
const versionsOf = async (projectId: string) => ((await w.t.admin`select count(*)::int as n from spec_document_versions where project_id = ${projectId}`) as Array<{ n: number }>)[0]!.n
const releasesOf = async (projectId: string) => (await w.t.admin`select id, name, state from spec_releases where project_id = ${projectId} and deleted_at is null order by created_at, id`) as Array<{ id: string; name: string; state: string }>

let names = 0
const freeze = async (projectId: string, body: Record<string, unknown> = {}, who: Person = P.admin): Promise<Release> => {
  const res = await call(who, 'POST', releasesPath(projectId), { name: `Baseline ${++names}`, kind: 'baseline', freeze: true, ...body })
  if (res.status !== 201) throw new Error(`freeze answered ${res.status} ${res.text}`)
  return ReleaseAnswer.parse(res.body).release
}
const versionCtx = () => ({ audit: w.deps.auditSink, maxDocumentBytes: 1_000_000 })
const env = (extra: Partial<FreezeEnv> = {}): FreezeEnv => ({ ...freezeEnv(w.deps), ...extra })

describe('one moment', () => {
  test('300 documents frozen while five people type: every document as it was in one moment, in under 10 seconds, and nobody loses a word', async () => {
    const p = await project()
    const specs: Array<Awaited<ReturnType<typeof spec>>> = []
    for (let i = 0; i < 100; i++) specs.push(await spec(p, `Part ${i}`))
    const docs = specs.flatMap((s) => Object.values(s.documents))
    expect(docs).toHaveLength(300)
    // five people, each with three documents: they type a counter in the first, then in the second, then in the third
    let typing = true
    const typed = new Map<string, number>()
    const people = [P.editor, P.admin, P.projectOwner, P.orgOwner, P.orgAdmin]
    const theirs = people.map((_, i) => specs.slice(i * 20, i * 20 + 3).map((s) => s.documents.requirements!))
    const writers = people.map(async (who, i) => {
      for (let n = 1; typing; n++) {
        for (const d of theirs[i]!) {
          await type(d, `Line ${n}.`, who)
          typed.set(d, n)
        }
      }
    })
    await Bun.sleep(1500)
    const started = performance.now()
    const release = await freeze(p, { name: 'June' })
    const ms = performance.now() - started
    const after = new Map(typed)
    await Bun.sleep(500)
    typing = false
    await Promise.all(writers)
    console.log(`[SCP-4.1] 300 documents frozen in ${Math.round(ms)} ms while five people typed`)
    expect(ms).toBeLessThan(10_000)
    expect(release).toMatchObject({ state: 'frozen', counts: { documents: 300, specs: 100, features: 0 } })
    const held = new Map((await heldBy(release.id)).map((h) => [h.documentId, h]))
    expect(held.size).toBe(300)
    const linesIn = (d: string) => [...held.get(d)!.markdown.matchAll(/^Line (\d+)\.$/gm)].map((m) => Number(m[1]))
    for (const [i, three] of theirs.entries()) {
      const seen = three.map(linesIn)
      // each document holds an unbroken start of what was typed in it
      for (const lines of seen) expect(lines).toEqual(lines.map((_, k) => k + 1))
      // one moment: a person typed n in the first document before n in the second, and that before n in the third
      const [a, b, d] = seen.map((l) => l.length) as [number, number, number]
      expect(a).toBeGreaterThan(0)
      expect([a >= b && b >= d && a - d <= 1, i]).toEqual([true, i])
      expect(d).toBeLessThanOrEqual(after.get(three[2]!) ?? 0)
    }
    // what was typed during and after the freeze is in the documents, nothing is lost and nothing of it is in the release
    for (const three of theirs) {
      for (const d of three) {
        const now = yjsAdapter.toMarkdown(docOf((await loadDocument(w.t.db, A, d))!), 'requirements')
        const lines = [...now.matchAll(/^Line (\d+)\.$/gm)].map((m) => Number(m[1]))
        expect(lines).toEqual(Array.from({ length: typed.get(d)! }, (_, k) => k + 1))
        expect(lines.length).toBeGreaterThan(linesIn(d).length)
      }
    }
  })

  test('the history of the project shows every version that the freeze made, page by page (#2538)', async () => {
    const p = await project()
    for (let n = 1; n <= 40; n++) for (const id of Object.values((await spec(p, `Page ${n}`)).documents)) await setText(id, `# Page ${n}\n\nWritten by an import.\n`)
    const { counts } = await freeze(p)
    expect(counts!.documents).toBe(120)
    const shown: string[] = []
    for (let cursor = ''; ;) {
      const { status, body } = await call(P.admin, 'GET', `/api/v1/orgs/${A}/spec-projects/${p}/versions?kind=baseline&limit=50${cursor}`)
      expect(status).toBe(200)
      shown.push(...body.items.map((one: { id: string }) => one.id))
      if (body.nextCursor === null) break
      cursor = `&cursor=${body.nextCursor}`
    }
    expect([shown.length, new Set(shown).size]).toEqual([120, 120])
  })

  test('a document typed in a moment ago is written to the database first, and one nobody changed keeps the version it has', async () => {
    const p = await project()
    const s = await spec(p, 'Fresh words')
    const [typedIn, plain, versioned] = [s.documents.requirements!, s.documents.design!, s.documents.tasks!]
    await type(typedIn, 'Typed just now.')
    await setText(plain, '# Design\n\nWritten by an import.\n')
    const before = await inA((tx) => writeDocumentVersion(tx, versioned, { kind: 'named', name: 'Mine', createdBy: P.editor.userId }, versionCtx()))
    // the Markdown copy does not have the words yet: only the stored updates do
    const [copy] = (await w.t.admin`select markdown, revision::int as revision from spec_documents where id = ${typedIn}`) as Array<{ markdown: string; revision: number }>
    expect(copy!.markdown).not.toContain('Typed just now.')
    const release = await freeze(p)
    const held = new Map((await heldBy(release.id)).map((h) => [h.documentId, h]))
    expect(held.get(typedIn)).toMatchObject({ versionKind: 'baseline', written: true, revision: String(copy!.revision + 1) })
    expect(held.get(typedIn)!.markdown).toContain('Typed just now.')
    const [now] = (await w.t.admin`select markdown from spec_documents where id = ${typedIn}`) as Array<{ markdown: string }>
    expect(now!.markdown).toBe(held.get(typedIn)!.markdown)
    expect(held.get(plain)).toMatchObject({ versionKind: 'baseline', written: true, markdown: '# Design\n\nWritten by an import.\n' })
    expect(held.get(versioned)).toMatchObject({ versionId: before.versionId, versionKind: 'named', written: false })
    // who typed it is the version's author
    const [v] = (await w.t.admin`select authors, created_by from spec_document_versions where id = ${held.get(typedIn)!.versionId}`) as Array<{ authors: string[]; created_by: string }>
    expect(v).toEqual({ authors: [P.editor.userId], created_by: P.admin.userId })

    // nothing changed since: the second freeze writes no version and holds the same ones
    const count = await versionsOf(p)
    const again = await freeze(p)
    expect(await versionsOf(p)).toBe(count)
    expect((await heldBy(again.id)).map((h) => [h.documentId, h.versionId, h.written])).toEqual((await heldBy(release.id)).map((h) => [h.documentId, h.versionId, false]))

    // typed and taken back: the text is the same, so the version is; and it is marked as covering those changes
    await compactDocument(w.t.db, A, typedIn)
    const loaded = (await loadDocument(w.t.db, A, typedIn))!
    const doc = docOf(loaded)
    const vector = Y.encodeStateVector(doc)
    const same = yjsAdapter.toMarkdown(doc, loaded.kind)
    yjsAdapter.applyMarkdown(doc, `${same}\nOops.\n`, loaded.kind, 'test')
    yjsAdapter.applyMarkdown(doc, same, loaded.kind, 'test')
    await storeUpdates(w.t.db, A, typedIn, [{ update: Y.encodeStateAsUpdate(doc, vector), actorUserId: P.editor.userId, source: 'person' }], [])
    const third = await freeze(p)
    expect(await versionsOf(p)).toBe(count)
    expect((await heldBy(third.id)).find((h) => h.documentId === typedIn)!.versionId).toBe(held.get(typedIn)!.versionId)
    const [covers] = (await w.t.admin`
      select v.upto_update_id = (select max(id) from spec_document_updates where document_id = ${typedIn}) as all from spec_document_versions v where id = ${held.get(typedIn)!.versionId}`) as Array<{ all: boolean }>
    expect(covers!.all).toBe(true)
  })

  test('a spec made and a word typed while a freeze runs wait for it, and a spec deleted meanwhile is not in it', async () => {
    const p = await project()
    const first = await spec(p, 'First')
    const second = await spec(p, 'Second')
    const plan = async (name: string) => {
      const res = await call(P.admin, 'POST', releasesPath(p), { name, kind: 'release' })
      expect(res.status).toBe(201)
      return ReleaseAnswer.parse(res.body).release
    }
    const planned = await plan('Before both')
    const order: string[] = []
    const waiting: Array<Promise<unknown>> = []
    const row = await freezeRelease(
      env({
        onStep: async (s) => {
          if (s !== 'record') return
          waiting.push(spec(p, 'Third').then(() => order.push('spec')), type(first.documents.design!, 'Typed in that moment.').then(() => order.push('typed')))
          await inA((tx) => deleteSpec(tx, sctx, actorOf(P.projectOwner), second.id))
          await Bun.sleep(200)
          order.push('recorded')
        },
      }),
      actorOf(P.admin),
      A,
      planned.id,
      planned.version,
    )
    await Promise.all(waiting)
    // one round was enough, and both came after it
    expect(order[0]).toBe('recorded')
    expect(order.toSorted()).toEqual(['recorded', 'spec', 'typed'])
    const held = await heldBy(row.id)
    expect(held.map((h) => h.documentId).sort()).toEqual(Object.values(first.documents).sort())
    expect(held.find((h) => h.documentId === first.documents.design)!.markdown).not.toContain('Typed in that moment.')
    const next = await freeze(p)
    expect(next.counts).toMatchObject({ documents: 6, specs: 2 })
    expect((await heldBy(next.id)).find((h) => h.documentId === first.documents.design)!.markdown).toContain('Typed in that moment.')
  })

  test('a document that joins the scope another way while it is frozen is in it whole, one that leaves is not, and a scope that never settles answers 409', async () => {
    const p = await project()
    const first = await spec(p, 'First')
    const leaving = await spec(p, 'Leaving')
    const add = async (name: string) => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (${id}, ${A}, ${p}, 'feature', ${name}, ${name}, 'x', ${sha('x')}, 1)`
      return id
    }
    let step = 0
    const made: string[] = []
    const row = await createFrozenRelease(
      env({
        onStep: async (s) => {
          if (s !== 'record' || step++ > 0) return
          made.push(await add('joined-late'))
          await w.t.admin`update specs set deleted_at = now() where id = ${leaving.id}`
        },
      }),
      actorOf(P.admin),
      A,
      p,
      { name: 'With the late one', kind: 'release' },
    )
    expect((await heldBy(row.id)).map((h) => h.documentId).sort()).toEqual([...Object.values(first.documents), ...made].sort())
    expect(row.counts).toMatchObject({ documents: 4, specs: 1, features: 1 })

    let n = 0
    const refused = await createFrozenRelease(env({ onStep: async (s) => void (s === 'record' && (await add(`endless-${n++}`))) }), actorOf(P.admin), A, p, { name: 'Never', kind: 'release' }).catch((e: unknown) => e)
    expect(refused).toMatchObject({ code: 'conflict' })
    expect((await releasesOf(p)).map((r) => r.name)).toEqual(['With the late one'])
  })

  test('a deadlock with another change of several documents: the freeze goes through', async () => {
    const p = await project()
    const s = await spec(p, 'Contended')
    const ids = Object.values(s.documents).sort()
    let locked = () => {}
    const holding = new Promise<void>((r) => (locked = r))
    // the other change takes the last document first, then the first one: against the order of the freeze
    const other = w.t.db
      .withOrg(A, async (tx) => {
        await tx.named('test.lock_last')`select 1 from spec_documents where id = ${ids[2]!} for update`
        locked()
        await Bun.sleep(300)
        await tx.named('test.lock_first')`select 1 from spec_documents where id = ${ids[0]!} for update`
      })
      .then(() => 'through', (e: unknown) => sqlState(e))
    await holding
    const release = await freeze(p)
    expect(release.counts!.documents).toBe(3)
    expect(['through', '40P01']).toContain((await other) as string)
  })

  test('whoever has one of its pages and then names the release, as a design whose code comes with it does: both go through', async () => {
    const p = await project()
    const s = await spec(p, 'Said at once')
    const plan = (await call(P.admin, 'POST', releasesPath(p), { name: 'At once', kind: 'release' })).body.release as Release
    const res = await whileHeld(w, s.documents.requirements!, () => call(P.admin, 'POST', `${releasePath(plan.id)}/freeze`, { version: 1 }), (theirs) => theirs`select 1 from spec_releases where id = ${plan.id} for key share`)
    expect([res.status, res.body.release?.state]).toEqual([200, 'frozen'])
  })
})

describe('what a release holds', () => {
  test('editing, renaming, deleting and moving afterwards change nothing in it', async () => {
    const p = await project()
    const parent = await feature(p, 'payments')
    const child = await feature(p, 'refunds', parent)
    const s = await spec(p, 'Checkout')
    await setText(s.documents.requirements!, '# Requirements\n\nThe text of June.\n')
    await inA((tx) => setSpecFeatures(tx, sctx, actorOf(P.projectOwner), s.id, [child]))
    const release = await freeze(p, { name: 'June', note: 'What we agreed on.', date: '2026-06-30' })
    const before = { rows: await heldBy(release.id), record: await recordOf(release.id), answer: (await call(P.viewer, 'GET', releasePath(release.id))).body }

    await type(s.documents.requirements!, 'Changed in July.')
    await inA((tx) => writeDocumentVersion(tx, s.documents.requirements!, { kind: 'named', name: 'July', createdBy: P.editor.userId }, versionCtx()))
    await w.t.admin`update specs set title = 'Renamed' where id = ${s.id}`
    await w.t.admin`update spec_documents set title = 'Renamed too', name = 'renamed-too', parent_id = null where id = ${child}`
    await inA((tx) => deleteSpec(tx, sctx, actorOf(P.projectOwner), s.id))
    await inA((tx) => deleteProjectDoc(tx, sctx, actorOf(P.projectOwner), parent))

    expect(await heldBy(release.id)).toEqual(before.rows)
    expect(await recordOf(release.id)).toEqual(before.record)
    expect((await call(P.viewer, 'GET', releasePath(release.id))).body).toEqual(before.answer)
    expect(before.rows.find((r) => r.documentId === s.documents.requirements)).toMatchObject({ markdown: '# Requirements\n\nThe text of June.\n', specTitle: 'Checkout' })
    expect(before.rows.find((r) => r.documentId === child)).toMatchObject({ name: 'refunds', title: 'Feature refunds' })
    expect(ReleaseAnswer.parse(before.answer).release).toMatchObject({ name: 'June', note: 'What we agreed on.', date: '2026-06-30', state: 'frozen', kind: 'baseline', frozenBy: P.admin.userId })
  })

  test('the record beside the text: phases and approvals, work items, test cases with their last result, links, sources and open points; keys and states, never a text or a person', async () => {
    const p = await project()
    const f = await feature(p, 'cart')
    const s = await spec(p, 'Cart')
    await inA((tx) => setSpecFeatures(tx, sctx, actorOf(P.projectOwner), s.id, [f]))
    await setText(s.documents.requirements!, '# Requirements: Cart\n\n## Requirement 1: Add\n\n### Acceptance Criteria\n\n1. THE SYSTEM SHALL show the item\n2. THE SYSTEM SHALL keep the item\n')
    const [{ revision }] = (await w.t.admin`select revision::int as revision from spec_documents where id = ${s.documents.requirements!}`) as [{ revision: number }]
    const approved = await call(P.projectOwner, 'POST', `/api/v1/orgs/${A}/specs/${s.id}/phases/requirements/approve`, { revision, note: 'a private note of the approver' })
    expect(approved.status).toBe(200)
    // SGN-1: the step of a policy with steps, as it was called when the approval was given
    await w.t.admin`update spec_phase_approvals set step_id = 'legal', step_name = 'Legal' where spec_id = ${s.id}`
    const wctx = { audit: w.deps.auditSink, now: () => w.clock.now }
    const testsEnv = { audit: w.deps.auditSink, now: () => w.clock.now }
    const actor = actorOf(P.projectOwner)
    const { item, testCase } = await inA(async (tx) => {
      const item = await createWorkItem(tx, wctx, actor, p, { title: 'Build the cart', specId: s.id, purpose: 'a private purpose' } as never)
      await createWorkItem(tx, wctx, actor, p, { title: 'Buy a cake' })
      const testCase = await createTestCase(tx, testsEnv, actor, p, { title: 'Adds an item', steps: [{ action: 'a private action', expected: 'It shows' }], status: 'active', criteria: [`${s.slug}:1.1`] })
      const gone = await createTestCase(tx, testsEnv, actor, p, { title: 'Deleted case', steps: [{ action: 'x', expected: 'y' }] })
      await tx.named('test.delete_case')`update test_cases set deleted_at = now() where id = ${gone.id}`
      // failed in June, passed in July: the last result counts; what the old system did later says nothing of this one (RUL-8)
      for (const [result, at, system] of [['fail', 60_000, 'new'], ['pass', 120_000, null], ['fail', 180_000, 'old']] as const) {
        const { run } = await createTestRun(tx, { ...testsEnv, now: () => w.clock.now + at }, actor, p, { name: `Run ${result}`, environment: 'staging', ...(system ? { system } : {}), caseIds: [testCase.id], testerId: actor.userId })
        const [e] = await tx.named('test.execution')<{ id: string }>`select id from test_executions where run_id = ${run.id}`
        await updateTestExecution(tx, { ...testsEnv, now: () => w.clock.now + at }, actor, e!.id, { version: 1, result, comment: 'a private comment' }, { manage: true })
      }
      return { item, testCase }
    })
    const threads = ['open', 'resolved'].map((status) => ({ id: Bun.randomUUIDv7(), status }))
    for (const t of threads) {
      await w.t.admin`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, status, resolved_at) values (${t.id}, ${A}, ${p}, ${s.documents.design!}, ${{ quote: 'a private quote' }}::jsonb, ${t.status}, ${t.status === 'resolved' ? new Date() : null})`
    }

    // a source named after the approval's version was written, one of a document that has no version yet, one taken away and one that waits
    const named = await source(p, s.documents.requirements!, '1.1')
    await w.t.admin`delete from spec_document_versions where document_id = ${f}`
    const onFeature = await source(p, f, '#feature-cart')
    await source(p, s.documents.requirements!, '1.2', { waits: true })
    await source(p, s.documents.requirements!, '1.2', { removed: true })

    const release = await freeze(p)
    expect(release.counts).toEqual({ documents: 4, specs: 1, features: 1, approvals: 1, workItems: 2, testCases: 1, pendingSuggestions: 0, openPoints: 1, unapprovedPhases: 2 })
    const record = await recordOf(release.id)
    expect(record.specs).toEqual([{ id: s.id, slug: s.slug, title: 'Cart', type: 'feature', flow: 'requirements-first', phases: [{ phase: 'requirements', approved: true }, { phase: 'design', approved: false }, { phase: 'tasks', approved: false }] }])
    expect(record.workItems!.map((i) => [i.title, i.specId ?? null, i.status])).toEqual([['Build the cart', s.id, item.status], ['Buy a cake', null, item.status]])
    expect(record.workItems![0]).toMatchObject({ id: item.id, key: expect.stringMatching(/^R[A-Z]{2}-\d+$/) })
    expect(record.testCases).toEqual([expect.objectContaining({ id: testCase.id, title: 'Adds an item', status: 'active', result: 'pass', criteria: [{ specId: s.id, criterion: '1.1' }] })])
    expect(record.featureLinks).toEqual([{ specId: s.id, documentId: f }])
    const sources = [{ documentId: s.documents.requirements!, sources: [{ id: named, a: '1.1' }] }, { documentId: f, sources: [{ id: onFeature, a: '#feature-cart' }] }]
    expect(record.sources).toEqual(sources.toSorted((a, b) => (a.documentId < b.documentId ? -1 : 1)))
    const [first] = (await w.t.admin`select v.kind, v.requirement_sources as sources from spec_release_documents d join spec_document_versions v on v.id = d.version_id where d.release_id = ${release.id} and d.document_id = ${f}`) as Array<{ kind: string; sources: unknown }>
    expect(first).toEqual({ kind: 'baseline', sources: [{ id: onFeature, a: '#feature-cart' }] })
    expect(record.openPoints).toEqual([expect.objectContaining({ id: threads[0]!.id, kind: 'comment', documentId: s.documents.design, specId: s.id })])
    const approvals = (await w.t.admin`select spec_id, phase, step_name, user_id, source, revision::int as revision from spec_release_approvals where release_id = ${release.id}`) as unknown[]
    expect(approvals).toEqual([{ spec_id: s.id, phase: 'requirements', step_name: 'Legal', user_id: P.projectOwner.userId, source: 'person', revision }])
    const text = JSON.stringify(record)
    expect(text).not.toContain('private')
    for (const who of Object.values(P)) expect(text).not.toContain(who.userId)
  })

  test('its scope: features with everything under them and the specs that change one of them, or named specs; knowledge files never', async () => {
    const p = await project()
    const [root, other] = [await feature(p, 'root'), await feature(p, 'other')]
    const kid = await feature(p, 'child', root)
    const grandkid = await feature(p, 'grandchild', kid)
    const [linked, loose] = [await spec(p, 'Linked'), await spec(p, 'Loose')]
    await inA((tx) => setSpecFeatures(tx, sctx, actorOf(P.projectOwner), linked.id, [grandkid]))
    await inA((tx) => createProjectDoc(tx, sctx, actorOf(P.projectOwner), p, { kind: 'steering', name: 'glossary', title: 'Glossary' } as never))
    const knowledge = Bun.randomUUIDv7()
    await w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (${knowledge}, ${A}, ${p}, 'knowledge', 'notes', 'Notes', 'x', ${sha('x')}, 1)`

    const byFeature = await freeze(p, { scope: { type: 'features', featureIds: [root, root] } })
    expect(byFeature.scope).toEqual({ type: 'features', featureIds: [root] })
    expect((await heldBy(byFeature.id)).map((h) => h.documentId).sort()).toEqual([root, kid, grandkid, ...Object.values(linked.documents)].sort())
    const bySpec = await freeze(p, { scope: { type: 'specs', specIds: [loose.id] } })
    expect((await heldBy(bySpec.id)).map((h) => h.documentId).sort()).toEqual(Object.values(loose.documents).sort())
    const whole = await freeze(p)
    const all = (await heldBy(whole.id)).map((h) => h.documentId)
    expect(all).toHaveLength(3 + 1 + 6 + 1)
    expect(all).toContain(other)
    expect(all).not.toContain(knowledge)

    // an id of another project, a deleted spec and a random id are refused, naming them
    const elsewhere = await spec(await project(), 'Elsewhere')
    await inA((tx) => deleteSpec(tx, sctx, actorOf(P.projectOwner), loose.id))
    const stray = Bun.randomUUIDv7()
    const res = await call(P.admin, 'POST', releasesPath(p), { name: 'Wrong', kind: 'baseline', freeze: true, scope: { type: 'specs', specIds: [linked.id, elsewhere.id, loose.id, stray] } })
    expect(errorOf(res)).toEqual([422, 'release_scope_invalid'])
    expect(res.body.error.details).toEqual({ reason: 'unknown', ids: [elsewhere.id, loose.id, stray] })
    expect(errorOf(await call(P.admin, 'POST', `${releasesPath(p)}/check`, { scope: { type: 'features', featureIds: [linked.id] } }))).toEqual([422, 'release_scope_invalid'])
    // a spec deleted after a plan was made
    const plan = (await call(P.admin, 'POST', releasesPath(p), { name: 'Planned', kind: 'release', scope: { type: 'specs', specIds: [linked.id] } })).body.release as Release
    await inA((tx) => deleteSpec(tx, sctx, actorOf(P.projectOwner), linked.id))
    expect(errorOf(await call(P.admin, 'POST', `${releasePath(plan.id)}/freeze`, { version: 1 }))).toEqual([422, 'release_scope_invalid'])
  })

  test('an empty project has nothing to freeze', async () => {
    const p = await project()
    await w.t.admin`delete from spec_documents where project_id = ${p}`
    const res = await call(P.admin, 'POST', releasesPath(p), { name: 'Empty', kind: 'baseline', freeze: true })
    expect([...errorOf(res), res.body.error.details]).toEqual([422, 'release_scope_invalid', { reason: 'empty' }])
    expect(await releasesOf(p)).toEqual([])
  })
})

describe('warnings, failures and pressing twice', () => {
  test('warnings are counted before and in the freeze; the policy makes each a stop, and a stopped freeze leaves nothing', async () => {
    const p = await project()
    const s = await spec(p, 'Open ends')
    await type(s.documents.requirements!, 'Still typing.')
    await w.t.admin`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor) values (${Bun.randomUUIDv7()}, ${A}, ${p}, ${s.documents.design!}, '{}'::jsonb)`
    const suggested = await call(P.commenter, 'POST', `/api/v1/orgs/${A}/documents/${s.documents.requirements!}/suggestions`, { kind: 'replace_document', markdown: '# Other\n' })
    const pending = suggested.status === 201 ? 1 : 0
    const check = ReleaseCheck.parse((await call(P.admin, 'POST', `${releasesPath(p)}/check`, {})).body)
    expect(check).toEqual({ documents: 3, specs: 1, pendingSuggestions: pending, openPoints: 1, unapprovedPhases: 3, blockedBy: [], secrets: { documents: 0, first: [] } })
    expect(await versionsOf(p)).toBe(3)

    for (const key of ['openPoints', 'unapprovedPhases'] as const) {
      const policy = { pendingSuggestions: 'warn', openPoints: 'warn', unapprovedPhases: 'warn', [key]: 'stop' }
      expect((await call(P.admin, 'PUT', `/api/v1/orgs/${A}/spec-projects/${p}/release-policy`, policy)).body).toEqual(policy)
      expect((await call(P.admin, 'POST', `${releasesPath(p)}/check`, {})).body.blockedBy).toEqual([key])
      const res = await call(P.admin, 'POST', releasesPath(p), { name: 'Stopped', kind: 'baseline', freeze: true })
      expect(errorOf(res)).toEqual([409, 'release_blocked'])
      expect(res.body.error.details).toEqual({ blockedBy: [key], [key]: check[key] })
    }
    expect(await versionsOf(p)).toBe(3)
    expect(await releasesOf(p)).toEqual([])
    const [doc] = (await w.t.admin`select revision::int as revision, markdown from spec_documents where id = ${s.documents.requirements!}`) as Array<{ revision: number; markdown: string }>
    expect(doc!.markdown).not.toContain('Still typing.')

    // a planned one stays planned when it is stopped, and freezes once the policy lets it
    const plan = (await call(P.admin, 'POST', releasesPath(p), { name: 'Stopped', kind: 'baseline' })).body.release as Release
    expect(errorOf(await call(P.admin, 'POST', `${releasePath(plan.id)}/freeze`, { version: 1 }))).toEqual([409, 'release_blocked'])
    expect((await call(P.admin, 'GET', releasePath(plan.id))).body.release).toMatchObject({ state: 'planned', version: 1, counts: null })
    await call(P.admin, 'PUT', `/api/v1/orgs/${A}/spec-projects/${p}/release-policy`, { pendingSuggestions: 'warn', openPoints: 'warn', unapprovedPhases: 'warn' })
    const frozen = await call(P.admin, 'POST', `${releasePath(plan.id)}/freeze`, { version: 1 })
    expect(frozen.body.release).toMatchObject({ state: 'frozen', version: 2, counts: { openPoints: 1, unapprovedPhases: 3 } })
  })

  test('a failure at any step leaves no version, no revision and no release', async () => {
    const p = await project()
    const s = await spec(p, 'Half way')
    await type(s.documents.requirements!, 'Typed.')
    await setText(s.documents.design!, '# Changed\n')
    const state = async () => JSON.stringify([await versionsOf(p), await releasesOf(p), await w.t.admin`select id, revision::text, markdown_sha256, authors_since_version from spec_documents where project_id = ${p} order by id`, await w.t.admin`select count(*)::int as n from spec_activity where project_id = ${p}`])
    const before = await state()
    for (const at of ['record', 'end'] as const) {
      const failed = await createFrozenRelease(env({ onStep: async (step) => { if (step === at) throw new Error(`stopped at ${step}`) } }), actorOf(P.admin), A, p, { name: 'Half', kind: 'release' }).catch((e: unknown) => e)
      expect(String(failed)).toContain(`stopped at ${at}`)
      expect(await state()).toBe(before)
    }
    expect((await freeze(p, { name: 'Half' })).counts!.documents).toBe(3)
  })

  test('a document over the limit stops it with the name of the document', async () => {
    const p = await project()
    const s = await spec(p, 'Too long')
    await type(s.documents.design!, 'x'.repeat(5000))
    const refused = await createFrozenRelease(env({ maxDocumentBytes: 2000 }), actorOf(P.admin), A, p, { name: 'Long', kind: 'release' }).catch((e: unknown) => e)
    expect(refused).toMatchObject({ code: 'limit_reached', details: { limit: 'document_bytes', documentId: s.documents.design } })
    expect(String((refused as Error).message)).toContain('larger than the limit')
    expect(await releasesOf(p)).toEqual([])
  })

  test('pressing twice gives one release: the same key answers the same, without a key the name is taken, and a frozen one does not freeze again', async () => {
    const p = await project()
    await spec(p, 'Twice')
    const key = { 'idempotency-key': `rel-${Bun.randomUUIDv7()}` }
    const body = { name: 'Once', kind: 'baseline', freeze: true }
    const first = await call(P.admin, 'POST', releasesPath(p), body, key)
    const second = await call(P.admin, 'POST', releasesPath(p), body, key)
    expect([first.status, second.status]).toEqual([201, 201])
    expect(second.body).toEqual(first.body)
    expect(await releasesOf(p)).toHaveLength(1)

    const both = await Promise.all([1, 2, 3].map(() => call(P.admin, 'POST', releasesPath(p), { ...body, name: 'At once' })))
    expect(both.map((r) => r.status).sort()).toEqual([201, 409, 409])
    expect(both.filter((r) => r.status === 409).map((r) => r.body.error.code)).toEqual(['release_name_taken', 'release_name_taken'])
    expect(errorOf(await call(P.admin, 'POST', releasesPath(p), { ...body, name: '  at ONCE ' }))).toEqual([409, 'release_name_taken'])

    const plan = (await call(P.admin, 'POST', releasesPath(p), { name: 'Plan', kind: 'release' })).body.release as Release
    const freezes = await Promise.all([1, 2].map(() => call(P.admin, 'POST', `${releasePath(plan.id)}/freeze`, { version: 1 })))
    expect(freezes.map((r) => r.status).sort()).toEqual([200, 409])
    expect(freezes.find((r) => r.status === 409)!.body.error.code).toBe('release_frozen')
    expect(errorOf(await call(P.admin, 'PATCH', releasePath(plan.id), { version: 2, name: 'Other' }))).toEqual([409, 'release_frozen'])
    expect((await heldBy(plan.id)).length).toBe(3)
  })
})

describe('the cleaning jobs leave held versions alone', () => {
  const at = (days: number) => new Date(Date.now() - days * DAY)
  // what earlier tests deleted is purged first, so each test counts its own
  beforeEach(async () => void (await purgeSpecs(w.t.db, w.clock.now + 31 * DAY)))

  test('specs.versions.prune: a held automatic version stays whatever its age, and the rest is thinned as without it', async () => {
    const p = await project()
    const s = await spec(p, 'Old history')
    const d = s.documents.requirements!
    const ids: string[] = []
    // forty automatic versions, one every six minutes from noon on, 200 days ago: the rules keep the last of a day, so no midnight (UTC) may lie between them.
    // The release holds the third
    const noon = Math.floor(at(200).getTime() / DAY) * DAY + DAY / 2
    for (let i = 0; i < 40; i++) {
      const id = Bun.randomUUIDv7()
      ids.push(id)
      const text = `# Requirements\n\nState ${i}.\n`
      await w.t.admin`insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_at, revision, upto_update_id)
        values (${id}, ${A}, ${d}, ${p}, 'auto', ${text}, ${sha(text)}, ${new Date(noon + i * 360_000)}, ${i + 2}, 0)`
      if (i === 2) {
        await setText(d, text)
        await w.t.admin`update spec_document_versions set created_at = ${new Date(at(200).getTime() - DAY)} where document_id = ${d} and created_at > ${at(100)}`
        const release = await freeze(p, { name: 'Holds state 2' })
        expect((await heldBy(release.id)).find((h) => h.documentId === d)).toMatchObject({ versionId: id, versionKind: 'auto', written: false })
      }
    }
    const facts = async (): Promise<VersionFacts[]> =>
      (await w.t.admin`select v.id, v.document_id as "documentId", v.kind, v.name is not null as named, v.created_at as "createdAt", v.restored_from_version_id as "restoredFromVersionId",
          exists (select 1 from spec_release_documents h where h.version_id = v.id) as held from spec_document_versions v where v.project_id = ${p}`) as VersionFacts[]
    const now = new Date()
    const before = await facts()
    const doomed = prunableVersions(before, now)
    expect(doomed.has(ids[2]!)).toBe(false)
    expect(doomed.size).toBeGreaterThan(30)
    // without the release the rules would take it
    expect(prunableVersions(before.map((v) => ({ ...v, held: false })), now).has(ids[2]!)).toBe(true)
    await pruneVersions(w.t.db, now)
    const left = await facts()
    expect(left.map((v) => v.id).sort()).toEqual(before.map((v) => v.id).filter((id) => !doomed.has(id)).sort())
    expect(left.some((v) => v.id === ids[2])).toBe(true)
    // over the cap per document, whatever its age
    await pruneVersions(w.t.db, now, { config: { ...DEFAULT_VERSION_RETENTION, maxPerDocument: 1 } })
    expect((await facts()).some((v) => v.id === ids[2])).toBe(true)
  })

  test('specs.purge: a purged spec and a purged document leave their held text and its files, nothing else, and free their names', async () => {
    const p = await project()
    const s = await spec(p, 'Will be purged')
    const [shown, hidden] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const doc = await inA((tx) => createProjectDoc(tx, sctx, actorOf(P.projectOwner), p, { kind: 'steering', name: 'house-rules', title: 'House rules' } as never))
    const text = `# House rules\n\n![Plan](${attachmentUrl(A, shown)})\n`
    await setText(doc.id, text)
    for (const id of [shown, hidden]) {
      await w.t.admin`insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, created_by, ready_at)
        values (${id}, ${A}, ${p}, 'document', ${doc.id}, ${doc.id}, 'plan.png', 'image/png', 64, ${sha(id)}, 'ready', ${P.editor.userId}, now())`
    }
    const heldSource = await source(p, doc.id, '#house-rules')
    const release = await freeze(p, { name: 'Before the purge' })
    await source(p, doc.id, '#house-rules')
    const before = await heldBy(release.id)
    expect(before).toHaveLength(4)
    await type(s.documents.requirements!, 'A later, private thought.')
    await inA((tx) => writeDocumentVersion(tx, s.documents.requirements!, { kind: 'named', name: 'Later', createdBy: P.editor.userId }, versionCtx()))
    await inA((tx) => deleteSpec(tx, sctx, actorOf(P.projectOwner), s.id))
    await inA((tx) => deleteProjectDoc(tx, sctx, actorOf(P.projectOwner), doc.id))
    const due = w.clock.now + 31 * DAY
    expect(await versionsOf(p)).toBe(6)
    // 29 days on it is all there still
    expect(await purgeSpecs(w.t.db, w.clock.now + 28 * DAY)).toEqual({ specs: 0, projects: 0, documents: 0, kept: 0, failed: [] })
    expect(await purgeSpecs(w.t.db, due)).toEqual({ specs: 1, projects: 0, documents: 1, kept: 4, failed: [] })
    expect(await heldBy(release.id)).toEqual(before)
    const left = (await w.t.admin`select id, kind, spec_id, name, title, markdown, deleted_at from spec_documents where project_id = ${p}`) as Array<{ id: string; kind: string; spec_id: null; name: string; title: string; markdown: string; deleted_at: Date }>
    expect(left).toHaveLength(4)
    for (const k of left) expect(k).toMatchObject({ kind: 'steering', spec_id: null, name: `frozen-${k.id}`, markdown: '', deleted_at: expect.any(Date) })
    expect((await w.t.admin`select id from specs where project_id = ${p}`) as unknown[]).toEqual([])
    // only what the release holds: the later version is gone, the image it shows is there, the other one is not
    expect(await versionsOf(p)).toBe(4)
    const files = (await w.t.admin`select id, document_id, target_id from spec_attachments where project_id = ${p}`) as Array<{ id: string; document_id: string; target_id: string }>
    expect(files.map((f) => f.id)).toEqual([shown])
    expect(files[0]!.document_id).toBe(left.find((k) => k.title === 'House rules')!.id)
    expect(files[0]!.target_id).toBe(files[0]!.document_id)
    // and the source it counted, not the one named after it
    expect((await w.t.admin`select id, document_id from requirement_sources where project_id = ${p}`) as unknown[]).toEqual([{ id: heldSource, document_id: files[0]!.document_id }])
    // kept documents are nowhere: not in the list, not in a count, not in the next release
    expect((await call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${p}/documents`)).body.items ?? []).toEqual([])
    // the names are free again, and the purge has nothing more to do
    const again = await inA((tx) => createProjectDoc(tx, sctx, actorOf(P.projectOwner), p, { kind: 'steering', name: 'house-rules', title: 'House rules' } as never))
    expect(await purgeSpecs(w.t.db, due)).toEqual({ specs: 0, projects: 0, documents: 0, kept: 0, failed: [] })
    const next = await freeze(p, { name: 'After the purge' })
    expect((await heldBy(next.id)).map((h) => h.documentId)).toEqual([again.id])

    // once the release is deleted, the next purge takes the kept documents, versions and files
    const gone = await call(P.projectOwner, 'DELETE', releasePath(release.id), { reason: 'The project started again' })
    expect(gone.body).toEqual({ deleted: true })
    expect(await versionsOf(p)).toBe(5)
    expect(await purgeSpecs(w.t.db, due)).toMatchObject({ specs: 0, documents: 4, kept: 0 })
    expect((await w.t.admin`select id from spec_documents where project_id = ${p}`) as unknown[]).toEqual([{ id: again.id }])
    expect((await w.t.admin`select id from spec_attachments where project_id = ${p}`) as unknown[]).toEqual([])
  })

  test('specs.attachments.sweep keeps the file of an image a held version shows, in a live and in a kept document', async () => {
    const { sweepAttachments } = await import('../../attachments.ts')
    const p = await project()
    const doc = await inA((tx) => createProjectDoc(tx, sctx, actorOf(P.projectOwner), p, { kind: 'steering', name: 'pictures', title: 'Pictures' } as never))
    const shown = Bun.randomUUIDv7()
    await setText(doc.id, `![Old](${attachmentUrl(A, shown)})\n`)
    await w.t.admin`insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, created_by, ready_at, deleted_at)
      values (${shown}, ${A}, ${p}, 'document', ${doc.id}, ${doc.id}, 'old.png', 'image/png', 64, ${sha(shown)}, 'ready', ${P.editor.userId}, now(), ${new Date(w.clock.now - 90 * DAY)})`
    await freeze(p)
    await setText(doc.id, 'No picture any more.\n')
    const deleted: string[] = []
    const sweep = () => sweepAttachments({ db: w.t.db, objects: { delete: async (_tx: unknown, _org: string, id: string) => void deleted.push(id) } as never }, w.clock.now + 200 * DAY)
    const there = async () => ((await w.t.admin`select id from spec_attachments where id = ${shown}`) as unknown[]).length
    await sweep()
    expect(await there()).toBe(1)
    await inA((tx) => deleteProjectDoc(tx, sctx, actorOf(P.projectOwner), doc.id))
    expect(await purgeSpecs(w.t.db, w.clock.now + 31 * DAY)).toMatchObject({ kept: 1 })
    await sweep()
    expect(await there()).toBe(1)
  })

  test('nothing else can delete a held version: the database refuses it', async () => {
    const p = await project()
    const s = await spec(p, 'Guarded')
    const release = await freeze(p)
    const [held] = await heldBy(release.id)
    const refused = await w.t.db.withOrg(A, (tx) => tx.named('test.delete_version')`delete from spec_document_versions where id = ${held!.versionId}`).catch((e: unknown) => e)
    expect(sqlState(refused)).toBe('23503')
    const spec2 = await w.t.db.withOrg(A, (tx) => tx.named('test.delete_spec')`delete from specs where id = ${s.id}`).catch((e: unknown) => e)
    expect(sqlState(spec2)).toBe('23503')
    expect(await heldBy(release.id)).toHaveLength(3)
  })

  test('an archived project takes its releases with it when it is purged, and a deleted organisation all of them', async () => {
    const p = await project()
    const s = await spec(p, 'Goes with its project')
    await freeze(p)
    await inA((tx) => archiveProject(tx, sctx, actorOf(P.projectOwner), p))
    expect(await purgeSpecs(w.t.db, w.clock.now + 31 * DAY)).toMatchObject({ projects: 1, kept: 0 })
    expect((await w.t.admin`select id from spec_releases where project_id = ${p}`) as unknown[]).toEqual([])
    expect((await w.t.admin`select id from spec_document_versions where document_id = ${s.documents.design!}`) as unknown[]).toEqual([])

    const extra = await twoOrgs(w, 'reldel')
    const orgId = extra.orgA.id
    const owner = { userId: extra.members.A.owner.userId, source: 'person' as const }
    const q = await w.t.db.withOrg(orgId, async (tx) => {
      const made = await createProject(tx, sctx, owner, { name: 'Leaves', key: 'LVS', visibility: 'private' }, { builtinSkills: false })
      await createSpec(tx, sctx, owner, made.id, { name: 'One', type: 'feature' })
      return made.id
    }, { userId: owner.userId })
    const release = await createFrozenRelease(env(), owner, orgId, q, { name: 'Last words', kind: 'release' })
    // as the deletion of an organisation does it (privacy/deletion-job.ts)
    await w.t.admin`update organizations set deleted_at = now() where id = ${orgId}`
    await w.t.db.system('privacy.deletion', async (tx) => {
      await eraseOrgAudit(tx, orgId)
      await tx.named('test.org_delete')`delete from organizations where id = ${orgId}`
    })
    for (const n of [
      await w.t.admin`select 1 from spec_releases where org_id = ${orgId}`,
      await w.t.admin`select 1 from spec_release_documents where release_id = ${release.id}`,
      await w.t.admin`select 1 from spec_release_records where release_id = ${release.id}`,
      await w.t.admin`select 1 from spec_document_versions where org_id = ${orgId}`,
    ] as unknown[][]) expect(n).toHaveLength(0)
  })
})

describe('deleting a release', () => {
  test('a plan that somebody froze meanwhile is not deleted as a plan: what it holds would go for good', async () => {
    const p = await project()
    const s = await spec(p, 'Meanwhile')
    await setText(s.documents.requirements!, '# One\n')
    const plan = (await call(P.projectOwner, 'POST', releasesPath(p), { name: 'Winter', kind: 'release', date: '2030-01-15' })).body.release
    const seen = { reason: 'Not needed', state: 'planned' }
    expect((await call(P.admin, 'POST', `${releasePath(plan.id)}/freeze`, { version: plan.version })).status).toBeLessThan(300)
    const refused = await call(P.projectOwner, 'DELETE', releasePath(plan.id), seen)
    expect(errorOf(refused)).toEqual([409, 'version_conflict'])
    expect(refused.body.error.details.current).toMatchObject({ id: plan.id, state: 'frozen' })
    expect((await heldBy(plan.id)).length).toBeGreaterThan(0)
    // who read what goes with a frozen one deletes it; so does a program that says nothing about it, as before
    expect((await call(P.projectOwner, 'DELETE', releasePath(plan.id), { ...seen, state: 'frozen' })).body).toEqual({ deleted: true })
    const still = (await call(P.projectOwner, 'POST', releasesPath(p), { name: 'Winter', kind: 'release', date: '2030-01-15' })).body.release
    expect((await call(P.projectOwner, 'DELETE', releasePath(still.id), { ...seen, state: 'late' })).status).toBe(400)
    expect((await call(P.projectOwner, 'DELETE', releasePath(still.id), seen)).body).toEqual({ deleted: true })
  })

  test('an Owner with a reason: the text it alone held is ordinary history again, who and why stays, and the name is free', async () => {
    const p = await project()
    const s = await spec(p, 'Shared')
    await setText(s.documents.requirements!, '# One\n')
    const first = await freeze(p, { name: 'First' })
    await setText(s.documents.requirements!, '# Two\n')
    const second = await freeze(p, { name: 'Second' })
    const kinds = async () => Object.fromEntries(((await w.t.admin`select id, kind from spec_document_versions where project_id = ${p}`) as Array<{ id: string; kind: string }>).map((v) => [v.id, v.kind]))
    const own = (await heldBy(first.id)).find((h) => h.documentId === s.documents.requirements)!
    const both = (await heldBy(second.id)).find((h) => h.documentId === s.documents.requirements)!
    expect([(await kinds())[own.versionId], (await kinds())[both.versionId]]).toEqual(['baseline', 'baseline'])

    for (const body of [{}, { reason: '' }, { reason: '   ' }, { reason: 'x'.repeat(RELEASE_LIMITS.reasonChars + 1) }, { reason: 'a\u0000b' }]) expect((await call(P.projectOwner, 'DELETE', releasePath(first.id), body)).status).toBe(400)
    expect((await call(P.projectOwner, 'DELETE', releasePath(first.id), { reason: 'Frozen by mistake: 東京 😀' })).body).toEqual({ deleted: true })
    expect([(await kinds())[own.versionId], (await kinds())[both.versionId]]).toEqual(['auto', 'baseline'])
    expect(errorOf(await call(P.projectOwner, 'GET', releasePath(first.id)))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.projectOwner, 'DELETE', releasePath(first.id), { reason: 'Again' }))).toEqual([404, 'not_found'])
    const page = ReleasePage.parse((await call(P.viewer, 'GET', releasesPath(p))).body)
    expect(page.items.map((r) => r.name)).toEqual(['Second'])
    expect(page.deleted).toEqual([expect.objectContaining({ name: 'First', state: 'frozen', reason: 'Frozen by mistake: 東京 😀', deletedByName: expect.any(String) })])
    for (const table of ['spec_release_documents', 'spec_release_records', 'spec_release_approvals'] as const) expect((await w.t.admin.unsafe(`select 1 from ${table} where release_id = '${first.id}'`)) as unknown[]).toHaveLength(0)
    expect((await freeze(p, { name: 'First' })).name).toBe('First')
  })

  test('a release something signed stands on stays', async () => {
    const p = await project()
    await spec(p, 'Signed')
    const release = await freeze(p)
    const { ApiError } = await import('../../../http/errors.ts')
    const remove = registerReleaseGuard('test.signed', async (_tx, r) => {
      if (r.id === release.id) throw new ApiError('release_signed')
    })
    try {
      expect(errorOf(await call(P.projectOwner, 'DELETE', releasePath(release.id), { reason: 'No' }))).toEqual([409, 'release_signed'])
      expect(await heldBy(release.id)).toHaveLength(3)
    } finally {
      remove()
    }
    expect((await call(P.projectOwner, 'DELETE', releasePath(release.id), { reason: 'Yes' })).status).toBe(200)
  })
})

describe('planning', () => {
  async function connect(projectId: string, fullName: string): Promise<string> {
    const [inst, repo, link] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type) values (${inst}, ${A}, 'github', ${`i-${inst}`}, 'acme', 'Organization')`
    await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, private, html_url, clone_url, synced_at)
      values (${repo}, ${A}, ${inst}, 'github', ${`r-${repo}`}, ${fullName}, true, 'https://github.com/acme/x', 'https://github.com/acme/x.git', now())`
    await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${link}, ${A}, ${projectId}, ${repo})`
    return link
  }

  test('#1325: a freeze keeps the commit of each branch; the default branch is then read there, a release branch as it is', async () => {
    const p = await project()
    const about = await feature(p, 'about-five')
    const [shop, web, slow, tagged] = [await connect(p, 'acme/shop'), await connect(p, 'acme/web'), await connect(p, 'acme/slow'), await connect(p, 'acme/tagged')]
    await w.t.admin`update repositories set default_branch = 'main' where org_id = ${A} and id in (select git_repository_id from spec_project_repositories where project_id = ${p})`
    const heads: Record<string, string> = { 'acme/shop main': '1'.repeat(40), 'acme/web release/5': '5'.repeat(40) }
    const asked: string[] = []
    const keepCommits = (orgId: string, ids: readonly string[]) =>
      keepBranchCommits({ db: w.t.db, logger: w.deps.logger, waitMs: 300, host: () => ({ getBranchHead: async (r, branch) => {
        asked.push(`${r.owner}/${r.name} ${branch}`)
        if (r.name === 'slow') await Bun.sleep(1_000)
        return { commitSha: heads[`${r.owner}/${r.name} ${branch}`] ?? 'a'.repeat(40), treeSha: 't' }
      } }) }, orgId, ids)
    const planned = await inA((tx) => createRelease(tx, freezeEnv(w.deps), actorOf(P.admin), p, { name: 'Five', kind: 'release', repositories: [
      { repositoryId: shop, refType: 'branch', ref: 'main' }, { repositoryId: web, refType: 'branch', ref: 'release/5' }, { repositoryId: slow, refType: 'branch', ref: 'main' }, { repositoryId: tagged, refType: 'tag', ref: 'v5' },
    ] }, { freezing: false }))
    expect(planned.repositories.map((r) => r.commit)).toEqual([null, null, null, null])
    const codeOf = async () => Object.fromEntries((await inA((tx) => releasesWithCode(tx, p)))[0]!.code.map((x) => [x.fullName, [x.ref.type, x.ref.name, x.branch?.at ?? null]]))
    expect((await codeOf())['acme/shop']).toEqual(['branch', 'main', 'now'])
    const started = performance.now()
    await freezeRelease(env({ keepCommits }), actorOf(P.admin), A, planned.id, planned.version)
    // a host that does not answer does not hold up the freeze
    expect(performance.now() - started).toBeLessThan(5_000)
    expect(asked.sort()).toEqual(['acme/shop main', 'acme/slow main', 'acme/web release/5'])
    const seen = ReleaseAnswer.parse((await call(P.viewer, 'GET', releasePath(planned.id))).body).release
    expect(Object.fromEntries(seen.repositories.map((r) => [r.fullName, r.commit]))).toEqual({ 'acme/shop': '1'.repeat(40), 'acme/slow': null, 'acme/tagged': null, 'acme/web': '5'.repeat(40) })
    expect(await codeOf()).toEqual({ 'acme/shop': ['commit', '1'.repeat(40), 'kept'], 'acme/slow': ['branch', 'main', 'moving'], 'acme/tagged': ['tag', 'v5', null], 'acme/web': ['branch', 'release/5', null] })

    // a document about the release is checked there too, and a push to the default branch says nothing about it
    await w.t.admin`update spec_documents set code_release_id = ${planned.id} where id = ${about}`
    const refs = await inA((tx) => releaseRefs(tx, planned.id))
    expect([refs.get(shop), refs.get(web), refs.get(slow)]).toEqual([{ type: 'commit', name: '1'.repeat(40) }, { type: 'branch', name: 'release/5' }, { type: 'branch', name: 'main' }])
    const gitOf = async (id: string) => ((await w.t.admin`select git_repository_id as id from spec_project_repositories where id = ${id}`) as Array<{ id: string }>)[0]!.id
    const checked = async (id: string, name: string) => { const git = await gitOf(id); return inA((tx) => checkDocumentsOfRef(tx, { gitRepositoryId: git, ref: { type: 'branch', name }, commit: 'b'.repeat(40), at: new Date(), delivery: 'd' })) }
    expect([await checked(shop, 'main'), await checked(web, 'release/5'), await checked(slow, 'main')]).toEqual([0, 1, 1])

    // asked once: a later push is not taken for the commit of that day
    heads['acme/shop main'] = '2'.repeat(40)
    await keepCommits(A, [planned.id])
    expect((await codeOf())['acme/shop']![1]).toBe('1'.repeat(40))
  })

  test('#1117: the check before a freeze names the code that the Git hosts do not have, and stops nothing', async () => {
    const p = await project()
    const [shop, web, slow, gone, down] = [await connect(p, 'acme/shop'), await connect(p, 'acme/web'), await connect(p, 'acme/slow'), await connect(p, 'acme/gone'), await connect(p, 'acme/down')]
    const foreign = await connect(await project(), 'acme/foreign')
    const there = new Set(['acme/shop branch main', 'acme/web tag v5'])
    const asked: string[] = []
    const missingOf = (repositories: ReleaseRepositoryInput[]) =>
      codeNotFound({ db: w.t.db, waitMs: 300, host: () => ({
        getReleaseCommit: async (r, ref) => {
          asked.push(`${r.owner}/${r.name}`)
          if (r.name === 'slow') await Bun.sleep(1_000)
          if (r.name === 'down') throw new Error('502')
          return there.has(`${r.owner}/${r.name} ${ref.type} ${ref.name}`) ? { commitSha: 'a'.repeat(40), treeSha: 't' } : null
        },
        // the repository itself is no longer shown to the app: nothing is known about its code
        assertReadable: async (r) => { if (r.name === 'gone') throw new Error('404') },
      }) }, A, p, repositories)
    const typo = { repositoryId: shop, refType: 'commit', ref: 'deadbeefdeadbeef' } as const
    expect(await missingOf([typo, { repositoryId: web, refType: 'tag', ref: 'v5' }, { repositoryId: slow, refType: 'tag', ref: 'x' }, { repositoryId: gone, refType: 'tag', ref: 'x' }, { repositoryId: down, refType: 'tag', ref: 'x' }, { repositoryId: foreign, refType: 'tag', ref: 'x' }])).toEqual([{ ...typo, fullName: 'acme/shop' }])
    expect(asked.sort()).toEqual(['acme/down', 'acme/gone', 'acme/shop', 'acme/slow', 'acme/web'])
    expect(await missingOf([{ repositoryId: shop, refType: 'branch', ref: 'main' }, { repositoryId: web, refType: 'tag', ref: 'v6' }])).toEqual([{ repositoryId: web, refType: 'tag', ref: 'v6', fullName: 'acme/web' }])
    // the route: absent when nothing was asked, empty when no host answers, and the counts are there in any case
    const check = async (body: Record<string, unknown>) => ReleaseCheck.parse((await call(P.admin, 'POST', `${releasesPath(p)}/check`, body)).body)
    expect(await check({})).not.toHaveProperty('codeMissing')
    expect(await check({ repositories: [typo] })).toMatchObject({ documents: 0, codeMissing: [] })
    expect((await call(P.admin, 'POST', `${releasesPath(p)}/check`, { repositories: [{ ...typo, ref: 'main' }] })).status).toBe(400)
  })

  test('a planned release changes until it is frozen; each repository names a branch, tag or commit and is remembered when it is disconnected', async () => {
    const p = await project()
    await spec(p, 'Planned')
    const [web, api] = [await connect(p, 'acme/web'), await connect(p, 'acme/api')]
    await w.t.admin`update spec_project_repositories set specs_root = 'docs/specs', created_at = now() - interval '1 day' where id = ${web}`
    const foreign = await connect(await project(), 'acme/foreign')
    const made = await call(P.admin, 'POST', releasesPath(p), { name: ' 2.0 “Ünïcode” 東京 😀 ', kind: 'release', date: '2027-01-31', note: 'Line one\nLine two', repositories: [{ repositoryId: web, refType: 'branch', ref: 'release/2.0' }] })
    expect(made.status).toBe(201)
    const plan = ReleaseAnswer.parse(made.body).release
    expect(plan).toMatchObject({ name: '2.0 “Ünïcode” 東京 😀', state: 'planned', date: '2027-01-31', note: 'Line one\nLine two', counts: null, frozenAt: null, version: 1, repositories: [{ repositoryId: web, fullName: 'acme/web', refType: 'branch', ref: 'release/2.0' }] })
    const path = releasePath(plan.id)
    expect(errorOf(await call(P.admin, 'PATCH', path, { version: 1, repositories: [{ repositoryId: foreign, refType: 'tag', ref: 'v1' }] }))).toEqual([400, 'validation_failed'])
    expect(errorOf(await call(P.admin, 'PATCH', path, { version: 1, repositories: [{ repositoryId: web, refType: 'tag', ref: 'v1' }, { repositoryId: web, refType: 'tag', ref: 'v2' }] }))).toEqual([400, 'validation_failed'])
    for (const ref of ['', 'a b', '-x', 'a..b', 'a~1', 'x'.repeat(256), 'feature.lock', 'a\nb']) expect((await call(P.admin, 'PATCH', path, { version: 1, repositories: [{ repositoryId: web, refType: 'tag', ref }] })).status).toBe(400)
    expect((await call(P.admin, 'PATCH', path, { version: 1, repositories: [{ repositoryId: web, refType: 'commit', ref: 'main' }] })).status).toBe(400)
    // nothing changed: the version stays
    expect((await call(P.admin, 'PATCH', path, { version: 1, note: 'Line one\nLine two' })).body.release.version).toBe(1)
    const changed = await call(P.admin, 'PATCH', path, { version: 1, date: null, repositories: [{ repositoryId: api, refType: 'commit', ref: 'abcdef1' }, { repositoryId: web, refType: 'tag', ref: 'v2.0' }] })
    expect(changed.body.release).toMatchObject({ version: 2, date: null, repositories: [{ fullName: 'acme/api', ref: 'abcdef1' }, { fullName: 'acme/web', ref: 'v2.0' }] })
    const stale = await call(P.admin, 'PATCH', path, { version: 1, name: 'Stale' })
    expect(errorOf(stale)).toEqual([409, 'version_conflict'])
    expect(stale.body.error.details.current).toMatchObject({ version: 2 })
    expect(errorOf(await call(P.admin, 'POST', `${path}/freeze`, { version: 1 }))).toEqual([409, 'version_conflict'])
    expect((await call(P.admin, 'POST', `${path}/freeze`, { version: 2 })).body.release).toMatchObject({ state: 'frozen', version: 3 })
    // the folders of the project's first repository, which hold when it is connected another way or not at all
    const roots = async () => (await w.t.admin`select specs_root, steering_root from spec_releases where id = ${plan.id}`)[0]
    expect(await roots()).toEqual({ specs_root: 'docs/specs', steering_root: '.nexgile/steering' })
    await w.t.admin`delete from spec_project_repositories where id = ${web}`
    expect(await roots()).toEqual({ specs_root: 'docs/specs', steering_root: '.nexgile/steering' })
    expect((await call(P.viewer, 'GET', path)).body.release.repositories).toEqual([{ repositoryId: api, fullName: 'acme/api', refType: 'commit', ref: 'abcdef1', commit: null }, { repositoryId: null, fullName: 'acme/web', refType: 'tag', ref: 'v2.0', commit: null }])
  })

  test('names, notes and scopes at their limits', async () => {
    const p = await project()
    await spec(p, 'Limits')
    const make = (body: Record<string, unknown>) => {
      w.clock.now += 20_000
      return call(P.admin, 'POST', releasesPath(p), { name: 'N', kind: 'baseline', ...body })
    }
    expect((await make({ name: 'x'.repeat(RELEASE_LIMITS.nameChars), note: 'n'.repeat(RELEASE_LIMITS.noteChars) })).status).toBe(201)
    for (const bad of [
      { name: '' },
      { name: '   ' },
      { name: 'x'.repeat(RELEASE_LIMITS.nameChars + 1) },
      { name: 'a\nb' },
      { name: 'a\u202eb' },
      { note: 'n'.repeat(RELEASE_LIMITS.noteChars + 1) },
      { kind: 'other' },
      { date: '2026-02-30' },
      { scope: { type: 'specs', specIds: [] } },
      { scope: { type: 'project', specIds: [] } },
      { scope: { type: 'specs', specIds: ['nope'] } },
      { extra: 1 },
    ])
      expect([(await make(bad)).status, bad]).toEqual([400, bad])
  })

  test('the list: planned ones first, then by when they were frozen, in pages; the state filter; a wrong cursor', async () => {
    const p = await project()
    await spec(p, 'Listed')
    for (let i = 0; i < 5; i++) await freeze(p, { name: `F${i}` })
    w.clock.now += 61_000
    for (let i = 0; i < 2; i++) await call(P.admin, 'POST', releasesPath(p), { name: `P${i}`, kind: 'release' })
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const page: ReleasePage = ReleasePage.parse((await call(P.viewer, 'GET', `${releasesPath(p)}?limit=3${cursor ? `&cursor=${cursor}` : ''}`)).body)
      seen.push(...page.items.map((r) => r.name))
      cursor = page.nextCursor
    } while (cursor)
    expect(seen.slice(0, 2).sort()).toEqual(['P0', 'P1'])
    expect(seen.slice(2)).toEqual(['F4', 'F3', 'F2', 'F1', 'F0'])
    expect((await call(P.viewer, 'GET', `${releasesPath(p)}?state=planned`)).body.items).toHaveLength(2)
    expect((await call(P.viewer, 'GET', `${releasesPath(p)}?cursor=nonsense`)).status).toBe(400)
  })

  test('at most 200 frozen releases a project; a deleted one makes room', async () => {
    const p = await project()
    await spec(p, 'Many')
    const first = await freeze(p, { name: 'The first' })
    await w.t.admin`insert into spec_releases (id, org_id, project_id, name, kind, state, frozen_at, counts, specs_root, steering_root)
      select gen_random_uuid(), ${A}, ${p}, 'Old ' || n, 'baseline', 'frozen', now() - interval '1 day', '{}'::jsonb, 'a', 'b' from generate_series(1, ${RELEASE_LIMITS.frozenPerProject - 1}) n`
    const over = await call(P.admin, 'POST', releasesPath(p), { name: 'One too many', kind: 'baseline', freeze: true })
    expect([...errorOf(over), over.body.error.details]).toEqual([422, 'limit_reached', { limit: 'frozen_releases_per_project', max: 200 }])
    // a plan is still possible, and is refused when it is frozen
    const plan = (await call(P.admin, 'POST', releasesPath(p), { name: 'Next year', kind: 'release' })).body.release as Release
    expect(errorOf(await call(P.admin, 'POST', `${releasePath(plan.id)}/freeze`, { version: 1 }))).toEqual([422, 'limit_reached'])
    await call(P.projectOwner, 'DELETE', releasePath(first.id), { reason: 'Make room' })
    expect((await call(P.admin, 'POST', `${releasePath(plan.id)}/freeze`, { version: 1 })).status).toBe(200)
  })
})

describe('rights', () => {
  test('every role reads, Owners and Admins plan and freeze, only the project Owner deletes; without a role, in another organisation or signed out there is nothing', async () => {
    const p = await project()
    await spec(p, 'Rights')
    const release = await freeze(p, { name: 'Matrix' })
    const plan = (await call(P.admin, 'POST', releasesPath(p), { name: 'Matrix plan', kind: 'release' })).body.release as Release
    const warn = { pendingSuggestions: 'warn', openPoints: 'warn', unapprovedPhases: 'warn' }
    const status = async (who: Person | null) => {
      w.clock.now += 61_000
      const n = `By ${Math.random()}`
      return [
        (await call(who, 'GET', releasesPath(p))).status,
        (await call(who, 'GET', releasePath(release.id))).status,
        (await call(who, 'POST', `${releasesPath(p)}/check`, {})).status,
        (await call(who, 'POST', releasesPath(p), { name: n, kind: 'baseline' })).status,
        (await call(who, 'POST', releasesPath(p), { name: `${n} frozen`, kind: 'baseline', freeze: true })).status,
        (await call(who, 'PATCH', releasePath(plan.id), { version: 1 })).status,
        (await call(who, 'PUT', `/api/v1/orgs/${A}/spec-projects/${p}/release-policy`, warn)).status,
        (await call(who, 'POST', `${releasePath(release.id)}/freeze`, { version: 9 })).status,
      ]
    }
    const writes = [200, 200, 200, 201, 201, 200, 200, 409]
    const reads = [200, 200, 403, 403, 403, 403, 403, 403]
    const none = [404, 404, 404, 404, 404, 404, 404, 404]
    expect(await status(P.projectOwner)).toEqual(writes)
    expect(await status(P.admin)).toEqual(writes)
    expect(await status(P.orgOwner)).toEqual(writes)
    expect(await status(P.orgAdmin)).toEqual(writes)
    expect(await status(P.editor)).toEqual(reads)
    expect(await status(P.commenter)).toEqual(reads)
    expect(await status(P.viewer)).toEqual(reads)
    // an Admin of the project who is a viewer of the organisation reads only
    expect(await status(P.orgViewer)).toEqual(reads)
    expect(await status(P.stranger)).toEqual(none)
    expect(await status(P.outsider)).toEqual(none)
    expect(await status(null)).toEqual([401, 401, 401, 401, 401, 401, 401, 401])

    const remove = (who: Person | null) => call(who, 'DELETE', releasePath(release.id), { reason: 'Rights' })
    for (const who of [P.admin, P.orgOwner, P.orgAdmin, P.editor, P.commenter, P.viewer, P.orgViewer]) expect((await remove(who)).status).toBe(403)
    for (const who of [P.stranger, P.outsider]) expect((await remove(who)).status).toBe(404)
    expect((await remove(null)).status).toBe(401)
    expect((await call(P.viewer, 'GET', releasePath(release.id))).body.allowed).toEqual(['releases.read'])
    expect((await call(P.admin, 'GET', releasePath(release.id))).body.allowed).toEqual(['releases.read', 'releases.write'])
    expect((await call(P.projectOwner, 'GET', releasePath(release.id))).body.allowed).toEqual(['releases.read', 'releases.write', 'releases.delete'])
    expect((await remove(P.projectOwner)).status).toBe(200)
  })

  test('a token with specs:read reads and never writes; one without the scope does not read; rows of another organisation are invisible to it', async () => {
    const p = await project()
    await spec(p, 'Tokens')
    const release = await freeze(p)
    const mint = async (scopes: string[]) => {
      const at = new Date(w.clock.now)
      const { token } = await w.t.db.withOrg(A, (tx) =>
        insertToken(tx, { kind: 'personal', userId: P.projectOwner.userId, name: `rel ${Math.random()}`, scopes, serviceRole: null, createdBy: P.projectOwner.userId, createdAt: at, expiresAt: new Date(at.getTime() + 30 * DAY) }),
      )
      return { authorization: `Bearer ${token}` }
    }
    const reader = await mint(['specs:read'])
    const answer = await call(null, 'GET', releasePath(release.id), undefined, reader)
    expect([answer.status, answer.body.allowed]).toEqual([200, ['releases.read']])
    const writer = await mint(['specs:read', 'specs:write'])
    expect((await call(null, 'POST', releasesPath(p), { name: 'By token', kind: 'baseline' }, writer)).status).toBeGreaterThanOrEqual(401)
    expect((await call(null, 'DELETE', releasePath(release.id), { reason: 'By token' }, writer)).status).toBeGreaterThanOrEqual(401)
    expect(await releasesOf(p)).toHaveLength(1)
    const other = await mint(['git:read'])
    expect((await call(null, 'GET', releasePath(release.id), undefined, other)).status).toBe(403)
    const seen = await w.t.db.withOrg(B, async (tx) => [
      await tx.named('test.b1')`select 1 from spec_releases`,
      await tx.named('test.b2')`select 1 from spec_release_documents`,
      await tx.named('test.b3')`select 1 from spec_release_records`,
      await tx.named('test.b4')`select 1 from spec_release_approvals`,
      await tx.named('test.b5')`select 1 from spec_release_repositories`,
    ])
    expect(seen.map((r) => r.length)).toEqual([0, 0, 0, 0, 0])
  })

  test('ten freezes a minute for one person', async () => {
    const p = await project()
    await spec(p, 'Often')
    const statuses: number[] = []
    for (let i = 0; i < 11; i++) statuses.push((await call(P.admin, 'POST', releasesPath(p), { name: `Often ${i}`, kind: 'baseline', freeze: true })).status)
    expect(statuses).toEqual([...Array(10).fill(201), 429])
  })
})

describe('the switch and the log', () => {
  test('specs.releases off: every route answers 403 feature_disabled, what is held stays held, and all is back when it is on', async () => {
    const p = await project()
    const s = await spec(p, 'Switch')
    const release = await freeze(p)
    const set = async (on: boolean) => {
      await changeFlag(w.t.db, 'specs.releases', () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-4 test' })
      await w.deps.flags.refresh()
    }
    await set(false)
    try {
      for (const [method, path, body] of [
        ['GET', releasesPath(p)],
        ['POST', releasesPath(p), { name: 'Off', kind: 'baseline' }],
        ['POST', `${releasesPath(p)}/check`, {}],
        ['GET', releasePath(release.id)],
        ['PATCH', releasePath(release.id), { version: 1 }],
        ['POST', `${releasePath(release.id)}/freeze`, { version: 1 }],
        ['DELETE', releasePath(release.id), { reason: 'Off' }],
        ['PUT', `/api/v1/orgs/${A}/spec-projects/${p}/release-policy`, { pendingSuggestions: 'warn', openPoints: 'warn', unapprovedPhases: 'warn' }],
      ] as const)
        expect(errorOf(await call(P.projectOwner, method, path, body))).toEqual([403, 'feature_disabled'])
      await inA((tx) => deleteSpec(tx, sctx, actorOf(P.projectOwner), s.id))
      expect((await purgeSpecs(w.t.db, w.clock.now + 31 * DAY)).kept).toBeGreaterThanOrEqual(3)
    } finally {
      await set(true)
    }
    expect((await call(P.viewer, 'GET', releasePath(release.id))).status).toBe(200)
    expect(await heldBy(release.id)).toHaveLength(3)
  })

  test('audit rows and the project activity carry ids, counts and field names, never a name, a note or a reason', async () => {
    const p = await project()
    await spec(p, 'Zebra crossing')
    const plan = (await call(P.admin, 'POST', releasesPath(p), { name: 'Quiet name', kind: 'release', note: 'Quiet note' })).body.release as Release
    await call(P.admin, 'PATCH', releasePath(plan.id), { version: 1, name: 'Quieter name' })
    await call(P.admin, 'POST', `${releasePath(plan.id)}/freeze`, { version: 2 })
    await call(P.projectOwner, 'DELETE', releasePath(plan.id), { reason: 'Quiet reason' })
    await call(P.admin, 'PUT', `/api/v1/orgs/${A}/spec-projects/${p}/release-policy`, { pendingSuggestions: 'stop', openPoints: 'warn', unapprovedPhases: 'warn' })
    const rows = []
    for (const action of ['specs.release.created', 'specs.release.updated', 'specs.release.frozen', 'specs.release.deleted', 'specs.release_policy.changed'])
      rows.push(...(await auditRows(w.t.admin, A, action)).filter((r) => JSON.stringify(r).includes(p)))
    expect(rows).toHaveLength(5)
    const activity = (await w.t.admin`select verb, data from spec_activity where project_id = ${p} and verb like 'specs.release%' order by id`) as Array<{ verb: string }>
    expect(activity.map((a) => a.verb)).toEqual(['specs.release.created', 'specs.release.updated', 'specs.release.frozen', 'specs.release.deleted', 'specs.release_policy.changed'])
    const text = JSON.stringify([rows, activity])
    for (const word of ['Quiet', 'Zebra', 'zebra']) expect(text).not.toContain(word)
    expect(text).toContain('"documents":3')
  })
})
