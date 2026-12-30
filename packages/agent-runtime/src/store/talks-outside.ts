/**
 * The conversations of an area in the memory service of another company (REM-1, docs/agents/memory.md): how far each one is on its way there or back,
 * and what others have added to it there. A trigger writes down what is to be sent or deleted, whoever changes a message (migration `talks_outside`).
 */
import { all, one, sqlOf, type AreaTx } from './internal.ts'
import type { Holding } from './memory-service.ts'

/** `on`: they are kept there too. `leaving`: the service deletes what stood there. */
export type TalksState = 'on' | 'leaving'

/** `waits`: something is to be brought there. `goes`: the service is to delete it. */
export type TalkOutsideState = 'waits' | 'there' | 'goes'

export interface TalkOutsideRow {
  conversation: string
  /** One more each time that messages were deleted here, because the service cannot delete a single one. */
  part: number
  personId: string
  state: TalkOutsideState
  news: number
  /** When somebody began to bring it there. Null: it is nowhere else. */
  begunAt: Date | null
  /** The numbers of the messages, and of those with an answer, that the service has shown. */
  saidThere: number[]
  answersThere: number[]
  /** Since then something is on its way there, and nobody has seen it. */
  unsureAt: Date | null
  /** Something went there a second time then, because nobody could see the first one. */
  againAt: Date | null
  keptUntil: Date | null
  tries: number
}

type Raw = Omit<TalkOutsideRow, 'saidThere' | 'answersThere'> & { saidThere: string; answersThere: string }
const asRow = ({ saidThere, answersThere, ...row }: Raw): TalkOutsideRow => ({ ...row, saidThere: JSON.parse(saidThere) as number[], answersThere: JSON.parse(answersThere) as number[] })

/** Waits for the messages that somebody is writing at this moment, as with the entries of the memory. */
const holdWriters = async (tx: AreaTx): Promise<void> => void (await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`memory_service:${tx.area}`}, 0))`)

/** From now on the conversations of the area go to this service too. The same again changes nothing. */
export async function beginTalksOutside(tx: AreaTx, kind: string, at: Date): Promise<void> {
  await holdWriters(tx)
  await sqlOf(tx)`update memory_services set talks = 'on', talks_since = ${at}, talks_found = false, talks_lost = false, talks_away_since = null, talks_away_why = null where area_id = ${tx.area} and kind = ${kind} and state in ('moving', 'used') and talks is distinct from 'on'`
}

/** No conversation goes there any more, and the service deletes those that stand there. */
export async function leaveTalksOutside(tx: AreaTx, kind: string): Promise<void> {
  await holdWriters(tx)
  const sql = sqlOf(tx)
  const rows = await sql<{ id: string }>`update memory_services set talks = 'leaving' where area_id = ${tx.area} and kind = ${kind} and state <> 'over' and talks = 'on' returning id`
  for (const { id } of rows) {
    await sql`delete from talks_outside where area_id = ${tx.area} and service = ${id} and begun_at is null`
    await sql`update talks_outside set state = 'goes', tries = 0, after = null where area_id = ${tx.area} and service = ${id} and state <> 'goes'`
  }
}

/** Puts conversations of before on their way, the newest first. Gives how many it has found: fewer than `most`, and there are no others. */
export async function fillTalksOutside(tx: AreaTx, service: string, most: number): Promise<number> {
  const sql = sqlOf(tx)
  const { count } = one(await sql<{ count: number }>`
    with due as (
      select c.area_id, c.id, c.person_id from conversations c
      where c.area_id = ${tx.area} and c.state <> 'deleting' and c.person_id not like 'try:%' and exists (select from conversation_turns t where t.area_id = c.area_id and t.conversation_id = c.id and (t.answered is not null or t.stopped_at is not null or t.over_at is not null))
        and exists (select from memory_services s where s.area_id = c.area_id and s.id = ${service} and s.talks = 'on')
        and not exists (select from talks_outside o where o.area_id = c.area_id and o.service = ${service} and o.conversation_id = c.id and o.state <> 'goes')
      order by c.last_at desc, c.id limit ${most}
    ), put as (
      insert into talks_outside (area_id, service, conversation_id, part, person_id, state)
      select area_id, ${service}, id, 1 + coalesce((select max(part) from talks_outside o where o.area_id = due.area_id and o.service = ${service} and o.conversation_id = due.id), 0), person_id, 'waits' from due on conflict do nothing
    ) select count(*)::int as count from due`)!
  if (count < most) await sql`update memory_services set talks_found = true where area_id = ${tx.area} and id = ${service} and talks = 'on'`
  return count
}

/** Takes one that has to be brought there, or to be deleted there. Nobody else gets it until then. Null: nothing is due. */
export async function takeTalkOutside(tx: AreaTx, service: string, what: 'waits' | 'goes', { holder, until, now }: Holding): Promise<TalkOutsideRow | null> {
  const sql = sqlOf(tx)
  const row = one(await sql<Raw>`
    with due as (
      select conversation_id, part, begun_at, unsure_at from talks_outside
      where area_id = ${tx.area} and service = ${service} and state = ${what} and (after is null or after <= ${now}) and (held_until is null or held_until <= ${now})
      order by after nulls first, conversation_id desc, part limit 1 for update skip locked
    )
    update talks_outside o set holder = ${holder}, held_until = ${until}, begun_at = coalesce(o.begun_at, ${now}::timestamptz) from due
    where o.area_id = ${tx.area} and o.service = ${service} and o.conversation_id = due.conversation_id and o.part = due.part
    returning o.conversation_id as conversation, o.part, o.person_id as "personId", o.state, o.news, due.begun_at as "begunAt", to_jsonb(o.said_there)::text as "saidThere", to_jsonb(o.answers_there)::text as "answersThere", o.unsure_at as "unsureAt", o.again_at as "againAt", o.kept_until as "keptUntil", o.tries`)
  return row && asRow(row)
}

/** What has become of one that this program holds. */
export interface TalkCarried {
  /** Everything of it is there, as far as `news` of its row knew. */
  isThere?: boolean
  saidThere?: readonly number[]
  answersThere?: readonly number[]
  /** Something goes there now. Null: nothing is on its way any more. */
  unsureAt?: Date | null
  againAt?: Date | null
  /** Nothing of it is there after all, and nothing was sent. */
  isNotBegun?: boolean
  keptUntil?: Date
  after?: Date | null
  isInVain?: boolean
  /** This program goes on with it. */
  goesOn?: boolean
}
type TalkKey = Pick<TalkOutsideRow, 'conversation' | 'part'>

/** False: somebody else has it by now. */
export async function noteTalkOutside(tx: AreaTx, service: string, { conversation, part, news }: TalkKey & Pick<TalkOutsideRow, 'news'>, holder: string, { isThere = false, saidThere, answersThere, unsureAt, againAt, isNotBegun = false, keptUntil, after = null, isInVain = false, goesOn = false }: TalkCarried): Promise<boolean> {
  const numbers = (some: readonly number[] | undefined) => JSON.stringify(some ?? [])
  const rows = await sqlOf(tx)`
    update talks_outside o set
      state = case when ${isThere}::boolean and o.state = 'waits' and o.news = ${news} then 'there' else o.state end,
      said_there = case when ${saidThere !== undefined}::boolean then array(select jsonb_array_elements_text(${numbers(saidThere)}::text::jsonb)::int) else o.said_there end,
      answers_there = case when ${answersThere !== undefined}::boolean then array(select jsonb_array_elements_text(${numbers(answersThere)}::text::jsonb)::int) else o.answers_there end,
      unsure_at = case when ${unsureAt !== undefined}::boolean then ${unsureAt ?? null}::timestamptz else o.unsure_at end,
      again_at = case when ${againAt !== undefined}::boolean then ${againAt ?? null}::timestamptz else o.again_at end,
      begun_at = case when ${isNotBegun}::boolean then null else o.begun_at end,
      kept_until = coalesce(${keptUntil ?? null}::timestamptz, o.kept_until), after = case when o.state = 'goes' and not ${isInVain}::boolean and ${after}::timestamptz is null then null else ${after}::timestamptz end,
      tries = case when ${isInVain}::boolean then o.tries + 1 when ${isThere}::boolean then 0 else o.tries end,
      holder = case when ${goesOn}::boolean then o.holder end, held_until = case when ${goesOn}::boolean then o.held_until end
    where o.area_id = ${tx.area} and o.service = ${service} and o.conversation_id = ${conversation} and o.part = ${part} and o.holder = ${holder} returning o.part`
  return rows.length > 0
}

/** The copy there cannot go on as it is, so another part takes its place. `isGone`: the service has none of it any more. */
export async function renewTalkOutside(tx: AreaTx, service: string, { conversation, part, personId }: TalkKey & Pick<TalkOutsideRow, 'personId'>, holder: string, { isGone }: { isGone: boolean }): Promise<void> {
  const sql = sqlOf(tx)
  const [held] = await sql<{ state: TalkOutsideState }>`select state from talks_outside where area_id = ${tx.area} and service = ${service} and conversation_id = ${conversation} and part = ${part} and holder = ${holder} for update`
  if (!held) return
  if (isGone) await sql`delete from talks_outside where area_id = ${tx.area} and service = ${service} and conversation_id = ${conversation} and part = ${part}`
  else await sql`update talks_outside set state = 'goes', tries = 0, after = null, holder = null, held_until = null where area_id = ${tx.area} and service = ${service} and conversation_id = ${conversation} and part = ${part}`
  // somebody has deleted it here in the meantime
  if (held.state === 'goes') return
  await sql`insert into talks_outside (area_id, service, conversation_id, part, person_id, state) values (${tx.area}, ${service}, ${conversation}, ${part + 1}, ${personId}, 'waits') on conflict do nothing`
}

/** The service has deleted it and does not show it any more. */
export async function dropTalkOutside(tx: AreaTx, service: string, { conversation, part }: TalkKey, holder: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from talks_outside where area_id = ${tx.area} and service = ${service} and conversation_id = ${conversation} and part = ${part} and state = 'goes' and holder = ${holder} returning part`).length > 0
}

/** No conversation of the area stands there any more. False: somebody has said meanwhile that they go there after all, or one is left. */
export async function endTalksOutside(tx: AreaTx, service: string): Promise<boolean> {
  return (await sqlOf(tx)`
    update memory_services set talks = null, talks_since = null, talks_away_since = null, talks_away_why = null where area_id = ${tx.area} and id = ${service} and talks = 'leaving'
      and not exists (select from talks_outside o where o.area_id = memory_services.area_id and o.service = memory_services.id) returning id`).length > 0
}

/** The service is still deleting them, or has not been asked whether any is left. */
export async function hasTalksOutside(tx: AreaTx, service: string): Promise<boolean> {
  return one(await sqlOf(tx)<{ is: boolean }>`select talks is not null as is from memory_services where area_id = ${tx.area} and id = ${service}`)?.is ?? false
}

/** Nobody asks for them any more. Gives how many can stand there still. */
export async function clearTalksOutside(tx: AreaTx, service: string): Promise<number> {
  const sql = sqlOf(tx)
  const rows = await sql<{ is: boolean }>`delete from talks_outside where area_id = ${tx.area} and service = ${service} returning begun_at is not null as is`
  await sql`update memory_services set talks = null, talks_since = null, talks_away_since = null, talks_away_why = null where area_id = ${tx.area} and id = ${service}`
  return rows.filter((row) => row.is).length
}

/** Of those that the service has shown: which ones no row names. `isLater`: some of them can still get a row, so somebody looks once more. */
export async function lostTalksOutside(tx: AreaTx, service: string, shown: ReadonlyArray<{ conversation: string; part: number }>): Promise<{ lost: number[]; isLater: boolean }> {
  const rows = all(await sqlOf(tx)<{ at: number; isLater: boolean }>`
    with shown as materialized (select (e.value->>'conversation') as conversation, (e.value->>'part')::int as part, e.at::int - 1 as at from jsonb_array_elements(${JSON.stringify(shown)}::text::jsonb) with ordinality e(value, at)),
      known as materialized (select lower(conversation_id) as conversation, part, state from talks_outside where area_id = ${tx.area} and service = ${service})
    select s.at, exists (select from known k where k.conversation = s.conversation and k.state = 'waits') as "isLater" from shown s
    where not exists (select from known k where k.conversation = s.conversation and k.part = s.part) order by s.at`)
  return { lost: rows.filter(({ isLater }) => !isLater).map(({ at }) => at), isLater: rows.some(({ isLater }) => isLater) }
}
/** Nothing stands there that no row names. */
export async function noteNoLostTalks(tx: AreaTx, service: string): Promise<void> {
  await sqlOf(tx)`update memory_services set talks_lost = false where area_id = ${tx.area} and id = ${service}`
}

export interface TalksCounts {
  there: number
  waits: number
  goes: number
}
export async function countTalksOutside(tx: AreaTx, service: string): Promise<TalksCounts> {
  return one(await sqlOf(tx)<TalksCounts>`
    select count(*) filter (where state = 'there' and begun_at is not null)::int as there, count(*) filter (where state = 'waits')::int as waits, count(*) filter (where state = 'goes')::int as goes
    from talks_outside where area_id = ${tx.area} and service = ${service}`)!
}
/** So many the service still shows after it was told so often to delete them. */
export async function countKeptTalksOutside(tx: AreaTx, service: string, tries: number): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from talks_outside where area_id = ${tx.area} and service = ${service} and state = 'goes' and tries >= ${tries}`)!.count
}

/** Null: it takes them. True: that is news. */
export async function noteTalksAway(tx: AreaTx, service: string, away: { since: Date; why: string } | null): Promise<boolean> {
  const rows = away
    ? await sqlOf(tx)`update memory_services set talks_away_since = coalesce(talks_away_since, ${away.since}), talks_away_why = ${away.why} where area_id = ${tx.area} and id = ${service} and talks is not null and talks_away_why is distinct from ${away.why} returning id`
    : await sqlOf(tx)`update memory_services set talks_away_since = null, talks_away_why = null where area_id = ${tx.area} and id = ${service} and talks_away_since is not null returning id`
  return rows.length > 0
}

/** A message with its answer, as it goes there. Both are encrypted. */
export interface TurnToCarry {
  number: number
  runId: string
  said: Uint8Array
  saidAt: Date
  answered: Uint8Array | null
  answeredAt: Date | null
}
export interface TalkToCarry {
  caseId: string
  firstRunId: string
  package: string
  agent: string
  until: Date
  /** The first message that is still here. Null: none is. */
  first: { number: number; at: Date } | null
  /** Those whose answer is there, or will not come. */
  turns: TurnToCarry[]
  /** The runs of all its messages, by which its own words are known there. */
  runIds: string[]
}
/** Null: it is deleted, or on its way to be. `known`: what of it the service has, so that nobody reads that again. */
export async function getTalkToCarry(tx: AreaTx, conversation: string, known: { said: readonly number[]; answers: readonly number[] }): Promise<TalkToCarry | null> {
  const sql = sqlOf(tx)
  const row = one(await sql<Pick<TalkToCarry, 'caseId' | 'firstRunId' | 'package' | 'agent' | 'until'>>`select case_id as "caseId", first_run_id as "firstRunId", package, agent, until from conversations where area_id = ${tx.area} and id = ${conversation} and state <> 'deleting'`)
  if (!row) return null
  const runs = all(await sql<{ number: number; runId: string; at: Date }>`select number, run_id as "runId", said_at as at from conversation_turns where area_id = ${tx.area} and conversation_id = ${conversation} order by number`)
  const turns = all(await sql<TurnToCarry>`
    select number, run_id as "runId", said, said_at as "saidAt", answered, answered_at as "answeredAt" from conversation_turns
    where area_id = ${tx.area} and conversation_id = ${conversation} and said <> ''::bytea and (answered is not null or stopped_at is not null or over_at is not null)
      and not (number = any(array(select jsonb_array_elements_text(${JSON.stringify(known.said)}::text::jsonb)::int)) and (answered is null or number = any(array(select jsonb_array_elements_text(${JSON.stringify(known.answers)}::text::jsonb)::int))))
    order by number`)
  return {
    ...row, first: runs[0] ? { number: runs[0].number, at: runs[0].at } : null, runIds: runs.map(({ runId }) => runId),
    turns: turns.map(({ said, answered, ...turn }) => ({ ...turn, said: new Uint8Array(said), answered: answered && new Uint8Array(answered) })),
  }
}

export interface TalkStands extends Pick<TalkOutsideRow, 'conversation' | 'part' | 'personId' | 'state'> {
  service: string
  kind: string
  space: string
  lookedAt: Date | null
}
/** Where the copy of a conversation stands in a service that the area uses. Null: nothing of it is there. */
export async function findTalkOutside(tx: AreaTx, conversation: string): Promise<TalkStands | null> {
  return one(await sqlOf(tx)<TalkStands>`
    select o.conversation_id as conversation, o.part, o.person_id as "personId", o.state, o.service, s.kind, s.space, o.looked_at as "lookedAt"
    from talks_outside o join memory_services s on s.area_id = o.area_id and s.id = o.service
    where o.area_id = ${tx.area} and o.conversation_id = ${conversation} and o.state <> 'goes' and o.begun_at is not null and (o.said_there <> '{}' or o.answers_there <> '{}') and s.talks = 'on' and s.state in ('moving', 'used')
    order by s.state = 'used' desc limit 1`)
}
/** Somebody has asked what others have added. */
export async function noteTalkLookedAt(tx: AreaTx, { service, conversation, part }: Pick<TalkStands, 'service' | 'conversation' | 'part'>, at: Date): Promise<void> {
  await sqlOf(tx)`update talks_outside set looked_at = ${at} where area_id = ${tx.area} and service = ${service} and conversation_id = ${conversation} and part = ${part}`
}

/** What others have added there: its name in the service, and who and what, encrypted. */
export interface HeardRow {
  id: string
  at: Date
  body: Uint8Array
}
/** The names of those that are known already. */
export async function listHeardNames(tx: AreaTx, conversation: string): Promise<Set<string>> {
  return new Set(all(await sqlOf(tx)<{ id: string }>`select id from conversation_heard where area_id = ${tx.area} and conversation_id = ${conversation}`).map(({ id }) => id))
}
/** Gives how many are new. Of a conversation that is being deleted, nothing is kept. */
export async function addHeard(tx: AreaTx, conversation: string, rows: readonly HeardRow[]): Promise<number> {
  const sql = sqlOf(tx)
  const [held] = await sql`select 1 from conversations where area_id = ${tx.area} and id = ${conversation} and state <> 'deleting' for key share`
  let count = 0
  if (held) for (const { id, at, body } of rows) count += (await sql`insert into conversation_heard (area_id, conversation_id, id, at, body) values (${tx.area}, ${conversation}, ${id}, ${at}, ${body}) on conflict do nothing returning id`).length
  return count
}
/** Those that no message has taken along yet, in their order. */
export async function listHeard(tx: AreaTx, conversation: string): Promise<HeardRow[]> {
  return all(await sqlOf(tx)<HeardRow>`select id, at, body from conversation_heard where area_id = ${tx.area} and conversation_id = ${conversation} and body is not null order by at, id`).map((row) => ({ ...row, body: new Uint8Array(row.body) }))
}
/** This message has taken them along: their words stand in it now. False: another one was faster. */
export async function takeHeard(tx: AreaTx, conversation: string, ids: readonly string[], turn: number): Promise<boolean> {
  if (ids.length === 0) return true
  const rows = await sqlOf(tx)`update conversation_heard set body = null, turn = ${turn} where area_id = ${tx.area} and conversation_id = ${conversation} and body is not null and id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))) returning id`
  return rows.length === ids.length
}
