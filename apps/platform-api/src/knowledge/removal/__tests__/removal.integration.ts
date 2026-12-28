/**
 * SRC-19 (#922) against PostgreSQL, the in-memory store and the document system in memory: files that go because their
 * original had to.
 *
 * - The rule of a source: with 0 days a file that is gone there is gone here after the next sync, from search, the tables
 *   and the store; with 30 it goes on its day, a file in the recycle bin counts from its first day, and one that was
 *   restored in time stays, the same file. The question before a mass withdrawal comes first. No deletion while a sync runs.
 * - Who may set it, for which sources, and what the switch closes.
 * - A deletion for legal reasons: what it says before, what it takes (versions, copies through other sources, attached
 *   files), that no sync and no script brings the original back, also when one is just copying it, and what a person
 *   may still do.
 * - The report: each document that still quotes the file, what became of the quotes, and nothing that names the file.
 * - Files that not everyone may read (SRC-6): who may not read one deletes nothing, a deletion of its original takes it all
 *   the same, a source's rule holds for it, and the report names it to its readers only.
 * - The jobs: a stop at any point, a look that fails, two runs at once, and the audit log without a name.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { KnowledgeRemovalDetail, KnowledgeRemovalPreview, KnowledgeRemovalResult, KnowledgeSource } from '@nexgile/platform-client'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { MemoryRateLimitStore } from '../../../http/middleware/rate-limit.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { MemoryConnector, type Original } from '../../__tests__/memory-connector.ts'
import { A, B, clearSources, connected, connection, converted, depsWith, files, lastRun, log, MANY, now, openSyncWorld, originals, P, project, sync, w } from '../../__tests__/sync-world.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../../config.ts'
import { processExtractor } from '../../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../../ingest.ts'
import { readerList, setFileAccess, storePrincipals } from '../../readers/store.ts'
import { createRemoveGoneHandler, startDueRemovals } from '../gone.ts'
import { createRemovalHandler } from '../job.ts'
import { REMOVAL_JOB, REMOVE_GONE_JOB } from '../queue.ts'
import { useRemovalsSwitch } from '../switch.ts'

setDefaultTimeout(120_000)

const DAY = 86_400_000

beforeAll(async () => {
  await openSyncWorld('kremoval')
  const token = await w.call(P.admin, 'POST', `/api/v1/orgs/${A}/me/api-tokens`, { name: 'Script', scopes: ['knowledge:read', 'knowledge:write'], expiresInDays: 30 })
  expect([token.status, token.body.error ?? null]).toEqual([201, null])
  script = token.body.token
}, 120_000)
afterAll(async () => {
  useRemovalsSwitch(() => true)
  await w?.close()
})
let script = ''
beforeEach(async () => {
  useRemovalsSwitch(() => true)
  await clearSources()
  await w.t.admin`delete from knowledge_removals where org_id in (${A}, ${B})`
  await w.t.admin`delete from spec_documents where org_id = ${A}`
  await w.t.admin`delete from spec_agent_chats where org_id = ${A}`
  await w.t.admin`delete from jobs where kind in (${REMOVE_GONE_JOB}, ${REMOVAL_JOB})`
  // the routes count their calls by the hour
  w.clock.now += 3_601_000
})

const org = (id = A) => `/api/v1/orgs/${id}`
const jobCtx = (db: Db = w.t.db) => ({ orgId: A, db, log: log.logger, now, signal: new AbortController().signal })
const removeGone = (sourceId: string, db?: Db) => createRemoveGoneHandler({ audit: w.deps.auditSink })({ sourceId }, jobCtx(db))
const finish = (db?: Db) => createRemovalHandler({ objects: w.deps.objects })({}, jobCtx(db))
const waiting = async (kind: string) => (await w.t.admin`select payload from jobs where org_id = ${A} and kind = ${kind} and status = 'queued'`) as Array<{ payload: Record<string, unknown> }>

/** Runs what the queue has for SRC-19, as the worker does. */
async function work(): Promise<void> {
  for (const j of await waiting(REMOVE_GONE_JOB)) await removeGone(j.payload.sourceId as string)
  await w.t.admin`update jobs set status = 'done' where kind = ${REMOVE_GONE_JOB} and status = 'queued'`
  if ((await waiting(REMOVAL_JOB)).length > 0) await finish()
  await w.t.admin`update jobs set status = 'done' where kind = ${REMOVAL_JOB} and status = 'queued'`
}

async function convert(sourceId: string): Promise<void> {
  const ingest = createIngestHandler({ objects: w.deps.objects, extractor: processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 }), config: DEFAULT_KNOWLEDGE_CONFIG, enabled: () => true, auditSink: w.deps.auditSink }, conversionPlaces(() => 2), { synced: true })
  const rows = (await w.t.admin`select f.id, max(v.version)::int as version from knowledge_files f join knowledge_versions v on v.file_id = f.id where f.source_id = ${sourceId} and f.status = 'processing' group by f.id`) as Array<{ id: string; version: number }>
  for (const f of rows) expect(await ingest({ fileId: f.id, version: f.version }, { ...jobCtx(), attempt: 1, maxAttempts: 3 })).toBe('ready')
}

/** A source of a connection with its files copied and read; `read: false` leaves out the reading, which many files take long for. */
async function source(m: MemoryConnector, o: { days?: number | null; projectId?: string | null; connectionId?: string; read?: boolean } = {}) {
  const connectionId = o.connectionId ?? (await connection())
  const id = await connected({ connectionId, projectId: o.projectId === undefined ? project : o.projectId })
  if (o.days !== undefined) await w.t.admin`update knowledge_sources set delete_after_days = ${o.days} where id = ${id}`
  const run = { deps: depsWith([m]), options: MANY }
  await sync(id, run)
  if (o.read === false) await converted(id)
  else await convert(id)
  return { id, connectionId, run, again: async (opts: { full?: boolean } = {}) => ((w.clock.now += 3_600_000), (await sync(id, run, opts)).run) }
}

const search = async (q: string, who: Person = P.viewer) => (await w.call(who, 'GET', `${org()}/spec-projects/${project}/knowledge/search?q=${q}`)).text
const stored = async (): Promise<string[]> => (await w.deps.objectStore.list('objects', `orgs/${A}/`)).sort()
const rowsOf = async (fileId: string) => Number(((await w.t.admin`select count(*)::int as n from knowledge_files where id = ${fileId}`) as Array<{ n: number }>)[0]!.n)
const removals = async () => [
  ...((await w.t.admin`select file_id, reason, state, places_state, after_days, asked_by, with_file_id, versions, quotes_cleared, tries from knowledge_removals where org_id = ${A} order by asked_at, id`) as Array<Record<string, unknown>>),
]
const audits = async (action: string) => (await w.t.admin`select actor_type, actor_id, target_id, occurred_at, details from audit_events where org_id = ${A} and action = ${action} order by occurred_at, id`) as Array<{ actor_type: string; actor_id: string; target_id: string; occurred_at: Date; details: Record<string, unknown> }>
/** As if the file had been gone for so long: its day moves back, since the sessions would not last. */
const goneSince = (id: string, ms: number) => w.t.admin`update knowledge_files set source_gone_at = to_timestamp(${(w.clock.now - ms) / 1000}) where id = ${id}`
const setRule = (who: Person, sourceId: string, days: unknown, orgId = A) => w.call(who, 'PATCH', `${org(orgId)}/knowledge-sources/${sourceId}`, { deleteAfterDays: days })
const legal = (who: Person | null, fileId: string, orgId = A, key = crypto.randomUUID()) => w.call(who, 'POST', `${org(orgId)}/knowledge/${fileId}/legal-deletion`, undefined, { 'idempotency-key': key })
const report = async (removalId: string, who: Person = P.admin) => KnowledgeRemovalDetail.parse((await w.call(who, 'GET', `${org()}/knowledge-removals/${removalId}`)).body)

/** A document of the project; `name` is one no other test uses. */
let n = 0
async function document(markdown: string, title = `Page ${++n}`): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (${id}, ${A}, ${project}, 'steering', ${`page-${id}`}, ${title}, ${markdown}, ${'a'.repeat(64)}, ${markdown.length})`
  return id
}

const TERMS = 'A customer may end the contract within six weeks of the first invoice, without a reason.'
const RATE = 'The rate for the night shift is agreed with the works council every spring.'

describe('a rule of 0 days', () => {
  test('after the next sync the file is in no search, no table and not in the store, and the report names each document that quotes it', async () => {
    const m = new MemoryConnector().put({ id: 'terms', name: 'Kestrel terms.md', text: `# Terms\n\n${TERMS} The word is kakapo.` }, { id: 'stays', name: 'Rates.md', text: `# Rates\n\n${RATE}` })
    const before = await stored()
    const s = await source(m, { days: 0 })
    const [terms] = (await files(s.id)).filter((f) => f.external_id === 'terms')
    expect(await search('kakapo')).toContain('Kestrel terms.md')
    const quoting = await document(`# Leaving\n\n- **${TERMS.toUpperCase()}**`, 'Leaving')
    const again = await document(`We say it in our own words: ${TERMS.slice(0, 60)}`, 'Short')
    await document(`Not enough of it: ${TERMS.slice(0, 30)}`, 'Too short')

    m.remove('terms')
    expect(await s.again()).toMatchObject({ kind: 'changes', withdrawn: 1 })
    expect(await waiting(REMOVE_GONE_JOB)).toEqual([{ payload: { sourceId: s.id } }])
    await work()

    expect(await search('kakapo')).not.toContain('Kestrel')
    expect(await rowsOf(terms!.id)).toBe(0)
    const left = (await files(s.id)).map((f) => f.external_id)
    expect(left).toEqual(['stays'])
    // of the two objects that the sync stored, one is left
    expect((await stored()).filter((k) => !before.includes(k)).length).toBe(1)

    const [row, ...more] = await removals()
    expect(more).toEqual([])
    expect(row).toMatchObject({ file_id: terms!.id, reason: 'source', state: 'removed', places_state: 'known', after_days: 0, asked_by: null, versions: 1 })
    const list = (await w.call(P.owner, 'GET', `${org()}/knowledge-removals`)).body
    expect(list.items).toHaveLength(1)
    expect(list.items[0]).toMatchObject({ fileId: terms!.id, project: { id: project, key: 'SYN' }, source: { id: s.id }, sourceKind: 'memory', askedBy: null, placeCount: 2 })
    const seen = await report(list.items[0].id)
    expect(seen.places.map((p) => [p.kind, p.objectId, p.title, p.url, p.current, p.gone])).toEqual([
      ['document', quoting, 'Leaving', expect.stringContaining('/specs/SYN/'), true, false],
      ['document', again, 'Short', expect.stringContaining('/specs/SYN/'), true, false],
    ])
    expect(seen.places[0]!.chars).toBeGreaterThan(80)
    expect(JSON.stringify([list, seen])).not.toMatch(/kestrel|kakapo|six weeks/i)

    // e) who and when, without its name
    const [entry] = (await audits('specs.knowledge.file_removed')).filter((a) => a.target_id === terms!.id)
    expect(entry).toMatchObject({ actor_type: 'system', details: { reason: 'source', removal_id: list.items[0].id, never_copied: false } })
    expect(JSON.stringify(entry)).not.toMatch(/kestrel/i)
  })

  test('what was attached to an email goes with it; a page takes only what is gone at the source itself', async () => {
    const m = new MemoryConnector().put({ id: 'page', name: 'Page.md', text: '# Page\n\nOnly this.' }, { id: 'picture', name: 'Plan.md', text: '# Plan\n\nAttached at the source.', attachedTo: 'page' })
    const s = await source(m, { days: 0 })
    const ids = Object.fromEntries((await files(s.id)).map((f) => [f.external_id, f.id]))
    // a file that DRD-11 took out of the original: no original of its own
    const inside = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status, attached_to) values (${inside}, ${A}, ${project}, 'Inside.md', 'file', 'ready', ${ids.page!})`
    await w.t.admin`insert into knowledge_versions (file_id, org_id, version, content_type, size_bytes, sha256) values (${inside}, ${A}, 1, 'text/markdown', 10, ${'c'.repeat(64)})`
    m.remove('page')
    await s.again()
    await work()
    expect(await removals()).toMatchObject([
      { file_id: inside, with_file_id: ids.page },
      { file_id: ids.page, with_file_id: null },
    ])
    expect((await files(s.id)).map((f) => f.external_id)).toEqual(['picture'])
    m.remove('picture')
    await s.again()
    await work()
    expect(await files(s.id)).toEqual([])
  })
})

describe('a rule of 30 days', () => {
  const detail = async (id: string) => (await w.call(P.viewer, 'GET', `${org()}/knowledge/${id}`)).body

  test('the file says when it goes, stays findable until then, and goes on that day by the schedule', async () => {
    const m = new MemoryConnector().put(...originals(3), { id: 'bin', name: 'Bin.md', text: '# Bin\n\nThe word is takahe.' })
    const s = await source(m, { days: 30 })
    const file = (await files(s.id)).find((f) => f.external_id === 'bin')!
    m.remove('bin')
    await s.again()
    await work()
    expect(await removals()).toEqual([])
    const kept = await detail(file.id)
    const [gone] = (await w.t.admin`select source_gone_at from knowledge_files where id = ${file.id}`) as Array<{ source_gone_at: Date }>
    expect(kept.file?.source ?? kept.source).toMatchObject({ state: 'withdrawn', deletesAt: new Date(gone!.source_gone_at.getTime() + 30 * DAY).toISOString() })
    expect(await search('takahe')).toContain('Bin.md')

    // the recycle bin: later full listings do not find it either, and do not start its days again
    await s.again({ full: true })
    await s.again({ full: true })
    expect(((await w.t.admin`select source_gone_at from knowledge_files where id = ${file.id}`) as Array<{ source_gone_at: Date }>)[0]!.source_gone_at).toEqual(gone!.source_gone_at)

    await w.t.admin`update jobs set status = 'done' where kind = ${REMOVE_GONE_JOB}`
    await goneSince(file.id, 30 * DAY - 60_000)
    expect(await startDueRemovals(jobCtx())).toEqual({ sources: 0, orgs: 0 })
    expect(await removeGone(s.id)).toEqual({ files: 0 })
    await goneSince(file.id, 30 * DAY + 600_000)
    expect(await startDueRemovals(jobCtx())).toEqual({ sources: 1, orgs: 0 })
    // one job waits, however often the schedule passes
    await startDueRemovals(jobCtx())
    expect(await waiting(REMOVE_GONE_JOB)).toHaveLength(1)
    await work()
    expect(await rowsOf(file.id)).toBe(0)
    expect(await removals()).toMatchObject([{ file_id: file.id, after_days: 30, state: 'removed' }])
  })

  test('while the source is not synced nothing goes, also after the days: the file may be back there; the next sync decides', async () => {
    const m = new MemoryConnector().put(...originals(3), { id: 'bin', name: 'Bin.md', text: 'B' }, { id: 'lost', name: 'Lost.md', text: 'L' })
    const s = await source(m, { days: 7 })
    const id = async (external: string) => (await files(s.id)).find((f) => f.external_id === external)!.id
    const bin = await id('bin')
    m.remove('bin', 'lost')
    await s.again()
    for (const f of [bin, await id('lost')]) await goneSince(f, 8 * DAY)
    // nobody asked the source for two days: it was paused, or did not answer
    await w.t.admin`update knowledge_sources set synced_at = now() - interval '2 days' where id = ${s.id}`
    expect(await startDueRemovals(jobCtx())).toEqual({ sources: 0, orgs: 0 })
    expect(await removeGone(s.id)).toEqual({ files: 0 })
    m.put({ id: 'bin', name: 'Bin.md', text: 'B' })
    await s.again()
    await work()
    expect((await files(s.id)).map((f) => f.external_id)).toEqual(expect.arrayContaining(['bin']))
    expect(await id('bin')).toBe(bin)
    expect((await files(s.id)).find((f) => f.external_id === 'lost')).toBeUndefined()
  })

  test('restored at the source within the days: the same file stays, with its quotes, and never goes', async () => {
    const m = new MemoryConnector().put(...originals(3), { id: 'bin', name: 'Bin.md', text: `# Bin\n\n${TERMS}` })
    const s = await source(m, { days: 30 })
    const file = (await files(s.id)).find((f) => f.external_id === 'bin')!
    const page = await document('# Rests on it')
    await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, kind, source, file_id, file_version, quote, quote_sha256, activated_at)
      values (gen_random_uuid(), ${A}, ${project}, ${page}, '1.1', 'knowledge', 'person', ${file.id}, 1, ${TERMS}, ${'a'.repeat(64)}, now())`
    m.remove('bin')
    await s.again()
    await goneSince(file.id, 29 * DAY)
    m.put({ id: 'bin', name: 'Bin.md', text: `# Bin\n\n${TERMS}` })
    await s.again()
    expect((await detail(file.id)).file?.source ?? (await detail(file.id)).source).toMatchObject({ state: 'current', deletesAt: null })
    expect(((await w.t.admin`select source_gone_at from knowledge_files where id = ${file.id}`) as Array<{ source_gone_at: Date | null }>)[0]!.source_gone_at).toBeNull()
    expect(await startDueRemovals(jobCtx())).toEqual({ sources: 0, orgs: 0 })
    expect(await removeGone(s.id)).toEqual({ files: 0 })
    expect((await files(s.id)).find((f) => f.external_id === 'bin')!.id).toBe(file.id)
    expect(((await w.t.admin`select quote from requirement_sources where document_id = ${page}`) as Array<{ quote: string }>)[0]!.quote).toBe(TERMS)
    // gone again: the days start again
    m.remove('bin')
    await s.again()
    expect(await removeGone(s.id)).toEqual({ files: 0 })
  })

  test('nothing goes while a sync of the source is open: the file it may be finding again waits for its end', async () => {
    const m = new MemoryConnector().put(...originals(12), { id: 'bin', name: 'Bin.md', text: 'B' })
    const s = await source(m, { days: 0 })
    m.remove('bin')
    await s.again()
    const file = (await files(s.id)).find((f) => f.external_id === 'bin')!
    let during: unknown = null
    m.put({ id: 'bin', name: 'Bin.md', text: 'B is back' })
    m.onRead = async () => {
      during ??= await removeGone(s.id)
    }
    await s.again()
    expect(during).toEqual({ files: 0 })
    m.onRead = null
    await work()
    expect((await files(s.id)).find((f) => f.external_id === 'bin')).toMatchObject({ id: file.id, source_state: 'current' })
  })
})

describe('many files that are gone at once (SRC-5)', () => {
  const askedOf = async (id: string) => ((await w.t.admin`select withdrawal_id as id from knowledge_sources where id = ${id}`) as Array<{ id: string | null }>)[0]!.id
  const answer = (id: string, question: string, a: 'withdraw' | 'keep') => w.call(P.admin, 'POST', `${org()}/knowledge-sources/${id}/withdrawal`, { id: question, answer: a })

  test('a fifth of the files gone at once: the rule deletes nothing before an Admin answered; kept ones stay for good', async () => {
    const m = new MemoryConnector().put(...originals(130))
    const s = await source(m, { days: 0, read: false })
    m.remove(...originals(60).map((o) => o.id))
    await s.again()
    expect(await askedOf(s.id)).not.toBeNull()
    await work()
    expect(await removeGone(s.id)).toEqual({ files: 0 })
    expect(await startDueRemovals(jobCtx())).toEqual({ sources: 0, orgs: 0 })
    expect(await files(s.id)).toHaveLength(130)
    expect((await answer(s.id, (await askedOf(s.id))!, 'keep')).status).toBe(200)
    await work()
    await s.again({ full: true })
    await work()
    expect(await files(s.id)).toHaveLength(130)
    expect(await removals()).toEqual([])
  })

  test('withdrawn by the answer: the copies go at once, more than one transaction takes', async () => {
    const m = new MemoryConnector().put(...originals(130))
    const s = await source(m, { days: 0, read: false })
    m.remove(...originals(120).map((o) => o.id))
    await s.again()
    expect(await waiting(REMOVE_GONE_JOB)).toHaveLength(1)
    await work()
    expect(await files(s.id)).toHaveLength(130)
    expect((await answer(s.id, (await askedOf(s.id))!, 'withdraw')).status).toBe(200)
    await work()
    expect((await files(s.id)).length).toBe(10)
    expect((await removals()).filter((r) => r.state === 'removed')).toHaveLength(120)
  })
})

describe('setting the rule', () => {
  test("the place's Owners and Admins; what is gone long enough goes at once, and null takes it away", async () => {
    const m = new MemoryConnector().put(...originals(12))
    const s = await source(m)
    m.remove('doc-0003')
    await s.again()
    expect(await waiting(REMOVE_GONE_JOB)).toEqual([])
    for (const who of [P.editor, P.viewer]) expect([who.email.split('-')[0], (await setRule(who, s.id, 0)).status]).toEqual([who.email.split('-')[0], 403])
    expect((await setRule(P.outsider, s.id, 0)).status).toBe(404)
    expect((await setRule(P.outsider, s.id, 0, B)).status).toBe(404)
    for (const days of [-1, 91, 1.5, '7']) expect([days, (await setRule(P.admin, s.id, days)).status]).toEqual([days, 400])

    const set = await setRule(P.admin, s.id, 7)
    expect([set.status, KnowledgeSource.parse(set.body.source ?? set.body).deleteAfterDays]).toEqual([200, 7])
    expect((await setRule(P.owner, s.id, 7)).status).toBe(200)
    await work()
    expect(await files(s.id)).toHaveLength(12)
    expect((await setRule(P.owner, s.id, 0)).status).toBe(200)
    await work()
    expect(await files(s.id)).toHaveLength(11)
    expect((await setRule(P.owner, s.id, null)).body.source?.deleteAfterDays ?? null).toBeNull()
    m.remove('doc-0004')
    await s.again()
    expect(await waiting(REMOVE_GONE_JOB)).toEqual([])
    // the same rule twice is one entry
    expect((await audits('specs.knowledge.source_deletion_set')).filter((a) => a.target_id === s.id).map((a) => [a.actor_id, a.details.delete_after_days])).toEqual([
      [P.admin.userId, 7],
      [P.owner.userId, 0],
      [P.owner.userId, null],
    ])
  })

  test('not for a source of a script, nor for one without its connection; one that lost it keeps its files', async () => {
    const [api] = [Bun.randomUUIDv7()]
    await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name) values (${api}, ${A}, ${project}, 'api', 'Script')`
    const no = await setRule(P.owner, api, 0)
    expect([no.status, no.body.error.details.reason]).toEqual([409, 'source_not_synced'])
    const m = new MemoryConnector().put(...originals(11))
    const s = await source(m, { days: 5 })
    m.remove('doc-0001')
    await s.again()
    await w.t.admin`update knowledge_sources set connection_id = null where id = ${s.id}`
    await goneSince((await files(s.id)).find((f) => f.external_id === 'doc-0001')!.id, 30 * DAY)
    expect(await startDueRemovals(jobCtx())).toEqual({ sources: 0, orgs: 0 })
    expect(await removeGone(s.id)).toEqual({ files: 0 })
    const lost = await setRule(P.owner, s.id, 3)
    expect([lost.status, lost.body.error.details.reason]).toEqual([409, 'source_not_synced'])
    expect((await setRule(P.owner, s.id, null)).status).toBe(200)
  })

  test('the switch is off: no rule is set and none deletes, no legal deletion begins; what began goes on, and the report stays', async () => {
    const m = new MemoryConnector().put(...originals(12))
    const s = await source(m, { days: 0 })
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_removals', { enabled: false, percent: 100 }]])), logger: log.logger })
    await flags.refresh()
    const off = w.app({ deps: { flags, rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => w.clock.now }) } })
    try {
      m.remove('doc-0000')
      await s.again()
      const [gone, there] = await files(s.id)
      expect(await removeGone(s.id)).toEqual({ files: 0 })
      const refused = await off.call(P.owner, 'PATCH', `${org()}/knowledge-sources/${s.id}`, { deleteAfterDays: 3 })
      expect([refused.status, refused.body.error.code]).toEqual([403, 'feature_disabled'])
      expect((await off.call(P.owner, 'POST', `${org()}/knowledge/${there!.id}/legal-deletion`, undefined, { 'idempotency-key': crypto.randomUUID() })).status).toBe(403)
      expect((await off.call(P.owner, 'PATCH', `${org()}/knowledge-sources/${s.id}`, { deleteAfterDays: null })).status).toBe(200)
      expect((await off.call(P.owner, 'GET', `${org()}/knowledge-removals`)).status).toBe(200)
      expect(await rowsOf(gone!.id)).toBe(1)

      useRemovalsSwitch(() => true)
      const begun = KnowledgeRemovalResult.parse((await legal(P.owner, there!.id)).body)
      useRemovalsSwitch(() => false)
      await finish()
      expect((await report(begun.removals[0]!.id)).removal.state).toBe('removed')
    } finally {
      useRemovalsSwitch(() => true)
    }
  })
})

describe('a deletion for legal reasons', () => {
  const SECRET = `# Kiwi\n\n${TERMS} The word is moa.`
  const preview = async (who: Person, fileId: string) => w.call(who, 'GET', `${org()}/knowledge/${fileId}/legal-deletion`)
  const uploaded = async (name: string, text: string) => {
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status) values (${id}, ${A}, ${project}, ${name}, 'file', 'ready')`
    await w.t.admin`insert into knowledge_versions (file_id, org_id, version, content_type, size_bytes, sha256) values (${id}, ${A}, 1, 'text/markdown', ${text.length}, ${'c'.repeat(64)})`
    await w.t.admin`insert into knowledge_chunks (org_id, project_id, file_id, version, ordinal, heading_path, heading_text, text) values (${A}, ${project}, ${id}, 1, 0, '{}', '', ${text})`
    return id
  }

  test('takes every copy of the original and what is attached to it, and no sync brings it back, also in a full listing or changed', async () => {
    const m = new MemoryConnector().put({ id: 'kiwi', name: 'Kiwi.md', text: SECRET }, { id: 'sheet', name: 'Sheet.md', text: '# Sheet', attachedTo: 'kiwi' }, { id: 'other', name: 'Other.md', text: '# Other' })
    const one = await source(m)
    // the same library through the organisation's own source, with another connection to the same tenant
    const two = await source(m, { projectId: null })
    // and a library of another tenant that has a page of the same id
    const far = new MemoryConnector().put({ id: 'kiwi', name: 'A bird.md', text: '# A bird' })
    const three = await source(far, { connectionId: await connection({ tenant: 'contoso.example.test' }) })
    const before = Object.fromEntries((await files(one.id)).map((f) => [f.external_id, f.id]))

    expect(KnowledgeRemovalPreview.parse((await preview(P.owner, before.kiwi!)).body)).toMatchObject({ versions: 4, attached: 2, copies: 1, quotes: 0, hasOriginal: true })
    const done = await legal(P.owner, before.kiwi!)
    expect([done.status, KnowledgeRemovalResult.parse(done.body).removals.length]).toEqual([201, 4])
    // at once, before any job ran
    expect(await search('moa')).not.toContain('Kiwi')
    expect((await w.call(P.owner, 'GET', `${org()}/knowledge/${before.kiwi}`)).status).toBe(404)
    await work()
    expect((await removals()).map((r) => [r.reason, r.state, r.asked_by])).toEqual(Array.from({ length: 4 }, () => ['legal', 'removed', P.owner.userId]))

    const read = m.reads.length
    for (const s of [one, two, three]) {
      expect(await s.again({ full: true })).toMatchObject({ state: 'done', added: 0, left_out: 0, failed: 0 })
    }
    m.change('kiwi', { text: `${SECRET} And more.`, name: 'Kiwi 2.md' })
    m.change('sheet', { text: '# Sheet 2' })
    for (const s of [one, two]) {
      expect(await s.again()).toMatchObject({ state: 'done', added: 0, left_out: 0, failed: 0 })
      expect((await files(s.id)).map((f) => f.external_id)).toEqual(['other'])
    }
    expect((await files(three.id)).map((f) => f.external_id)).toEqual(['kiwi'])
    // it is not read at its source either, and its name is in no list of a run
    expect(m.reads.slice(read)).toEqual([])
    expect(JSON.stringify(await w.t.admin`select item from knowledge_sync_items where source_id in (${one.id}, ${two.id})`)).not.toContain('Kiwi')
    // a source made later leaves it out too
    const four = await source(m)
    expect((await files(four.id)).map((f) => f.external_id)).toEqual(['other'])

    const asked = (await audits('specs.knowledge.file_removed')).filter((a) => done.body.removals.some((x: { id: string }) => x.id === a.details.removal_id))
    expect(asked).toHaveLength(4)
    // the time of the entry is the database's own
    for (const a of asked) expect(Math.abs(a.occurred_at.getTime() - Date.now())).toBeLessThan(120_000)
    expect(asked.at(-1)).toMatchObject({ actor_type: 'user', actor_id: P.owner.userId, target_id: expect.any(String), details: { never_copied: true } })
    expect(JSON.stringify(asked)).not.toMatch(/kiwi|sheet/i)
    // what is kept of the original is a digest
    expect(JSON.stringify(await w.t.admin`select * from knowledge_never_copied where org_id = ${A}`)).not.toMatch(/kiwi|sheet|fabrikam/i)
    expect(JSON.stringify(log.lines ?? [])).not.toMatch(/kiwi\.md|moa/i)
  })

  test('while a sync is just copying a new version of it: that version is not kept, and nothing of it is in the store', async () => {
    const m = new MemoryConnector().put({ id: 'kiwi', name: 'Kiwi.md', text: SECRET }, { id: 'other', name: 'Other.md', text: '# Other' })
    const s = await source(m)
    const file = (await files(s.id)).find((f) => f.external_id === 'kiwi')!
    const held = await stored()
    let status = 0
    m.onRead = async (item) => {
      if (item.externalId === 'kiwi') status = (await legal(P.admin, file.id)).status
    }
    m.change('kiwi', { text: `${SECRET} Changed.` })
    expect(await s.again()).toMatchObject({ state: 'done', added: 0, changed: 0 })
    expect(status).toBe(201)
    m.onRead = null
    await work()
    expect((await files(s.id)).map((f) => f.external_id)).toEqual(['other'])
    expect((await stored()).length).toBe(held.length - 1)
    expect((await w.t.admin`select 1 from knowledge_sync_items where source_id = ${s.id} and item::text ilike '%kiwi%'`).length).toBe(0)
  })

  test('a script cannot push it again; the rest of its files comes without it', async () => {
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_sources (id, org_id, project_id, kind, name) values (${id}, ${A}, ${project}, 'api', 'Handbook')`
    const pushed = (externalId: string) => ({ name: `${externalId.replace('/', '-')}.md`, contentType: 'text/markdown', sizeBytes: 4, sha256: 'd'.repeat(64), source: { sourceId: id, externalId } })
    const push = (...ids: string[]) => w.call(null, 'POST', `${org()}/spec-projects/${project}/knowledge`, { files: ids.map(pushed) }, { authorization: `Bearer ${script}` })
    const first = await push('hr/ada', 'hr/bob')
    expect([first.status, first.body.error ?? null]).toEqual([201, null])
    const ada = first.body.files[0].id as string
    expect((await legal(P.owner, ada)).status).toBe(201)
    await work()
    const refused = await push('hr/new', 'hr/ada')
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([409, 'conflict', { reason: 'deleted_for_legal_reasons', files: [1] }])
    expect(refused.text).not.toContain('hr/ada')
    expect((await push('hr/new')).status).toBe(201)
  })

  test('a note that was written in the editor is a document: it is not deleted this way, and is still there', async () => {
    const made = await w.call(P.owner, 'POST', `${org()}/spec-projects/${project}/knowledge/notes`, { name: 'decisions.md', markdown: '# Decisions\n' })
    expect(made.status).toBe(201)
    const id = made.body.file.id as string
    expect(made.body.file.documentId).toBeString()
    for (const answer of [await legal(P.owner, id), await w.call(P.owner, 'GET', `${org()}/knowledge/${id}/legal-deletion`)]) {
      expect([answer.status, answer.body.error.code, answer.body.error.details]).toEqual([409, 'conflict', { reason: 'note_is_document' }])
    }
    expect(await w.t.admin`select 1 from knowledge_files where id = ${id}`).toHaveLength(1)
    expect(await w.t.admin`select 1 from knowledge_removals where file_id = ${id}`).toHaveLength(0)
  })

  test('a file that a person added goes with its versions; they may add it again, since only an original is remembered', async () => {
    const file = await uploaded('Kiwi.md', SECRET)
    expect((await preview(P.owner, file)).body).toMatchObject({ versions: 1, attached: 0, copies: 0, hasOriginal: false })
    expect((await legal(P.owner, file)).status).toBe(201)
    await work()
    expect(await rowsOf(file)).toBe(0)
    expect(await uploaded('Kiwi.md', SECRET)).not.toBe(file)
  })

  test("only the organisation's Owners and Admins, with a session; the second time it is not there; a retry answers the same", async () => {
    const file = await uploaded('Rights.md', '# Rights')
    for (const who of [P.editor, P.viewer]) {
      expect([(await preview(who, file)).status, (await legal(who, file)).status, (await w.call(who, 'GET', `${org()}/knowledge-removals`)).status]).toEqual([403, 403, 403])
    }
    expect([(await legal(P.outsider, file)).status, (await legal(P.outsider, file, B)).status, (await legal(null, file)).status]).toEqual([404, 404, 401])
    const token = await w.call(null, 'POST', `${org()}/knowledge/${file}/legal-deletion`, undefined, { authorization: `Bearer ${script}` })
    expect([401, 403]).toContain(token.status)
    expect(await rowsOf(file)).toBe(1)
    const key = crypto.randomUUID()
    const first = await legal(P.admin, file, A, key)
    const again = await legal(P.admin, file, A, key)
    expect([first.status, again.status, again.body]).toEqual([201, 201, first.body])
    expect((await legal(P.admin, file)).status).toBe(404)
    expect(await removals()).toHaveLength(1)
    const id = first.body.removals[0].id as string
    expect([(await w.call(P.editor, 'GET', `${org()}/knowledge-removals/${id}`)).status, (await w.call(P.outsider, 'GET', `${org(B)}/knowledge-removals/${id}`)).status]).toEqual([403, 404])
  })
})

describe('the report', () => {
  const twoFiles = async () => {
    const m = new MemoryConnector().put({ id: 'a', name: 'Alpha.md', text: `# Alpha\n\n${TERMS}` }, { id: 'b', name: 'Beta.md', text: `# Beta\n\n${RATE}` })
    const s = await source(m)
    return Object.fromEntries((await files(s.id)).map((f) => [f.external_id, f.id])) as { a: string; b: string }
  }

  test('says of each place what it is and where: also a conversation without its title, an earlier version, a deleted page and a file that says the same', async () => {
    const f = await twoFiles()
    const now2 = await document(`# Now\n\n${TERMS}`, 'Now')
    const once = await document('# Once', 'Once')
    await w.t.admin`insert into spec_document_versions (id, org_id, project_id, document_id, kind, markdown, markdown_sha256)
      select gen_random_uuid(), org_id, project_id, id, 'auto', ${`# Once\n\n${TERMS}`}, markdown_sha256 from spec_documents where id = ${once}`
    const chat = Bun.randomUUIDv7()
    await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id, title) values (${chat}, ${A}, ${project}, ${P.editor.userId}, 'My private question')`
    await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status) values (gen_random_uuid(), ${A}, ${chat}, 'agent', ${`It says: "${TERMS}"`}, 'done')`
    const thread = Bun.randomUUIDv7()
    await w.t.admin`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, created_by) values (${thread}, ${A}, ${project}, ${now2}, ${{ quote: TERMS }}::jsonb, ${P.editor.userId})`
    const said = Bun.randomUUIDv7()
    await w.t.admin`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, created_by) values (${said}, ${A}, ${project}, ${now2}, '{"type":"document"}', ${P.editor.userId})`
    await w.t.admin`insert into spec_comments (id, org_id, thread_id, source, author_user_id, body) values (gen_random_uuid(), ${A}, ${said}, 'person', ${P.editor.userId}, ${TERMS})`
    const done = KnowledgeRemovalResult.parse((await legal(P.admin, f.a)).body)
    await work()
    const whole = (await report(done.removals[0]!.id)).places.find((p) => p.objectId === said)
    expect(whole).toMatchObject({ kind: 'comment', gone: false, url: expect.stringContaining(`thread=${said}`) })
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${once}`
    await w.t.admin`update spec_comments set body = '', deleted_at = now() where thread_id = ${said}`
    const seen = await report(done.removals[0]!.id)
    const by = Object.fromEntries(seen.places.map((p) => [p.objectId, p]))
    expect(seen.places).toHaveLength(5)
    expect(by[now2]).toMatchObject({ kind: 'document', title: 'Now', current: true, gone: false, projectName: 'Sync' })
    expect(by[once]).toMatchObject({ kind: 'document', current: false, gone: true, url: null })
    expect(by[chat]).toMatchObject({ kind: 'chat', title: null, url: null, person: expect.any(String) })
    expect(by[thread]).toMatchObject({ kind: 'comment', gone: false, url: expect.stringContaining(`thread=${thread}`) })
    // the person who works through the list sees that this one is done
    expect(by[said]).toMatchObject({ kind: 'comment', gone: true, url: null })
    expect(JSON.stringify(seen)).not.toMatch(/My private question|Alpha|six weeks/)
    // its own person opens it from there
    const own = await w.t.admin`update memberships set role = 'admin' where org_id = ${A} and user_id = ${P.editor.userId} returning 1`
    expect(own.length).toBe(1)
    try {
      expect((await report(done.removals[0]!.id, P.editor)).places.find((p) => p.objectId === chat)).toMatchObject({ title: 'My private question', url: expect.stringContaining(chat) })
    } finally {
      await w.t.admin`update memberships set role = 'editor' where org_id = ${A} and user_id = ${P.editor.userId}`
    }
  })

  // STU-3: the addresses are those of apps/web/src/studio/paths.ts
  test('a project of Studio opens from there, and a chat with its assistant opens for its own person only', async () => {
    const f = await twoFiles()
    const [agent, chat] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await w.t.admin`insert into studio_projects (id, org_id, title, description, version, file_count, size_bytes, stored_bytes, created_by) values (${agent}, ${A}, 'Refund a customer', ${TERMS}, 1, 0, 0, 0, ${P.editor.userId})`
    await w.t.admin`insert into studio_chats (id, org_id, project_id, user_id, title) values (${chat}, ${A}, ${agent}, ${P.owner.userId}, 'My private agent')`
    await w.t.admin`insert into studio_chat_messages (id, org_id, chat_id, role, text) values (gen_random_uuid(), ${A}, ${chat}, 'person', ${`Do what the rule says: ${TERMS}`})`
    const done = KnowledgeRemovalResult.parse((await legal(P.admin, f.a)).body)
    await work()
    const seenBy = async (who: Person) => Object.fromEntries((await report(done.removals[0]!.id, who)).places.map((p) => [p.objectId, p]))
    const [own, others] = [await seenBy(P.owner), await seenBy(P.admin)]
    // The tests after this one count every place that has these words
    await w.t.admin`delete from studio_projects where id = ${agent}`
    expect(own[agent]).toMatchObject({ kind: 'studio_project', title: 'Refund a customer', gone: false, url: expect.stringMatching(new RegExp(`/o/[^/]+/studio/projects/${agent}$`)) })
    expect(own[chat]).toMatchObject({ kind: 'chat', title: 'My private agent', url: expect.stringMatching(new RegExp(`/o/[^/]+/studio/projects/${agent}/assistant\\?chat=${chat}$`)) })
    expect(others[chat]).toMatchObject({ kind: 'chat', title: null, url: null, person: expect.any(String) })
  })

  // KNW-5
  test('a clickable design that says it, in its page, in an earlier one or in a comment, opens from there; a draft says its name to its own person only', async () => {
    const f = await twoFiles()
    const page = (words: string) => `<!doctype html><html><body><p>${words}</p></body></html>`
    const drawing = async (title: string, pages: readonly string[], keptBy: string | null) => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into spec_drawings (id, org_id, project_id, kind, title, created_by, created_at, updated_at) values (${id}, ${A}, ${project}, 'clickable', ${title}, ${P.editor.userId}, now(), now())`
      for (const [i, html] of pages.entries())
        await w.t.admin`insert into spec_drawing_versions (org_id, drawing_id, number, html, is_by_agent, note, made_by, made_at, kept_by, kept_at)
          values (${A}, ${id}, ${i + 1}, ${html}, true, '', ${P.editor.userId}, now(), ${keptBy}::uuid, ${keptBy ? new Date() : null})`
      return id
    }
    // the words stand in marks, as a page writes them
    const now2 = await drawing('Now', [page('Nothing'), page(TERMS.replace('six weeks', '<b>six weeks</b>').replace('reason', 'reason&nbsp;'))], P.editor.userId)
    const once = await drawing('Once', [page(TERMS), page('Nothing')], P.editor.userId)
    const said = await drawing('Said', [page('Nothing')], P.editor.userId)
    await w.t.admin`insert into spec_drawing_comments (id, org_id, drawing_id, version, body, author_id, created_at) values (gen_random_uuid(), ${A}, ${said}, 1, ${TERMS}, ${P.editor.userId}, now())`
    const draft = await drawing('My private drawing', [page(TERMS)], null)
    const other = await drawing('Other', [page(RATE)], P.editor.userId)
    const done = KnowledgeRemovalResult.parse((await legal(P.admin, f.a)).body)
    await work()
    const seenBy = async (who: Person) => Object.fromEntries((await report(done.removals[0]!.id, who)).places.map((p) => [p.objectId, p]))
    const seen = await seenBy(P.admin)
    // The tests after this one count every place that has these words
    await w.t.admin`delete from spec_drawings where id in (${now2}, ${once}, ${said}, ${draft}, ${other})`
    expect(Object.keys(seen).sort()).toEqual([now2, once, said, draft].sort())
    expect(seen[now2]).toMatchObject({ kind: 'drawing', title: 'Now', current: true, gone: false, url: expect.stringMatching(new RegExp(`/knowledge/drawings/${now2}$`)) })
    expect(seen[once]).toMatchObject({ kind: 'drawing', title: 'Once', current: false })
    expect(seen[said]).toMatchObject({ kind: 'drawing', title: 'Said' })
    expect(seen[draft]).toMatchObject({ kind: 'drawing', title: null, url: null })
  })

  // #1322: only files whose whole text was nearly the same were looked at
  test('names every other knowledge file that has a paragraph of it, once each: a long one, one whose earlier version had it, and one of the organisation; a note is named as the document it is', async () => {
    // more passages than one page of the look has
    const filler = Array.from({ length: 4_000 }, (_, i) => `Line ${i} of the manual says how shelf ${i} is counted on day ${i % 31} of the month.`).join('\n\n')
    const m = new MemoryConnector().put(
      { id: 'a', name: 'Alpha.md', text: `# Alpha\n\n${TERMS}` },
      { id: 'long', name: 'Manual.md', text: `# Manual\n\n${filler}\n\n## At the end\n\nThe desk is open on Mondays. ${TERMS}\n\n${RATE}` },
      { id: 'was', name: 'Changed.md', text: `# Changed\n\n${RATE} ${TERMS}` },
      { id: 'other', name: 'Other.md', text: `# Other\n\n${RATE} ${TERMS.slice(0, 30)}` },
    )
    const s = await source(m)
    const shared = await source(new MemoryConnector().put({ id: 'house', name: 'House.md', text: `# House\n\n> ${TERMS.toUpperCase()}` }), { projectId: null })
    m.put({ id: 'was', name: 'Changed.md', text: `# Changed\n\n${RATE}` })
    await s.again()
    await convert(s.id)
    const ids = Object.fromEntries([...(await files(s.id)), ...(await files(shared.id))].map((f) => [f.external_id, f.id]))
    const note = await document(TERMS, 'A note')
    const noteFile = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status, document_id, created_by) values (${noteFile}, ${A}, ${project}, 'A note', 'note', 'ready', ${note}, ${P.owner.userId})`
    await w.t.admin`insert into knowledge_chunks (org_id, file_id, project_id, version, ordinal, heading_path, heading_text, text) values (${A}, ${noteFile}, ${project}, 1, 0, '{}', '', ${TERMS})`
    expect(await w.t.admin`select 1 from knowledge_similar_files where org_id = ${A} and (file_id = ${ids.a!} or other_id = ${ids.a!})`).toHaveLength(0)
    const done = KnowledgeRemovalResult.parse((await legal(P.owner, ids.a!)).body)
    await work()
    const seen = await report(done.removals[0]!.id, P.owner)
    const about = seen.places.map((p) => [p.objectId, p.kind, p.title, p.current, p.passages, p.chars]).sort()
    expect(about).toEqual(
      [
        [ids.long, 'knowledge_file', 'Manual.md', true, 1, TERMS.length],
        [ids.was, 'knowledge_file', 'Changed.md', false, 1, TERMS.length],
        [ids.house, 'knowledge_file', 'House.md', true, 1, TERMS.length],
        [note, 'document', 'A note', true, 1, TERMS.length],
      ].sort(),
    )
  })

  test('what quoted it stays and says that the passage was removed; the quote, the name and the headings are gone', async () => {
    const f = await twoFiles()
    const page = await document('# Requirements')
    await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, kind, source, file_id, file_version, label, heading_path, quote, quote_sha256, activated_at)
      values (gen_random_uuid(), ${A}, ${project}, ${page}, '1.1', 'knowledge', 'person', ${f.a}, 1, 'Alpha.md', '{Alpha}', ${TERMS}, ${'a'.repeat(64)}, now()), (gen_random_uuid(), ${A}, ${project}, ${page}, '1.2', 'knowledge', 'person', ${f.b}, 1, 'Beta.md', '{Beta}', ${RATE}, ${'b'.repeat(64)}, now())`
    const point = Bun.randomUUIDv7()
    const number = 900 + ++n
    await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source) values (${point}, ${A}, ${project}, ${number}, 'contradiction', 'open', 'Which one?', 'person')`
    await w.t.admin`insert into open_point_sides (id, org_id, project_id, point_id, position, kind, file_id, file_version, label, heading_path, quote, quote_sha256) values (gen_random_uuid(), ${A}, ${project}, ${point}, 1, 'knowledge', ${f.a}, 1, 'Alpha.md', '{Alpha}', ${TERMS}, ${'a'.repeat(64)})`
    expect((await preview2(f.a)).quotes).toBe(2)
    await legal(P.admin, f.a)
    for (const step of ['at once', 'after the job']) {
      const sources = await w.call(P.viewer, 'GET', `${org()}/documents/${page}/sources`)
      expect(sources.status).toBe(200)
      const text = JSON.stringify(sources.body)
      expect([step, text.includes('Alpha'), text.includes('six weeks'), text.includes('Beta.md')]).toEqual([step, false, false, true])
      expect((sources.body.sources ?? sources.body.items).find((x: { anchor: string }) => x.anchor === '1.1')).toMatchObject({ fileState: 'removed', quote: null, passageRemovedAt: expect.any(String) })
      const open = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${project}/open-points/${number}`)
      expect([step, open.status, open.body.point.sides[0].passageRemovedAt !== null, open.text.includes('Alpha')]).toEqual([step, 200, true, false])
      await work()
    }
    expect((await removals())[0]).toMatchObject({ quotes_cleared: 2 })
  })
  const preview2 = async (id: string) => KnowledgeRemovalPreview.parse((await w.call(P.admin, 'GET', `${org()}/knowledge/${id}/legal-deletion`)).body)

  test('is read page by page, the last first', async () => {
    for (let i = 0; i < 5; i++) await w.t.admin`insert into knowledge_removals (id, org_id, file_id, reason, asked_at, versions, bytes, quotes_cleared) values (gen_random_uuid(), ${A}, gen_random_uuid(), 'legal', ${new Date(w.clock.now + Math.floor(i / 2) * 1000)}, ${i + 1}, 10, 0)`
    const seen: number[] = []
    let cursor: string | null = null
    do {
      const page: { items: Array<{ versions: number }>; nextCursor: string | null } = (await w.call(P.admin, 'GET', `${org()}/knowledge-removals?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)).body
      seen.push(...page.items.map((i) => i.versions))
      cursor = page.nextCursor
    } while (cursor)
    expect([seen.length, new Set(seen).size, seen[0]]).toEqual([5, 5, 5])
  })
})

describe('the jobs', () => {
  /** A worker that is gone at the `at`th transaction, before it or just after it committed; the look at other texts, which only reads, is not counted. */
  function stopsAt(at: number, when: 'before' | 'after') {
    let count = 0
    let dead = false
    const db = new Proxy(w.t.db, {
      get(target, key, self) {
        if (key !== 'withOrg') return Reflect.get(target, key, self)
        return async (...args: Parameters<Db['withOrg']>) => {
          if (dead) throw new Error('this worker is gone')
          const mine = args[2]?.name === 'knowledge.removal.places' ? 0 : ++count
          if (mine === at && when === 'before') dead = true
          else {
            const out = await target.withOrg(...args)
            if (mine !== at) return out
            dead = true
          }
          throw new Error('this worker stopped')
        }
      },
    }) as Db
    return { db, stopped: () => dead }
  }

  test('a stop before or after any transaction: the next attempt ends it with the same result, once', async () => {
    for (const when of ['before', 'after'] as const) {
      for (let at = 1; ; at++) {
        await w.t.admin`delete from knowledge_removals where org_id = ${A}`
        const m = new MemoryConnector().put(...originals(3), { id: 'x', name: 'X.md', text: `# X\n\n${TERMS}` })
        const s = await source(m, { days: 0, read: false })
        await w.t.admin`insert into knowledge_version_texts (org_id, file_id, version, passages) select org_id, id, 1, ${[{ h: [], t: TERMS }]}::jsonb from knowledge_files where source_id = ${s.id} and external_id = 'x'`
        m.remove('x')
        await s.again()
        const page = await document(TERMS)
        const stop = stopsAt(at, when)
        for (const run of [() => removeGone(s.id, stop.db), () => finish(stop.db)]) await run().catch(() => undefined)
        await removeGone(s.id)
        w.clock.now += 31 * 60_000
        await finish()
        expect({ when, at, removals: (await removals()).map((r) => [r.state, r.places_state]) }).toEqual({ when, at, removals: [['removed', 'known']] })
        expect((await files(s.id)).length).toBe(3)
        expect(await w.t.admin`select 1 from knowledge_removal_places x join knowledge_removals r on r.id = x.removal_id where x.document_id = ${page}`).toHaveLength(1)
        await w.t.admin`delete from spec_documents where id = ${page}`
        await clearSources()
        if (!stop.stopped()) break
        expect(at).toBeLessThan(20)
      }
    }
  })

  test('a look that never ends well does not keep the file: from the fourth try on its text goes, and the report says so', async () => {
    const m = new MemoryConnector().put({ id: 'x', name: 'X.md', text: `# X\n\n${TERMS}` })
    const s = await source(m)
    const [f] = await files(s.id)
    await document(TERMS)
    await legal(P.admin, f!.id)
    const broken = new Proxy(w.t.db, {
      get(target, key, self) {
        if (key !== 'withOrg') return Reflect.get(target, key, self)
        return (...args: Parameters<Db['withOrg']>) => (args[2]?.name === 'knowledge.removal.places' ? Promise.reject(new Error('canceling statement due to statement timeout')) : target.withOrg(...args))
      },
    }) as Db
    for (let i = 1; i <= 3; i++) {
      await expect(finish(broken)).rejects.toThrow('statement timeout')
      expect(await removals()).toMatchObject([{ state: 'removing', tries: i }])
    }
    expect(await finish(broken)).toEqual({ files: 1, places: 0 })
    expect(await removals()).toMatchObject([{ state: 'removed', places_state: 'unknown' }])
    expect(await rowsOf(f!.id)).toBe(0)
  })

  test('two runs at once never take the same files, and a removal that lost its job is started again', async () => {
    const m = new MemoryConnector().put(...originals(6))
    const s = await source(m)
    for (const f of await files(s.id)) expect((await legal(P.admin, f.id)).status).toBe(201)
    expect(await waiting(REMOVAL_JOB)).toHaveLength(1)
    await w.t.admin`delete from jobs where kind = ${REMOVAL_JOB}`
    expect(await startDueRemovals(jobCtx())).toEqual({ sources: 0, orgs: 0 })
    w.clock.now += 16 * 60_000
    expect(await startDueRemovals(jobCtx())).toEqual({ sources: 0, orgs: 1 })
    expect(await waiting(REMOVAL_JOB)).toHaveLength(1)
    const [one, two] = await Promise.all([finish(), finish()])
    expect(one.files + two.files).toBe(6)
    expect((await removals()).every((r) => r.state === 'removed' && r.tries === 1)).toBe(true)
    expect(await lastRun(s.id)).toMatchObject({ state: 'done' })
  })

  test('a look that takes hours keeps what it took: a run that starts meanwhile finds nothing to do', async () => {
    const s = await source(new MemoryConnector().put(...originals(2)))
    for (const f of await files(s.id)) expect((await legal(P.admin, f.id)).status).toBe(201)
    let pages = 0
    const others: number[] = []
    const slow = new Proxy(w.t.db, {
      get(target, key, receiver) {
        if (key !== 'withOrg') return Reflect.get(target, key, receiver)
        return async (...args: Parameters<Db['withOrg']>) => {
          if (args[2]?.name === 'knowledge.removal.places') {
            // each page of the look takes ten minutes
            w.clock.now += 10 * 60_000
            if (++pages % 10 === 0) others.push((await finish()).files)
          }
          return target.withOrg(...args)
        }
      },
    })
    expect(await finish(slow)).toMatchObject({ files: 2 })
    expect(pages).toBeGreaterThan(20)
    expect(others).toEqual(others.map(() => 0))
    expect((await removals()).map((r) => [r.state, r.places_state, r.tries])).toEqual([['removed', 'known', 1], ['removed', 'known', 1]])
  })
})

describe('a file that not everyone may read (SRC-6)', () => {
  /** From now on `who` alone reads these files of the source. */
  const only = (sourceId: string, ids: string[], who: Person) =>
    w.t.db.withOrg(A, async (tx) => {
      const people = await storePrincipals(tx, sourceId, [{ kind: 'person', externalId: who.userId, address: who.email, signIn: null }])
      expect(await setFileAccess(tx, ids, await readerList(tx, sourceId, [[people.get(who.userId)!]]))).toBe(ids.length)
    })
  const preview = (who: Person, id: string) => w.call(who, 'GET', `${org()}/knowledge/${id}/legal-deletion`)

  test('an Admin who may not read it neither deletes it nor learns that it is there; with the original it goes all the same', async () => {
    const m = new MemoryConnector().put({ id: 'kea', name: 'Kea.md', text: '# Kea\n\nA parrot of the mountains.' })
    const one = await source(m)
    const two = await source(m, { projectId: null })
    const [[open], [closed]] = [await files(one.id), await files(two.id)]
    await only(two.id, [closed!.id], P.editor)
    const missing = crypto.randomUUID()
    for (const who of [P.owner, P.admin]) {
      for (const ask of [preview, legal]) {
        const [got, unknown] = [await ask(who, closed!.id), await ask(who, missing)]
        expect([got.status, got.body.error.code, got.body.error.message]).toEqual([404, unknown.body.error.code, unknown.body.error.message])
      }
    }
    expect(await removals()).toEqual([])
    // the deletion is of the original, so the question before it counts the copy that this Admin does not see
    expect(KnowledgeRemovalPreview.parse((await preview(P.admin, open!.id)).body)).toMatchObject({ versions: 2, copies: 1 })
    expect(KnowledgeRemovalResult.parse((await legal(P.admin, open!.id)).body).removals.map((r) => r.fileId).sort()).toEqual([open!.id, closed!.id].sort())
    await work()
    expect((await removals()).map((r) => r.state)).toEqual(['removed', 'removed'])
    expect([await rowsOf(open!.id), await rowsOf(closed!.id)]).toEqual([0, 0])
  })

  test("a source's rule deletes it when it is gone there, though nobody of the organisation reads it", async () => {
    const m = new MemoryConnector().put({ id: 'weka', name: 'Weka.md', text: `# Weka\n\n${TERMS}` }, { id: 'stays', name: 'Rates.md', text: `# Rates\n\n${RATE}` })
    const s = await source(m, { days: 0 })
    const [weka] = (await files(s.id)).filter((f) => f.external_id === 'weka')
    await w.t.db.withOrg(A, (tx) => setFileAccess(tx, [weka!.id], { state: 'unknown', reason: 'not_read_yet' }))
    const quoting = await document(`# Leaving\n\n${TERMS}`, 'Leaving')
    m.remove('weka')
    await s.again()
    await work()
    expect(await rowsOf(weka!.id)).toBe(0)
    const [row] = await removals()
    expect(row).toMatchObject({ file_id: weka!.id, reason: 'source', state: 'removed', places_state: 'known' })
    const [{ id }] = (await w.call(P.admin, 'GET', `${org()}/knowledge-removals`)).body.items
    expect((await report(id)).places.map((p) => p.objectId)).toEqual([quoting])
  })

  test('that says the same as a removed one: the report names it to its readers, and tells the others only that it is there', async () => {
    const m = new MemoryConnector().put({ id: 'tui', name: 'Tui.md', text: `# Tui\n\n${TERMS}` }, { id: 'takahe', name: 'Takahe secret.md', text: `# Takahe\n\n${TERMS}` })
    const s = await source(m)
    const ids = Object.fromEntries((await files(s.id)).map((f) => [f.external_id, f.id]))
    await only(s.id, [ids.takahe!], P.owner)
    const { removals: gone } = KnowledgeRemovalResult.parse((await legal(P.admin, ids.tui!)).body)
    await work()
    const place = async (who: Person) => (await report(gone[0]!.id, who)).places.find((p) => p.objectId === ids.takahe)
    expect(await place(P.admin)).toMatchObject({ kind: 'knowledge_file', title: null, url: null, gone: false })
    expect(await place(P.owner)).toMatchObject({ kind: 'knowledge_file', title: 'Takahe secret.md', url: expect.stringContaining('/knowledge'), gone: false })
    expect(JSON.stringify(await report(gone[0]!.id, P.admin))).not.toMatch(/takahe/i)
  })
})
