/** DRF-5 (#2450): answers that somebody called wrong, in the database of the platform (migration 0828_company_wrong_answers.sql says what the rows mean). */
import { createHash } from 'node:crypto'
import { type Change, keyOfChanges } from '@nexgile/agent-ontology/repairs'
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import type { CompanyMapKey, MapRightNumber, MapWrongAbout, MapWrongCause, MapWrongReason, MapWrongState } from '@nexgile/platform-client'
import { isOpenOrg } from '../../authz/halted.ts'
import { textList } from '../../studio/lists.ts'
import { textArray } from '../../text-search/like-words.ts'
import { isVisibleHere, type OpenSources } from '../access.ts'
import type { Plan } from '../ask/store.ts'

const json = (value: unknown): string => JSON.stringify(value)

/** A change that the agent proposes, with what its try gave. */
export interface KeptChange {
  entries: Change[]
  /** The texts of these entries for which it was found, by their digests. */
  of: string[]
  /** With it the answer is the number that was said. Null: nobody said one. */
  fits: boolean | null
  isOfWords: boolean
  /** Questions with known answers that come out right with it and did not before, and the other way round. */
  better: string[]
  worse: string[]
}
export interface WrongRow {
  id: string
  question: string
  questionKey: string
  connectionId: string | null
  plan: Plan
  needs: string[]
  state: MapWrongState
  cause: MapWrongCause | null
  reason: MapWrongReason | null
  sentence: string | null
  entry: CompanyMapKey | null
  change: KeptChange | null
  changeKey: string | null
  timeZone: string
  lookerId: string | null
  model: string | null
  usd: number | null
  rounds: number
  tries: number
  heldBy: string | null
  heldUntil: Date | null
  nextTryAt: Date | null
  createdAt: Date
  proposedAt: Date | null
  endedAt: Date | null
}
export interface SaidRow {
  id: string
  wrongId: string
  person: { id: string; name: string | null }
  about: MapWrongAbout
  question: string
  said: string | null
  right: MapRightNumber | null
  at: Date
  toldState: string | null
}

const columns = (tx: OrgTx): SqlFragment => tx.fragment`
  w.id, w.question, w.question_key as "questionKey", w.connection_id as "connectionId", w.plan, w.needs, w.state, w.cause, w.reason, w.sentence, w.entry, w.change, w.change_key as "changeKey", w.time_zone as "timeZone",
  w.looker_id as "lookerId", w.model, w.usd::float as usd, w.rounds, w.tries, w.held_by as "heldBy", w.held_until as "heldUntil", w.next_try_at as "nextTryAt", w.created_at as "createdAt", w.proposed_at as "proposedAt",
  w.ended_at as "endedAt"`
const ofSaid = (tx: OrgTx): SqlFragment => tx.fragment`
  s.id, s.wrong_id as "wrongId", jsonb_build_object('id', s.person_id, 'name', (select u.display_name from users u where u.id = s.person_id)) as person, jsonb_build_object('kind', s.about_kind, 'id', s.about_id) as about,
  s.question, s.said, case when s.right_is is null then null else jsonb_build_object('is', s.right_is, 'row', s.right_row) end as "right", s.at, s.told_state as "toldState"`

const OPEN_STATES = ['looking', 'found', 'in_map', 'unsure'] as const satisfies readonly MapWrongState[]
export const isOpenState = (state: MapWrongState): boolean => (OPEN_STATES as readonly string[]).includes(state)
const isOpenRow = (tx: OrgTx): SqlFragment => tx.fragment`w.state in ('looking', 'found', 'in_map', 'unsure')`

/** Whoever says something waits for the others, so that the same question is there once. */
export const lockWrong = (tx: OrgTx) => tx.named('map_wrong.lock')`select pg_advisory_xact_lock(hashtextextended(${`map-wrong:${tx.orgId}`}, 0))`

// ── what people said ─────────────────────────────────────────────────────────

export async function saidById(tx: OrgTx, id: string): Promise<SaidRow | null> {
  const [row] = await tx.named('map_wrong.said')<SaidRow>`select ${ofSaid(tx)} from company_wrong_said s where s.org_id = ${tx.orgId} and s.id = ${id}`
  return row ? { ...row } : null
}
/** Everybody who said something of one answer, also where a whole company did. */
export const ALL_VOICES = 20_000
/** The newest first. */
export async function saidOf(tx: OrgTx, wrongIds: readonly string[], most: number): Promise<SaidRow[]> {
  if (wrongIds.length === 0) return []
  const rows = await tx.named('map_wrong.said_of')<SaidRow>`
    select ${ofSaid(tx)} from (select x.*, row_number() over (partition by x.wrong_id order by x.at desc, x.id desc) as place from company_wrong_said x where x.org_id = ${tx.orgId} and x.wrong_id::text = any(${textList(tx, wrongIds)})) s
    where s.place <= ${most} order by s.at desc, s.id desc`
  return rows.map((row) => ({ ...row }))
}
/** How many people said something of each, and how many different numbers they wrote for the same row. */
export async function countSaid(tx: OrgTx, wrongIds: readonly string[]): Promise<Map<string, { people: number; differs: boolean }>> {
  if (wrongIds.length === 0) return new Map()
  const rows = await tx.named('map_wrong.count_said')<{ id: string; people: number; differs: boolean }>`
    select id, sum(people)::int as people, bool_or(numbers > 1) as differs from (
      select s.wrong_id as id, s.question, s.right_row, count(*)::int as people, count(distinct s.right_is)::int as numbers from company_wrong_said s
      where s.org_id = ${tx.orgId} and s.wrong_id::text = any(${textList(tx, wrongIds)}) group by 1, 2, 3) x group by 1`
  return new Map(rows.map(({ id, ...of }) => [id, of]))
}
export interface SaidPage { personId: string; about?: string | undefined; after?: { at: string; id: string } | undefined; limit: number }
export async function pageOfSaid(tx: OrgTx, { personId, about, after, limit }: SaidPage): Promise<SaidRow[]> {
  const rows = await tx.named('map_wrong.said_page')<SaidRow>`
    select ${ofSaid(tx)} from company_wrong_said s where s.org_id = ${tx.orgId} and s.person_id = ${personId} and (${about ?? null}::uuid is null or s.about_id = ${about ?? null}::uuid)
      and (${after?.at ?? null}::timestamptz is null or (s.at, s.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by s.at desc, s.id desc limit ${limit}`
  return rows.map((row) => ({ ...row }))
}
export const openOfPerson = async (tx: OrgTx, personId: string): Promise<number> => (await tx.named('map_wrong.open_of_person')<{ n: number }>`
  select count(*)::int as n from company_wrong_said s join company_wrong_answers w on w.org_id = s.org_id and w.id = s.wrong_id where s.org_id = ${tx.orgId} and s.person_id = ${personId} and ${isOpenRow(tx)}`)[0]!.n
export const openOfAll = async (tx: OrgTx): Promise<number> => (await tx.named('map_wrong.open_of_all')<{ n: number }>`select count(*)::int as n from company_wrong_answers w where w.org_id = ${tx.orgId} and ${isOpenRow(tx)}`)[0]!.n

/** What somebody says once more takes the place of what they said of it before, and has its id from now on. */
export async function putSaid(tx: OrgTx, { id, wrongId, personId, about, question, said, right, at }: { id: string; wrongId: string; personId: string; about: MapWrongAbout; question: string; said: string | null; right: MapRightNumber | null; at: Date }): Promise<void> {
  await tx.named('map_wrong.say')`
    insert into company_wrong_said (org_id, id, wrong_id, person_id, about_kind, about_id, question, said, right_is, right_row, at)
    values (${tx.orgId}, ${id}, ${wrongId}, ${personId}, ${about.kind}, ${about.id}, ${question}, ${said}, ${right?.is ?? null}, ${right?.row ?? null}, ${at})
    on conflict (org_id, wrong_id, person_id) do update set
      id = excluded.id, about_kind = excluded.about_kind, about_id = excluded.about_id, question = excluded.question, said = excluded.said, right_is = excluded.right_is, right_row = excluded.right_row, at = excluded.at, told_state = null`
}
/** What nobody says any more goes with the last one, unless somebody has decided about it already. */
export async function takeBackSaid(tx: OrgTx, { id, wrongId }: Pick<SaidRow, 'id' | 'wrongId'>): Promise<void> {
  await tx.named('map_wrong.take_back')`delete from company_wrong_said where org_id = ${tx.orgId} and id = ${id}`
  await tx.named('map_wrong.take_back_last')`
    delete from company_wrong_answers w where w.org_id = ${tx.orgId} and w.id = ${wrongId} and w.state in ('looking', 'found', 'unsure', 'right') and not exists (select 1 from company_wrong_said s where s.org_id = w.org_id and s.wrong_id = w.id)`
}
export async function toldState(tx: OrgTx, ids: readonly string[], state: MapWrongState): Promise<void> {
  if (ids.length > 0) await tx.named('map_wrong.told')`update company_wrong_said set told_state = ${state} where org_id = ${tx.orgId} and id::text = any(${textList(tx, ids)})`
}

// ── what becomes of it ───────────────────────────────────────────────────────

/** Somebody who looks after the map gets those whose sources they may ask, each of them. */
export const isSeen = (tx: OrgTx, open: OpenSources): SqlFragment => isVisibleHere(tx, open, tx.fragment`w.needs`)

export async function wrongById(tx: OrgTx, id: string, { lock = false, open }: { lock?: boolean; open?: OpenSources } = {}): Promise<WrongRow | null> {
  if (lock) await tx.named('map_wrong.row_lock')`select 1 from company_wrong_answers where org_id = ${tx.orgId} and id = ${id} for update`
  const [row] = await tx.named('map_wrong.one')<WrongRow>`select ${columns(tx)} from company_wrong_answers w where w.org_id = ${tx.orgId} and w.id = ${id} and ${open ? isSeen(tx, open) : tx.fragment`true`}`
  return row ? { ...row } : null
}
export async function wrongByIds(tx: OrgTx, ids: readonly string[]): Promise<WrongRow[]> {
  if (ids.length === 0) return []
  return (await tx.named('map_wrong.some')<WrongRow>`select ${columns(tx)} from company_wrong_answers w where w.org_id = ${tx.orgId} and w.id::text = any(${textList(tx, ids)})`).map((row) => ({ ...row }))
}
export async function openOne(tx: OrgTx, questionKey: string, needs: readonly string[]): Promise<WrongRow | null> {
  const [row] = await tx.named('map_wrong.open_one')<WrongRow>`select ${columns(tx)} from company_wrong_answers w where w.org_id = ${tx.orgId} and w.question_key = ${questionKey} and w.needs = ${textList(tx, needs)} and ${isOpenRow(tx)} for update`
  return row ? { ...row } : null
}
export interface WrongPage { only?: 'open' | 'ended' | undefined; after?: { at: string; id: string } | undefined; limit: number }
/** The newest first. */
export async function pageOfWrong(tx: OrgTx, open: OpenSources, { only, after, limit }: WrongPage): Promise<WrongRow[]> {
  const rows = await tx.named('map_wrong.page')<WrongRow>`
    select ${columns(tx)} from company_wrong_answers w where w.org_id = ${tx.orgId} and ${isSeen(tx, open)} and ${only === undefined ? tx.fragment`true` : only === 'open' ? isOpenRow(tx) : tx.fragment`not ${isOpenRow(tx)}`}
      and (${after?.at ?? null}::timestamptz is null or (w.created_at, w.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by w.created_at desc, w.id desc limit ${limit}`
  return rows.map((row) => ({ ...row }))
}

export async function insertWrong(tx: OrgTx, { id, question, questionKey, connectionId, plan, needs, timeZone, lookerId, at }: Pick<WrongRow, 'id' | 'question' | 'questionKey' | 'connectionId' | 'plan' | 'needs' | 'timeZone'> & { lookerId: string; at: Date }): Promise<void> {
  await tx.named('map_wrong.in')`
    insert into company_wrong_answers (org_id, id, question, question_key, connection_id, plan, needs, state, time_zone, looker_id, next_try_at, created_at)
    values (${tx.orgId}, ${id}, ${question}, ${questionKey}, ${connectionId}, ${json(plan)}::text::jsonb, ${textList(tx, needs)}, 'looking', ${timeZone}, ${lookerId}, ${at}, ${at})`
}
/** It is looked at from the beginning: somebody said more of it, or asked for it. What was found before goes. */
export async function looksAgain(tx: OrgTx, id: string, { lookerId, at }: { lookerId: string; at: Date }): Promise<void> {
  await tx.named('map_wrong.again')`
    update company_wrong_answers set state = 'looking', cause = null, reason = null, sentence = null, entry = null, change = null, change_key = null, looker_id = ${lookerId}, held_by = null, held_until = null, tries = 0, next_try_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
}
export const keyOfChange = ({ entries }: Pick<KeptChange, 'entries'>): string => createHash('sha256').update(keyOfChanges(entries)).digest('hex')
/** The one that proposes the same change already. */
export async function withSameChange(tx: OrgTx, changeKey: string): Promise<WrongRow | null> {
  const [row] = await tx.named('map_wrong.same_change')<WrongRow>`select ${columns(tx)} from company_wrong_answers w where w.org_id = ${tx.orgId} and w.change_key = ${changeKey} and w.state in ('found', 'in_map') for update`
  return row ? { ...row } : null
}
/** What was said of one is said of the other from now on. Somebody who said something of both has one voice, the newer one. */
export async function joinInto(tx: OrgTx, from: string, into: WrongRow, needs: readonly string[]): Promise<void> {
  await tx.named('map_wrong.join_older')`
    delete from company_wrong_said s where s.org_id = ${tx.orgId} and s.wrong_id in (${from}, ${into.id})
      and exists (select 1 from company_wrong_said n where n.org_id = s.org_id and n.wrong_id in (${from}, ${into.id}) and n.person_id = s.person_id and (n.at, n.id) > (s.at, s.id))`
  await tx.named('map_wrong.join')`update company_wrong_said set wrong_id = ${into.id} where org_id = ${tx.orgId} and wrong_id = ${from}`
  await tx.named('map_wrong.join_out')`delete from company_wrong_answers where org_id = ${tx.orgId} and id = ${from}`
  // whoever reads one of them has to be allowed to read the other. When the same words wait there with these sources too, this one is found by its change alone
  const both = textList(tx, [...new Set([...into.needs, ...needs])].sort())
  await tx.named('map_wrong.join_needs')`
    update company_wrong_answers w set needs = ${both}, question_key = case when exists (
      select 1 from company_wrong_answers o where o.org_id = w.org_id and o.id <> w.id and o.question_key = w.question_key and o.needs = ${both} and o.state in ('looking', 'found', 'in_map', 'unsure')) then w.change_key else w.question_key end
    where w.org_id = ${tx.orgId} and w.id = ${into.id}`
}

/** Of these questions with known answers, the ones that somebody sees. */
export async function seenQuestions(tx: OrgTx, open: OpenSources, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  return new Set((await tx.named('map_wrong.seen_questions')<{ id: string }>`select q.id from company_map_questions q where q.org_id = ${tx.orgId} and q.id::text = any(${textList(tx, ids)}) and ${isVisibleHere(tx, open, tx.fragment`q.needs`)}`).map(({ id }) => id))
}

// ── the work ─────────────────────────────────────────────────────────────────

export async function hold(tx: OrgTx, id: string, by: string, until: Date, lookerId: string): Promise<void> {
  await tx.named('map_wrong.hold')`update company_wrong_answers set held_by = ${by}, held_until = ${until}, tries = tries + 1, looker_id = ${lookerId} where org_id = ${tx.orgId} and id = ${id}`
}
/** False: somebody else has it now, or nobody says it any more, and the work ends. */
export async function goesOn(tx: OrgTx, id: string, by: string, until: Date): Promise<boolean> {
  return (await tx.named('map_wrong.goes_on')`update company_wrong_answers set held_until = ${until} where org_id = ${tx.orgId} and id = ${id} and state = 'looking' and held_by = ${by} returning 1`).length > 0
}
export async function addCost(tx: OrgTx, id: string, { model, usd }: { model: string; usd: number | null }): Promise<void> {
  await tx.named('map_wrong.cost')`update company_wrong_answers set model = ${model}, usd = usd + ${usd}::numeric, rounds = rounds + 1 where org_id = ${tx.orgId} and id = ${id}`
}
export async function waits(tx: OrgTx, id: string, by: string, next: Date, tries: number): Promise<void> {
  await tx.named('map_wrong.waits')`update company_wrong_answers set held_by = null, held_until = null, next_try_at = ${next}, tries = ${tries} where org_id = ${tx.orgId} and id = ${id} and held_by = ${by} and state = 'looking'`
}
export interface Outcome {
  state: Extract<MapWrongState, 'found' | 'right' | 'unsure'>
  cause: MapWrongCause | null
  reason: MapWrongReason | null
  sentence: string | null
  entry: CompanyMapKey | null
  change: KeptChange | null
}
/** `by` null: nobody has it, and it ends without a look. */
export async function putOutcome(tx: OrgTx, id: string, by: string | null, { state, cause, reason, sentence, entry, change }: Outcome, at: Date): Promise<boolean> {
  const rows = await tx.named('map_wrong.outcome')`
    update company_wrong_answers set state = ${state}, cause = ${cause}, reason = ${reason}, sentence = ${sentence}, entry = ${entry === null ? null : json(entry)}::text::jsonb, change = ${change === null ? null : json(change)}::text::jsonb,
      change_key = ${change === null ? null : keyOfChange(change)}, held_by = null, held_until = null, next_try_at = null, looked_at = ${at}, ended_at = ${state === 'right' ? at : null}
    where org_id = ${tx.orgId} and id = ${id} and state = 'looking' and (${by}::text is null or held_by = ${by}) returning 1`
  return rows.length > 0
}
/** Somebody put the change beside its entry, approved it, or said no. `by` null: a program saw it. */
export async function putState(tx: OrgTx, id: string, { state, at, by }: { state: Extract<MapWrongState, 'found' | 'in_map' | 'better' | 'refused'>; at: Date; by: string | null }): Promise<void> {
  const isOver = state === 'better' || state === 'refused'
  await tx.named('map_wrong.state')`
    update company_wrong_answers set state = ${state}, proposed_at = ${state === 'in_map' ? at : state === 'found' ? null : tx.fragment`proposed_at`}, ended_at = ${isOver ? at : null}, ended_by = ${isOver ? by : null}, held_by = null, held_until = null, next_try_at = null
    where org_id = ${tx.orgId} and id = ${id}`
}

/** Those whose change waits for somebody, or can have become a part of the map meanwhile. */
export async function withChange(tx: OrgTx, limit: number): Promise<WrongRow[]> {
  return (await tx.named('map_wrong.with_change')<WrongRow>`select ${columns(tx)} from company_wrong_answers w where w.org_id = ${tx.orgId} and w.state in ('found', 'in_map') order by w.created_at limit ${limit}`).map((row) => ({ ...row }))
}

// ── for the clock ────────────────────────────────────────────────────────────

/** Organisations in which one waits for the agent, and those in which a change of one can have been decided. */
export const orgsAtWork = async (tx: Tx): Promise<{ waiting: string[]; withChange: string[] }> => {
  const rows = await tx.named('map_wrong.orgs_at_work')<{ id: string; waits: boolean; changes: boolean }>`
    select w.org_id as id, bool_or(w.state = 'looking') as waits, bool_or(w.state <> 'looking') as changes from company_wrong_answers w
    where w.state in ('looking', 'found', 'in_map') and ${isOpenOrg(tx, tx.fragment`w.org_id`)} group by 1 order by 1`
  return { waiting: rows.filter(({ waits }) => waits).map(({ id }) => id), withChange: rows.filter(({ changes }) => changes).map(({ id }) => id) }
}
export const waiting = async (tx: Tx, orgIds: readonly string[], at: Date, limit: number): Promise<Array<{ orgId: string; id: string }>> =>
  [...(await tx.named('map_wrong.waiting')<{ orgId: string; id: string }>`
    select org_id as "orgId", id from company_wrong_answers where state = 'looking' and next_try_at <= ${at} and (held_until is null or held_until < ${at}) and org_id = any(${textArray(orgIds)}::uuid[]) order by next_try_at limit ${limit}`)]
export async function dropOld(tx: Tx, before: Date, limit: number): Promise<number> {
  return (await tx.named('map_wrong.old')`delete from company_wrong_answers where (org_id, id) in (select org_id, id from company_wrong_answers where ended_at < ${before} limit ${limit}) returning 1`).length
}
