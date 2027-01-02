/** DRF-1 (#2446): the runs of the agent that drafts the company map, in the database of the platform (the migration company_map_draft_runs.sql says what the rows mean). */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import type { CompanyMapDraftNumber, CompanyMapDraftPaper, CompanyMapDraftPaperPick, CompanyMapDraftPoint, CompanyMapDraftLeftOut, CompanyMapDraftStep, CompanyMapDraftWhy, CompanyMapKey } from '@nexgile/platform-client'
import { MAP_DRAFT_UNKNOWN } from '@nexgile/platform-client'
import type { LeadReason } from '@nexgile/agent-ontology/across'
import { isOpenOrg } from '../../authz/halted.ts'
import { textArray } from '../../modules/directory/store.ts'

const json = (value: unknown): string => JSON.stringify(value)

export type DraftState = 'waiting' | 'asking' | 'done' | 'failed' | 'stopped'
/** What somebody ordered. */
export interface DraftAbout {
  /** Keys of the sources, as the map has them. Once one of them is not connected any more, the run goes. */
  sources: string[]
  /** Only what belongs to these. One alone is the area of each draft. */
  areas: string[]
  /** DRF-3: files, folders and sources of Knowledge that somebody chose, and how many files in them were more than one run reads. */
  papers?: CompanyMapDraftPaperPick[]
  morePapers?: number
  /** In the language of the person: `de`. */
  language: string
  /** The connection of a model that somebody chose, as `chatConnection` takes it. */
  modelId?: string
  /** Who is responsible for each draft, and from which day on it holds: what the person said at the start, or they themselves from that day on. */
  standing: { owner: string; valid: { from: string; until: string | null } }
  /** By which clock a day begins in every table that has times. Nobody said it: then each of them asks. */
  timeZone?: string
}
/**
 * DRF-2: a number as the run keeps it. `entry`: the id of a number of the map. `tables`: whose rows are in its value, as `schema.name` of its source, and `others` those of other sources. Of a document
 * it keeps the file, and its name is there only for who may open it.
 */
export interface DraftNumberRow extends Omit<CompanyMapDraftNumber, 'entry' | 'places'> {
  entry: string | null
  tables: string[]
  others?: { source: string; table: string }[]
  places: (CompanyMapDraftNumber['places'][number] & { file?: string | null })[]
}
export interface DraftPause { why: 'source' | 'day'; source: string }
export interface DraftRun {
  id: string
  person: { id: string | null; name: string | null }
  about: DraftAbout
  model: string | null
  mostUsd: number
  /** Null: nobody knows the price of this model. */
  usd: number | null
  tokens: { in: number; out: number }
  askedModel: number
  askedSources: number
  state: DraftState
  why: CompanyMapDraftWhy | null
  phase: string
  steps: CompanyMapDraftStep[]
  leftOut: CompanyMapDraftLeftOut[]
  openPoints: CompanyMapDraftPoint[]
  numbers: DraftNumberRow[]
  tries: number
  heldBy: string | null
  heldUntil: Date | null
  nextTryAt: Date | null
  /** It waits until `nextTryAt` for this source. */
  pause: DraftPause | null
  pauses: number
  createdAt: Date
  begunAt: Date | null
  workedMs: number
  endedAt: Date | null
  /** In the order in which they were chosen. */
  sources: { key: string; connectionId: string }[]
}
const columns = (tx: OrgTx): SqlFragment => tx.fragment`
  r.id, jsonb_build_object('id', r.person_id, 'name', (select u.display_name from users u where u.id = r.person_id)) as person, r.about, r.model, r.most_usd::float8 as "mostUsd", r.usd::float8 as usd,
  jsonb_build_object('in', r.tokens_in, 'out', r.tokens_out) as tokens, r.asked_model as "askedModel", r.asked_sources as "askedSources", r.state, r.why, r.phase, r.steps, r.left_out as "leftOut", r.open_points as "openPoints", r.numbers,
  r.tries, r.held_by as "heldBy", r.held_until as "heldUntil", r.next_try_at as "nextTryAt", r.pause, r.pauses, r.created_at as "createdAt", r.begun_at as "begunAt", r.worked_ms::float8 as "workedMs", r.ended_at as "endedAt",
  coalesce((select jsonb_agg(jsonb_build_object('key', s.source_key, 'connectionId', s.connection_id) order by s.place) from company_draft_sources s where s.org_id = r.org_id and s.run_id = r.id), '[]') as sources`

export async function runById(tx: OrgTx, id: string, { lock = false } = {}): Promise<DraftRun | null> {
  if (lock) await tx.named('company_map.draft_run_lock')`select 1 from company_draft_runs where org_id = ${tx.orgId} and id = ${id} for update`
  const [row] = await tx.named('company_map.draft_run')<DraftRun>`select ${columns(tx)} from company_draft_runs r where r.org_id = ${tx.orgId} and r.id = ${id}`
  return row ? { ...row } : null
}
/** The newest first. `before`: the run with which the last page ended. */
export async function runsBefore(tx: OrgTx, { before, limit }: { before: string | null; limit: number }): Promise<DraftRun[]> {
  const rows = await tx.named('company_map.draft_runs')<DraftRun>`
    select ${columns(tx)} from company_draft_runs r
    where r.org_id = ${tx.orgId} and (${before}::uuid is null or (r.created_at, r.id) < (select b.created_at, b.id from company_draft_runs b where b.org_id = ${tx.orgId} and b.id = ${before}::uuid))
    order by r.created_at desc, r.id desc limit ${limit}`
  return rows.map((row) => ({ ...row }))
}

export interface NewRun {
  id: string
  personId: string
  about: DraftAbout
  model: string | null
  mostUsd: number
  sources: readonly { key: string; connectionId: string }[]
  phase: string
  at: Date
}
/** `there`: this id was used before. `taken`: another run works with one of these sources, and the transaction has to go back. */
export async function insertRun(tx: OrgTx, { id, personId, about, model, mostUsd, sources, phase, at }: NewRun): Promise<'made' | 'there' | 'taken'> {
  const made = await tx.named('company_map.draft_run_in')`
    insert into company_draft_runs (org_id, id, person_id, about, model, most_usd, state, phase, next_try_at, created_at)
    values (${tx.orgId}, ${id}, ${personId}, ${json(about)}::text::jsonb, ${model}, ${mostUsd}, 'waiting', ${phase}, ${at}, ${at}) on conflict do nothing returning 1`
  if (made.length === 0) return 'there'
  // in the order of their ids, so that two people with the same two sources do not wait for each other
  const open = await tx.named('company_map.draft_sources_in')`
    insert into company_draft_sources (org_id, run_id, place, source_key, connection_id, is_open)
    select ${tx.orgId}, ${id}, s.place, s.key, s.connection_id, true from jsonb_to_recordset(${json(sources.map(({ key, connectionId }, place) => ({ place, key, connection_id: connectionId })))}::text::jsonb) as s (place integer, key text, connection_id uuid)
    order by s.connection_id on conflict (org_id, connection_id) where is_open do nothing returning 1`
  return open.length === sources.length ? 'made' : 'taken'
}
/**
 * This run has asked no model, because it met nothing that is not in the map, and an earlier one over the same sources has asked the same model for numbers already. An earlier run that something
 * kept from asking, such as its money, does not count.
 */
export async function askedEarlier(tx: OrgTx, id: string): Promise<boolean> {
  const rows = await tx.named('company_map.draft_asked_earlier')`
    select 1 from company_draft_runs r join company_draft_runs b on b.org_id = r.org_id and b.id <> r.id and b.state = 'done' and b.why is null and b.asked_model > 0 and b.model = r.model
    where r.org_id = ${tx.orgId} and r.id = ${id} and r.asked_model = 0 and (b.about->'sources') @> (r.about->'sources') and b.steps @> '[{"do": "numbers", "isDone": true}]'
      and ((b.about->'areas') = '[]' or ((r.about->'areas') <> '[]' and (b.about->'areas') @> (r.about->'areas')))
    limit 1`
  return rows.length > 0
}
/** The connections with which a run works now, without those of `but`. */
export async function takenConnections(tx: OrgTx, but: string | null = null): Promise<string[]> {
  const rows = await tx.named('company_map.draft_taken')<{ id: string }>`select s.connection_id as id from company_draft_sources s where s.org_id = ${tx.orgId} and s.is_open and (${but}::uuid is null or s.run_id <> ${but}::uuid)`
  return rows.map(({ id }) => id)
}

export async function holdRun(tx: OrgTx, id: string, by: string, until: Date, at: Date): Promise<void> {
  await tx.named('company_map.draft_hold')`
    update company_draft_runs set held_by = ${by}, held_until = ${until}, tries = tries + 1, pause = null, begun_at = coalesce(begun_at, ${at}) where org_id = ${tx.orgId} and id = ${id}`
}
/** What was counted since the last time. */
export interface Counted { sources: number; model: number; in: number; out: number; usd: number | null; ms: number }
export const NOTHING_COUNTED: Counted = { sources: 0, model: 0, in: 0, out: 0, usd: 0, ms: 0 }
/** False: somebody else has it now, or stopped it, and the work ends. `steps`: with what is counted at this moment. */
export async function goesOn(tx: OrgTx, id: string, by: string, until: Date, { ms, sources }: Pick<Counted, 'ms' | 'sources'>, steps: readonly CompanyMapDraftStep[]): Promise<boolean> {
  const rows = await tx.named('company_map.draft_goes_on')`
    update company_draft_runs set held_until = ${until}, worked_ms = worked_ms + ${ms}, asked_sources = asked_sources + ${sources}, steps = ${json(steps)}::text::jsonb
    where org_id = ${tx.orgId} and id = ${id} and state = 'waiting' and held_by = ${by} returning 1`
  return rows.length > 0
}
/** Whether this worker still has it, in the transaction that writes something. The row stays locked until its end. */
export async function isHeldBy(tx: OrgTx, id: string, by: string): Promise<boolean> {
  const rows = await tx.named('company_map.draft_held')`select 1 from company_draft_runs where org_id = ${tx.orgId} and id = ${id} and state = 'waiting' and held_by = ${by} for update`
  return rows.length > 0
}

export interface RunChange {
  phase?: string
  steps?: readonly CompanyMapDraftStep[]
  leftOut?: readonly CompanyMapDraftLeftOut[]
  openPoints?: readonly CompanyMapDraftPoint[]
  why?: CompanyMapDraftWhy | null
  counted?: Partial<Counted>
}
/** What a part of the work comes to. It went on, so the next stop begins to count its tries anew. */
export async function change(tx: OrgTx, id: string, { phase, steps, leftOut, openPoints, why, counted = {} }: RunChange): Promise<void> {
  const text = (value: unknown): string | null => (value === undefined ? null : json(value))
  const { sources = 0, model = 0, in: read = 0, out = 0, usd = 0, ms = 0 } = counted
  await tx.named('company_map.draft_change')`
    update company_draft_runs set phase = coalesce(${phase ?? null}, phase), steps = coalesce(${text(steps)}::text::jsonb, steps), left_out = coalesce(${text(leftOut)}::text::jsonb, left_out),
      open_points = coalesce(${text(openPoints)}::text::jsonb, open_points), why = case when ${why === undefined} then why else ${why ?? null} end, tries = 1, pauses = 0,
      asked_sources = asked_sources + ${sources}, asked_model = asked_model + ${model}, tokens_in = tokens_in + ${read}, tokens_out = tokens_out + ${out},
      usd = case when ${usd === null} then null else usd + ${usd ?? 0} end, worked_ms = worked_ms + ${ms}
    where org_id = ${tx.orgId} and id = ${id}`
}
/** It goes on at `next`, whoever takes it then. */
export async function waits(tx: OrgTx, id: string, next: Date, pause: DraftPause | null = null): Promise<void> {
  await tx.named('company_map.draft_waits')`
    update company_draft_runs set state = 'waiting', held_by = null, held_until = null, next_try_at = ${next}, tries = 0, pause = ${pause && json(pause)}::text::jsonb, pauses = case when ${pause !== null} then pauses + 1 else 0 end
    where org_id = ${tx.orgId} and id = ${id}`
}
/** It was not ended as it should be: another try at `next`, and the tries are counted on. */
export async function triesAgain(tx: OrgTx, id: string, next: Date): Promise<void> {
  await tx.named('company_map.draft_tries_again')`update company_draft_runs set held_by = null, held_until = null, next_try_at = ${next} where org_id = ${tx.orgId} and id = ${id} and state = 'waiting'`
}
export async function asks(tx: OrgTx, id: string): Promise<void> {
  await tx.named('company_map.draft_asks')`update company_draft_runs set state = 'asking', held_by = null, held_until = null, next_try_at = null where org_id = ${tx.orgId} and id = ${id}`
}
/** Everything that only the work needed goes with its end, and its sources are free again. */
export async function ends(tx: OrgTx, id: string, { state, why }: { state: 'done' | 'failed' | 'stopped'; why: CompanyMapDraftWhy | null }, at: Date): Promise<void> {
  await tx.named('company_map.draft_ends')`
    update company_draft_runs set state = ${state}, why = coalesce(${why}, why), held_by = null, held_until = null, next_try_at = null, ended_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
  await tx.named('company_map.draft_sources_free')`update company_draft_sources set is_open = false where org_id = ${tx.orgId} and run_id = ${id} and is_open`
  await papersStay(tx, id)
  await tx.named('company_map.draft_work_gone')`delete from company_draft_work where org_id = ${tx.orgId} and run_id = ${id}`
}

// ── what a worker found already ──────────────────────────────────────────────

/** What a model and the tools of the agent said to each other, one after the other. False: this one is there already. */
export async function addTalk(tx: OrgTx, runId: string, place: number, message: unknown): Promise<boolean> {
  const rows = await tx.named('company_map.draft_talk_in')`
    insert into company_draft_work (org_id, run_id, part, data) values (${tx.orgId}, ${runId}, ${talkPart(place)}, ${json(message)}::text::jsonb) on conflict (org_id, run_id, part) do nothing returning 1`
  return rows.length > 0
}
export const TALK = 'talk '
export async function isInTalk(tx: OrgTx, runId: string, place: number): Promise<boolean> {
  const rows = await tx.named('company_map.draft_talk_has')`select 1 from company_draft_work where org_id = ${tx.orgId} and run_id = ${runId} and part = ${talkPart(place)}`
  return rows.length > 0
}
const talkPart = (place: number): string => `${TALK}${String(place).padStart(6, '0')}`
export async function putWork(tx: OrgTx, runId: string, part: string, data: unknown): Promise<void> {
  await tx.named('company_map.draft_work_put')`
    insert into company_draft_work (org_id, run_id, part, data) values (${tx.orgId}, ${runId}, ${part}, ${json(data)}::text::jsonb) on conflict (org_id, run_id, part) do update set data = excluded.data`
}
export async function workOf<T>(tx: OrgTx, runId: string, part: string): Promise<T | null> {
  const [row] = await tx.named('company_map.draft_work')<{ data: T }>`select data from company_draft_work where org_id = ${tx.orgId} and run_id = ${runId} and part = ${part}`
  return row ? row.data : null
}
/** Parts whose names begin with the same text, in the order of their names. */
export async function worksOf<T>(tx: OrgTx, runId: string, begins: string): Promise<{ part: string; data: T }[]> {
  const rows = await tx.named('company_map.draft_works')<{ part: string; data: T }>`select part, data from company_draft_work where org_id = ${tx.orgId} and run_id = ${runId} and starts_with(part, ${begins}) order by part`
  return rows.map((row) => ({ ...row }))
}

// ── questions to a person ────────────────────────────────────────────────────

/** `id`: what an answer names. */
export interface Option { id: string; text: string }
export interface AskedQuestion {
  text: string
  /** What was counted about it, or why the agent asks. */
  because: string
  options: Option[]
  /** For `which_table`: the two tables of this source, as places. */
  source?: string
  first?: string
  other?: string
  /** Why the first one looks better. */
  reasons?: LeadReason[]
  /** For the agent: the call with which it asked. */
  call?: string
  /** DRF-3: sentences of documents that name one of the two tables. Who may open the file reads them. */
  papers?: { fileId: string; quote: string; place: string | null }[]
  /** For `which_number`: the id of a number of the run for each option but the last one. For `limit`: those that it is about. */
  numbers?: string[]
  /** For `limit`: which number of a model it is, and how it is counted, with `{limit}` in the place of what nobody knows. */
  limit?: { number: string; formula: string; where: string | null }
  /** For `limit`, when it is about rows: what the number `like` leaves out, and nobody says it of the others. `numbers`: as the model calls them, the same in each run. */
  rows?: { key: string; numbers: string[]; like: string; table: string; column: string; values: string[] | null }
}
export interface QuestionRow {
  id: string
  asks: 'which_table' | 'agent' | 'which_number' | 'limit'
  question: AskedQuestion
  askedAt: Date
  answer: string | null
  answeredBy: { id: string | null; name: string | null } | null
  answeredAt: Date | null
  isUsed: boolean
}
export async function questionsOf(tx: OrgTx, runId: string): Promise<QuestionRow[]> {
  const rows = await tx.named('company_map.draft_questions')<QuestionRow>`
    select q.id, q.asks, q.question, q.asked_at as "askedAt", q.answer, case when q.answered_at is null then null else jsonb_build_object('id', q.answered_by, 'name', (select u.display_name from users u where u.id = q.answered_by)) end as "answeredBy",
      q.answered_at as "answeredAt", q.is_used as "isUsed"
    from company_draft_questions q where q.org_id = ${tx.orgId} and q.run_id = ${runId} order by q.place`
  return rows.map((row) => ({ ...row }))
}
/** `id`: made before, so that a write whose answer got lost is not a second question. */
export async function putQuestion(tx: OrgTx, runId: string, { id, asks, question, at }: { id: string; asks: QuestionRow['asks']; question: AskedQuestion; at: Date }): Promise<void> {
  await tx.named('company_map.draft_question_in')`
    insert into company_draft_questions (org_id, run_id, id, place, asks, question, asked_at)
    values (${tx.orgId}, ${runId}, ${id}, (select count(*) from company_draft_questions q where q.org_id = ${tx.orgId} and q.run_id = ${runId}), ${asks}, ${json(question)}::text::jsonb, ${at}) on conflict do nothing`
}
/** False: somebody has answered it already. */
export async function answerQuestion(tx: OrgTx, runId: string, id: string, { answer, by, at }: { answer: string; by: string; at: Date }): Promise<boolean> {
  const rows = await tx.named('company_map.draft_answer')`
    update company_draft_questions set answer = ${answer}, answered_by = ${by}, answered_at = ${at} where org_id = ${tx.orgId} and run_id = ${runId} and id = ${id} and answered_at is null returning 1`
  return rows.length > 0
}
export async function answersAreUsed(tx: OrgTx, runId: string, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await tx.named('company_map.draft_answers_used')`update company_draft_questions set is_used = true where org_id = ${tx.orgId} and run_id = ${runId} and id = any(${textArray(ids)}::uuid[])`
}

// ── what it wrote ────────────────────────────────────────────────────────────

/** `part`: what belongs together has the same one, `thing crm public.accounts` or `source crm`. `place`: in this order a person decides on the parts. */
export interface WrittenEntry extends CompanyMapKey { part: string; title: string; place: number }
export async function putEntries(tx: OrgTx, runId: string, entries: readonly WrittenEntry[], at: Date): Promise<void> {
  if (entries.length === 0) return
  await tx.named('company_map.draft_entries_in')`
    insert into company_draft_entries (org_id, run_id, kind, entry_id, part, title, place, written_at)
    select ${tx.orgId}, ${runId}, e.kind, e.id, e.part, e.title, e.place, ${at} from jsonb_to_recordset(${json(entries)}::text::jsonb) as e (kind text, id text, part text, title text, place integer)
    on conflict (org_id, run_id, kind, entry_id) do nothing`
}
/** Entries that belong to another group by now. */
export async function regroup(tx: OrgTx, runId: string, entries: readonly WrittenEntry[]): Promise<void> {
  if (entries.length === 0) return
  await tx.named('company_map.draft_entries_regroup')`
    update company_draft_entries d set part = e.part, title = e.title, place = e.place from jsonb_to_recordset(${json(entries)}::text::jsonb) as e (kind text, id text, part text, title text, place integer)
    where d.org_id = ${tx.orgId} and d.run_id = ${runId} and d.kind = e.kind and d.entry_id = e.id`
}
export async function entriesOfRun(tx: OrgTx, runId: string): Promise<WrittenEntry[]> {
  const rows = await tx.named('company_map.draft_entries')<WrittenEntry>`
    select kind, entry_id as id, part, title, place from company_draft_entries where org_id = ${tx.orgId} and run_id = ${runId} order by place, part, kind, entry_id`
  return rows.map((row) => ({ ...row }))
}

/**
 * What was decided about tables of these sources before, and holds until somebody brings them in: of two with the same things the one that a person did not choose, and what the agent left out of
 * the last whole draft. What it left out of a draft about some areas says nothing about the others.
 */
export async function leftOutBefore(tx: OrgTx, sources: readonly string[], runId: string): Promise<{ source: string; table: string; why: 'agent' | 'same_as'; instead: string | null; said: string | null }[]> {
  const rows = await tx.named('company_map.draft_left_out_before')<{ source: string; table: string; why: 'agent' | 'same_as'; instead: string | null; said: string | null }>`
    with last as (
      select distinct on (s.source_key) s.source_key, r.left_out from company_draft_sources s join company_draft_runs r on r.org_id = s.org_id and r.id = s.run_id
      where s.org_id = ${tx.orgId} and s.source_key = any(${textArray(sources)}) and s.run_id <> ${runId} and r.state = 'done' and r.model is not null and jsonb_array_length(r.about -> 'areas') = 0
      order by s.source_key, r.created_at desc)
    select last.source_key as source, o ->> 'table' as "table", 'agent' as why, null as instead, o ->> 'said' as said from last, jsonb_array_elements(last.left_out) o where o ->> 'source' = last.source_key and o ->> 'why' = 'agent'
    union all (
      select distinct on (q.source, q.first, q.other) q.source, case q.answer when '2' then q.first else q.other end, 'same_as', case q.answer when '2' then q.other else q.first end, null
      from (select a.question ->> 'source' as source, a.question ->> 'first' as first, a.question ->> 'other' as other, a.answer, a.answered_at from company_draft_questions a where a.org_id = ${tx.orgId} and a.run_id <> ${runId} and a.asks = 'which_table' and a.answer in ('1', '2')) q
      where q.source = any(${textArray(sources)}) order by q.source, q.first, q.other, q.answered_at desc)`
  return rows.map((row) => ({ ...row }))
}

// ── the numbers that it found (DRF-2) ────────────────────────────────────────

export async function putNumbers(tx: OrgTx, runId: string, numbers: readonly DraftNumberRow[]): Promise<void> {
  await tx.named('company_map.draft_numbers_put')`update company_draft_runs set numbers = ${json(numbers)}::text::jsonb where org_id = ${tx.orgId} and id = ${runId}`
}
/** What people said in earlier runs about numbers of the same name and about limits, the newest first. */
export async function numbersChosen(tx: OrgTx, runId: string): Promise<QuestionRow[]> {
  const rows = await tx.named('company_map.draft_numbers_chosen')<QuestionRow>`
    select q.id, q.asks, q.question, q.asked_at as "askedAt", q.answer, null as "answeredBy", q.answered_at as "answeredAt", true as "isUsed" from company_draft_questions q
    where q.org_id = ${tx.orgId} and q.run_id <> ${runId} and q.asks in ('which_number', 'limit') and q.answer is not null and q.answer <> ${MAP_DRAFT_UNKNOWN} order by q.answered_at desc limit 200`
  return rows.map((row) => ({ ...row }))
}

// ── the documents that it reads (DRF-3) ──────────────────────────────────────

/** `dated`: `2026-10-01`. */
export interface PaperRow { fileId: string; place: number; state: CompanyMapDraftPaper['state']; dated: string | null; used: number; dropped: number; newer: number }
export async function putPapers(tx: OrgTx, runId: string, papers: readonly Pick<PaperRow, 'fileId' | 'state' | 'dated'>[]): Promise<void> {
  await tx.named('company_map.draft_papers_in')`
    insert into company_draft_papers (org_id, run_id, file_id, place, state, dated)
    select ${tx.orgId}, ${runId}, p.file_id, p.place, p.state, p.dated from jsonb_to_recordset(${json(papers.map(({ fileId, state, dated }, place) => ({ file_id: fileId, place, state, dated })))}::text::jsonb) as p (file_id uuid, place integer, state text, dated date)
    on conflict do nothing`
}
export async function papersOfRun(tx: OrgTx, runId: string): Promise<PaperRow[]> {
  const rows = await tx.named('company_map.draft_papers')<PaperRow>`
    select file_id as "fileId", place, state, dated::text as dated, used, dropped, newer from company_draft_papers where org_id = ${tx.orgId} and run_id = ${runId} order by place`
  return rows.map((row) => ({ ...row }))
}
export async function changePaper(tx: OrgTx, runId: string, { fileId, state, dated, used, dropped, newer }: PaperRow): Promise<void> {
  await tx.named('company_map.draft_paper')`
    update company_draft_papers set state = ${state}, dated = ${dated}::date, used = ${used}, dropped = ${dropped}, newer = ${newer} where org_id = ${tx.orgId} and run_id = ${runId} and file_id = ${fileId}`
}
/** What nobody has read until now stays unread. */
export async function papersStay(tx: OrgTx, runId: string): Promise<void> {
  await tx.named('company_map.draft_papers_later')`update company_draft_papers set state = 'later' where org_id = ${tx.orgId} and run_id = ${runId} and state = 'waiting'`
}
export async function countPapers(tx: OrgTx, runIds: readonly string[]): Promise<Map<string, number>> {
  const rows = await tx.named('company_map.draft_papers_count')<{ id: string; n: number }>`
    select run_id as id, count(*)::int as n from company_draft_papers where org_id = ${tx.orgId} and run_id = any(${textArray(runIds)}::uuid[]) group by run_id`
  return new Map(rows.map(({ id, n }) => [id, n]))
}
export async function dropWork(tx: OrgTx, runId: string, begins: string): Promise<void> {
  await tx.named('company_map.draft_work_drop')`delete from company_draft_work where org_id = ${tx.orgId} and run_id = ${runId} and starts_with(part, ${begins})`
}

// ── by the clock ─────────────────────────────────────────────────────────────

/** Runs that nobody holds though they should go on. */
export async function dueRuns(tx: Tx, orgIds: readonly string[], at: Date, limit: number): Promise<{ orgId: string; id: string }[]> {
  const rows = await tx.named('company_map.draft_due')<{ orgId: string; id: string }>`
    select org_id as "orgId", id from company_draft_runs where state = 'waiting' and next_try_at <= ${at} and (held_until is null or held_until <= ${at}) and org_id = any(${textArray(orgIds)}::uuid[]) order by next_try_at limit ${limit}`
  return rows.map((row) => ({ ...row }))
}
export async function organisationsWithRuns(tx: Tx): Promise<string[]> {
  const rows = await tx.named('company_map.draft_organisations')<{ orgId: string }>`select distinct r.org_id as "orgId" from company_draft_runs r where r.ended_at is null and ${isOpenOrg(tx, tx.fragment`r.org_id`)}`
  return rows.map(({ orgId }) => orgId)
}
/** Runs that only wait for a person, and have done so since before `before`: they go on without the answer. */
export async function unansweredRuns(tx: Tx, orgIds: readonly string[], before: Date, limit: number): Promise<{ orgId: string; id: string }[]> {
  const rows = await tx.named('company_map.draft_unanswered')<{ orgId: string; id: string }>`
    select r.org_id as "orgId", r.id from company_draft_runs r
    where r.state = 'asking' and r.org_id = any(${textArray(orgIds)}::uuid[]) and not exists (select 1 from company_draft_questions q where q.org_id = r.org_id and q.run_id = r.id and q.answer is null and q.asked_at > ${before}) limit ${limit}`
  return rows.map((row) => ({ ...row }))
}
/** Those that ended long ago, and those of which a source is not connected any more: their texts name its tables. */
export async function dropRuns(tx: Tx, before: Date, limit: number): Promise<number> {
  const rows = await tx.named('company_map.draft_drop')`
    delete from company_draft_runs r using (
      select o.org_id, o.id from company_draft_runs o
      where o.ended_at < ${before} or jsonb_array_length(o.about -> 'sources') > (select count(*) from company_draft_sources s where s.org_id = o.org_id and s.run_id = o.id) limit ${limit}
    ) gone where r.org_id = gone.org_id and r.id = gone.id returning 1`
  return rows.length
}
