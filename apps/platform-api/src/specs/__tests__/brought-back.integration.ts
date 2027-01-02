/**
 * What is deleted and brought back is as it was (#2531): the links of other documents to it, its place in the search, and the words that
 * somebody typed in the last seconds before. And a document that comes after the links to its file has them at once.
 * With a co-editing room, the search index and the jobs of a restore, as the running platform has them.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createJobQueue, type JobQueue, type OrgTx } from '@nexgile/db'
import { ProjectDocumentSummary, type SpecsSearchPage } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { yjsAdapter } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { everyRowOf, rowsThatDiffer } from '../../../test/helpers/whole-database.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { createLogger } from '../../observability/logger.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../activity.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { RESTORED_COPIES_SUBSCRIBER, startRestoredCopies } from '../collab/jobs.ts'
import { runMaterializedHandlers } from '../collab/materialize.ts'
import { docOf, loadDocument, storeUpdates } from '../collab/persistence.ts'
import { createContract } from '../contracts/store.ts'
import { startDesignDocs } from '../design-docs/index.ts'
import { LINK_CHECK_JOB } from '../design-docs/link-job.ts'
import { rebuildDocumentLinks } from '../design-docs/store.ts'
import { createProjectDoc, createStarterSet } from '../project-docs.ts'
import { SEARCH_HANDLER, startSearchIndex } from '../search/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { WebSocketRouteRegistry } from '../../server.ts'

let w: OrgsWorld
let A = ''
let sctx: SpecsContext
let app: WorldApp
let service: CollabService
let queue: JobQueue
const stops: Array<() => void> = []
const registry = new JobRegistry()
const quiet = createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} })
const P = {} as Record<'owner' | 'admin' | 'editor', Person>
const org = (path: string) => `/api/v1/orgs/${A}${path}`
const by = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(fn: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'back')
  A = c.orgA.id
  P.owner = c.members.A.owner
  for (const who of ['admin', 'editor'] as const) {
    P[who] = await w.signIn(`back-${who}-${Date.now().toString(36)}@a.test`)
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
    flags: app.deps.flags,
  })
  queue = createJobQueue(w.t.db)
  stops.push(startDesignDocs({ db: w.t.db, logger: quiet, now: () => w.clock.now }), startSearchIndex({ db: w.t.db, logger: quiet }), startRestoredCopies(w.t.db))
  registerSpecsActivityJobs(registry)
}, 120_000)

afterAll(async () => {
  for (const stop of stops) stop()
  await service?.close()
  await w?.close()
})

// so many documents an hour, so many searches a minute: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
})

/** The jobs of the changes until now, as the worker runs them. */
async function runJobs(...names: string[]): Promise<number> {
  const kinds = names.map(specsActivityJobKind)
  let ran = 0
  for (let jobs = await queue.claim('test-worker', kinds, 100, 60); jobs.length > 0; jobs = await queue.claim('test-worker', kinds, 100, 60)) {
    for (const job of jobs) {
      const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: quiet, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
      await registry.get(job.kind)!.handler(job.payload, ctx)
      await queue.complete(job.id, 'test-worker')
      ran++
    }
  }
  return ran
}

let keys = 0
async function aProject(): Promise<string> {
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, by(), { name: 'Shop', key: `BB${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: '', visibility: 'private' })
    await putMember(tx, sctx, by(), project.id, P.admin.userId, 'admin')
    await putMember(tx, sctx, by(), project.id, P.editor.userId, 'editor')
    return project.id
  })
}

type Kind = 'feature' | 'product' | 'steering' | 'system_design' | 'skill'
const made = (projectId: string, kind: Kind, name: string, markdown?: string) =>
  inA((tx) =>
    createProjectDoc(tx, sctx, by(), projectId, {
      kind,
      name,
      title: name,
      ...(markdown === undefined ? {} : { markdown }),
      ...(kind === 'system_design' ? { scope: 'module' } : {}),
      ...(kind === 'skill' ? { category: 'design', description: 'Use when somebody asks.' } : {}),
    } as Parameters<typeof createProjectDoc>[4]),
  )
const aSpec = (projectId: string, name: string, requirements?: string) =>
  inA((tx) => createSpec(tx, sctx, by(), projectId, { name, type: 'feature', description: '', ...(requirements === undefined ? {} : { markdown: { requirements } }) }))
const call = async (who: Person, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body: unknown, status: number) => {
  const res = await w.call(who, method, org(path), body as Record<string, unknown> | undefined)
  expect([res.status, res.body?.error ?? null]).toEqual([status, null])
  w.clock.now += 1_000
  return res.body
}
const remove = (id: string) => call(P.admin, 'DELETE', `/documents/${id}`, undefined, 204)
const removeContract = (id: string) => call(P.admin, 'DELETE', `/contracts/${id}`, undefined, 204)
const bringBack = (projectId: string, id: string) => call(P.admin, 'POST', `/spec-projects/${projectId}/deleted-documents/${id}/restore`, undefined, 200)
const rename = async (id: string, name: string) => ProjectDocumentSummary.parse(await call(P.editor, 'PATCH', `/documents/${id}`, { name }, 200))

/** Where the links of a document lead: the id of a document, or the kind of a link that leads to none. */
async function leadsTo(documentId: string): Promise<Record<string, string>> {
  const rows = (await w.t.admin`select href, kind, status, target_document_id as target from spec_document_links where document_id = ${documentId} order by position`) as Array<{ href: string; kind: string; status: string; target: string | null }>
  return Object.fromEntries(rows.map((row) => [row.href, row.target ?? `${row.kind} ${row.status}`]))
}
const linkedFrom = async (documentId: string) => ((await call(P.editor, 'GET', `/documents/${documentId}/backlinks`, undefined, 200)) as { items: Array<{ documentId: string }> }).items.map((item) => item.documentId).sort()

describe('links to a document that was away', () => {
  test('a link to each kind of document leads to it again after it was deleted and brought back', async () => {
    const projectId = await aProject()
    const away = {
      '../features/refunds.md': (await made(projectId, 'feature', 'refunds')).id,
      'vision.md': (await made(projectId, 'product', 'vision')).id,
      'tone.md': (await made(projectId, 'steering', 'tone')).id,
      'design-orders.md': (await made(projectId, 'system_design', 'orders')).id,
      '../skills/ask-first/SKILL.md': (await made(projectId, 'skill', 'ask-first')).id,
    }
    const { spec, documents } = await aSpec(projectId, 'Pay back')
    const contract = await inA((tx) => createContract(tx, sctx, by(), spec.id, { name: 'money.openapi.yaml', text: 'openapi: 3.1.0\ninfo: { title: Money, version: "1" }\npaths: {}\n', from: 'text' }))
    const requirements = documents.find((doc) => doc.kind === 'requirements')!.id
    const hrefs = { ...away, '../specs/pay-back/requirements.md': requirements, '../specs/pay-back/api/money.openapi.yaml': contract.id }
    const map = (await made(projectId, 'steering', 'map', `# Map\n\n${Object.keys(hrefs).map((href) => `- [there](${href})`).join('\n')}\n`)).id
    expect(await leadsTo(map)).toEqual(hrefs)
    const before = Object.fromEntries(await Promise.all(Object.values(away).map(async (id) => [id, await linkedFrom(id)] as const)))
    for (const id of Object.values(away)) expect(before[id]).toEqual([map])

    // all away at once, then back one after the other
    for (const id of Object.values(away)) await remove(id)
    await removeContract(contract.id)
    expect(await leadsTo(map)).toEqual({ ...Object.fromEntries(Object.keys(hrefs).map((href) => [href, 'code unchecked'])), '../specs/pay-back/requirements.md': requirements })
    for (const id of [...Object.values(away), contract.id]) await bringBack(projectId, id)
    expect(await leadsTo(map)).toEqual(hrefs)
    for (const id of Object.values(away)) expect(await linkedFrom(id)).toEqual([map])

    // and the links of what was away lead there as before
    const own = (await made(projectId, 'feature', 'exchange', '# Exchange\n\nLike [refunds](refunds.md), see [the tone](../steering/tone.md).\n')).id
    const its = await leadsTo(own)
    expect(its).toEqual({ 'refunds.md': away['../features/refunds.md'], '../steering/tone.md': away['tone.md'] })
    await remove(own)
    await bringBack(projectId, own)
    expect(await leadsTo(own)).toEqual(its)
  }, 60_000)

  test('a link to a name that the document had before leads to it again, also when another document has that name now', async () => {
    const projectId = await aProject()
    const refunds = (await made(projectId, 'feature', 'refunds')).id
    const map = (await made(projectId, 'product', 'map', '# Map\n\n[old](../features/refunds.md) and [new](../features/returns.md)\n')).id
    const [old, now] = ['../features/refunds.md', '../features/returns.md']
    expect(await leadsTo(map)).toEqual({ [old]: refunds, [now]: 'code unchecked' })
    // it gets the other name: both links lead to it
    await rename(refunds, 'returns')
    expect(await leadsTo(map)).toEqual({ [old]: refunds, [now]: refunds })
    await remove(refunds)
    expect(await leadsTo(map)).toEqual({ [old]: 'code unchecked', [now]: 'code unchecked' })
    await bringBack(projectId, refunds)
    expect(await leadsTo(map)).toEqual({ [old]: refunds, [now]: refunds })

    // another feature takes the old name: what was written before stays with the first, what is written now means the other
    const other = (await made(projectId, 'feature', 'refunds')).id
    const later = (await made(projectId, 'steering', 'later', '# Later\n\n[old](../features/refunds.md)\n')).id
    const all = async () => [await leadsTo(map), await leadsTo(later)]
    const before = [{ [old]: refunds, [now]: refunds }, { [old]: other }]
    expect(await all()).toEqual(before)
    for (const id of [refunds, other]) {
      await remove(id)
      const without = (links: Record<string, string>) => Object.fromEntries(Object.entries(links).map(([href, to]) => [href, to === id ? 'code unchecked' : to]))
      expect(await all()).toEqual(before.map(without))
      await bringBack(projectId, id)
      expect(await all()).toEqual(before)
    }
  }, 60_000)

  test('a spec whose name another spec had meanwhile has the links again', async () => {
    const projectId = await aProject()
    const first = await aSpec(projectId, 'Login')
    const requirementsOf = (made: typeof first) => made.documents.find((doc) => doc.kind === 'requirements')!.id
    const map = (await made(projectId, 'steering', 'map', '# Map\n\n[login](../specs/login/requirements.md)\n')).id
    const at = '../specs/login/requirements.md'
    expect(await leadsTo(map)).toEqual({ [at]: requirementsOf(first) })
    await call(P.admin, 'DELETE', `/specs/${first.spec.id}`, undefined, 204)
    const second = await aSpec(projectId, 'Login')
    expect(await leadsTo(map)).toEqual({ [at]: requirementsOf(second) })
    await call(P.admin, 'DELETE', `/specs/${second.spec.id}`, undefined, 204)
    await call(P.admin, 'POST', `/specs/${first.spec.id}/restore`, undefined, 200)
    expect(await leadsTo(map)).toEqual({ [at]: requirementsOf(first) })
  }, 60_000)
})

describe('links to a document that comes later', () => {
  test('a page names files that are not there; each document that is made for one has the link at once', async () => {
    const projectId = await aProject()
    const hrefs = ['../features/basket.md', 'tech.md', 'product.md', 'design-basket.md', '../skills/count-twice/SKILL.md', '../specs/empty-it/requirements.md', '../specs/empty-it/tasks.md', '../../src/basket.ts']
    const map = (await made(projectId, 'steering', 'map', `# Map\n\n${hrefs.map((href) => `- [there](${href})`).join('\n')}\n`)).id
    expect(new Set(Object.values(await leadsTo(map)))).toEqual(new Set(['code unchecked']))
    const basket = (await made(projectId, 'feature', 'basket')).id
    const design = (await made(projectId, 'system_design', 'basket')).id
    const skill = (await made(projectId, 'skill', 'count-twice')).id
    const { documents } = await aSpec(projectId, 'Empty it')
    const specDoc = (kind: string) => documents.find((doc) => doc.kind === kind)!.id
    await inA((tx) => createStarterSet(tx, sctx, by(), projectId))
    const starters = (await w.t.admin`select name, id from spec_documents where project_id = ${projectId} and name in ('tech', 'product') and kind in ('product', 'steering')`) as Array<{ name: string; id: string }>
    const starter = (name: string) => starters.find((doc) => doc.name === name)!.id
    expect(await leadsTo(map)).toEqual({
      '../features/basket.md': basket,
      'tech.md': starter('tech'),
      'product.md': starter('product'),
      'design-basket.md': design,
      '../skills/count-twice/SKILL.md': skill,
      '../specs/empty-it/requirements.md': specDoc('requirements'),
      '../specs/empty-it/tasks.md': specDoc('tasks'),
      '../../src/basket.ts': 'code unchecked',
    })
    expect(await linkedFrom(basket)).toEqual([map])
  }, 60_000)

  test('what a new document links to is known before anybody writes in it, and its links into the repository are looked at', async () => {
    const projectId = await aProject()
    const tone = (await made(projectId, 'steering', 'tone')).id
    const waiting = async (id: string) => ((await w.t.admin`select count(*)::int as n from jobs where kind = ${LINK_CHECK_JOB} and payload->>'documentId' = ${id}`) as Array<{ n: number }>)[0]!.n
    const text = (of: string) => `# ${of}\n\n[tone](../steering/tone.md) and [code](../../src/${of}.ts)\n`
    const feature = (await made(projectId, 'feature', 'basket', text('basket'))).id
    expect(await leadsTo(feature)).toEqual({ '../steering/tone.md': tone, '../../src/basket.ts': 'code unchecked' })
    expect(await waiting(feature)).toBe(1)
    const { documents } = await aSpec(projectId, 'Empty it', '# Requirements\n\n[tone](../../steering/tone.md), [the design](design.md) and [code](../../../src/empty.ts)\n')
    const specDoc = (kind: string) => documents.find((doc) => doc.kind === kind)!.id
    expect(await leadsTo(specDoc('requirements'))).toEqual({ '../../steering/tone.md': tone, 'design.md': specDoc('design'), '../../../src/empty.ts': 'code unchecked' })
    expect([await waiting(specDoc('requirements')), await waiting(specDoc('design')), await waiting(tone)]).toEqual([1, 0, 0])
  }, 60_000)
})

describe('two pages that come in the same moment', () => {
  test('the link is stored while the document that it names is being made: it leads there', async () => {
    const projectId = await aProject()
    const map = (await made(projectId, 'steering', 'map')).id
    const markdown = '# Map\n\n[late](../features/late.md)\n'
    await w.t.admin`update spec_documents set markdown = ${markdown}, revision = revision + 1 where id = ${map}`
    const waits = async () => ((await w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%pg_advisory_xact_lock(%'`) as Array<{ n: number }>)[0]!.n
    let stored: Promise<unknown> | undefined
    const late = await inA(async (tx) => {
      const { id } = await createProjectDoc(tx, sctx, by(), projectId, { kind: 'feature', name: 'late', title: 'Late' })
      // nobody else sees the feature yet, and it does not see the link
      stored = runMaterializedHandlers({ orgId: A, projectId, specId: null, documentId: map, kind: 'steering', revision: 2 }, quiet)
      for (let n = 0; (await waits()) === 0 && n < 200; n++) await Bun.sleep(10)
      expect(await leadsTo(map)).toEqual({ '../features/late.md': 'code unchecked' })
      return id
    })
    expect(await stored).toBe(true)
    expect(await leadsTo(map)).toEqual({ '../features/late.md': late })
  }, 60_000)
})

describe('links that an earlier release left without their document', () => {
  test('are found the next time that somebody writes in the page, and only then is something written', async () => {
    const projectId = await aProject()
    const basket = (await made(projectId, 'feature', 'basket')).id
    const map = (await made(projectId, 'steering', 'map', '# Map\n\n[basket](../features/basket.md), [itself](map.md) and [code](../../src/basket.ts)\n')).id
    const now = { '../features/basket.md': basket, 'map.md': 'code unchecked', '../../src/basket.ts': 'code unchecked' }
    expect(await leadsTo(map)).toEqual(now)
    await w.t.admin`update spec_document_links set kind = 'code', target_document_id = null, status = 'unchecked' where document_id = ${map}`
    expect(await inA((tx) => rebuildDocumentLinks(tx, map))).toEqual({ changed: true, links: 3, codeLinks: 2 })
    expect(await leadsTo(map)).toEqual(now)
    expect(await inA((tx) => rebuildDocumentLinks(tx, map))).toEqual({ changed: false, links: 3, codeLinks: 2 })
  }, 60_000)
})

describe('search', () => {
  test('finds a restored document and its discussions again as soon as the job of the restore ran', async () => {
    const projectId = await aProject()
    const feature = (await made(projectId, 'feature', 'refunds', '# Refunds\n\n## Overview\n\nThe zirconium voucher is printed.\n')).id
    const design = (await made(projectId, 'system_design', 'zirconium-queue')).id
    const { spec } = await aSpec(projectId, 'Pay back')
    const contract = (await inA((tx) => createContract(tx, sctx, by(), spec.id, { name: 'money.openapi.yaml', text: 'openapi: 3.1.0\ninfo: { title: Money, version: "1" }\npaths:\n  /safe:\n    get:\n      summary: Opens the zirconium safe\n      responses: { "200": { description: ok } }\n', from: 'text' }))).id
    for (const id of [feature, design, contract]) await call(P.editor, 'POST', `/documents/${id}/comment-threads`, { anchor: { type: 'document' }, body: 'Is zirconium the right word?' }, 201)
    const found = async () => {
      const page = (await call(P.editor, 'GET', `/specs-search?q=zirconium&projectId=${projectId}&limit=50`, undefined, 200)) as SpecsSearchPage
      return page.items.map((item) => `${item.objectType} ${item.documentId}`).sort()
    }
    await runJobs(SEARCH_HANDLER)
    const all = await found()
    expect(all.length).toBeGreaterThanOrEqual(6)
    for (const id of [feature, design, contract]) expect(all.filter((line) => line.endsWith(id)).length).toBeGreaterThanOrEqual(2)
    for (const id of [feature, design]) await remove(id)
    await removeContract(contract)
    await runJobs(SEARCH_HANDLER)
    expect(await found()).toEqual([])
    for (const id of [feature, design, contract]) await bringBack(projectId, id)
    await runJobs(SEARCH_HANDLER)
    expect(await found()).toEqual(all)
  }, 60_000)
})

describe('the last words before a deletion', () => {
  /** What somebody typed is stored, and its room ended before it wrote the Markdown copy. */
  async function typed(documentId: string, kind: SpecDocumentKind, line: string) {
    for (let n = 0; (await service.roomOf(documentId)) !== null && n < 100; n++) await Bun.sleep(50)
    const doc = docOf((await loadDocument(w.t.db, A, documentId))!)
    const from = Y.encodeStateVector(doc)
    yjsAdapter.applyMarkdown(doc, `${yjsAdapter.toMarkdown(doc, kind)}\n${line}\n`, kind, 'editor')
    await storeUpdates(w.t.db, A, documentId, [{ update: Y.encodeStateAsUpdate(doc, from), actorUserId: P.editor.userId, source: 'person' }], [])
  }
  const copyOf = async (id: string) => ((await w.t.admin`select markdown, revision from spec_documents where id = ${id}`) as Array<{ markdown: string; revision: number }>)[0]!

  test('stand in the copy after the document, its spec or its project is brought back, and are found', async () => {
    const projectId = await aProject()
    const feature = (await made(projectId, 'feature', 'refunds')).id
    const still = (await made(projectId, 'feature', 'exchange')).id
    const { spec, documents } = await aSpec(projectId, 'Pay back')
    const requirements = documents.find((doc) => doc.kind === 'requirements')!.id
    // the clock of these tests runs hours ahead of the database's, which dates what is typed
    await w.t.admin`update spec_documents set created_at = now(), text_changed_at = now() where project_id = ${projectId}`
    const untouched = await copyOf(still)
    await runJobs(SEARCH_HANDLER, RESTORED_COPIES_SUBSCRIBER)

    w.clock.now += 1_000
    await typed(feature, 'feature', 'Typed in zirconium before the document went.')
    await remove(feature)
    await bringBack(projectId, feature)
    expect((await copyOf(feature)).markdown).not.toContain('zirconium')
    expect(await runJobs(RESTORED_COPIES_SUBSCRIBER)).toBe(1)
    expect((await copyOf(feature)).markdown).toContain('Typed in zirconium before the document went.')

    await typed(requirements, 'requirements', 'Typed in zirconium before the spec went.')
    await call(P.admin, 'DELETE', `/specs/${spec.id}`, undefined, 204)
    await call(P.admin, 'POST', `/specs/${spec.id}/restore`, undefined, 200)
    await runJobs(RESTORED_COPIES_SUBSCRIBER)
    expect((await copyOf(requirements)).markdown).toContain('Typed in zirconium before the spec went.')

    await typed(feature, 'feature', 'Typed in zirconium before the project went.')
    await call(P.owner, 'DELETE', `/spec-projects/${projectId}`, undefined, 202)
    await call(P.owner, 'POST', `/spec-projects/${projectId}/restore`, undefined, 200)
    await runJobs(RESTORED_COPIES_SUBSCRIBER)
    const now = await copyOf(feature)
    expect(now.markdown).toContain('Typed in zirconium before the project went.')
    // who had nothing to write keeps its copy, and a second time writes nothing
    expect(await copyOf(still)).toEqual(untouched)
    await remove(feature)
    await bringBack(projectId, feature)
    await runJobs(RESTORED_COPIES_SUBSCRIBER)
    expect(await copyOf(feature)).toEqual(now)
    await runJobs(SEARCH_HANDLER)
    const page = (await call(P.editor, 'GET', `/specs-search?q=zirconium&projectId=${projectId}`, undefined, 200)) as SpecsSearchPage
    expect(new Set(page.items.map((item) => item.documentId))).toEqual(new Set([feature, requirements]))
  }, 60_000)
})

describe('the whole database', () => {
  /** What may differ after something was deleted and brought back. */
  const DIFFERS: Record<string, string> = {
    activity_events: 'what happened, happened',
    audit_events: 'the same',
    spec_activity: 'the same',
    jobs: 'work that was asked for',
    spec_search_chunks: 'made anew, with new ids: the test of the search compares what is found',
    idempotency_keys: 'the requests themselves',
  }
  /** Without the times of a change. */
  const rows = async () => new Map([...(await everyRowOf(w.t.admin, A, DIFFERS))].map(([table, all]) => [table, all.map((row) => row.replace(/"(updated_at|rights_changed_at)": "[^"]*"/g, '"$1": ""')).sort()]))

  test('is the same after each kind of thing was deleted and brought back, one after the other', async () => {
    const projectId = await aProject()
    const parent = (await made(projectId, 'feature', 'buying')).id
    const child = (await made(projectId, 'feature', 'basket', '# Basket\n\n## Behaviour and rules\n\n- THE SYSTEM SHALL keep a basket for 90 days.\n\nSee [tone](../steering/tone.md).\n')).id
    await call(P.editor, 'PATCH', `/documents/${child}/position`, { parentId: parent }, 200)
    const tone = (await made(projectId, 'steering', 'tone', '# Tone\n\nFor [the basket](../features/basket.md), [its design](design-basket.md) and [a change](../specs/empty-it/tasks.md).\n')).id
    const vision = (await made(projectId, 'product', 'vision')).id
    const design = (await made(projectId, 'system_design', 'basket')).id
    const skill = (await made(projectId, 'skill', 'count-twice')).id
    const { spec, documents } = await aSpec(projectId, 'Empty it', '# Requirements\n\n### Requirement 1: Empty\n\n#### Acceptance Criteria\n\n1. WHEN somebody empties it THE SYSTEM SHALL ask first.\n')
    const contract = (await inA((tx) => createContract(tx, sctx, by(), spec.id, { name: 'basket.openapi.yaml', text: 'openapi: 3.1.0\ninfo: { title: Basket, version: "1" }\npaths: {}\n', from: 'text' }))).id
    const documentsOf = [child, tone, vision, design, skill]
    for (const id of [...documentsOf, contract, documents[0]!.id]) await call(P.editor, 'POST', `/documents/${id}/comment-threads`, { anchor: { type: 'document' }, body: 'Who signs this off?' }, 201)
    await call(P.editor, 'POST', `/spec-projects/${projectId}/contents/folders`, { name: 'Buying', entries: [{ kind: 'document', id: tone }, { kind: 'document', id: vision }, { kind: 'spec', id: spec.id }] }, 201)
    await runJobs(SEARCH_HANDLER, RESTORED_COPIES_SUBSCRIBER)

    const ways: Array<[string, () => Promise<unknown>, () => Promise<unknown>]> = [
      ...documentsOf.map((id, n): (typeof ways)[number] => [['feature', 'steering', 'product', 'system design', 'skill'][n]!, () => remove(id), () => bringBack(projectId, id)]),
      ['contract', () => removeContract(contract), () => bringBack(projectId, contract)],
      ['spec', () => call(P.admin, 'DELETE', `/specs/${spec.id}`, undefined, 204), () => call(P.admin, 'POST', `/specs/${spec.id}/restore`, undefined, 200)],
      ['project', () => call(P.owner, 'DELETE', `/spec-projects/${projectId}`, undefined, 202), () => call(P.owner, 'POST', `/spec-projects/${projectId}/restore`, undefined, 200)],
    ]
    for (const [what, away, back] of ways) {
      const before = await rows()
      await away()
      expect([what, rowsThatDiffer(before, await rows()).length > 0]).toEqual([what, true])
      await runJobs(SEARCH_HANDLER, RESTORED_COPIES_SUBSCRIBER)
      await back()
      await runJobs(SEARCH_HANDLER, RESTORED_COPIES_SUBSCRIBER)
      expect([what, rowsThatDiffer(before, await rows())]).toEqual([what, []])
    }
  }, 120_000)
})
