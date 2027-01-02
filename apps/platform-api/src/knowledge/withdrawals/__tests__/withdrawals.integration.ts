/**
 * TRC-3 against PostgreSQL: files whose original went away, with the document system of `memory-connector.ts`, through the
 * sync's own jobs, the job `knowledge.source_changed` and the routes.
 *
 * - **Moved and renamed**: the file, its versions, its link and the sources in it stay, and nobody is told.
 * - **Gone**: each reason the source gives, with the date; a source that cannot say, that asks for time or that does not
 *   answer; one that may read nothing any more withdraws nothing. The files an Admin is asked about keep their reason.
 * - **Told**: the requirements that rest on a withdrawn file are listed, one notification for all files of an organisation;
 *   a lost right asks after 7 days only; a file that is back closes what was asked; withdrawn again asks again.
 * - **Answered**: still right, another source, no source.
 * - **Not for everyone** (SRC-6): who may not read the file sees the place and the date, and is not told of it by a number either.
 * - **By hand**: who may, what is refused, what another version does, the kill switch.
 * - No name, address, note or passage in a log line, an audit row, an activity event or a notification.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { KnowledgeFileDetail, KnowledgeSearchResult, RequirementSource, SourcesToCheck, type SourceToCheck } from '@nexgile/platform-client'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import type { Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createSpecsNotifier } from '../../../notifications/producers.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { startCollab, type CollabService } from '../../../specs/collab/index.ts'
import { checkSourceTarget, insertSources } from '../../../specs/requirement-sources.ts'
import { changedSourcesNote, changedSourcesText } from '../../../specs/source-changes/note.ts'
import { runWithdrawals } from '../../../specs/source-changes/withdrawn.ts'
import { createSpec, DEFAULT_SPECS_LIMITS } from '../../../specs/store.ts'
import { chunkMarkdown } from '../../chunker.ts'
import { ConnectorError, type WentAway } from '../../connectors/connector.ts'
import { replaceChunks } from '../../ingest.ts'
import { readerList, setFileAccess, storePrincipals } from '../../readers/store.ts'
import { knowledgeRetrieverOf } from '../../retrieve.ts'
import { MemoryConnector } from '../../__tests__/memory-connector.ts'
import { A, clearSources, connected, depsWith, files, lastRun, log, MANY, now, openSyncWorld, originals, P, project, sync, w } from '../../__tests__/sync-world.ts'
import { useWithdrawalsSwitch } from '../switch.ts'

setDefaultTimeout(60_000)

const NOTE = 'Replaced by the policy of the group.'

let service: CollabService
let app: WorldApp

beforeAll(async () => {
  await openSyncWorld('kgone')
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
}, 120_000)
afterAll(async () => {
  await service?.close()
  const logs = [...log.lines, ...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  const audits = JSON.stringify(await w.t.admin`select details from audit_events where org_id = ${A}`)
  const activity = JSON.stringify(await w.t.admin`select data from spec_activity where org_id = ${A} and verb like 'specs.source.%'`)
  const notices = JSON.stringify(await w.t.admin`select payload from notifications where type = 'specs.source.changed'`)
  for (const text of [NOTE, 'docs.example.test', 'Chapter 1', 'What chapter']) for (const place of [logs, audits, activity, notices]) expect(place.includes(text)).toBe(false)
  await w?.close()
}, 60_000)
beforeEach(async () => {
  useWithdrawalsSwitch(() => true)
  await clearSources()
  await w.t.admin`update requirement_sources set removed_at = now() where org_id = ${A} and removed_at is null`
  await w.t.admin`update knowledge_files set withdrawn_at = null, withdrawn_told_at = null where org_id = ${A}`
  w.clock.now += 3_601_000
})

const inA = <T>(work: Parameters<typeof w.t.db.withOrg<T>>[1], who: Person = P.owner) => w.t.db.withOrg(A, work, { userId: who.userId })
const orgPath = (rest: string) => `/api/v1/orgs/${A}${rest}`
/** The words that `originals(…)` gives the file `i`. */
const words = (i: number) => `What chapter ${i} says.`

/** Its files are read, as the worker would have done. */
async function read(sourceId: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const f of await files(sourceId)) {
    await inA(async (tx) => {
      await tx.named('test.ready')`update knowledge_files set status = 'ready' where id = ${f.id} and org_id = ${tx.orgId}`
      await replaceChunks(tx, { fileId: f.id, version: f.version, projectId: project, chunks: chunkMarkdown(`# ${f.external_id}\n\n${words(Number(f.external_id.slice(4)))}`) })
    })
    out[f.external_id] = f.id
  }
  return out
}

/** A source with these originals, copied and read. */
async function library(count: number, why: MemoryConnector['why'] = null) {
  const m = new MemoryConnector().put(...originals(count))
  m.why = why
  const id = await connected()
  const o = { deps: depsWith([m]), options: MANY }
  await sync(id, o)
  const fileOf = await read(id)
  const again = async (opts: { full?: boolean } = {}) => {
    w.clock.now += 3_600_000
    return (await sync(id, o, opts)).run
  }
  return { m, id, o, fileOf, again }
}

let made = 0
interface Doc {
  id: string
  specId: string
}
/** Requirements whose criteria 1.1, 1.2, … each rest on the words of one file. */
async function resting(fileIds: readonly string[], quote: (i: number) => string = words): Promise<{ doc: Doc; sources: string[] }> {
  const criterion = (i: number) => `WHEN case ${i + 1} is open THE SYSTEM SHALL close it.`
  const lines = fileIds.map((_, i) => `${i + 1}. ${criterion(i)}`).join('\n')
  return inA(async (tx) => {
    const spec = await createSpec(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId: P.editor.userId, source: 'person' }, project, {
      name: `Resting ${++made}`, type: 'feature', description: '', markdown: { requirements: `# Requirements: Resting\n\n## Requirements\n\n### Requirement 1: Close\n\n**User Story:** As a buyer, I want it closed.\n\n#### Acceptance Criteria\n\n${lines}\n` },
    })
    const doc = { id: spec.documents.find((d) => d.kind === 'requirements')!.id, specId: spec.spec.id }
    const named = []
    for (const [i, fileId] of fileIds.entries()) named.push({ anchor: { kind: 'criterion' as const, id: `1.${i + 1}`, text: criterion(i), line: i, endLine: i }, checked: await checkSourceTarget(tx, { userId: P.owner.userId }, project, { kind: 'knowledge', fileId, quote: quote(i) }), suggestionId: null })
    const sources = (await insertSources(tx, { userId: P.owner.userId, source: 'person' }, { id: doc.id, projectId: project }, named, new Date())).map((s) => ('id' in s ? s.id : ''))
    return { doc, sources }
  })
}

const tell = () => runWithdrawals({ db: w.t.db, signal: new AbortController().signal, log: log.logger }, 30_000, { events: { audit: w.deps.auditSink }, notifier: createSpecsNotifier(w.deps.notifier), now: () => w.clock.now })
const daysPass = (days: number) => w.t.admin`update knowledge_files set withdrawn_at = withdrawn_at - ${days}::float8 * interval '1 day' where org_id = ${A} and withdrawn_at is not null`

async function toCheck(who: Person = P.editor): Promise<SourcesToCheck> {
  const res = await w.call(who, 'GET', orgPath(`/spec-projects/${project}/sources-to-check`))
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return SourcesToCheck.parse(res.body)
}
const listed = async (who: Person = P.editor) => (await toCheck(who)).items.map((i) => i.source.anchor).sort()
async function confirm(who: Person, item: SourceToCheck, note?: string) {
  const res = await w.call(who, 'POST', orgPath(`/documents/${item.document.id}/sources/${item.source.id}/confirm`), { changedAt: item.source.withdrawn!.at, ...(note ? { note } : {}) })
  // the tests' clock is hours ahead of the database's, which says when a file was withdrawn
  await w.t.admin`update requirement_sources set confirmed_at = now() where id = ${item.source.id} and confirmed_at > now()`
  return res
}
const mark = (who: Person, fileId: string, withdrawn: object | null) => w.call(who, 'PUT', orgPath(`/knowledge/${fileId}/withdrawal`), { withdrawn })
const file = async (fileId: string, who: Person = P.editor) => KnowledgeFileDetail.parse((await w.call(who, 'GET', orgPath(`/knowledge/${fileId}`))).body).file
const notices = async () => ((await w.t.admin`select user_id::text as "userId", payload from notifications where type = 'specs.source.changed' order by created_at, id`) as Array<{ userId: string; payload: Record<string, unknown> }>)
const activity = async (doc: Doc) => ((await w.t.admin`select verb, data, source from spec_activity where document_id = ${doc.id} and verb in ('specs.source.withdrawn', 'specs.source.returned') order by id`) as Array<{ verb: string; data: { count: number }; source: string }>).map((a) => `${a.verb.slice(13)} ${a.data.count} ${a.source}`)
const row = async (fileId: string) => ((await w.t.admin`select source_state as state, withdrawn_at is not null as at, withdrawn_reason as reason, withdrawn_by as by, withdrawn_note as note, withdrawn_told_at is not null as told from knowledge_files where id = ${fileId}`) as Array<Record<string, unknown>>)[0]!
const NOTHING_LEFT = { state: 'current', at: false, reason: null, by: null, note: null, told: false }

describe('originals that move', () => {
  test('to another folder, with another name: the file, its versions, its link and the sources in it stay, and nobody is told', async () => {
    const { m, id, fileOf, again } = await library(2, () => 'deleted')
    const { doc, sources } = await resting([fileOf['doc-0000']!, fileOf['doc-0001']!])
    await w.t.admin`insert into knowledge_links (id, org_id, file_id, target_type, target_id, created_by) values (${Bun.randomUUIDv7()}, ${A}, ${fileOf['doc-0001']!}, 'document', ${doc.id}, ${P.editor.userId})`
    const told = (await notices()).length
    m.change('doc-0001', { folders: ['Archive', '2026'], name: 'Refunds.md', version: 'v2' })
    expect(await again()).toMatchObject({ state: 'done', updated: 1, withdrawn: 0 })
    // a folder that moves: every run that lists all of it sees new folders only
    m.change('doc-0000', { folders: ['Archive'], version: 'v1' })
    expect(await again({ full: true })).toMatchObject({ state: 'done', withdrawn: 0 })
    expect(await tell()).toEqual({ withdrawn: 0, returned: 0 })
    expect((await files(id)).map((f) => [f.id, f.name, f.folder, f.versions, f.source_state])).toEqual([[fileOf['doc-0000'], 'Chapter 0.md', 'Archive', 1, 'current'], [fileOf['doc-0001'], 'Refunds.md', '2026', 1, 'current']])
    expect(await w.t.admin`select 1 from knowledge_links where file_id = ${fileOf['doc-0001']!}`).toHaveLength(1)
    const live = (await w.call(P.viewer, 'GET', orgPath(`/documents/${doc.id}/sources`))).body.items as RequirementSource[]
    expect(live.map((s) => [s.id, s.name, s.withdrawn, s.change])).toEqual([[sources[0], 'Chapter 0.md', null, null], [sources[1], 'Refunds.md', null, null]])
    expect([await listed(), await activity(doc), (await notices()).length]).toEqual([[], [], told])
  })
})

describe('originals that are gone', () => {
  test('each has the reason its source gives, with the day; what the run itself saw elsewhere is not asked for', async () => {
    const said: Record<string, WentAway | null> = { 'doc-0001': 'archived', 'doc-0002': 'deleted', 'doc-0003': 'no_access', 'doc-0004': 'out_of_scope', 'doc-0005': null }
    const { m, id, fileOf, again } = await library(12, (original) => said[original] ?? null)
    await inA((tx) => tx.named('test.filters')`update knowledge_sources set filters = ${{ maxBytes: 4_000 }}::jsonb where id = ${id} and org_id = ${tx.orgId}`)
    m.forget().remove(...Object.keys(said)).change('doc-0006', { size: 5_000 })
    expect(await again()).toMatchObject({ state: 'done', withdrawn: 6 })
    expect(m.calls.filter((c) => c.startsWith('why')).sort()).toEqual(Object.keys(said).map((d) => `why ${d}`))
    for (const [original, reason] of [...Object.entries(said), ['doc-0006', 'out_of_scope'] as const]) {
      const { withdrawn, source } = await file(fileOf[original]!)
      expect([original, withdrawn, source!.state]).toEqual([original, { at: expect.any(String), reason, note: null, byName: null }, 'withdrawn'])
      expect(Math.abs(Date.parse(withdrawn!.at) - Date.now())).toBeLessThan(60_000)
    }
    expect((await file(fileOf['doc-0007']!)).withdrawn).toBeNull()
  })

  test('a person finds it after the files that count, with the mark; it stays readable with its versions', async () => {
    const { m, fileOf, again } = await library(3, () => 'archived')
    const search = async () => KnowledgeSearchResult.parse((await w.call(P.viewer, 'GET', orgPath(`/spec-projects/${project}/knowledge/search?q=chapter%20says&limit=20`))).body).hits
    const [first] = await search()
    m.remove((await files((await file(first!.fileId)).source!.id)).find((f) => f.id === first!.fileId)!.external_id)
    await again()
    const hits = await search()
    expect([hits.length, hits.at(-1)!.fileId, hits.at(-1)!.withdrawn]).toEqual([3, first!.fileId, { at: expect.any(String), reason: 'archived' }])
    for (const h of hits.slice(0, 2)) expect(h).not.toHaveProperty('withdrawn')
    expect((await w.call(P.viewer, 'GET', orgPath(`/knowledge/${first!.fileId}/quotes`))).status).toBe(200)
    expect(Object.keys(fileOf)).toHaveLength(3)
  })

  test('a source that asks for time, or fails, gives no reason to the rest, and they are withdrawn all the same; one that may read nothing more ends the run', async () => {
    let answers = 0
    const { m, fileOf, again } = await library(12, () => {
      if (++answers > 2) throw new ConnectorError('throttled')
      return 'deleted'
    })
    m.remove('doc-0000', 'doc-0001', 'doc-0002', 'doc-0003', 'doc-0004')
    expect(await again()).toMatchObject({ state: 'done', withdrawn: 5 })
    const reasons = await Promise.all([0, 1, 2, 3, 4].map(async (i) => (await row(fileOf[`doc-000${i}`]!)).reason))
    expect([reasons.filter((r) => r === 'deleted').length, reasons.filter((r) => r === null).length]).toEqual([2, 3])

    m.why = () => {
      throw new ConnectorError('unauthorized')
    }
    m.remove('doc-0008')
    expect(await again()).toMatchObject({ state: 'failed', error_code: 'unauthorized', withdrawn: 0 })
    expect((await row(fileOf['doc-0008']!)).state).toBe('current')
  })

  test('too many at once: the reason waits with the question, and is there when an Admin answers', async () => {
    const { m, id, fileOf, again } = await library(60, () => 'archived')
    m.remove(...Object.keys(fileOf).filter((d) => d !== 'doc-0007'))
    expect(await again()).toMatchObject({ state: 'stopped', error_code: 'mass_withdrawal', withdrawn: 0 })
    expect(await row(fileOf['doc-0001']!)).toEqual({ ...NOTHING_LEFT, reason: 'archived' })
    expect((await file(fileOf['doc-0001']!)).withdrawn).toBeNull()
    const [{ question }] = (await w.t.admin`select withdrawal_id as question from knowledge_sources where id = ${id}`) as [{ question: string }]
    expect((await w.call(P.admin, 'POST', orgPath(`/knowledge-sources/${id}/withdrawal`), { id: question, answer: 'withdraw' })).status).toBe(200)
    expect((await file(fileOf['doc-0001']!)).withdrawn).toMatchObject({ reason: 'archived' })
    expect((await file(fileOf['doc-0007']!)).withdrawn).toBeNull()
  })
})

describe('who is told', () => {
  test('a deleted original: its three requirements are listed with the question, for all who can read them; one notification for all files, and none twice', async () => {
    const { m, fileOf, again } = await library(12, () => 'deleted')
    const gone = [1, 2, 3].map((i) => fileOf[`doc-000${i}`]!)
    const { doc, sources } = await resting([...gone, fileOf['doc-0009']!], (i) => words([1, 2, 3, 9][i]!))
    const before = (await notices()).length
    m.remove('doc-0001', 'doc-0002', 'doc-0003')
    await again()
    // at once in the list; the job tells of it
    expect(await listed()).toEqual(['1.1', '1.2', '1.3'])
    expect(await tell()).toEqual({ withdrawn: 3, returned: 0 })
    const page = await toCheck(P.viewer)
    expect(page.counts).toEqual({ all: 3, approved: 0, hidden: 0 })
    const item = page.items.find((i) => i.source.id === sources[0])!
    expect(item.source).toMatchObject({ change: null, quote: words(1), withdrawn: { at: expect.any(String), reason: 'deleted', note: null, toCheck: true } })
    const told = (await notices()).slice(before)
    expect([...new Set(told.map((n) => n.userId))].sort()).toEqual([P.owner.userId, P.admin.userId, P.editor.userId].sort())
    for (const n of told) expect(n.payload).toEqual({ projectId: project, projectKey: 'SYN', count: 3, withdrawn: true })
    expect(told).toHaveLength(3)
    expect(await activity(doc)).toEqual(['withdrawn 3 system'])
    expect(await tell()).toEqual({ withdrawn: 0, returned: 0 })
    expect((await notices()).length).toBe(before + 3)
    // the sources tab of the document says the same
    const live = (await w.call(P.viewer, 'GET', orgPath(`/documents/${doc.id}/sources`))).body.items as RequirementSource[]
    expect(live.map((s) => s.withdrawn?.toCheck ?? null)).toEqual([true, true, true, null])
  })

  test('a lost right on a folder says so and asks nobody for 7 days; when it comes back before, nothing was ever asked', async () => {
    const { m, fileOf, again } = await library(6, () => 'no_access')
    const { doc } = await resting([fileOf['doc-0001']!, fileOf['doc-0002']!], (i) => words(i + 1))
    const before = (await notices()).length
    m.remove('doc-0001', 'doc-0002')
    await again()
    expect(await tell()).toEqual({ withdrawn: 0, returned: 0 })
    expect((await file(fileOf['doc-0001']!)).withdrawn).toMatchObject({ reason: 'no_access' })
    expect(await listed()).toEqual([])
    const shown = (await w.call(P.viewer, 'GET', orgPath(`/documents/${doc.id}/sources`))).body.items as RequirementSource[]
    expect(shown.map((s) => [s.withdrawn!.reason, s.withdrawn!.toCheck])).toEqual([['no_access', false], ['no_access', false]])

    m.put(originals(3)[1]!)
    await again()
    expect(await tell()).toEqual({ withdrawn: 0, returned: 0 })
    expect(await row(fileOf['doc-0001']!)).toEqual(NOTHING_LEFT)

    await daysPass(6.9)
    expect([await tell(), await listed()]).toEqual([{ withdrawn: 0, returned: 0 }, []])
    await daysPass(0.2)
    expect([await tell(), await listed()]).toEqual([{ withdrawn: 1, returned: 0 }, ['1.2']])
    expect([await activity(doc), (await notices()).length]).toEqual([['withdrawn 1 system'], before + 3])
  })

  test('an original that is back closes what was asked, without a notification; gone once more, it is asked again, also of who had answered', async () => {
    const { m, fileOf, again } = await library(6, () => 'archived')
    const { doc } = await resting([fileOf['doc-0001']!, fileOf['doc-0001']!, fileOf['doc-0002']!], (i) => words([1, 1, 2][i]!))
    m.remove('doc-0001', 'doc-0002')
    await again()
    await tell()
    expect(await listed()).toEqual(['1.1', '1.2', '1.3'])
    expect((await confirm(P.editor, (await toCheck()).items.find((i) => i.source.anchor === '1.1')!)).status).toBe(200)
    const before = (await notices()).length
    m.put(originals(2)[1]!)
    expect(await again()).toMatchObject({ withdrawn: 0 })
    // the entry is closed with the sync, before the job ran
    expect(await listed()).toEqual(['1.3'])
    expect((await file(fileOf['doc-0001']!)).withdrawn).toBeNull()
    expect(await tell()).toEqual({ withdrawn: 0, returned: 1 })
    expect([await activity(doc), (await notices()).length]).toEqual([['withdrawn 3 system', 'returned 1 system'], before])
    expect(await row(fileOf['doc-0001']!)).toEqual(NOTHING_LEFT)

    m.remove('doc-0001')
    await again()
    expect(await tell()).toEqual({ withdrawn: 1, returned: 0 })
    expect(await listed()).toEqual(['1.1', '1.2', '1.3'])
  })

  test('back and gone again between two runs of the job; and a file that was deleted here meanwhile: told once, or not at all', async () => {
    const { m, fileOf, again } = await library(6, () => 'deleted')
    const { doc } = await resting([fileOf['doc-0001']!, fileOf['doc-0002']!], (i) => words(i + 1))
    m.remove('doc-0001', 'doc-0002')
    await again()
    m.put(originals(2)[1]!)
    await again()
    m.remove('doc-0001')
    await again()
    expect((await w.call(P.owner, 'DELETE', orgPath(`/knowledge/${fileOf['doc-0002']!}`))).status).toBe(204)
    expect(await tell()).toEqual({ withdrawn: 1, returned: 0 })
    expect([await activity(doc), await listed()]).toEqual([['withdrawn 1 system'], ['1.1']])
  })

  test('a file another one counts instead of is not asked about; the approval counts what is asked, and the policy refuses it', async () => {
    const { m, fileOf, again } = await library(6, () => 'deleted')
    const { doc } = await resting([fileOf['doc-0001']!, fileOf['doc-0002']!], (i) => words(i + 1))
    m.remove('doc-0001', 'doc-0002')
    await again()
    await w.t.admin`update knowledge_files set superseded_by = ${fileOf['doc-0003']!} where id = ${fileOf['doc-0002']!}`
    await tell()
    expect(await listed()).toEqual(['1.1'])
    expect((await w.call(P.owner, 'PATCH', orgPath(`/specs/${doc.specId}/approval-policy`), { blockOnChangedSources: true })).status).toBe(200)
    const approve = async () => {
      const [d] = (await w.t.admin`select revision::int as n from spec_documents where id = ${doc.id}`) as [{ n: number }]
      return w.call(P.owner, 'POST', orgPath(`/specs/${doc.specId}/phases/requirements/approve`), { revision: d.n })
    }
    const refused = await approve()
    expect([refused.status, refused.body.error.details]).toEqual([409, { count: 1 }])
    expect((await confirm(P.editor, (await toCheck()).items[0]!)).status).toBe(200)
    expect((await approve()).status).toBe(200)
  })
})

describe('what a person answers', () => {
  async function gone() {
    const { m, id, fileOf, again } = await library(6, () => 'deleted')
    const { doc, sources } = await resting([fileOf['doc-0001']!], () => words(1))
    m.remove('doc-0001')
    await again()
    await tell()
    return { m, id, fileOf, again, doc, sources, item: (await toCheck()).items[0]! }
  }

  test('what each role may do; "still right" keeps the source, says who and why, and only once', async () => {
    const { sources, item } = await gone()
    expect([...item.allowed].sort()).toEqual(['confirm', 'remove', 'replace', 'suggest'])
    expect((await toCheck(P.viewer)).items[0]!.allowed).toEqual([])
    expect((await confirm(P.viewer, item)).status).toBe(403)
    const [one, two] = await Promise.all([confirm(P.editor, item, 'It is law.'), confirm(P.owner, item)])
    expect([one.status, two.status]).toEqual([200, 200])
    const source = RequirementSource.parse(one.body)
    expect(source).toMatchObject({ id: sources[0], quote: words(1), change: null, withdrawn: { reason: 'deleted', toCheck: false } })
    expect(RequirementSource.parse(two.body).confirmed).toMatchObject({ by: source.confirmed!.by, note: source.confirmed!.note })
    expect(await listed()).toEqual([])
    expect(await w.t.admin`select 1 from spec_activity where verb = 'specs.source.confirmed' and object_id = ${sources[0]!}`).toHaveLength(1)
  })

  test('said of a withdrawal that is over: a file that came back has nothing to answer; one that went again is asked once more', async () => {
    const { m, again, item } = await gone()
    m.put(originals(2)[1]!)
    await again()
    await tell()
    expect((await confirm(P.editor, item)).status).toBe(200)
    m.remove('doc-0001')
    await again()
    const late = await confirm(P.editor, item)
    expect([late.status, late.body.error.details.reason]).toEqual([409, 'changed_again'])
    expect(await listed()).toEqual(['1.1'])
  })

  test('another source instead: the old one goes with the same call, and only from the same place', async () => {
    const { doc, sources, fileOf } = await gone()
    const instead = (who: Person, body: Record<string, unknown> = {}) => w.call(who, 'POST', orgPath(`/documents/${doc.id}/sources`), { anchor: '1.1', target: { kind: 'knowledge', fileId: fileOf['doc-0003'], quote: words(3) }, replaces: sources[0], ...body })
    expect((await instead(P.viewer)).status).toBe(403)
    expect((await instead(P.editor, { replaces: Bun.randomUUIDv7() })).status).toBe(404)
    // the same words of the same file are there already
    expect((await instead(P.editor, { target: { kind: 'knowledge', fileId: fileOf['doc-0001'], quote: words(1) } })).status).toBe(422)
    expect(await listed()).toEqual(['1.1'])
    const res = await instead(P.editor)
    expect([res.status, res.body.error ?? null]).toEqual([201, null])
    const live = (await w.call(P.viewer, 'GET', orgPath(`/documents/${doc.id}/sources`))).body.items as RequirementSource[]
    expect(live.map((s) => [s.anchor, s.fileId, s.withdrawn])).toEqual([['1.1', fileOf['doc-0003'], null]])
    expect(await listed()).toEqual([])
    const second = await instead(P.editor, { target: { kind: 'knowledge', fileId: fileOf['doc-0004'], quote: words(4) } })
    expect([second.status, second.body.error.details.reason]).toEqual([409, 'removed'])
  })

  test('an agent reads that the place rests on a withdrawn file, and not that it is settled', async () => {
    const { doc, item } = await gone()
    const note = await inA((tx) => changedSourcesNote(tx, { userId: P.editor.userId }, { id: doc.id, projectId: project }))
    expect(note).toMatchObject({ total: 1, hidden: 0, sources: [{ place: '1.1', was: null, now: null, withdrawn: { reason: 'deleted' } }] })
    expect(changedSourcesText(note!)).toContain('Withdrawn on ')
    expect((await confirm(P.editor, item)).status).toBe(200)
    expect(await inA((tx) => changedSourcesNote(tx, { userId: P.editor.userId }, { id: doc.id, projectId: project }))).toBeNull()
  })
})

describe('by hand', () => {
  const uploaded = async (text = words(1), versions = 1) => {
    const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: project, name: `Uploaded ${++made}.md`, createdBy: P.editor.userId, chunks: [], versions: Array.from({ length: versions }, (_, i) => ({ version: i + 1, sha256: new Bun.CryptoHasher('sha256').update(`${made} ${i}`).digest('hex') })) })
    await inA((tx) => replaceChunks(tx, { fileId: id, version: versions, projectId: project, chunks: chunkMarkdown(`# Uploaded\n\n${text}`) }))
    return id
  }

  test('who may change files says that an uploaded one does not count any more, why, and what else; its requirements are listed; they take it back', async () => {
    const id = await uploaded()
    const { doc } = await resting([id], () => words(1))
    for (const [who, status] of [[P.viewer, 403], [P.outsider, 404]] as const) expect((await mark(who, id, { reason: 'archived' })).status).toBe(status)
    for (const bad of [{ reason: 'no_access' }, { reason: 'archived', note: 'x'.repeat(501) }, { reason: 'archived', note: '  ' }, {}]) expect((await mark(P.editor, id, bad)).status).toBe(400)
    const res = await mark(P.editor, id, { reason: 'no_longer_applies', note: ` ${NOTE} ` })
    const [me] = (await w.t.admin`select display_name as name from users where id = ${P.editor.userId}`) as [{ name: string }]
    expect([res.status, res.body.file.withdrawn]).toEqual([200, { at: expect.any(String), reason: 'no_longer_applies', note: NOTE, byName: me.name }])
    expect(await tell()).toEqual({ withdrawn: 1, returned: 0 })
    expect((await toCheck()).items.map((i) => i.source.withdrawn!.note)).toEqual([NOTE])
    // saying the same twice changes nothing, another reason does
    const at = res.body.file.withdrawn.at
    expect((await mark(P.owner, id, { reason: 'no_longer_applies', note: NOTE })).body.file.withdrawn.at).toBe(at)
    expect((await mark(P.owner, id, null)).body.file.withdrawn).toBeNull()
    expect(await tell()).toEqual({ withdrawn: 0, returned: 1 })
    expect((await mark(P.owner, id, null)).status).toBe(200)
    expect(await listed()).toEqual([])
    expect(await activity(doc)).toEqual(['withdrawn 1 system', 'returned 1 system'])
    expect(await row(id)).toEqual({ ...NOTHING_LEFT, state: null })
    const audit = (await w.t.admin`select details from audit_events where action = 'specs.knowledge.withdrawal_set' and target_id = ${id} order by id`) as Array<{ details: Record<string, unknown> }>
    expect(audit.map((a) => a.details)).toEqual([{ project_id: project, withdrawn: true, reason: 'no_longer_applies', version: 1 }, { project_id: project, withdrawn: false, reason: null, version: 1 }])
  })

  test('#2523: two people say at the same moment why it does not count: the second one is told, and the words of the first one stay', async () => {
    const id = await uploaded()
    const say = (who: Person, withdrawn: object | null, was: object | null) => w.call(who, 'PUT', orgPath(`/knowledge/${id}/withdrawal`), { withdrawn, was: { withdrawn: was } })
    expect((await say(P.editor, { reason: 'archived', note: NOTE }, null)).status).toBe(200)
    const theirs = { reason: 'archived', note: NOTE }
    const second = await say(P.owner, { reason: 'deleted' }, null)
    expect([second.status, second.body.error.code, second.body.error.details]).toEqual([409, 'conflict', { reason: 'changed_meanwhile', now: { withdrawn: theirs } }])
    expect(await row(id)).toMatchObject({ state: 'withdrawn', reason: 'archived' })
    // the same words again are no conflict, and who has read the others replaces them
    expect((await say(P.owner, theirs, null)).status).toBe(200)
    expect((await say(P.owner, { reason: 'deleted' }, theirs)).body.file.withdrawn).toMatchObject({ reason: 'deleted', note: null })
    // to take back what one has not read is refused too
    expect((await say(P.editor, null, theirs)).status).toBe(409)
    expect((await say(P.editor, null, { reason: 'deleted', note: null })).body.file.withdrawn).toBeNull()
  })

  test('not a file with a source: that says itself whether the original is there', async () => {
    const { fileOf } = await library(1)
    const res = await mark(P.owner, fileOf['doc-0000']!, { reason: 'archived' })
    expect([res.status, res.body.error.code, res.body.error.details.reason]).toEqual([409, 'conflict', 'file_has_source'])
  })

  test('with the kill switch off nobody marks a file, it is found and shown as before, and nobody is asked; on again, all is as it was', async () => {
    const id = await uploaded()
    await resting([id], () => words(1))
    expect((await mark(P.editor, id, { reason: 'archived' })).status).toBe(200)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_withdrawals', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const search = async () => KnowledgeSearchResult.parse((await w.call(P.viewer, 'GET', orgPath(`/spec-projects/${project}/knowledge/search?q=chapter%20says&limit=20`))).body).hits.find((h) => h.fileId === id)!
    expect((await search()).withdrawn).toMatchObject({ reason: 'archived' })
    try {
      const off = w.app({ deps: { flags } })
      const refused = await off.call(P.editor, 'PUT', orgPath(`/knowledge/${id}/withdrawal`), { withdrawn: null })
      expect([refused.status, refused.body.error.code]).toEqual([403, 'feature_disabled'])
      expect([(await file(id)).withdrawn, await listed(), await tell()]).toEqual([null, [], { withdrawn: 0, returned: 0 }])
      expect(await search()).not.toHaveProperty('withdrawn')
    } finally {
      flags.stop()
    }
    useWithdrawalsSwitch(() => true)
    expect([(await file(id)).withdrawn?.reason, await listed(), await tell()]).toEqual(['archived', ['1.1'], { withdrawn: 1, returned: 0 }])
  })
})

describe('files that not everyone may read (SRC-6)', () => {
  /** The Editor alone opens the files of the source there. */
  const editorAlone = (id: string, fileIds: string[]) =>
    inA(async (tx) => {
      const people = await storePrincipals(tx, id, [{ kind: 'person', externalId: 'e', address: P.editor.email, signIn: null }])
      await setFileAccess(tx, fileIds, await readerList(tx, id, [[...people.values()]]))
    })

  test('one that goes is told of to everybody as a place and a date; what it was, and why, to its readers', async () => {
    const { m, id, fileOf, again } = await library(2, () => 'deleted')
    const { doc, sources } = await resting([fileOf['doc-0001']!], () => words(1))
    await editorAlone(id, Object.values(fileOf))
    m.remove('doc-0001')
    // the source is asked why it is gone, although nobody who runs the sync may read the file
    expect(await again({ full: true })).toMatchObject({ state: 'done', withdrawn: 1 })
    expect(m.calls).toContain('why doc-0001')
    await w.t.admin`update knowledge_files set withdrawn_note = ${NOTE} where id = ${fileOf['doc-0001']!}`
    expect(await tell()).toEqual({ withdrawn: 1, returned: 0 })
    expect(await activity(doc)).toEqual(['withdrawn 1 system'])

    const page = await toCheck(P.owner)
    expect(page.counts).toEqual({ all: 1, approved: 0, hidden: 1 })
    expect((await confirm(P.owner, page.items[0]!)).status).toBe(403)
    expect(page.items[0]).toMatchObject({ allowed: [], openers: [], source: { id: sources[0], readable: false, anchor: '1.1', name: null, quote: null, fileId: null, withdrawn: { at: expect.any(String), reason: null, note: null, toCheck: true } } })
    const mine = (await toCheck(P.editor)).items[0]!
    expect(mine.source).toMatchObject({ readable: true, name: 'Chapter 1.md', withdrawn: { reason: 'deleted', note: NOTE, toCheck: true } })
    expect((await confirm(P.editor, mine)).status).toBe(200)
    expect([await listed(P.owner), await listed(P.editor)]).toEqual([[], []])
    // and nobody but a reader marks one, or learns that it is there
    expect((await mark(P.owner, fileOf['doc-0001']!, null)).status).toBe(404)

    m.put(...originals(2))
    await again({ full: true })
    expect(await tell()).toEqual({ withdrawn: 0, returned: 1 })
    expect((await file(fileOf['doc-0001']!)).withdrawn).toBeNull()
  })

  test('an agent is told how many withdrawn or older copies were left out, of those it may read alone', async () => {
    const { m, id, fileOf, again } = await library(4, () => 'archived')
    m.remove('doc-0001', 'doc-0002')
    await again()
    await w.t.admin`update knowledge_files set superseded_by = ${fileOf['doc-0000']!} where id = ${fileOf['doc-0003']!}`
    const ask = (who: Person, include: Partial<{ includeReplaced: boolean; includeWithdrawn: boolean }> = {}) =>
      inA((tx) => knowledgeRetrieverOf(w.deps, 'mcp').searchCounting(tx, { projectId: project, viewerId: who.userId, query: 'chapter says', limit: 20, ...include }), who)
    const names = (found: { hits: Array<{ name: string }> }) => found.hits.map((h) => h.name).sort()
    expect((await ask(P.owner)).leftOut).toEqual({ replaced: 1, withdrawn: 2 })
    // one of the withdrawn ones, and the one that counts instead of the older copy
    await editorAlone(id, [fileOf['doc-0001']!, fileOf['doc-0000']!])
    const [owner, editor] = [await ask(P.owner), await ask(P.editor)]
    expect([names(owner), owner.leftOut]).toEqual([['Chapter 3.md'], { replaced: 0, withdrawn: 1 }])
    expect([names(editor), editor.leftOut]).toEqual([['Chapter 0.md'], { replaced: 1, withdrawn: 2 }])
  })
})

test('the last run of a source says how many files it withdrew', async () => {
  const { m, id, again } = await library(6)
  m.remove('doc-0001')
  await again()
  expect(await lastRun(id)).toMatchObject({ withdrawn: 1 })
})
