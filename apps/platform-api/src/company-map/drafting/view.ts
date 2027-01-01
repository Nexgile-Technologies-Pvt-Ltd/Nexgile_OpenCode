/**
 * DRF-1 (#2446): a draft of the company map as a person sees it, and what they do with it: start one, stop it, answer what it asks (docs/cloud/company-map-drafts.md). Each function runs in the
 * transaction of who calls it.
 *
 * The texts of a run name the tables of each of its sources. So it is there only for people who may write or approve in the map and may ask all of them: for everybody else it is a run that is not
 * there, in the list, by its number, and in the count of a source that is in use.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { Source } from '@nexgile/agent-spec/schema'
import {
  type CompanyMapDraftEntry, type CompanyMapDraftGroup, type CompanyMapDraftNumber, type CompanyMapDraftPaper, type CompanyMapDraftPaperChoice, type CompanyMapDraftPaperPick, type CompanyMapDraftRun, type CompanyMapDraftRuns, type CompanyMapDraftRunSummary, type CompanyMapKind, type DataRowRules, MAP_DRAFT_LIMITS as L, MAP_DRAFT_UNKNOWN,
} from '@nexgile/platform-client'
import type { AuditEventInput } from '../../audit/sink.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import { seesWhole } from '../../data-connections/rows-of-person.ts'
import { connectionFor } from '../../data-connections/store.ts'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { originsOf } from '../../knowledge/origins.ts'
import { passageKey, passagesSaying } from '../../knowledge/passages/store.ts'
import { passagesOn } from '../../knowledge/passages/switch.ts'
import { chatConnection, modelsOffered } from '../../modules/ai-settings/cowork.ts'
import { askerOf, DATABASE, isVisible, mayWrite, type OpenSources, openSources, seesDrafts, type Viewer } from '../access.ts'
import { responsible } from '../drafts.ts'
import { mayChoose, originName, paperChoices, papersOf } from '../papers/choose.ts'
import { facesOfKeys, pageOfSources } from '../sources/store.ts'
import { waysFor, waysTo } from '../sources/ways.ts'
import { areasOf, readEntries, titleOf } from '../store.ts'
import { type DraftEnv, enqueueDraft } from './env.ts'
import { openAnswers } from './numbers/places.ts'
import * as store from './store.ts'

export interface DraftOrder { id: string; sources: readonly string[]; papers: readonly CompanyMapDraftPaperPick[]; areas: readonly string[]; model: string | null; mostUsd: number; language: string; owner?: string; valid?: { from: string; until: string | null }; timeZone?: string }
type Audit = Pick<AuditEventInput<'company_map.draft_started'>, 'ip' | 'userAgent' | 'requestId'>
type Person = Viewer & { userId: string }

const conflict = (reason: string, message: string, more: object = {}): ApiError => new ApiError('conflict', message, { details: { reason, ...more } })
const invalid = (path: string, message: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message }] })
const iso = (at: Date | null): string | null => at?.toISOString() ?? null
const personOf = ({ id, name }: { id: string | null; name: string | null }) => (id === null ? null : { id, name })
const isActive = ({ state }: Pick<store.DraftRun, 'state'>): boolean => state === 'waiting' || state === 'asking'
/** Sources in the choice of a new run. */
const MOST_SOURCES = 200

/** The sources of these runs that this person may ask, by every key that leads to one. */
async function facesFor(tx: OrgTx, viewer: Viewer, runs: readonly store.DraftRun[]): Promise<Map<string, { key: string; name: string }>> {
  const keys = [...new Set(runs.flatMap(({ about }) => about.sources))]
  const asker = askerOf(viewer)
  const faces = asker.manages || memberAllows(viewer.standing, 'data.ask') ? await facesOfKeys(tx, asker, keys) : []
  return new Map(faces.map(({ key, name }) => [key, { key, name }]))
}
const isFor = (viewer: Viewer, run: store.DraftRun, faces: ReadonlyMap<string, unknown>): boolean => seesDrafts(viewer) && run.sources.length === run.about.sources.length && run.about.sources.every((key) => faces.has(key))

/**
 * The entries that these runs wrote and this person sees, as they stand in the map now: `e`. `is true`: what the runs wrote is put together once, and each entry is looked up in it. Joined with it,
 * PostgreSQL goes through the whole map for each entry of a run when it knows little of an organisation that is new: half a second for 1,000.
 */
const writtenBy = (tx: OrgTx, open: OpenSources, runIds: readonly string[]): SqlFragment => tx.fragment`
  company_map_entries e where e.org_id = ${tx.orgId} and e.state <> 'removed' and ${isVisible(tx, open, 'entries', tx.fragment`e.needs`)}
    and ((e.kind, e.entry_id) in (select kind, entry_id from company_draft_entries where org_id = ${tx.orgId} and run_id = any(${runIds}::uuid[]))) is true`
const isOpen = (tx: OrgTx): SqlFragment => tx.fragment`e.state in ('draft', 'tested') or coalesce(json_array_length(e.about -> 'proposals'), 0) > 0`

/** What one run wrote and this person sees, in the order in which somebody decides on it. */
async function writtenIn(tx: OrgTx, open: OpenSources, places: readonly store.WrittenEntry[], runId: string): Promise<Array<{ entry: CompanyMapDraftEntry; part: string; partTitle: string }>> {
  const placed = new Map(places.map((one) => [`${one.kind}/${one.id}`, one] as const))
  const rows = await tx.named('company_map.draft_written')<CompanyMapDraftEntry>`
    select e.kind, e.entry_id as id, e.title, e.state, e.risk, e.alone, e.sources, ${isOpen(tx)} as "isOpen" from ${writtenBy(tx, open, [runId])} order by e.kind = 'link', e.kind, e.title, e.entry_id`
  return rows.flatMap((row) => { const at = placed.get(`${row.kind}/${row.id}`); return at ? [{ entry: { ...row }, part: at.part, partTitle: at.title, place: at.place }] : [] })
    .sort((a, b) => a.place - b.place || (a.part < b.part ? -1 : a.part > b.part ? 1 : 0)).slice(0, L.entries)
}

async function summaries(tx: OrgTx, viewer: Viewer, runs: readonly store.DraftRun[], faces: ReadonlyMap<string, { key: string; name: string }>): Promise<CompanyMapDraftRunSummary[]> {
  if (runs.length === 0) return []
  const ids = runs.map(({ id }) => id)
  const open = await openSources(tx, viewer)
  const counted = new Map((await tx.named('company_map.draft_counts')<{ id: string; all: number; open: number }>`
    with seen as materialized (select e.kind, e.entry_id, ${isOpen(tx)} as is_open from ${writtenBy(tx, open, ids)})
    select d.run_id as id, (count(*) filter (where (d.kind, d.entry_id) in (select kind, entry_id from seen)))::int as "all",
      (count(*) filter (where (d.kind, d.entry_id) in (select kind, entry_id from seen where is_open)))::int as open
    from company_draft_entries d where d.org_id = ${tx.orgId} and d.run_id = any(${ids}::uuid[]) group by d.run_id`).map((row) => [row.id, row] as const))
  const asked = new Map((await tx.named('company_map.draft_open_questions')<{ id: string; n: number }>`
    select q.run_id as id, count(*)::int as n from company_draft_questions q where q.org_id = ${tx.orgId} and q.run_id = any(${ids}::uuid[]) and q.answer is null and not q.is_used group by q.run_id`).map(({ id, n }) => [id, n] as const))
  const papers = await store.countPapers(tx, ids)
  return runs.map((run) => ({
    id: run.id, paperCount: papers.get(run.id) ?? 0, state: run.state, why: run.why, pause: run.pause && run.nextTryAt ? { ...run.pause, next: run.nextTryAt.toISOString() } : null, person: personOf(run.person), sources: run.about.sources.map((key) => faces.get(key)!), areas: run.about.areas, model: run.model,
    mostUsd: run.mostUsd, usd: run.usd, at: run.createdAt.toISOString(), endedAt: iso(run.endedAt), seconds: Math.round(run.workedMs / 1000), drafts: counted.get(run.id)?.all ?? 0, openDrafts: counted.get(run.id)?.open ?? 0, openQuestions: isActive(run) ? asked.get(run.id) ?? 0 : 0,
  }))
}

async function ofPerson(tx: OrgTx, viewer: Viewer, id: string, { lock = false } = {}): Promise<{ run: store.DraftRun; faces: Map<string, { key: string; name: string }> }> {
  const run = await store.runById(tx, id, { lock })
  const faces = run ? await facesFor(tx, viewer, [run]) : new Map<string, never>()
  if (!run || !isFor(viewer, run, faces)) throw new ApiError('not_found')
  return { run, faces }
}

/** Whether this person may know of it. */
export async function seesDraft(tx: OrgTx, viewer: Viewer, id: string): Promise<boolean> {
  const run = await store.runById(tx, id)
  return run !== null && isFor(viewer, run, await facesFor(tx, viewer, [run]))
}

export async function draftRunView(tx: OrgTx, viewer: Viewer, id: string): Promise<CompanyMapDraftRun> {
  const { run, faces } = await ofPerson(tx, viewer, id)
  const [summary] = await summaries(tx, viewer, [run], faces)
  const places = await store.entriesOfRun(tx, id)
  const rows = await writtenIn(tx, await openSources(tx, viewer), places, id)
  const groups = new Map<string, Omit<CompanyMapDraftGroup, 'entries'> & { entries: CompanyMapDraftEntry[] }>()
  for (const { entry, part, partTitle } of rows) {
    const of = part.slice(0, part.indexOf(' ')) as CompanyMapDraftGroup['kind']
    // what came out of documents belongs to no source: the page has its own words for it
    if (!groups.has(part)) groups.set(part, { id: part, kind: of, title: of === 'paper' || of === 'numbers' ? '' : partTitle, entries: [] })
    groups.get(part)!.entries.push({ ...entry, sources: entry.sources.filter((one) => one.startsWith(DATABASE) && faces.has(one.slice(DATABASE.length))) })
  }
  const may = isActive(run) && mayWrite(viewer)
  const questions = await store.questionsOf(tx, id)
  const papers = await papersView(tx, viewer, run, places, questions.flatMap(({ question }) => question.papers ?? []).map(({ fileId }) => fileId))
  return {
    ...summary!, tokens: run.tokens, asked: { sources: run.askedSources, model: run.askedModel }, steps: run.steps, groups: [...groups.values()], papers: papers.papers, numbers: await numbersView(tx, viewer, run, papers.names), leftOut: run.leftOut, openPoints: run.openPoints,
    questions: questions.map(({ id: question, asks, question: { text, because, options, source, reasons = [], papers: quotes = [], numbers = [], rows }, askedAt, answer, answeredBy, answeredAt }) => ({
      id: question, asks, text, because, options, source: source ?? null, numbers, rows: rows ? { like: rows.like, table: rows.table, column: rows.column, values: rows.values } : null, reasons: reasons.map((reason) => ({ sign: reason.sign, ...('tables' in reason && { tables: reason.tables }) })),
      papers: quotes.flatMap(({ fileId, quote, place }) => { const name = papers.names.get(fileId); return name === undefined ? [] : [{ quote, place, file: fileId, name }] }), askedAt: askedAt.toISOString(), answer, answeredBy: answeredBy && personOf(answeredBy), answeredAt: iso(answeredAt),
    })),
    may: { stop: may, answer: may },
  }
}

/** What became of each number. The values of a try are for people who see every row of its tables, as whoever tried it does. */
async function numbersView(tx: OrgTx, viewer: Viewer, run: store.DraftRun, papers: ReadonlyMap<string, string>): Promise<CompanyMapDraftNumber[]> {
  if (run.numbers.length === 0) return []
  const asker = askerOf(viewer)
  const rules = new Map<string, DataRowRules>()
  for (const { key, connectionId } of run.sources) { const row = await connectionFor(tx, connectionId, asker); if (row) rules.set(key, row.rowRules) }
  const answers = await openAnswers(tx, viewer, run.numbers.flatMap(({ places }) => places.flatMap(({ answer }) => answer ?? [])))
  const ids = [...new Set(run.numbers.flatMap(({ entry }) => entry ?? []))].map((id) => ({ kind: 'number' as const, id }))
  const titles = new Map((ids.length === 0 ? [] : await readEntries(tx, ids, await openSources(tx, viewer))).flatMap(({ entry, removed }) => (removed ? [] : [[entry.content.id, titleOf(entry.content)] as const])))
  return run.numbers.map(({ entry, tables, others = [], tried, places, ...number }) => {
    const sees = (source: string | null, place: string): boolean => { const own = source === null ? undefined : rules.get(source); return own !== undefined && namesOfPlace(place).every((name) => seesWhole(own, name, asker)) }
    const seesAll = [...tables, ...places.flatMap(({ name }) => name ?? [])].every((place) => sees(number.source, place)) && others.every(({ source, table }) => sees(source, table)) && number.source !== null && rules.has(number.source)
    return {
      ...number, entry: entry !== null && titles.has(entry) ? { id: entry, title: titles.get(entry)! } : null, tried: tried && (seesAll ? tried : { ...tried, value: null, there: null }),
      places: places.map(({ file = null, ...place }) => ({ ...place, file: file !== null && papers.has(file) ? file : null, name: file === null ? place.name : papers.get(file) ?? null, answer: place.answer !== null && answers.has(place.answer) ? place.answer : null })),
    }
  })
}
/** `dbo.v_sales_month`. A name can have a point in it, and then each way to read it counts. */
const namesOfPlace = (place: string): { schema: string; name: string }[] => [...place.matchAll(/\./g)].map(({ index }) => ({ schema: place.slice(0, index), name: place.slice(index + 1) }))

/** What became of each document, for this person. One that they may not open has no name for them, and no word. `also`: files of which a question has a sentence. */
async function papersView(tx: OrgTx, viewer: Viewer, run: store.DraftRun, written: readonly store.WrittenEntry[], also: readonly string[]): Promise<{ papers: CompanyMapDraftPaper[]; names: Map<string, string> }> {
  const rows = await store.papersOfRun(tx, run.id)
  if (rows.length + also.length === 0 || viewer.userId === null) return { papers: [], names: new Map() }
  const files = await readableKnowledgeFiles(tx, viewer.userId, [...rows.map(({ fileId }) => fileId), ...also])
  const names = new Map([...files].map(([id, { name }]) => [id, name]))
  const origins = await originsOf(tx, rows.flatMap(({ fileId }) => (files.has(fileId) ? [fileId] : [])))
  const entries = rows.some(({ used }) => used > 0) ? await readEntries(tx, written, await openSources(tx, viewer)) : []
  const quotes = new Map<string, CompanyMapDraftPaper['quotes']>()
  for (const { entry, documents = {}, removed } of entries) {
    if (removed) continue
    for (const { kind, ref, quote, place } of [entry.content, ...(entry.proposals ?? []).map(({ content }) => content)].flatMap(({ source }): Source[] => (Array.isArray(source) ? source : source ? [source] : []))) {
      const file = kind === 'document' && quote !== undefined ? documents[ref] : undefined
      if (file === undefined || !files.has(file)) continue
      if (!quotes.has(file)) quotes.set(file, [])
      const own = quotes.get(file)!
      if (own.length < L.quotes && !own.some((one) => one.quote === quote)) own.push({ quote: quote!, place: place ?? null, passage: null, entry: { kind: entry.kind, id: entry.content.id, title: titleOf(entry.content) } })
    }
  }
  const passages = passagesOn(tx.orgId) ? await passagesSaying(tx, [...quotes].flatMap(([fileId, own]) => own.map(({ quote }) => ({ fileId, quote })))) : new Map<string, string>()
  for (const [fileId, own] of quotes) for (const one of own) one.passage = passages.get(passageKey(fileId, one.quote)) ?? null
  const papers = rows.map(({ fileId, state, dated, used, dropped, newer }): CompanyMapDraftPaper => (names.has(fileId)
    ? { file: fileId, name: names.get(fileId)!, from: originName(origins.get(fileId)), state, dated, used, dropped, newer, quotes: quotes.get(fileId) ?? [] }
    : { file: null, name: null, from: null, state, dated: null, used, dropped, newer, quotes: [] }))
  return { papers, names }
}

/** What somebody can choose for a draft, out of what they may open. */
export async function draftPapers(tx: OrgTx, viewer: Viewer, search: string): Promise<CompanyMapDraftPaperChoice[]> {
  if (!mayStart(viewer)) throw new AuthzRefusal(mayWrite(viewer) ? 'data.ask' : 'company_map.write', 'role')
  return paperChoices(tx, viewer.userId, search)
}

const mayStart = (viewer: Viewer): viewer is Person => viewer.isPerson && viewer.userId !== null && mayWrite(viewer) && memberAllows(viewer.standing, 'data.ask')

export async function draftRunsView(env: DraftEnv, tx: OrgTx, viewer: Viewer, before: string | null): Promise<CompanyMapDraftRuns> {
  if (!seesDrafts(viewer)) return { runs: [], next: null, start: null }
  const shown: store.DraftRun[] = []
  const faces = new Map<string, { key: string; name: string }>()
  // those that are not for this person are left out, and nothing says that there were some
  let [at, isMore] = [before, true]
  while (isMore && shown.length <= L.page) {
    const runs = await store.runsBefore(tx, { before: at, limit: 50 })
    for (const [key, face] of await facesFor(tx, viewer, runs)) faces.set(key, face)
    shown.push(...runs.filter((run) => isFor(viewer, run, faces)))
    isMore = runs.length === 50
    at = runs.at(-1)?.id ?? null
  }
  const page = shown.slice(0, L.page)
  return { runs: await summaries(tx, viewer, page, faces), next: shown.length > L.page ? page.at(-1)!.id : null, start: before === null && mayStart(viewer) ? await choices(env, tx, viewer) : null }
}

/** What a new run can begin with. */
async function choices(env: DraftEnv, tx: OrgTx, viewer: Person): Promise<CompanyMapDraftRuns['start']> {
  const asker = askerOf(viewer)
  const rows = await pageOfSources(tx, asker, { limit: MOST_SOURCES })
  const ways = await waysFor({ isDataOn: env.isOn, now: env.now }, tx, asker, rows.map(({ id }) => id))
  const sources = rows.flatMap(({ id, key, name }) => {
    const own = (ways.get(id) ?? []).flatMap((way) => (way.kind === 'cowork' && way.connectionId !== null ? [{ ...way, connectionId: way.connectionId }] : []))
    return own.length === 0 ? [] : [{ key, name, connections: own.map(({ connectionId }) => connectionId), tables: Math.max(...own.map(({ tables }) => tables ?? 0)), isReady: own.some(({ state }) => state === 'ready') }]
  })
  const taken = new Set(await store.takenConnections(tx))
  const names = sources.map(({ key }) => `${DATABASE}${key}`)
  const inMap = new Map((await tx.named('company_map.draft_in_map')<{ source: string; n: number }>`
    select s.source, count(*)::int as n from company_map_entries e, unnest(e.sources) as s (source) where e.org_id = ${tx.orgId} and e.kind = 'object' and e.state <> 'removed' and s.source = any(${names}) group by s.source`).map(({ source, n }) => [source, n] as const))
  return {
    sources: sources.map(({ key, name, connections, tables, isReady }) => ({ key, name, tables, inMap: inMap.get(`${DATABASE}${key}`) ?? 0, isReady, isTaken: connections.some((one) => taken.has(one)) })),
    areas: await areasOf(tx, viewer, await openSources(tx, viewer)), models: await modelsOffered(tx, { userId: viewer.userId }),
  }
}

/** A second request with the same number is the same run. */
export async function startDraft(env: DraftEnv, tx: OrgTx, viewer: Viewer, order: DraftOrder, audit: Audit): Promise<void> {
  if (!mayStart(viewer)) throw new AuthzRefusal(mayWrite(viewer) ? 'data.ask' : 'company_map.write', 'role')
  if (await store.runById(tx, order.id)) { await ofPerson(tx, viewer, order.id); return }
  const asker = askerOf(viewer)
  const sources = new Map<string, { key: string; name: string; connectionId: string }>()
  for (const [at, wanted] of order.sources.entries()) {
    const found = await waysTo({ isDataOn: env.isOn, now: env.now }, tx, wanted, asker)
    if (!found) throw invalid(`sources.${at}`, 'There is no such source, or you may not ask it.')
    const { key, name } = found.source
    const ready = found.ways.flatMap((way) => (way.kind === 'cowork' && way.connectionId !== null && way.state === 'ready' ? [way.connectionId] : []))[0]
    if (ready === undefined) throw conflict('not_ready', `No question gets to ${name} now. Look at it under Settings, Databases, and start again.`, { source: key })
    sources.set(key, { key, name, connectionId: ready })
  }
  const selected = order.model === null ? null : await chatConnection(tx, order.model, { userId: viewer.userId })
  if (order.model !== null && !selected) throw invalid('model', 'This model is not offered here any more. Choose another one, or none.')
  const unknown = await mayChoose(tx, viewer.userId, order.papers)
  if (unknown !== null) throw invalid(`papers.${unknown}`, 'There is no such document, or you may not open it.')
  const { papers, more } = await papersOf(tx, viewer.userId, order.papers, L.papers)
  const at = new Date(env.now())
  const isFree = new Set(order.areas.map((area) => area.toLowerCase())).size === order.areas.length
  if (!isFree) throw invalid('areas', 'Each area once.')
  const standing = { owner: (await responsible(tx, order.owner)) ?? `person:${viewer.userId}`, valid: order.valid ?? { from: at.toISOString().slice(0, 10), until: null } }
  const made = await store.insertRun(tx, {
    id: order.id, personId: viewer.userId, about: { sources: [...sources.keys()], areas: [...order.areas], ...(order.papers.length > 0 && { papers: [...order.papers] }), ...(more > 0 && { morePapers: more }), language: order.language, standing, ...(order.timeZone !== undefined && { timeZone: order.timeZone }), ...(selected && { modelId: selected.model }) }, model: selected?.model ?? null, mostUsd: order.mostUsd, sources: [...sources.values()], phase: 'look', at,
  })
  // the same request at the same moment
  if (made === 'there') return
  if (made === 'taken') {
    const taken = new Set(await store.takenConnections(tx, order.id))
    const names = [...sources.values()].filter(({ connectionId }) => taken.has(connectionId)).map(({ name }) => name)
    throw conflict('taken', `Another draft works with ${names.join(' and ') || 'one of these sources'} now. Wait for its end, or stop it.`, { sources: [...sources.values()].filter(({ connectionId }) => taken.has(connectionId)).map(({ key }) => key) })
  }
  await store.putPapers(tx, order.id, papers.map(({ fileId, from, changedAt, isValid }) => ({ fileId, state: isValid ? 'waiting' : 'not_valid', dated: from ?? changedAt })))
  await env.audit.record({ action: 'company_map.draft_started', orgId: tx.orgId, actor: { type: 'user', id: viewer.userId }, target: { type: 'company_map_draft', id: order.id }, outcome: 'success', details: { sources: [...sources.keys()], documents: papers.length, model: selected?.model ?? null, most_usd: order.mostUsd }, ...audit }, tx)
  await enqueueDraft(env, tx, order.id, 'start')
}

/** It ends now. What it wrote stays, and waits for a person. */
export async function stopDraft(env: DraftEnv, tx: OrgTx, viewer: Viewer, id: string, audit: Audit): Promise<void> {
  const { run } = await ofPerson(tx, viewer, id, { lock: true })
  if (!isActive(run)) return
  await store.ends(tx, id, { state: 'stopped', why: null }, new Date(env.now()))
  await env.audit.record({ action: 'company_map.draft_stopped', orgId: tx.orgId, actor: { type: 'user', id: viewer.userId }, target: { type: 'company_map_draft', id }, outcome: 'success', details: {}, ...audit }, tx)
}

export async function answerDraft(env: DraftEnv, tx: OrgTx, viewer: Viewer, id: string, { question: questionId, answer }: { question: string; answer: string }, audit: Audit): Promise<void> {
  const { run } = await ofPerson(tx, viewer, id, { lock: true })
  const question = (await store.questionsOf(tx, id)).find((one) => one.id === questionId)
  if (!question) throw new ApiError('not_found')
  if (answer !== MAP_DRAFT_UNKNOWN && !question.question.options.some((option) => option.id === answer)) throw invalid('answer', 'is none of the answers to this question')
  // the same press twice
  if (question.answer === answer && question.answeredBy?.id === viewer.userId) return
  if (question.answer !== null) throw conflict('answered', `${question.answeredBy?.name ?? 'Somebody'} has answered this question already.`)
  if (!isActive(run) || question.isUsed) throw conflict('over', 'This draft has ended, or went on without the answer.')
  const at = new Date(env.now())
  await store.answerQuestion(tx, id, questionId, { answer, by: viewer.userId!, at })
  await env.audit.record({ action: 'company_map.draft_answered', orgId: tx.orgId, actor: { type: 'user', id: viewer.userId }, target: { type: 'company_map_draft', id }, outcome: 'success', details: { question: questionId, answer }, ...audit }, tx)
  if (run.state !== 'asking') return
  await store.waits(tx, id, at)
  await enqueueDraft(env, tx, id, `answer:${questionId}`)
}
