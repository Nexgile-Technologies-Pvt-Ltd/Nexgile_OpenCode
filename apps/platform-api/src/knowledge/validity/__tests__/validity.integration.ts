/**
 * TRC-4 against PostgreSQL: from which and until which day a knowledge file and a quoted passage hold, with a clock of their
 * own (`today`), the job `knowledge.validity` and the routes.
 *
 * - **Said**: by a person, by the source, by neither; what the text names is shown and used nowhere until a person says it.
 * - **Which day it is**: the organisation's time zone, the last day, a leap day.
 * - **Found**: what holds today comes first, and the period is told with it.
 * - **Asked**: 30 days before the end, and on the day after it, each once; what a person answers; another end.
 * - **A passage's own days**, the kill switch, who may, and that no name or word is in a log line, an activity event or a notification.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { KnowledgeFileDetail, KnowledgeSearchResult, RequirementSource, SourcesToCheck, type KnowledgeFile, type SourceToCheck } from '@nexgile/platform-client'
import { addKnowledgeFile, readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { createSpecsNotifier } from '../../../notifications/producers.ts'
import { checkSourceTarget, insertSources } from '../../../specs/requirement-sources.ts'
import { runEnding } from '../../../specs/source-changes/ending.ts'
import { changedSourcesNote, changedSourcesText } from '../../../specs/source-changes/note.ts'
import { createSpec, DEFAULT_SPECS_LIMITS } from '../../../specs/store.ts'
import { A, B, log, openSyncWorld, P, project, w } from '../../__tests__/sync-world.ts'
import { chunkMarkdown } from '../../chunker.ts'
import { storeValidityColumns } from '../../connections/store.ts'
import { replaceChunks } from '../../ingest.ts'
import { forgetOwnWords, readOwnWords } from '../../own-words.ts'
import { readDays, runReadDays } from '../read.ts'
import { storeSourceDays, todayOf } from '../store.ts'
import { useValiditySwitch } from '../switch.ts'

setDefaultTimeout(60_000)

const RULE = 'The deadline for an objection is five days.'
let today = new Date('2027-03-01T12:00:00Z')
let isOn = true

beforeAll(() => openSyncWorld('kdays'), 120_000)
afterAll(async () => {
  const logs = [...log.lines, ...(w?.lines ?? [])].join('\n')
  const activity = JSON.stringify(await w.t.admin`select data from spec_activity where org_id = ${A} and verb like 'specs.source.%'`)
  const notices = JSON.stringify(await w.t.admin`select payload from notifications where type = 'specs.source.changed'`)
  for (const text of ['Deadline', RULE, 'valid until']) for (const place of [logs, activity, notices]) expect(place.includes(text)).toBe(false)
  await w?.close()
}, 60_000)
beforeEach(async () => {
  isOn = true
  today = new Date('2027-03-01T12:00:00Z')
  useValiditySwitch(() => isOn, () => today.getTime())
  await w.t.admin`update requirement_sources set removed_at = now() where org_id = ${A} and removed_at is null`
  await w.t.admin`update knowledge_files set status = 'deleted' where org_id = ${A}`
  await w.t.admin`update organizations set settings = settings - 'timeZone' where id = ${A}`
  await w.t.admin`delete from notifications where type = 'specs.source.changed'`
})

const inA = <T>(work: Parameters<typeof w.t.db.withOrg<T>>[1], who: Person = P.owner) => w.t.db.withOrg(A, work, { userId: who.userId })
const orgPath = (rest: string) => `/api/v1/orgs/${A}${rest}`
const at = (moment: string) => (today = new Date(moment.length === 10 ? `${moment}T12:00:00Z` : moment))

let made = 0
/** A file that is read, with this text. */
async function uploaded(text = RULE, name = `Deadline ${++made}.md`): Promise<string> {
  const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: project, name, createdBy: P.editor.userId, chunks: [] })
  await inA(async (tx) => {
    await replaceChunks(tx, { fileId: id, version: 1, projectId: project, chunks: chunkMarkdown(`# Deadlines\n\n${text}`) })
    await tx.named('test.ready')`update knowledge_files set status = 'ready' where id = ${id} and org_id = ${tx.orgId}`
    await readOwnWords(tx, id)
  })
  return id
}
const say = (who: Person, fileId: string, validity: object | null) => w.call(who, 'PUT', orgPath(`/knowledge/${fileId}/validity`), { validity })
const file = async (fileId: string, who: Person = P.editor): Promise<KnowledgeFile> => KnowledgeFileDetail.parse((await w.call(who, 'GET', orgPath(`/knowledge/${fileId}`))).body).file
const period = async (fileId: string) => {
  const { validity } = await file(fileId)
  return validity ? [validity.from, validity.to, validity.holds, validity.by] : null
}
const zone = (timeZone: string | null) => w.call(P.owner, 'PUT', orgPath('/settings/time-zone'), { timeZone })

interface Doc {
  id: string
  specId: string
}
/** Requirements whose criteria 1.1, 1.2, … each rest on the words of one file. */
async function resting(fileIds: readonly string[], quote: string = RULE): Promise<{ doc: Doc; sources: string[] }> {
  const criterion = (i: number) => `WHEN case ${i + 1} is open THE SYSTEM SHALL close it.`
  const lines = fileIds.map((_, i) => `${i + 1}. ${criterion(i)}`).join('\n')
  return inA(async (tx) => {
    const spec = await createSpec(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId: P.editor.userId, source: 'person' }, project, {
      name: `Dated ${++made}`, type: 'feature', description: '', markdown: { requirements: `# Requirements: Dated\n\n## Requirements\n\n### Requirement 1: Close\n\n**User Story:** As a buyer, I want it closed.\n\n#### Acceptance Criteria\n\n${lines}\n` },
    })
    const doc = { id: spec.documents.find((d) => d.kind === 'requirements')!.id, specId: spec.spec.id }
    const named = []
    for (const [i, fileId] of fileIds.entries()) named.push({ anchor: { kind: 'criterion' as const, id: `1.${i + 1}`, text: criterion(i), line: i, endLine: i }, checked: await checkSourceTarget(tx, { userId: P.owner.userId }, project, { kind: 'knowledge', fileId, quote }), suggestionId: null })
    const sources = (await insertSources(tx, { userId: P.owner.userId, source: 'person' }, { id: doc.id, projectId: project }, named, new Date())).map((s) => ('id' in s ? s.id : ''))
    return { doc, sources }
  })
}

const tell = () => runEnding({ db: w.t.db, signal: new AbortController().signal, log: log.logger }, 30_000, { events: { audit: w.deps.auditSink }, notifier: createSpecsNotifier(w.deps.notifier), now: () => today.getTime() })
async function toCheck(who: Person = P.editor): Promise<SourcesToCheck> {
  const res = await w.call(who, 'GET', orgPath(`/spec-projects/${project}/sources-to-check`))
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return SourcesToCheck.parse(res.body)
}
/** What is asked now: the place, why, and since when. */
const asked = async (who: Person = P.editor) => (await toCheck(who)).items.map((i) => `${i.source.anchor} ${i.source.validity?.asks?.step} ${i.source.validity?.asks?.since.slice(0, 10)}`).sort()
const confirm = (who: Person, item: SourceToCheck, changedAt = item.source.validity!.asks!.since) => w.call(who, 'POST', orgPath(`/documents/${item.document.id}/sources/${item.source.id}/confirm`), { changedAt })
const notices = async () => ((await w.t.admin`select user_id::text as "userId", payload from notifications where type = 'specs.source.changed' order by created_at, id`) as Array<{ userId: string; payload: Record<string, unknown> }>)
const activity = async (doc: Doc) => ((await w.t.admin`select verb, data, source from spec_activity where document_id = ${doc.id} and verb in ('specs.source.ending', 'specs.source.ended') order by id`) as Array<{ verb: string; data: { count: number }; source: string }>).map((e) => `${e.verb.slice(13)} ${e.data.count} ${e.source}`)

describe('who says the days of a file', () => {
  test('a person who may change files; an end before the start and a day that is none are refused; a file without days is as it was', async () => {
    const id = await uploaded()
    expect((await file(id)).validity).toBeUndefined()
    for (const [who, status] of [[P.viewer, 403], [P.outsider, 404]] as const) expect((await say(who, id, { from: null, to: '2027-06-30' })).status).toBe(status)
    const backwards = await say(P.editor, id, { from: '2027-07-01', to: '2027-06-30' })
    expect([backwards.status, backwards.body.error.details]).toEqual([400, [{ path: 'body.validity.to', message: 'is before the first day' }]])
    for (const bad of [{ from: '2027-02-29', to: null }, { from: '30.06.2027', to: null }, { from: null, to: '0001-01-01' }, { to: '2027-06-30' }, 'yes']) expect((await say(P.editor, id, bad as object)).status).toBe(400)
    expect(await period(id)).toBeNull()

    const res = await say(P.editor, id, { from: '2027-01-01', to: '2027-06-30' })
    const [me] = (await w.t.admin`select display_name as name from users where id = ${P.editor.userId}`) as [{ name: string }]
    expect([res.status, res.body.file.validity]).toEqual([200, { from: '2027-01-01', to: '2027-06-30', holds: 'now', by: 'person', personName: me.name, at: expect.any(String), found: null }])
    // one day alone holds too, and the same said twice is written once
    const audits = async () => (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.knowledge.validity_set' and target_id = ${id} order by occurred_at, id`).map((a: { details: Record<string, unknown> }) => [a.details.valid_from, a.details.valid_to, a.details.by_person])
    expect((await say(P.editor, id, { from: '2027-03-01', to: '2027-03-01' })).status).toBe(200)
    expect((await say(P.owner, id, { from: '2027-03-01', to: '2027-03-01' })).status).toBe(200)
    expect(await audits()).toEqual([['2027-01-01', '2027-06-30', true], ['2027-03-01', '2027-03-01', true]])
    expect((await say(P.editor, id, null)).body.file.validity).toBeUndefined()
    expect((await audits()).at(-1)).toEqual([null, null, false])
  })

  test("a person's word counts before the source's, also that there are no such days; a new version changes neither", async () => {
    const id = await uploaded()
    await inA((tx) => storeSourceDays(tx, id, { from: '2027-07-01', to: null }))
    expect(await period(id)).toEqual(['2027-07-01', null, 'not_yet', 'source'])
    await say(P.editor, id, { from: null, to: null })
    expect(await period(id)).toEqual([null, null, 'now', 'person'])
    await inA((tx) => storeSourceDays(tx, id, { from: '2026-01-01', to: '2026-12-31' }))
    await inA((tx) => tx.named('test.version')`update knowledge_files set current_version = 1, updated_at = now() where id = ${id} and org_id = ${tx.orgId}`)
    expect(await period(id)).toEqual([null, null, 'now', 'person'])
    await say(P.editor, id, null)
    expect(await period(id)).toEqual(['2026-01-01', '2026-12-31', 'ended', 'source'])
    // the source says nothing any more; a source that never says days changes nothing
    await inA((tx) => storeSourceDays(tx, id, undefined))
    expect((await period(id))?.[3]).toBe('source')
    await inA((tx) => storeSourceDays(tx, id, { from: null, to: null }))
    expect(await period(id)).toBeNull()
  })

  test('what the text names is a proposal: used nowhere until a person says it, gone when they answer, and read again with other words', async () => {
    const id = await uploaded('This policy is valid until 30 June 2026. The deadline is five days.')
    const { doc } = await resting([id], 'The deadline is five days.')
    const { validity } = await file(id)
    expect(validity).toMatchObject({ from: null, to: null, holds: 'now', by: null, found: { from: null, to: '2026-06-30', words: expect.stringContaining('valid until 30 June 2026') } })
    // it would be over by now: nobody is asked, the agent is told nothing, and the search says nothing
    expect([await asked(), await tell()]).toEqual([[], { ending: 0, ended: 0 }])
    expect(await inA((tx) => changedSourcesNote(tx, { userId: P.editor.userId }, { id: doc.id, projectId: project }))).toBeNull()
    const hits = KnowledgeSearchResult.parse((await w.call(P.viewer, 'GET', orgPath(`/spec-projects/${project}/knowledge/search?q=deadline&limit=5`))).body).hits
    expect(hits.map((h) => h.validity ?? null)).toEqual([null])

    // "not its days": the same words are not proposed again, a new text's are
    const found = async () => (await file(id)).validity?.found ?? null
    await say(P.editor, id, { from: null, to: null })
    expect((await file(id)).validity).toMatchObject({ by: 'person', found: null })
    await inA((tx) => readDays(tx, id))
    expect(await found()).toBeNull()
    // whoever takes the answer back is asked once more
    await say(P.editor, id, null)
    expect(await found()).toMatchObject({ to: '2026-06-30' })
    await inA(async (tx) => {
      await replaceChunks(tx, { fileId: id, version: 1, projectId: project, chunks: chunkMarkdown('# Deadlines\n\nValid from 1 July 2027. The deadline is two days.') })
      await readOwnWords(tx, id)
    })
    expect(await found()).toMatchObject({ from: '2027-07-01', to: null })
    await say(P.editor, id, { from: '2027-07-01', to: null })
    expect(await period(id)).toEqual(['2027-07-01', null, 'not_yet', 'person'])
    await inA((tx) => forgetOwnWords(tx, id))
    expect(await period(id)).toEqual(['2027-07-01', null, 'not_yet', 'person'])
  })

  test('files from before are read by the job, once', async () => {
    const id = await uploaded('Valid until 31 December 2027.')
    await w.t.admin`update knowledge_files set valid_read = 0, valid_found_from = null, valid_found_to = null, valid_found_words = null where id = ${id}`
    const run = () => runReadDays({ db: w.t.db, signal: new AbortController().signal, log: log.logger })
    await run()
    expect((await file(id)).validity!.found).toMatchObject({ to: '2027-12-31' })
    const [before] = await w.t.admin`select xmin::text as x from knowledge_files where id = ${id}`
    await run()
    const [after] = await w.t.admin`select xmin::text as x from knowledge_files where id = ${id}`
    expect(after).toEqual(before)
  })
})

describe('which day it is', () => {
  test("in the organisation's time zone, else in UTC; both days belong to the period; a leap day", async () => {
    const id = await uploaded()
    await say(P.editor, id, { from: '2027-06-01', to: '2027-06-30' })
    const holds = async (moment: string) => (at(moment), (await period(id))![2])
    // UTC: the last day has all its hours, and the first one
    expect([await holds('2027-05-31T23:59:59Z'), await holds('2027-06-01T00:00:00Z'), await holds('2027-06-30T23:59:59Z'), await holds('2027-07-01T00:00:00Z')]).toEqual(['not_yet', 'now', 'now', 'ended'])
    // Auckland is 12 hours ahead, Los Angeles 7 behind
    expect((await zone('Pacific/Auckland')).status).toBe(200)
    expect([await holds('2027-05-31T12:00:00Z'), await holds('2027-06-30T11:59:59Z'), await holds('2027-06-30T12:00:00Z')]).toEqual(['now', 'now', 'ended'])
    expect((await zone('America/Los_Angeles')).status).toBe(200)
    expect([await holds('2027-06-01T06:59:59Z'), await holds('2027-06-01T07:00:00Z'), await holds('2027-07-01T06:59:59Z'), await holds('2027-07-01T07:00:00Z')]).toEqual(['not_yet', 'now', 'now', 'ended'])
    expect(await inA((tx) => todayOf(tx))).toEqual({ day: '2027-07-01', timeZone: 'America/Los_Angeles' })
    expect((await zone(null)).status).toBe(200)
    // 29 February is a day of 2028 only
    await say(P.editor, id, { from: null, to: '2028-02-29' })
    expect([await holds('2028-02-29T23:59:00Z'), await holds('2028-03-01T00:00:00Z')]).toEqual(['now', 'ended'])
    expect((await say(P.editor, id, { from: null, to: '2029-02-29' })).status).toBe(400)
  })
})

describe('the search', () => {
  test('of two files that say the same, the one that holds today comes first, on the day before and on the day of the change', async () => {
    const [old, next, always] = [await uploaded('Objection deadline: five days after the letter.'), await uploaded('Objection deadline: two days after the letter.'), await uploaded('Objection deadline: letters are kept.')]
    await say(P.editor, old, { from: null, to: '2027-06-30' })
    await say(P.editor, next, { from: '2027-07-01', to: null })
    const search = async () => KnowledgeSearchResult.parse((await w.call(P.viewer, 'GET', orgPath(`/spec-projects/${project}/knowledge/search?q=objection%20deadline%20letter&limit=20`))).body).hits.map((h) => [h.fileId, h.validity?.holds ?? null])
    at('2027-06-30T12:00:00Z')
    const before = await search()
    expect(before.at(-1)).toEqual([next, 'not_yet'])
    expect(before.slice(0, 2).toSorted()).toEqual([[old, 'now'], [always, null]].toSorted())
    at('2027-07-01T12:00:00Z')
    const after = await search()
    expect(after.at(-1)).toEqual([old, 'ended'])
    expect(after.slice(0, 2).toSorted()).toEqual([[next, 'now'], [always, null]].toSorted())
    // off: nothing is said, and nothing is moved
    isOn = false
    expect((await search()).map(([, holds]) => holds)).toEqual([null, null, null])
  })
})

describe('who is asked', () => {
  test('30 days before the end, once, and on the day after it, once more; never in between, nor before', async () => {
    const [ends, stays] = [await uploaded(), await uploaded()]
    const { doc, sources } = await resting([ends, ends, stays])
    await say(P.editor, ends, { from: null, to: '2027-06-30' })
    const run = async (day: string) => (at(day), [await asked(), await tell()])
    const NOBODY = { ending: 0, ended: 0 }
    expect(await run('2027-05-30')).toEqual([[], NOBODY])
    expect(await run('2027-05-31')).toEqual([['1.1 ending 2027-05-31', '1.2 ending 2027-05-31'], { ending: 2, ended: 0 }])
    const told = await notices()
    expect([...new Set(told.map((n) => n.userId))].sort()).toEqual([P.owner.userId, P.admin.userId, P.editor.userId].sort())
    for (const n of told) expect(n.payload).toEqual({ projectId: project, projectKey: 'SYN', count: 2, period: 'ending' })
    expect(await activity(doc)).toEqual(['ending 2 system'])
    // the job runs every hour: nobody hears of it twice
    expect(await run('2027-05-31T18:00:00Z')).toEqual([['1.1 ending 2027-05-31', '1.2 ending 2027-05-31'], NOBODY])
    expect(await run('2027-06-30')).toEqual([['1.1 ending 2027-05-31', '1.2 ending 2027-05-31'], NOBODY])

    // "it holds until then" closes the one place
    const item = (await toCheck()).items.find((i) => i.source.id === sources[0])!
    expect([...item.allowed].sort()).toEqual(['confirm', 'remove', 'replace', 'suggest'])
    expect((await toCheck(P.viewer)).items[0]!.allowed).toEqual([])
    expect((await confirm(P.viewer, item)).status).toBe(403)
    const [one, two] = await Promise.all([confirm(P.editor, item), confirm(P.owner, item)])
    expect([one.status, two.status]).toEqual([200, 200])
    expect(RequirementSource.parse(one.body).validity).toMatchObject({ to: '2027-06-30', holds: 'now', asks: null })
    expect(await asked()).toEqual(['1.2 ending 2027-05-31'])

    // the day after: both are asked again, also the one that was answered
    expect(await run('2027-07-01')).toEqual([['1.1 ended 2027-07-01', '1.2 ended 2027-07-01'], { ending: 0, ended: 2 }])
    expect(await run('2027-07-02')).toEqual([['1.1 ended 2027-07-01', '1.2 ended 2027-07-01'], NOBODY])
    expect((await notices()).filter((n) => n.payload.period === 'ended')).toHaveLength(3)
    expect(await activity(doc)).toEqual(['ending 2 system', 'ended 2 system'])
    // what the page showed before the end does not answer for the time after it
    const late = await confirm(P.editor, item)
    expect([late.status, late.body.error.details.reason]).toEqual([409, 'changed_again'])
    expect((await confirm(P.editor, (await toCheck()).items.find((i) => i.source.id === sources[0])!)).status).toBe(200)
    expect(await run('2028-01-01')).toEqual([['1.2 ended 2027-07-01'], NOBODY])
    // of an end that was put off, everything begins again; without one, nothing is asked
    await say(P.editor, ends, { from: null, to: '2028-01-15' })
    expect(await run('2028-01-02')).toEqual([['1.1 ending 2027-12-16', '1.2 ending 2027-12-16'], { ending: 2, ended: 0 }])
    await say(P.editor, ends, { from: null, to: null })
    expect(await run('2028-01-20')).toEqual([[], NOBODY])
  })

  test('a day begins with the organisation, not with UTC', async () => {
    const id = await uploaded()
    await resting([id])
    await say(P.editor, id, { from: null, to: '2027-06-30' })
    await zone('Asia/Tokyo')
    at('2027-06-30T14:59:00Z')
    expect(await tell()).toEqual({ ending: 1, ended: 0 })
    at('2027-06-30T15:00:00Z')
    expect(await tell()).toEqual({ ending: 0, ended: 1 })
  })

  test('a file that was over when its days were said is asked about at once, and not as "ending" before; one another file counts instead of is not', async () => {
    const [over, replaced, by] = [await uploaded(), await uploaded(), await uploaded()]
    await resting([over, replaced])
    await say(P.editor, over, { from: null, to: '2026-12-31' })
    await say(P.editor, replaced, { from: null, to: '2026-12-31' })
    await w.t.admin`update knowledge_files set superseded_by = ${by} where id = ${replaced}`
    expect([await asked(), await tell()]).toEqual([['1.1 ended 2027-01-01'], { ending: 0, ended: 1 }])
  })

  test('the agent reads the period with the place; the policy that wants its sources looked at refuses the approval until then', async () => {
    const id = await uploaded()
    const { doc } = await resting([id])
    await say(P.editor, id, { from: null, to: '2027-02-28' })
    const note = await inA((tx) => changedSourcesNote(tx, { userId: P.editor.userId }, { id: doc.id, projectId: project }))
    expect(note).toMatchObject({ total: 1, hidden: 0, sources: [{ place: '1.1', was: null, now: null, validity: { from: null, to: '2027-02-28', holds: 'ended' } }] })
    expect(changedSourcesText(note!)).toContain('Valid until 2027-02-28: that is over')
    expect(changedSourcesText(note!)).not.toContain('no longer in the file')
    expect((await w.call(P.owner, 'PATCH', orgPath(`/specs/${doc.specId}/approval-policy`), { blockOnChangedSources: true })).status).toBe(200)
    const approve = async () => {
      const [d] = (await w.t.admin`select revision::int as n from spec_documents where id = ${doc.id}`) as [{ n: number }]
      return w.call(P.owner, 'POST', orgPath(`/specs/${doc.specId}/phases/requirements/approve`), { revision: d.n })
    }
    expect((await approve()).status).toBe(409)
    expect((await confirm(P.editor, (await toCheck()).items[0]!)).status).toBe(200)
    expect(await inA((tx) => changedSourcesNote(tx, { userId: P.editor.userId }, { id: doc.id, projectId: project }))).toBeNull()
    expect((await approve()).status).toBe(200)
  })

  test('off, nobody is asked or told, and nothing can be said; on again, what ended meanwhile is told once', async () => {
    const id = await uploaded()
    const { doc } = await resting([id])
    await say(P.editor, id, { from: null, to: '2027-06-30' })
    isOn = false
    at('2027-07-05')
    expect([await asked(), await tell(), (await file(id)).validity]).toEqual([[], { ending: 0, ended: 0 }, undefined])
    const live = (await w.call(P.viewer, 'GET', orgPath(`/documents/${doc.id}/sources`))).body.items as RequirementSource[]
    expect(live.map((s) => s.validity ?? null)).toEqual([null])
    isOn = true
    expect([await asked(), await tell(), await tell()]).toEqual([['1.1 ended 2027-07-01'], { ending: 0, ended: 1 }, { ending: 0, ended: 0 }])
  })
})

describe("a passage's own days", () => {
  const own = (who: Person, doc: Doc, sourceId: string, validity: object | null) => w.call(who, 'PUT', orgPath(`/documents/${doc.id}/sources/${sourceId}/validity`), { validity })

  test('count instead of its file\'s, for the one place only; null gives the file\'s back', async () => {
    const id = await uploaded()
    const { doc, sources } = await resting([id, id])
    await say(P.editor, id, { from: null, to: '2027-06-30' })
    for (const [who, status] of [[P.viewer, 403], [P.outsider, 404]] as const) expect((await own(who, doc, sources[0]!, { from: null, to: '2027-03-10' })).status).toBe(status)
    expect((await own(P.editor, doc, sources[0]!, { from: '2027-03-10', to: '2027-03-09' })).status).toBe(400)
    const res = await own(P.editor, doc, sources[0]!, { from: '2027-01-01', to: '2027-03-10' })
    expect([res.status, RequirementSource.parse(res.body).validity]).toEqual([200, { from: '2027-01-01', to: '2027-03-10', holds: 'now', own: true, asks: { step: 'ending', since: '2027-02-08T00:00:00.000Z' }, found: null }])
    expect(await asked()).toEqual(['1.1 ending 2027-02-08'])
    expect(await period(id)).toEqual([null, '2027-06-30', 'now', 'person'])
    // the same again is no second entry
    await own(P.editor, doc, sources[0]!, { from: '2027-01-01', to: '2027-03-10' })
    expect(await w.t.admin`select 1 from spec_activity where verb = 'specs.source.dated' and object_id = ${sources[0]!}`).toHaveLength(1)
    // a passage that holds without an end, in a file that has one
    await own(P.editor, doc, sources[0]!, { from: null, to: null })
    at('2027-07-01')
    expect(await asked()).toEqual(['1.2 ended 2027-07-01'])
    expect(RequirementSource.parse((await own(P.editor, doc, sources[0]!, null)).body).validity).toMatchObject({ to: '2027-06-30', own: false, holds: 'ended' })
    expect(await asked()).toEqual(['1.1 ended 2027-07-01', '1.2 ended 2027-07-01'])
  })

  test("what the quoted words name is proposed there; a rule that is to come says from when; another document's source is not found", async () => {
    const text = 'From 1 July 2027 the deadline is two days.'
    const { doc, sources } = await resting([await uploaded(text)], text)
    const other = await resting([await uploaded()])
    const [source] = (await w.call(P.viewer, 'GET', orgPath(`/documents/${doc.id}/sources`))).body.items as RequirementSource[]
    expect(source!.validity).toMatchObject({ from: null, to: null, own: false, asks: null, found: { from: '2027-07-01', to: null } })
    expect((await own(P.editor, other.doc, sources[0]!, null)).status).toBe(404)
    expect(RequirementSource.parse((await own(P.editor, doc, sources[0]!, { from: '2027-07-01', to: null })).body).validity).toMatchObject({ from: '2027-07-01', holds: 'not_yet', own: true, found: null })
    isOn = false
    expect((await w.call(P.viewer, 'GET', orgPath(`/documents/${doc.id}/sources`))).body.items[0].validity).toBeUndefined()
  })
})

describe('a file that not everyone may read', () => {
  test('is read for its days by the job; who may not open it hears that a place is asked about, and no day', async () => {
    const id = await uploaded('Valid until 31 December 2027.')
    const { doc } = await resting([id], 'Valid until 31 December 2027.')
    await readByOnly(w.t.admin, { orgId: A, projectId: project, fileId: id, people: [P.editor.userId] })
    await w.t.admin`update knowledge_files set valid_read = 0, valid_found_from = null, valid_found_to = null, valid_found_words = null where id = ${id}`
    await runReadDays({ db: w.t.db, signal: new AbortController().signal, log: log.logger })
    expect((await file(id)).validity!.found).toMatchObject({ to: '2027-12-31' })

    expect((await say(P.owner, id, { from: null, to: '2027-06-30' })).status).toBe(404)
    expect((await say(P.editor, id, { from: null, to: '2027-06-30' })).status).toBe(200)
    at('2027-07-01')
    expect(await tell()).toEqual({ ending: 0, ended: 1 })
    expect(await activity(doc)).toEqual(['ended 1 system'])
    const [mine, theirs] = [(await toCheck()).items, (await toCheck(P.owner)).items]
    expect(mine.map((i) => [i.source.readable, i.source.validity])).toEqual([[true, expect.objectContaining({ to: '2027-06-30', holds: 'ended', asks: { step: 'ended', since: '2027-07-01T00:00:00.000Z' } })]])
    expect(theirs.map((i) => [i.source.readable, i.source.validity])).toEqual([[false, { from: null, to: null, holds: 'now', own: false, asks: { step: 'ended', since: '2027-07-01T00:00:00.000Z' }, found: null }]])
    expect(JSON.stringify(theirs)).not.toContain('2027-06-30')
    // and only who may open it answers, or gives the passage days of its own
    const dated = (who: Person) => w.call(who, 'PUT', orgPath(`/documents/${doc.id}/sources/${mine[0]!.source.id}/validity`), { validity: { from: null, to: '2028-12-31' } })
    expect([(await confirm(P.owner, mine[0]!)).status, (await dated(P.owner)).status]).toEqual([403, 403])
    expect((await dated(P.editor)).status).toBe(200)
    expect([await asked(), await asked(P.owner)]).toEqual([[], []])
  })

  test('forgets the days its source gave when the columns with them are no longer read, whoever says so', async () => {
    const id = await uploaded()
    await readByOnly(w.t.admin, { orgId: A, projectId: project, fileId: id, people: [P.editor.userId] })
    const connectionId = crypto.randomUUID()
    await w.t.admin`insert into knowledge_connections (id, org_id, kind, name, config, credential_encrypted, valid_to_column) values (${connectionId}, ${A}, 'sharepoint', 'Closed library', '{}', ''::bytea, 'ValidTo')`
    await w.t.admin`update knowledge_sources set connection_id = ${connectionId} where id = (select source_id from knowledge_files where id = ${id})`
    await w.t.db.withOrg(A, (tx) => storeSourceDays(tx, id, { from: null, to: '2027-06-30' }), { files: 'platform' })
    expect(await period(id)).toEqual([null, '2027-06-30', 'now', 'source'])
    expect(await inA((tx) => storeValidityColumns(tx, connectionId, null, new Date()), P.owner)).toBe(true)
    expect(await period(id)).toBeNull()
  })
})

test("another organisation's day is its own", async () => {
  await zone('Pacific/Auckland')
  at('2027-06-30T12:00:00Z')
  expect(await w.t.db.withOrg(B, (tx) => todayOf(tx))).toEqual({ day: '2027-06-30', timeZone: 'UTC' })
  expect(await inA((tx) => todayOf(tx))).toEqual({ day: '2027-07-01', timeZone: 'Pacific/Auckland' })
})
