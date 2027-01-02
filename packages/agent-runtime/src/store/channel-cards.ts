/**
 * Approvals and questions in the chat programs of an area (CHN-5): who gets a card for what, and what became of it. A card is wanted in the transaction
 * that asks somebody, and looked at again by every one that changes what it is about. `src/channels/cards.ts` makes them.
 */
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { isHeldBack } from './away.ts'
import type { InboxKind, NoticeKind } from './inbox.ts'

/** So long a card may be on its way before the email goes out after all. */
export const CARD_COMES_MS = 2 * 60_000
/** The words that ask somebody. All others tell something, and stay emails. */
export const ASKING: readonly NoticeKind[] = ['asked', 'remind', 'stand_in']

export interface CardRow {
  id: string
  /** Of the chat program. */
  kind: string
  channelPersonId: string
  /** Whom it is for. */
  personId: string
  about: InboxKind
  aboutId: string
  state: 'open' | 'closed'
  /** More than `round`: a new message is due. */
  wanted: number
  round: number
  version: number
  mark: string | null
  shown: string | null
  hasLooked: boolean
  touches: number
  takes: number
  tries: number
  askedAt: Date
}

const COLUMNS = (tx: AreaTx) => partOf(tx)`
  c.id, c.kind, c.channel_person_id as "channelPersonId", c.person_id as "personId", c.about, c.about_id as "aboutId", c.state, c.wanted, c.round, c.version, c.mark, c.shown,
  c.has_looked as "hasLooked", c.touches, c.takes, c.tries, c.asked_at as "askedAt"`

/** The key of the message that shows a card. */
export const cardKey = (id: string, round: number): string => `card:${id}:${round}`

/** The chat programs of the area in which people may answer. What may be answered there may have changed too, so every card is looked at. */
export async function setAskingChannels(tx: AreaTx, kinds: readonly string[], at: Date): Promise<void> {
  const changed = all(await sqlOf(tx)<{ kind: string; asks: boolean }>`
    update channels set asks = not asks where area_id = ${tx.area} and asks <> (kind = any(array(select jsonb_array_elements_text(${JSON.stringify(kinds)}::text::jsonb)))) returning kind, asks`)
  await touchAllCards(tx)
  for (const { kind, asks } of changed) await (asks ? wantWaitingCards(tx, { kind }, at) : mailInstead(tx, { kind }, at))
}

/** Cards for what waits already, once people may answer there, or once somebody has shown who they are. It looks at everything that is open. */
export async function wantWaitingCards(tx: AreaTx, of: { kind: string } | { channelPersonId: string }, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  const [kind, person] = 'kind' in of ? [of.kind, null] : [null, of.channelPersonId]
  const known = await sql`select 1 from channel_people where area_id = ${tx.area} and person_id is not null and (${kind}::text is null or kind = ${kind}) and (${person}::text is null or id = ${person}) limit 1`
  if (known.length === 0) return
  await sql`
    insert into channel_cards (area_id, id, kind, channel_person_id, person_id, about, about_id, look_at, asked_at)
    select c.area_id, gen_random_uuid()::text, c.kind, c.id, c.person_id, n.about, n.about_id, ${at}, min(n.created_at)
    from channel_people c join channels h on h.area_id = c.area_id and h.kind = c.kind and h.asks and h.gone_at is null
      join notices n on n.area_id = c.area_id and n.person_id = c.person_id and n.kind = any(array(select jsonb_array_elements_text(${JSON.stringify(ASKING)}::text::jsonb)))
    where c.area_id = ${tx.area} and (${kind}::text is null or c.kind = ${kind}) and (${person}::text is null or c.id = ${person})
      and ((n.about = 'approval' and exists (select 1 from approvals a where a.area_id = n.area_id and a.id = n.about_id and a.state = 'open'))
        or (n.about = 'question' and exists (select 1 from questions q where q.area_id = n.area_id and q.id = n.about_id and q.state = 'open')))
    group by c.area_id, c.kind, c.id, c.person_id, n.about, n.about_id order by n.about_id, c.id
    on conflict (area_id, about_id, channel_person_id) do update
      set wanted = channel_cards.round + 1, person_id = excluded.person_id, state = 'open', result = null, ended_at = null, look_at = excluded.look_at, touches = channel_cards.touches + 1, tries = 0
      where channel_cards.state = 'closed'`
}

/** Whoever had a card there, and has no other one, gets the email after all. Whether somebody still waits for them is looked up when it is sent. */
export async function mailInstead(tx: AreaTx, of: { kind: string } | { cardId: string }, at: Date): Promise<void> {
  const [kind, card] = 'kind' in of ? [of.kind, null] : [null, of.cardId]
  await sqlOf(tx)`
    update notices n set ended_at = null, result = null, next_at = ${at}, tries = 0
    from channel_cards c
    where n.area_id = ${tx.area} and n.result = 'in_chat' and c.area_id = n.area_id and c.about_id = n.about_id and c.person_id = n.person_id
      and (${kind}::text is null or c.kind = ${kind}) and (${card}::text is null or c.id = ${card})
      and not exists (select 1 from channel_cards o join channels h on h.area_id = o.area_id and h.kind = o.kind and h.asks and h.gone_at is null
        where o.area_id = n.area_id and o.about_id = n.about_id and o.person_id = n.person_id and o.id <> c.id and o.state = 'open')`
}

/** Those who are asked get a card in each chat program in which they have shown who they are, and one that they have already comes anew. */
export async function wantCards(tx: AreaTx, asked: ReadonlyArray<{ about: InboxKind; id: string; person: string }>, at: Date): Promise<void> {
  if (asked.length === 0) return
  await sqlOf(tx)`
    insert into channel_cards (area_id, id, kind, channel_person_id, person_id, about, about_id, look_at, asked_at)
    select c.area_id, gen_random_uuid()::text, c.kind, c.id, c.person_id, a.about, a.id, ${at}, ${at}
    from jsonb_to_recordset(${JSON.stringify(asked)}::text::jsonb) as a (about text, id text, person text)
      join channel_people c on c.area_id = ${tx.area} and c.person_id = a.person
      join channels h on h.area_id = c.area_id and h.kind = c.kind and h.asks and h.gone_at is null
    order by a.id, c.id
    on conflict (area_id, about_id, channel_person_id) do update
      set wanted = channel_cards.round + 1, person_id = excluded.person_id, state = 'open', result = null, ended_at = null, look_at = excluded.look_at, asked_at = excluded.asked_at, touches = channel_cards.touches + 1, tries = 0`
}

/** Something has changed about it: whoever has a card for it sees that in a moment. One that is not made yet stays for its own time. */
export async function touchCards(tx: AreaTx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  await sqlOf(tx)`
    update channel_cards set touches = touches + 1, look_at = case when round = 0 then look_at else '-infinity' end
    where area_id = ${tx.area} and id in (
      select id from channel_cards where area_id = ${tx.area} and state = 'open' and about_id = any(array(select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))) order by about_id, id for update)`
}

/** It waits for people again: also whoever had been told that it waits for them no more sees that. */
export async function wakeCards(tx: AreaTx, aboutId: string): Promise<void> {
  await sqlOf(tx)`
    update channel_cards set touches = touches + 1, look_at = '-infinity' where area_id = ${tx.area} and id in (
      select id from channel_cards where area_id = ${tx.area} and about_id = ${aboutId} and ((state = 'open' and round > 0) or result = 'not_asked') order by id for update)`
}

/** The same for all of them, such as after the roles of people have changed. Whoever was not asked any more may be asked again. */
export async function touchAllCards(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`
    update channel_cards set touches = touches + 1, look_at = '-infinity'
    where area_id = ${tx.area} and id in (select id from channel_cards where area_id = ${tx.area} and ((state = 'open' and round > 0) or result = 'not_asked') order by about_id, id for update)`
}

/** Somebody has pressed a button that should not be there any more: its message is written once more. */
export async function touchCard(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`update channel_cards set touches = touches + 1, look_at = '-infinity', shown = null where area_id = ${tx.area} and id = ${id}`
}

/** The next card that somebody has to look at, and nobody else gets it until `leaseUntil`. A new one waits until its person is back. */
export async function takeCard(tx: AreaTx, now: Date, leaseUntil: Date): Promise<CardRow | null> {
  return one(await sqlOf(tx)<CardRow>`
    update channel_cards c set look_at = ${leaseUntil}, takes = takes + 1, tries = tries + 1 where area_id = ${tx.area} and id = (
      select id from channel_cards where area_id = ${tx.area} and look_at <= ${now} and not (wanted > round and ${isHeldBack(tx, partOf(tx)`person_id`, now)}) order by look_at, asked_at limit 1 for update skip locked)
    returning ${COLUMNS(tx)}`)
}

/** `hold`: nobody else changes it to the end of the transaction. */
export async function getCard(tx: AreaTx, id: string, { hold = false }: { hold?: boolean } = {}): Promise<CardRow | null> {
  const sql = sqlOf(tx)
  if (hold) await sql`select 1 from channel_cards where area_id = ${tx.area} and id = ${id} for update`
  return one(await sql<CardRow>`select ${COLUMNS(tx)} from channel_cards c where c.area_id = ${tx.area} and c.id = ${id}`)
}

/**
 * Everybody holds the person first, and then what belongs to them: whoever deletes the person takes all of it along. So each change of an event or a card
 * asks for its person before the row, because the message that goes out with it names them. `of`: the person, or the row that says who it is.
 */
export async function keepChannelPerson(tx: AreaTx, of: { person: string } | { event: string } | { card: string }): Promise<void> {
  const { person = null, event = null, card = null } = of as { person?: string; event?: string; card?: string }
  await sqlOf(tx)`
    select 1 from channel_people where area_id = ${tx.area} and id = coalesce(${person}::text,
      (select channel_person_id from channel_events where area_id = ${tx.area} and id = ${event}::text), (select channel_person_id from channel_cards where area_id = ${tx.area} and id = ${card}::text)) for key share`
}

/** How a card is after somebody has looked at it. `closed`: why, as a word. */
export type CardNow = { round: number; version: number; mark: string | null; shown: string | null; hasLooked: boolean } & ({ closed: string } | { lookAgainAt: Date })

/**
 * Writes down what a card says now. False: another program has it since, or somebody has pressed a button of it, and what goes with it must not hold.
 * What was touched in the meantime is looked at once more.
 */
export async function putCard(tx: AreaTx, { id, takes, version, touches, wanted }: Pick<CardRow, 'id' | 'takes' | 'version' | 'touches' | 'wanted'>, now: CardNow, at: Date): Promise<boolean> {
  const closed = 'closed' in now ? now.closed : null
  const lookAt = 'closed' in now ? null : now.lookAgainAt
  await keepChannelPerson(tx, { card: id })
  return (await sqlOf(tx)`
    update channel_cards set takes = takes + 1, round = ${now.round}, version = ${now.version}, mark = ${now.mark}, shown = ${now.shown}, has_looked = ${now.hasLooked}, tries = 0,
      wanted = greatest(wanted, ${now.round}), sent_at = case when ${now.round} > round then ${at}::timestamptz else sent_at end,
      state = case when ${closed}::text is null or wanted > ${wanted} then 'open' else 'closed' end, result = case when wanted > ${wanted} then null else ${closed}::text end,
      ended_at = case when ${closed}::text is null or wanted > ${wanted} then null else ${at}::timestamptz end,
      look_at = case when touches = ${touches} and (${closed}::text is not null or wanted <= ${now.round}) then ${lookAt}::timestamptz else '-infinity' end
    where area_id = ${tx.area} and id = ${id} and takes = ${takes} and version = ${version} returning id`).length > 0
}

/** Later once more, when nobody else has taken it since. */
export async function delayCard(tx: AreaTx, { id, takes }: Pick<CardRow, 'id' | 'takes'>, lookAt: Date): Promise<void> {
  await sqlOf(tx)`update channel_cards set look_at = ${lookAt} where area_id = ${tx.area} and id = ${id} and takes = ${takes} and look_at > '-infinity'`
}

/** So many new cards this person got since. */
export async function countCardsSince(tx: AreaTx, channelPersonId: string, since: Date): Promise<number> {
  const [row] = await sqlOf(tx)<{ n: number }>`select count(*)::int as n from channel_cards where area_id = ${tx.area} and channel_person_id = ${channelPersonId} and sent_at > ${since}`
  return row!.n
}

/** Which of these a person has before them in a chat program. They need no email about it. */
export async function listInChat(tx: AreaTx, personId: string, aboutIds: readonly string[]): Promise<Set<string>> {
  if (aboutIds.length === 0) return new Set()
  const rows = all(await sqlOf(tx)<{ aboutId: string }>`
    select distinct c.about_id as "aboutId" from channel_cards c join channels h on h.area_id = c.area_id and h.kind = c.kind and h.asks and h.gone_at is null
      join channel_messages m on m.area_id = c.area_id and m.key = 'card:' || c.id || ':' || c.round
    where c.area_id = ${tx.area} and c.person_id = ${personId} and c.state = 'open' and c.wanted = c.round and m.outside_id is not null and m.state <> 'ended'
      and c.about_id = any(array(select jsonb_array_elements_text(${JSON.stringify(aboutIds)}::text::jsonb)))`)
  return new Set(rows.map(({ aboutId }) => aboutId))
}
