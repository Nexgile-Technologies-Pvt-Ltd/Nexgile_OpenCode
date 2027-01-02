/** PRV-2 (#2477): questions with known answers and their measurements in the database of the platform (migration 0806_company_map_quality.sql says what the rows mean). */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import type { MapKnownAnswer, MapVerdictWhy } from '@nexgile/platform-client'
import { isOpenOrg } from '../../authz/halted.ts'
import { textList } from '../../studio/lists.ts'
import { textArray } from '../../text-search/like-words.ts'
import { isVisibleHere, type OpenSources } from '../access.ts'
import type { Plan } from '../ask/store.ts'
import type { Judged } from './judge.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

const json = (value: unknown): string => JSON.stringify(value)
/** Without a page: the answer itself. With `page`: that one is counted again each time. */
export type KeptKnown = MapKnownAnswer | { kind: 'page' }

/** What came out of a question the last time. */
export interface LastRow extends Judged {
  why: MapVerdictWhy | null
  at: string
  revision: number
  hasPlan: boolean
  /** It was right with what counted before. */
  isWorse: boolean
}
export interface QuestionRow {
  id: string
  question: string
  known: KeptKnown
  /** The kept answer, when it is still there. */
  page: { id: string; title: string } | null
  needs: string[]
  revision: number
  addedBy: { id: string; name: string | null } | null
  addedAt: Date
  changedAt: Date
  last: LastRow | null
}

/** A question is there for whoever may ask all its sources. */
export const isSeen = (tx: OrgTx, open: OpenSources): SqlFragment => isVisibleHere(tx, open, tx.fragment`q.needs`)
/** The newest result of a question, `l`. */
const lastOf = (tx: OrgTx): SqlFragment => tx.fragment`
  left join lateral (
    select m.verdict, m.is_warned, m.why, m.measured_at, m.question_revision, m.connection_id, m.plan, m.is_worse from company_map_measured m
    where m.org_id = q.org_id and m.question_id = q.id and m.verdict is not null order by m.measured_at desc, m.measure_id desc limit 1
  ) l on true`
const columns = (tx: OrgTx): SqlFragment => tx.fragment`
  q.id, q.question, q.known, (select jsonb_build_object('id', p.id, 'title', p.title) from data_pages p where p.org_id = q.org_id and p.id = q.page_id) as page, q.needs, q.revision,
  case when q.added_by is null then null else jsonb_build_object('id', q.added_by, 'name', (select u.display_name from users u where u.id = q.added_by)) end as "addedBy", q.added_at as "addedAt", q.changed_at as "changedAt",
  case when l.verdict is null then null else jsonb_build_object('verdict', l.verdict, 'isWarned', l.is_warned, 'why', l.why, 'at', to_char(l.measured_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'revision', l.question_revision, 'hasPlan', l.plan is not null, 'isWorse', l.is_worse) end as last`

/** Null: there is none, or it is not for them, which is the same for them. */
export async function questionById(tx: OrgTx, id: string, open: OpenSources, { lock = false } = {}): Promise<QuestionRow | null> {
  if (lock) await tx.named('map_quality.question_lock')`select 1 from company_map_questions where org_id = ${tx.orgId} and id = ${id} for update`
  const [row] = await tx.named('map_quality.question')<QuestionRow>`select ${columns(tx)} from company_map_questions q ${lastOf(tx)} where q.org_id = ${tx.orgId} and q.id = ${id} and ${isSeen(tx, open)}`
  return row ? { ...row } : null
}
export interface QuestionsPage {
  query?: string | undefined
  only?: string | undefined
  after?: { at: string; id: string } | undefined
  limit: number
}
/** The newest first. */
export async function pageOfQuestions(tx: OrgTx, open: OpenSources, { query, only, after, limit }: QuestionsPage): Promise<QuestionRow[]> {
  const rows = await tx.named('map_quality.questions')<QuestionRow>`
    select ${columns(tx)} from company_map_questions q ${lastOf(tx)}
    where q.org_id = ${tx.orgId} and ${isSeen(tx, open)} and ${holdsWords(tx, tx.fragment`q.question`, query)}
      and (${only ?? null}::text is null or ${only ?? null}::text = coalesce(l.verdict, 'not_measured') or (${only ?? null}::text = 'worse' and l.is_worse))
      and (${after?.at ?? null}::timestamptz is null or (q.added_at, q.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by q.added_at desc, q.id desc limit ${limit}`
  return rows.map((row) => ({ ...row }))
}

export interface Counts { questions: number; answers: number; answersRight: number; refusals: number; refusalsRight: number; wrong: number; warned: number; open: number; failed: number; notMeasured: number; withPlan: number }
/** Over the questions that this person sees, by the newest result of each. */
export async function countQuestions(tx: OrgTx, open: OpenSources): Promise<Counts> {
  const [row] = await tx.named('map_quality.counts')<Counts>`
    select count(*)::int as questions, (count(*) filter (where not none and verdict is not null))::int as answers, (count(*) filter (where not none and verdict = 'right'))::int as "answersRight", (count(*) filter (where none and verdict is not null))::int as refusals, (count(*) filter (where none and verdict = 'right'))::int as "refusalsRight",
      (count(*) filter (where verdict = 'wrong' and not is_warned))::int as wrong, (count(*) filter (where verdict = 'wrong' and is_warned))::int as warned, (count(*) filter (where verdict = 'open'))::int as open, (count(*) filter (where verdict = 'failed'))::int as failed,
      (count(*) filter (where verdict is null))::int as "notMeasured", (count(*) filter (where plan is not null))::int as "withPlan"
    from (select q.known ->> 'kind' = 'none' as none, l.verdict, l.is_warned, l.plan from company_map_questions q ${lastOf(tx)} where q.org_id = ${tx.orgId} and ${isSeen(tx, open)}) x`
  return { ...row! }
}

/** Whoever writes questions waits for the others, so that the limit holds. */
export const lockQuestions = (tx: OrgTx) => tx.named('map_quality.lock')`select pg_advisory_xact_lock(hashtextextended(${`map-quality:${tx.orgId}`}, 0))`
export const countAll = async (tx: OrgTx): Promise<number> => (await tx.named('map_quality.count_all')<{ n: number }>`select count(*)::int as n from company_map_questions where org_id = ${tx.orgId}`)[0]!.n
export const isThere = async (tx: OrgTx, id: string): Promise<boolean> => (await tx.named('map_quality.is_there')`select 1 from company_map_questions where org_id = ${tx.orgId} and id = ${id}`).length > 0
/** Which of these are there, by their id or by their words, for whoever may see them. */
export async function knownAmong(tx: OrgTx, open: OpenSources, asked: ReadonlyArray<{ id: string; question: string }>): Promise<Set<string>> {
  const words = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase()
  if (asked.length === 0) return new Set()
  const rows = await tx.named('map_quality.known_among')<{ id: string; question: string }>`
    select q.id, q.question from company_map_questions q
    where q.org_id = ${tx.orgId} and (q.id::text = any(${textList(tx, asked.map(({ id }) => id))}) or lower(q.question) = any(${textList(tx, asked.map(({ question }) => words(question)))})) and ${isSeen(tx, open)}`
  const there = new Set(rows.flatMap(({ id, question }) => [id, words(question)]))
  return new Set(asked.filter(({ id, question }) => there.has(id) || there.has(words(question))).map(({ id }) => id))
}

export interface QuestionText { question: string; known: KeptKnown; pageId: string | null; needs: readonly string[] }
export async function insertQuestion(tx: OrgTx, { id, question, known, pageId, needs, by, at }: QuestionText & { id: string; by: string; at: Date }): Promise<void> {
  await tx.named('map_quality.insert')`
    insert into company_map_questions (org_id, id, question, known, page_id, needs, added_by, added_at, changed_at)
    values (${tx.orgId}, ${id}, ${question}, ${json(known)}::text::jsonb, ${pageId}, ${textList(tx, needs)}, ${by}, ${at}, ${at})`
}
export async function updateQuestion(tx: OrgTx, id: string, { question, known, pageId, needs, at }: QuestionText & { at: Date }): Promise<void> {
  await tx.named('map_quality.update')`
    update company_map_questions set question = ${question}, known = ${json(known)}::text::jsonb, page_id = ${pageId}, needs = ${textList(tx, needs)}, revision = revision + 1, changed_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}
export const deleteQuestion = (tx: OrgTx, id: string) => tx.named('map_quality.delete')`delete from company_map_questions where org_id = ${tx.orgId} and id = ${id}`

// ── measurements ────────────────────────────────────────────────────────────

export type MeasureState = 'waiting' | 'done' | 'failed' | 'stopped'
export interface MeasureRow {
  id: string
  why: 'person' | 'version' | 'model'
  person: { id: string; name: string | null } | null
  state: MeasureState
  ended: 'person' | 'right' | 'model' | 'limit' | 'broken' | null
  version: number | null
  versionAt: Date | null
  model: string | null
  timeZone: string
  tries: number
  heldBy: string | null
  heldUntil: Date | null
  nextTryAt: Date | null
  createdAt: Date
  endedAt: Date | null
}
const ofMeasure = (tx: OrgTx): SqlFragment => tx.fragment`
  s.id, s.why, case when s.person_id is null then null else jsonb_build_object('id', s.person_id, 'name', (select u.display_name from users u where u.id = s.person_id)) end as person, s.state, s.ended, s.version, s.version_at as "versionAt", s.model,
  s.time_zone as "timeZone", s.tries, s.held_by as "heldBy", s.held_until as "heldUntil", s.next_try_at as "nextTryAt", s.created_at as "createdAt", s.ended_at as "endedAt"`

export async function measureById(tx: OrgTx, id: string, { lock = false } = {}): Promise<MeasureRow | null> {
  if (lock) await tx.named('map_quality.measure_lock')`select 1 from company_map_measures where org_id = ${tx.orgId} and id = ${id} for update`
  const [row] = await tx.named('map_quality.measure')<MeasureRow>`select ${ofMeasure(tx)} from company_map_measures s where s.org_id = ${tx.orgId} and s.id = ${id}`
  return row ? { ...row } : null
}
/** The one of a person that goes on. */
export async function waitingOf(tx: OrgTx, personId: string): Promise<MeasureRow | null> {
  const [row] = await tx.named('map_quality.waiting_of')<MeasureRow>`select ${ofMeasure(tx)} from company_map_measures s where s.org_id = ${tx.orgId} and s.person_id = ${personId} and s.state = 'waiting'`
  return row ? { ...row } : null
}
/** The one that goes on (`waiting`), or the newest one that ended. Only one with a question that this person sees: nobody hears of the others. */
export async function newestMeasure(tx: OrgTx, open: OpenSources, which: 'waiting' | 'ended'): Promise<MeasureRow | null> {
  const [row] = await tx.named('map_quality.newest')<MeasureRow>`
    select ${ofMeasure(tx)} from company_map_measures s
    where s.org_id = ${tx.orgId} and ${which === 'waiting' ? tx.fragment`s.state = 'waiting'` : tx.fragment`s.state <> 'waiting'`}
      and exists (select 1 from company_map_measured m join company_map_questions q on q.org_id = m.org_id and q.id = m.question_id where m.org_id = s.org_id and m.measure_id = s.id and ${isSeen(tx, open)})
    order by s.created_at desc, s.id desc limit 1`
  return row ? { ...row } : null
}
/** Of the questions of a measurement that this person sees. */
export async function progressOf(tx: OrgTx, measureId: string, open: OpenSources): Promise<{ questions: number; done: number; again: number; usd: number | null }> {
  const [row] = await tx.named('map_quality.progress')<{ questions: number; done: number; again: number; usd: number | null }>`
    select count(*)::int as questions, count(m.verdict)::int as done, (count(*) filter (where m.again in (1, 2)))::int as again, case when bool_or(m.verdict is not null and m.usd is null) then null else coalesce(sum(m.usd), 0)::float end as usd
    from company_map_measured m join company_map_questions q on q.org_id = m.org_id and q.id = m.question_id where m.org_id = ${tx.orgId} and m.measure_id = ${measureId} and ${isSeen(tx, open)}`
  return { ...row! }
}

export interface NewMeasure { id: string; why: MeasureRow['why']; personId: string; version: { number: number; at: Date } | null; model: string | null; timeZone: string; at: Date }
/** False: one of this person goes on already, or this one was ordered before. */
export async function insertMeasure(tx: OrgTx, { id, why, personId, version, model, timeZone, at }: NewMeasure): Promise<boolean> {
  const rows = await tx.named('map_quality.measure_in')`
    insert into company_map_measures (org_id, id, why, person_id, state, version, version_at, model, time_zone, next_try_at, created_at)
    values (${tx.orgId}, ${id}, ${why}, ${personId}, 'waiting', ${version?.number ?? null}, ${version?.at ?? null}, ${model}, ${timeZone}, ${at}, ${at}) on conflict do nothing returning 1`
  return rows.length > 0
}
/** Writes down which questions it asks: those that its person may see now. Without a model only those that were counted before. */
export async function insertMeasured(tx: OrgTx, measureId: string, open: OpenSources, { onlyCounted }: { onlyCounted: boolean }): Promise<number> {
  const rows = await tx.named('map_quality.measured_in')`
    insert into company_map_measured (org_id, measure_id, question_id, question_revision, ask_id)
    select q.org_id, ${measureId}, q.id, q.revision, gen_random_uuid() from company_map_questions q ${lastOf(tx)}
    where q.org_id = ${tx.orgId} and ${isSeen(tx, open)} and (${!onlyCounted} or l.plan is not null) returning 1`
  return rows.length
}

export interface ToAsk { questionId: string; askId: string; question: string; known: KeptKnown; pageId: string | null; needs: string[]; revision: number; /** 1: it was right before, and is asked once more. 2: once more with what counted before. */ again: 0 | 1 | 2; before: { connectionId: string | null; plan: Plan } | null }
/** What is still to be asked, the oldest question first. `before`: how it was counted the last time. */
export async function stillToAsk(tx: OrgTx, measureId: string): Promise<ToAsk[]> {
  const rows = await tx.named('map_quality.to_ask')<ToAsk>`
    select q.id as "questionId", m.ask_id as "askId", q.question, q.known, q.page_id as "pageId", q.needs, q.revision, m.again,
      case when l.plan is null then null else jsonb_build_object('connectionId', l.connection_id, 'plan', l.plan) end as before
    from company_map_measured m join company_map_questions q on q.org_id = m.org_id and q.id = m.question_id ${lastOf(tx)}
    where m.org_id = ${tx.orgId} and m.measure_id = ${measureId} and (m.verdict is null or m.again in (1, 2)) order by m.again, q.added_at, q.id`
  return rows.map((row) => ({ ...row }))
}

export async function holdMeasure(tx: OrgTx, id: string, by: string, until: Date): Promise<void> {
  await tx.named('map_quality.hold')`update company_map_measures set held_by = ${by}, held_until = ${until}, tries = tries + 1 where org_id = ${tx.orgId} and id = ${id}`
}
/** False: somebody else has it now, or stopped it, and the work ends. */
export async function goesOn(tx: OrgTx, id: string, by: string, until: Date): Promise<boolean> {
  return (await tx.named('map_quality.goes_on')`update company_map_measures set held_until = ${until} where org_id = ${tx.orgId} and id = ${id} and state = 'waiting' and held_by = ${by} returning 1`).length > 0
}
/** Tried again at `next`. `tries` null: what was done since the last pause counts, so it begins at none. */
export async function measureWaits(tx: OrgTx, id: string, by: string, next: Date, tries: number): Promise<void> {
  await tx.named('map_quality.waits')`update company_map_measures set held_by = null, held_until = null, next_try_at = ${next}, tries = ${tries} where org_id = ${tx.orgId} and id = ${id} and held_by = ${by} and state = 'waiting'`
}
/** What was not asked stays in it without a result, so that the page can say how far it came. False: it had ended already, or somebody else has it. `by` null: whoever has it. */
export async function endMeasure(tx: OrgTx, id: string, by: string | null, to: { state: Exclude<MeasureState, 'waiting'>; ended: MeasureRow['ended']; at: Date }): Promise<boolean> {
  const ended = await tx.named('map_quality.ends')`
    update company_map_measures set state = ${to.state}, ended = ${to.ended}, held_by = null, held_until = null, next_try_at = null, ended_at = ${to.at}
    where org_id = ${tx.orgId} and id = ${id} and state = 'waiting' and (${by}::text is null or held_by = ${by}) returning 1`
  if (ended.length === 0) return false
  await tx.named('map_quality.not_asked')`
    delete from company_map_asked where org_id = ${tx.orgId} and measured and id in (select ask_id from company_map_measured where org_id = ${tx.orgId} and measure_id = ${id} and (verdict is null or again in (1, 2)))`
  // asked once more and not decided: what was found the first time stays
  await tx.named('map_quality.not_asked_again')`update company_map_measured set again = 3 where org_id = ${tx.orgId} and measure_id = ${id} and again in (1, 2)`
  return true
}

export interface NewResult extends Judged { why: MapVerdictWhy | null; /** As it was asked. Without it: how it was counted is the one of `before`. */ plan: 'asked' | { connectionId: string | null; plan: Plan } | null; revision: number; at: Date }
/**
 * Writes what came out, and takes the question out of `company_map_asked`, in one transaction. False: this worker does not have the measurement any more, or the question is gone.
 * `again` 1: the question was right before, and this is the second look at it: when it is not right now either, it is asked with what counted before. 2: with what counted before. When that is right, or
 * nobody can say, the new one is worse, and what the new one said stays.
 */
export async function putResult(tx: OrgTx, { measureId, by, questionId, askId, again }: { measureId: string; by: string } & Pick<ToAsk, 'questionId' | 'askId' | 'again'>, { verdict, isWarned, why, plan, revision, at }: NewResult): Promise<boolean> {
  const held = await tx.named('map_quality.held')`select 1 from company_map_measures where org_id = ${tx.orgId} and id = ${measureId} and state = 'waiting' and held_by = ${by} for update`
  if (held.length === 0) return false
  const given = plan === null || plan === 'asked' ? null : plan
  const isAsked = plan === 'asked' || given === null
  const written = again === 2
    ? await tx.named('map_quality.result_before')`
      update company_map_measured m set again = 3, is_worse = ${verdict === 'right' || verdict === 'failed'}, usd = m.usd + a.usd, rounds = m.rounds + coalesce(a.rounds, 0)
      from (select 1) one left join company_map_asked a on a.org_id = ${tx.orgId} and a.id = ${askId} and a.measured
      where m.org_id = ${tx.orgId} and m.measure_id = ${measureId} and m.question_id = ${questionId} and m.ask_id = ${askId} and m.again = 2 returning 1`
    : await tx.named('map_quality.result')`
      update company_map_measured m set verdict = ${verdict}, is_warned = ${isWarned}, why = ${why}, question_revision = ${revision}, measured_at = ${at}, usd = ${isAsked ? tx.fragment`coalesce(m.usd, 0) + a.usd` : tx.fragment`0`}, rounds = m.rounds + coalesce(a.rounds, 0),
        again = ${again === 0 ? 0 : verdict === 'right' ? 3 : 2}, ask_id = ${again === 0 ? tx.fragment`m.ask_id` : tx.fragment`gen_random_uuid()`},
        connection_id = ${plan === 'asked' ? tx.fragment`a.connection_id` : tx.fragment`${given?.connectionId ?? null}::uuid`}, plan = ${plan === 'asked' ? tx.fragment`a.plan` : tx.fragment`${given === null ? null : json(given.plan)}::text::jsonb`}
      from (select 1) one left join company_map_asked a on a.org_id = ${tx.orgId} and a.id = ${askId} and a.measured
      where m.org_id = ${tx.orgId} and m.measure_id = ${measureId} and m.question_id = ${questionId} and m.ask_id = ${askId} and m.again = ${again} and (${again > 0} or m.verdict is null) returning 1`
  await tx.named('map_quality.asked_out')`delete from company_map_asked where org_id = ${tx.orgId} and id = ${askId} and measured`
  return written.length > 0
}

/** How a question was counted the last time, for `now`. Null: it had no number, or the question is not for them. */
export async function lastPlan(tx: OrgTx, questionId: string, open: OpenSources): Promise<{ connectionId: string | null; connection: string | null; plan: Plan } | null> {
  const [row] = await tx.named('map_quality.last_plan')<{ connectionId: string | null; connection: string | null; plan: Plan }>`
    select l.connection_id as "connectionId", (select c.name from data_connections c where c.org_id = q.org_id and c.id = l.connection_id) as connection, l.plan
    from company_map_questions q ${lastOf(tx)} where q.org_id = ${tx.orgId} and q.id = ${questionId} and ${isSeen(tx, open)} and l.plan is not null`
  return row ? { ...row } : null
}

export interface CountedQuestion { id: string; question: string; known: KeptKnown; pageId: string | null; verdict: Judged['verdict']; connectionId: string | null; plan: Plan }
/** The questions that had a number the last time, with how it was counted: for whoever tries what another map would make of them (DRF-5, wrong/known.ts). */
export async function countedQuestions(tx: OrgTx, open: OpenSources, limit: number): Promise<CountedQuestion[]> {
  const rows = await tx.named('map_quality.counted')<CountedQuestion>`
    select q.id, q.question, q.known, q.page_id as "pageId", l.verdict, l.connection_id as "connectionId", l.plan from company_map_questions q ${lastOf(tx)}
    where q.org_id = ${tx.orgId} and ${isSeen(tx, open)} and l.plan is not null and l.question_revision = q.revision order by q.added_at, q.id limit ${limit}`
  return rows.map((row) => ({ ...row }))
}

// ── for the clock ───────────────────────────────────────────────────────────

export const organisationsWithMeasures = async (tx: Tx): Promise<string[]> =>
  (await tx.named('map_quality.organisations')<{ id: string }>`select distinct m.org_id as id from company_map_measures m where m.state = 'waiting' and ${isOpenOrg(tx, tx.fragment`m.org_id`)}`).map(({ id }) => id)
export const waitingMeasures = async (tx: Tx, orgIds: readonly string[], at: Date, limit: number): Promise<Array<{ orgId: string; id: string }>> =>
  [...(await tx.named('map_quality.waiting')<{ orgId: string; id: string }>`
    select org_id as "orgId", id from company_map_measures where state = 'waiting' and next_try_at <= ${at} and (held_until is null or held_until < ${at}) and org_id = any(${textArray(orgIds)}::uuid[]) order by next_try_at limit ${limit}`)]
const notDecides = (tx: Tx) => tx.fragment`not exists (select 1 from company_map_gates g where g.org_id = m.org_id and g.measure_id = m.measure_id)`
/** Old measurements go, but the newest result of each question stays as long as the question, and the one that says why a new version does not count as long as that is so (gate.ts). */
export async function dropOldMeasured(tx: Tx, before: Date, limit: number): Promise<number> {
  const gone = await tx.named('map_quality.old')`
    delete from company_map_measured where (org_id, measure_id, question_id) in (
      select m.org_id, m.measure_id, m.question_id from company_map_measured m where m.measured_at < ${before}
        and exists (select 1 from company_map_measured n where n.org_id = m.org_id and n.question_id = m.question_id and n.measured_at > m.measured_at) and ${notDecides(tx)} limit ${limit}) returning 1`
  await tx.named('map_quality.old_unasked')`
    delete from company_map_measured where (org_id, measure_id, question_id) in (
      select m.org_id, m.measure_id, m.question_id from company_map_measures s join company_map_measured m on m.org_id = s.org_id and m.measure_id = s.id where s.ended_at < ${before} and m.verdict is null and ${notDecides(tx)} limit ${limit})`
  await tx.named('map_quality.old_measures')`
    delete from company_map_measures where (org_id, id) in (
      select s.org_id, s.id from company_map_measures s where s.ended_at < ${before} and not exists (select 1 from company_map_measured m where m.org_id = s.org_id and m.measure_id = s.id) limit ${limit})`
  return gone.length
}
/** The key of the source that Cowork reaches by this connection. */
export async function keyOfConnection(tx: OrgTx, connectionId: string): Promise<string | null> {
  const [row] = await tx.named('map_quality.key_of')<{ key: string }>`
    select k.key from company_source_ways w join company_source_keys k on k.org_id = w.org_id and k.source_id = w.source_id where w.org_id = ${tx.orgId} and w.connection_id = ${connectionId} order by k.key limit 1`
  return row?.key ?? null
}
