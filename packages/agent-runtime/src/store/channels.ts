/** The chat programs in which people talk with the agents of an area: who is who there, what came in and what goes out (CHN-1). */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import { keepChannelPerson, wantWaitingCards } from './channel-cards.ts'
import type { Encrypted } from './encrypted.ts'
import { getPersonInArea, type PersonInArea } from './inbox.ts'
import { isCalled } from './called.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { deleteTrouble } from './troubles.ts'

/** `not_tried`: nothing was asked of the chat program yet. `login`: it refuses the login of the bot. `away`: it does not answer. */
export type ChannelState = 'not_tried' | 'works' | 'login' | 'away'

export interface ChannelRow {
  kind: string
  state: ChannelState
  stateAt: Date
  /** The name of the bot, and the tenant or workspace in which it is. Null: the chat program has not said it yet. */
  bot: string | null
  place: string | null
  /** Events that came without a right proof. */
  refused: number
  refusedAt: Date | null
  /** When a person wrote there the last time. */
  lastAt: Date | null
}

/** The channels as the settings name them. One that they do not name any more stays with who is who, and is not listed. */
export async function setChannels(tx: AreaTx, kinds: readonly string[], at: Date): Promise<void> {
  const sql = sqlOf(tx)
  await addChannels(tx, kinds, at)
  await sql`update channels set gone_at = ${at}, agreed_by = null, agreed_at = null where area_id = ${tx.area} and gone_at is null and kind not in (select jsonb_array_elements_text(${JSON.stringify(kinds)}::text::jsonb))`
}

/** Those that an area has got while the program works. The others stay as they are: another copy may know more of them by now. */
export async function addChannels(tx: AreaTx, kinds: readonly string[], at: Date): Promise<void> {
  await sqlOf(tx)`
    insert into channels (area_id, kind, state_at) select ${tx.area}, kind, ${at} from jsonb_array_elements_text(${JSON.stringify(kinds)}::text::jsonb) kind order by kind
    on conflict (area_id, kind) do update set gone_at = null where channels.gone_at is not null`
}

/** The same for one of them, that somebody has set up with another bot or taken away. What was known of the bot of before is asked anew. */
export async function setChannel(tx: AreaTx, kind: string, isThere: boolean, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  if (isThere) await sql`insert into channels (area_id, kind, state_at) values (${tx.area}, ${kind}, ${at}) on conflict (area_id, kind) do update set gone_at = null, state = 'not_tried', state_at = ${at}, bot = null, place = null`
  else await sql`update channels set gone_at = ${at}, agreed_by = null, agreed_at = null where area_id = ${tx.area} and kind = ${kind} and gone_at is null`
}

/** The yes of an administrator to a chat program of another company. */
export interface ChannelAgreement {
  kind: string
  by: string
  byName: string
  at: Date
}

export async function listChannelAgreements(tx: AreaTx): Promise<ChannelAgreement[]> {
  return all(await sqlOf(tx)<ChannelAgreement>`
    select c.kind, c.agreed_by as by, shown_name(p) as "byName", c.agreed_at as at from channels c join people p on p.id = c.agreed_by where c.area_id = ${tx.area} and c.gone_at is null order by c.kind`)
}

/** `by`: null takes the yes back. False: it is so already, or the settings name no such channel. */
export async function agreeToChannel(tx: AreaTx, kind: string, by: string | null, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`
    update channels set agreed_by = ${by}, agreed_at = ${by === null ? null : at} where area_id = ${tx.area} and kind = ${kind} and gone_at is null and (agreed_by is null) <> (${by}::text is null) returning kind`).length > 0
}

export async function listChannels(tx: AreaTx): Promise<Array<ChannelRow & { linked: number; people: number }>> {
  return all(await sqlOf(tx)<ChannelRow & { linked: number; people: number }>`
    select c.kind, c.state, c.state_at as "stateAt", c.bot, c.place, c.refused, c.refused_at as "refusedAt", c.last_at as "lastAt",
      (select count(distinct p.person_id)::int from channel_people p where p.area_id = c.area_id and p.kind = c.kind and p.person_id is not null) as linked,
      (select count(distinct r.person_id)::int from area_roles r join people p on p.id = r.person_id where r.area_id = c.area_id and p.deactivated_at is null) as people
    from channels c where c.area_id = ${tx.area} and c.gone_at is null order by c.kind`)
}

/** What the chat program said about the bot, with the name of its tenant where it has one, or why it says nothing. When it takes the login again, the operators have nothing more to do there. True: it is another state than before. */
export async function noteChannelState(tx: AreaTx, kind: string, now: { state: ChannelState; bot?: string; place?: string | null }, at: Date): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update channels set state = ${now.state}, state_at = ${at}, bot = coalesce(${now.bot ?? null}, bot), place = case when ${now.bot ?? null}::text is null then place else ${now.place ?? null} end
    where area_id = ${tx.area} and kind = ${kind} and (state <> ${now.state} or (${now.bot ?? null}::text is not null and (bot, place) is distinct from (${now.bot ?? null}::text, ${now.place ?? null}::text)))
    returning kind`
  if (rows.length > 0 && now.state === 'works') await deleteTrouble(tx, { code: 'channel.login', about: { channel: kind } })
  return rows.length > 0
}

export async function countRefusedEvents(tx: AreaTx, kind: string, count: number, at: Date): Promise<void> {
  await sqlOf(tx)`update channels set refused = refused + ${count}, refused_at = ${at} where area_id = ${tx.area} and kind = ${kind}`
}

// ── who is who ───────────────────────────────────────────────────────────────

export interface ChannelPersonRow {
  id: string
  kind: string
  /** The number of the person in the chat program. */
  outsideId: string
  name: string
  privatePlace: string | null
  personId: string | null
  linkedAt: Date | null
  lastAt: Date
  toldAt: Date | null
  /** In which they have the chat program. Null: nobody knows it yet. */
  language: 'en' | 'de' | null
}

const PERSON = (tx: AreaTx, id: string) => sqlOf(tx)<ChannelPersonRow>`
  select id, kind, outside_id as "outsideId", name, private_place as "privatePlace", person_id as "personId", linked_at as "linkedAt", last_at as "lastAt", told_at as "toldAt", language
  from channel_people where area_id = ${tx.area} and id = ${id}`

/** Somebody wrote there. The number says who it is, so a new name changes nothing but the name. */
export async function seeChannelPerson(tx: AreaTx, seen: { id: string; kind: string; outsideId: string; name: string; privatePlace: string | null; language?: 'en' | 'de'; at: Date }): Promise<ChannelPersonRow> {
  const sql = sqlOf(tx)
  const rows = await sql<ChannelPersonRow>`
    insert into channel_people (area_id, id, kind, outside_id, name, private_place, language, first_at, last_at)
    values (${tx.area}, ${seen.id}, ${seen.kind}, ${seen.outsideId}, ${seen.name}, ${seen.privatePlace}, ${seen.language ?? null}, ${seen.at}, ${seen.at})
    on conflict (area_id, kind, outside_id) do update set name = excluded.name, private_place = coalesce(excluded.private_place, channel_people.private_place), language = coalesce(excluded.language, channel_people.language), last_at = greatest(channel_people.last_at, excluded.last_at)
    returning id, kind, outside_id as "outsideId", name, private_place as "privatePlace", person_id as "personId", linked_at as "linkedAt", last_at as "lastAt", told_at as "toldAt", language`
  await sql`update channels set last_at = ${seen.at} where area_id = ${tx.area} and kind = ${seen.kind} and (last_at is null or last_at < ${seen.at})`
  return rows[0]!
}

/** `hold`: nobody links or unlinks this person to the end of the transaction. */
export async function getChannelPerson(tx: AreaTx, id: string, { hold = false }: { hold?: boolean } = {}): Promise<ChannelPersonRow | null> {
  if (hold) await sqlOf(tx)`select 1 from channel_people where area_id = ${tx.area} and id = ${id} for no key update`
  return one(await PERSON(tx, id))
}

/** Whose account it is that somebody in a chat program has linked. Null: nobody has linked them, or they have never written. */
export async function personOfChannel(tx: AreaTx, kind: string, outsideId: string): Promise<PersonInArea | null> {
  const [found] = await sqlOf(tx)<{ person: string | null }>`select person_id as person from channel_people where area_id = ${tx.area} and kind = ${kind} and outside_id = ${outsideId}`
  return found?.person ? getPersonInArea(tx, found.person) : null
}

export async function keepPrivatePlace(tx: AreaTx, id: string, place: string | null): Promise<void> {
  await sqlOf(tx)`update channel_people set private_place = ${place} where area_id = ${tx.area} and id = ${id}`
}

export async function noteTold(tx: AreaTx, id: string, at: Date): Promise<void> {
  await sqlOf(tx)`update channel_people set told_at = ${at} where area_id = ${tx.area} and id = ${id}`
}

/** From now on, whoever writes with this number is this person. False: they are linked already. */
export async function linkChannelPerson(tx: AreaTx, id: string, personId: string, at: Date): Promise<boolean> {
  const isLinked = (await sqlOf(tx)`update channel_people set person_id = ${personId}, linked_at = ${at}, told_at = null where area_id = ${tx.area} and id = ${id} and person_id is null returning id`).length > 0
  if (isLinked) await wantWaitingCards(tx, { channelPersonId: id }, at)
  return isLinked
}

/** Ends the link, the way to it, what they were talking about and what they would still hear: whoever links next begins anew. The person that it was, or null when there was no link. */
export async function unlinkChannelPerson(tx: AreaTx, id: string, at: Date): Promise<string | null> {
  const sql = sqlOf(tx)
  const row = one(await sql<{ personId: string | null }>`select person_id as "personId" from channel_people where area_id = ${tx.area} and id = ${id} for no key update`)
  if (!row?.personId) return null
  await sql`update channel_people set person_id = null, linked_at = null, told_at = null where area_id = ${tx.area} and id = ${id}`
  // the cards that they have there get no answer any more, and say so. They come before the messages, as with whoever writes a card
  await sql`
    update channel_cards set touches = touches + 1, look_at = '-infinity' where area_id = ${tx.area} and id in (
      select id from channel_cards where area_id = ${tx.area} and channel_person_id = ${id} and state = 'open' order by about_id, id for update)`
  await sql`update channel_offers set ended_at = ${at} where area_id = ${tx.area} and channel_person_id = ${id} and ended_at is null`
  await sql`delete from channel_talks where area_id = ${tx.area} and channel_person_id = ${id}`
  await sql`update channel_events set state = 'done', result = 'unlinked', content = null, key_id = null, next_at = null, ended_at = ${at} where area_id = ${tx.area} and channel_person_id = ${id} and state = 'asked'`
  await sql`update channel_messages set state = 'ended', result = 'unlinked', content = null, key_id = null, next_at = null, ended_at = ${at} where area_id = ${tx.area} and channel_person_id = ${id} and needs_role and state in ('waits', 'sending')`
  return row.personId
}

/** Those whose person was turned off or has no role in the area any more. */
export async function listLinksOfGone(tx: AreaTx): Promise<Array<{ id: string; kind: string; personId: string }>> {
  return all(await sqlOf(tx)<{ id: string; kind: string; personId: string }>`
    select c.id, c.kind, c.person_id as "personId" from channel_people c where c.area_id = ${tx.area} and c.person_id is not null
      and not exists (select 1 from people p join area_roles r on r.person_id = p.id and r.area_id = c.area_id where p.id = c.person_id and p.deactivated_at is null)
    order by c.id limit 500`)
}

/** Those who lose roles of their groups next, because they have not signed in since before `seenBefore`. What they do in a chat program is no sign-in: only there the groups are asked. */
export async function listLinksBeforeEnd(tx: AreaTx, seenBefore: Date): Promise<Array<{ id: string; kind: string; seenAt: Date }>> {
  return all(await sqlOf(tx)<{ id: string; kind: string; seenAt: Date }>`
    select c.id, c.kind, coalesce(p.last_seen_at, p.created_at) as "seenAt" from channel_people c join people p on p.id = c.person_id
    where c.area_id = ${tx.area} and p.deactivated_at is null and coalesce(p.last_seen_at, p.created_at) < ${seenBefore}
      and exists (select 1 from area_roles r where r.area_id = c.area_id and r.person_id = p.id and r.source = 'group')
    order by c.id limit 500`)
}

export interface WhoIsWho {
  id: string
  kind: string
  name: string
  person: { id: string; name: string; email: string | null } | null
  linkedAt: Date | null
  lastAt: Date
}

/** Whoever wrote last comes first. `kinds`: the channels that the settings name. */
export async function listWhoIsWho(tx: AreaTx, by: { kinds: readonly string[]; kind?: string; linked?: boolean; search?: string; personId?: string; after?: { at: Date; id: string }; limit?: number }): Promise<WhoIsWho[]> {
  const part = partOf(tx)
  const search = by.search === undefined ? part`` : part`and (c.name ~ ${lookedForIn(by.search)} or ${isCalled(tx, by.search)})`
  const rows = await sqlOf(tx)<Omit<WhoIsWho, 'person'> & { personId: string | null; personName: string | null; email: string | null }>`
    select c.id, c.kind, c.name, c.linked_at as "linkedAt", c.last_at as "lastAt", p.id as "personId", p.name as "personName", p.email
    from channel_people c left join people p on p.id = c.person_id
    where c.area_id = ${tx.area} and c.kind in (select jsonb_array_elements_text(${JSON.stringify(by.kinds)}::text::jsonb))
      and (${by.kind ?? null}::text is null or c.kind = ${by.kind ?? null}) and (${by.personId ?? null}::text is null or c.person_id = ${by.personId ?? null})
      and (${by.linked ?? null}::boolean is null or (c.person_id is not null) = ${by.linked ?? null})
      ${search}
      and (${by.after?.at ?? null}::timestamptz is null or (c.last_at, c.id) < (${by.after?.at ?? null}, ${by.after?.id ?? ''}))
    order by c.last_at desc, c.id desc limit ${pageSize(by.limit)}`
  return rows.map(({ personId, personName, email, ...row }) => ({ ...row, person: personId === null ? null : { id: personId, name: personName ?? '', email } }))
}

// ── links ────────────────────────────────────────────────────────────────────

export interface ChannelOfferRow {
  id: string
  channelPersonId: string
  kind: string
  /** The tenant or workspace, when it is known. */
  place: string | null
  /** As the chat program names them. */
  name: string
  madeAt: Date
  endsAt: Date
  personId: string | null
  codeHash: string | null
  tries: number
}

/** A new link for this person of the chat program. Those of before are over. */
export async function addChannelOffer(tx: AreaTx, offer: { id: string; channelPersonId: string; tokenHash: string; at: Date; endsAt: Date }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`update channel_offers set ended_at = ${offer.at} where area_id = ${tx.area} and channel_person_id = ${offer.channelPersonId} and ended_at is null`
  await sql`insert into channel_offers (area_id, id, channel_person_id, token_hash, made_at, ends_at) values (${tx.area}, ${offer.id}, ${offer.channelPersonId}, ${offer.tokenHash}, ${offer.at}, ${offer.endsAt})`
}

/** One that still holds at `now`, by its link or by whom it is for. It is held to the end of the transaction. */
export async function getChannelOffer(tx: AreaTx, by: { tokenHash: string } | { channelPersonId: string }, now: Date): Promise<ChannelOfferRow | null> {
  const { tokenHash = null, channelPersonId = null } = by as { tokenHash?: string; channelPersonId?: string }
  return one(await sqlOf(tx)<ChannelOfferRow>`
    select o.id, o.channel_person_id as "channelPersonId", c.kind, h.place, c.name, o.made_at as "madeAt", o.ends_at as "endsAt", o.person_id as "personId", o.code_hash as "codeHash", o.tries
    from channel_offers o join channel_people c on c.area_id = o.area_id and c.id = o.channel_person_id join channels h on h.area_id = c.area_id and h.kind = c.kind
    where o.area_id = ${tx.area} and o.ended_at is null and o.ends_at > ${now} and (${tokenHash}::text is null or o.token_hash = ${tokenHash}) and (${channelPersonId}::text is null or o.channel_person_id = ${channelPersonId})
      and (${tokenHash}::text is not null or ${channelPersonId}::text is not null)
    order by o.made_at desc limit 1 for no key update of o`)
}

/** This person has signed in with the link, and has to write this number to the bot. */
export async function claimChannelOffer(tx: AreaTx, id: string, claim: { personId: string; codeHash: string }): Promise<void> {
  await sqlOf(tx)`update channel_offers set person_id = ${claim.personId}, code_hash = ${claim.codeHash}, tries = 0 where area_id = ${tx.area} and id = ${id}`
}

export async function countOfferTry(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`update channel_offers set tries = tries + 1 where area_id = ${tx.area} and id = ${id}`
}

/** Whether this person has written so many wrong numbers for one link since then. */
export async function hasGuessed(tx: AreaTx, channelPersonId: string, by: { tries: number; since: Date }): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from channel_offers where area_id = ${tx.area} and channel_person_id = ${channelPersonId} and tries >= ${by.tries} and ended_at > ${by.since} limit 1`).length > 0
}

export async function endChannelOffer(tx: AreaTx, id: string, at: Date): Promise<void> {
  await sqlOf(tx)`update channel_offers set ended_at = ${at} where area_id = ${tx.area} and id = ${id} and ended_at is null`
}

// ── what comes in ────────────────────────────────────────────────────────────

/** Keeps an event before anything is done with it. False: it was here before. `from`: nobody works on it earlier. */
export async function keepChannelEvent(tx: AreaTx, event: { id: string; kind: string; key: string; about?: string; place: string | null; sealed: Encrypted; at: Date; from?: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into channel_events (area_id, id, kind, key, about, place, content, key_id, next_at, received_at)
    values (${tx.area}, ${event.id}, ${event.kind}, ${event.key}, ${event.about ?? null}, ${event.place}, ${event.sealed.ciphertext}, ${event.sealed.keyId}, ${event.from ?? event.at}, ${event.at})
    on conflict (area_id, kind, key) do nothing returning id`).length > 0
}

/** An event on which nobody has begun to work, by its key. It is held to the end of the transaction. */
export async function holdNewEvent(tx: AreaTx, by: { kind: string; key: string }): Promise<{ id: string; sealed: Encrypted } | null> {
  const row = one(await sqlOf(tx)<{ id: string } & RawContent>`
    select id, content as ciphertext, key_id as "keyId" from channel_events where area_id = ${tx.area} and kind = ${by.kind} and key = ${by.key} and state = 'waits' and tries = 0 for update`)
  return row && withSealed(row)
}

/** More has come that belongs to it. Nobody works on it before `from`. */
export async function rewriteNewEvent(tx: AreaTx, id: string, sealed: Encrypted, from: Date): Promise<void> {
  await sqlOf(tx)`update channel_events set content = ${sealed.ciphertext}, key_id = ${sealed.keyId}, next_at = ${from} where area_id = ${tx.area} and id = ${id} and state = 'waits' and tries = 0`
}

export interface ChannelEventRow {
  id: string
  kind: string
  /** It has taken the place of the question that it changes. */
  isInstead: boolean
  place: string | null
  channelPersonId: string | null
  sealed: Encrypted
  state: 'waits' | 'asked'
  tries: number
  conversation: string | null
  turn: string | null
  receivedAt: Date
}

type RawContent = { ciphertext: Uint8Array; keyId: string }
const withSealed = <Row extends RawContent>({ ciphertext, keyId, ...row }: Row): Omit<Row, 'ciphertext' | 'keyId'> & { sealed: Encrypted } => ({ ...row, sealed: { ciphertext: new Uint8Array(ciphertext), keyId } })

/**
 * The next event that somebody has to work on, and nobody else gets it until `leaseUntil`. What was written in one place comes in the order in
 * which it was written: a question waits until the one before it was handed to its agent, and an answer until the one before it in the conversation is
 * written down. One of which the place says that a person has to decide something first holds up nothing: that can take days.
 */
export async function takeChannelEvent(tx: AreaTx, now: Date, leaseUntil: Date): Promise<ChannelEventRow | null> {
  const row = one(await sqlOf(tx)<Omit<ChannelEventRow, 'sealed'> & RawContent>`
    update channel_events set next_at = ${leaseUntil}, tries = tries + 1 where area_id = ${tx.area} and id = (
      select e.id from channel_events e where e.area_id = ${tx.area} and e.state <> 'done' and e.next_at <= ${now}
        and not exists (select 1 from channel_events b where b.area_id = e.area_id and b.kind = e.kind and b.place = e.place and b.number < e.number
          and case e.state when 'waits' then b.state = 'waits' else b.state = 'asked' and b.conversation = e.conversation
              and not exists (select 1 from channel_messages m where m.area_id = b.area_id and m.key = 'for_person:' || b.id) end)
      order by e.next_at, e.number limit 1 for update skip locked)
    returning id, kind, coalesce(result = 'instead', false) as "isInstead", place, channel_person_id as "channelPersonId", content as ciphertext, key_id as "keyId", state, tries, conversation, turn, received_at as "receivedAt"`)
  return row && withSealed(row)
}

/** The chat program has said the rest of it, such as where the answer goes. */
export async function completeChannelEvent(tx: AreaTx, id: string, whole: { place: string; sealed: Encrypted }): Promise<void> {
  await sqlOf(tx)`update channel_events set place = ${whole.place}, content = ${whole.sealed.ciphertext}, key_id = ${whole.sealed.keyId} where area_id = ${tx.area} and id = ${id} and state = 'waits'`
}

/** Its agent has it: from now on, somebody looks again and again for the answer. `instead`: of the answer with this number, which nobody waits for any more. */
export async function askedChannelEvent(tx: AreaTx, id: string, asked: { channelPersonId: string; conversation: string; turn: string; nextAt: Date }, instead: string | null = null): Promise<void> {
  await keepChannelPerson(tx, { person: asked.channelPersonId })
  await sqlOf(tx)`
    update channel_events set state = 'asked', tries = 0, channel_person_id = ${asked.channelPersonId}, conversation = ${asked.conversation}, turn = ${asked.turn}, next_at = ${asked.nextAt}
    where area_id = ${tx.area} and id = ${id} and (state = 'waits' or (state = 'asked' and (turn is null or turn = ${instead})))`
}

/** `tries`: only when nobody else has taken it since. */
export async function delayChannelEvent(tx: AreaTx, id: string, nextAt: Date, tries?: number): Promise<void> {
  await sqlOf(tx)`update channel_events set next_at = ${nextAt} where area_id = ${tx.area} and id = ${id} and state <> 'done' and tries = coalesce(${tries ?? null}, tries)`
}

/**
 * Nothing of what was written stays. False: somebody else has ended it already, and nothing may be sent for it a second time. `tries`: also false
 * when somebody else has taken it since.
 */
export async function endChannelEvent(tx: AreaTx, id: string, end: { result: string; channelPersonId?: string; tries?: number; at: Date }): Promise<boolean> {
  await keepChannelPerson(tx, end.channelPersonId === undefined ? { event: id } : { person: end.channelPersonId })
  return (await sqlOf(tx)`
    update channel_events set state = 'done', result = ${end.result}, content = null, key_id = null, next_at = null, ended_at = ${end.at}, channel_person_id = coalesce(${end.channelPersonId ?? null}, channel_person_id)
    where area_id = ${tx.area} and id = ${id} and state <> 'done' and tries = coalesce(${end.tries ?? null}, tries) returning id`).length > 0
}

/** A question that its agent has, or that waits for a word of the person. */
export interface AskedEvent {
  id: string
  sealed: Encrypted
  conversation: string | null
  turn: string | null
}

/** The question that this message was, or that a change of it was. Nobody else does anything with it until `hold`. */
export async function holdQuestion(tx: AreaTx, by: { channelPersonId: string; kind: string; about: string }, hold: Date): Promise<AskedEvent | null> {
  const row = one(await sqlOf(tx)<Omit<AskedEvent, 'sealed'> & RawContent>`
    update channel_events set next_at = greatest(next_at, ${hold}), tries = tries + 1
    where area_id = ${tx.area} and kind = ${by.kind} and (key = ${by.about} or about = ${by.about}) and channel_person_id = ${by.channelPersonId} and state = 'asked'
    returning id, content as ciphertext, key_id as "keyId", conversation, turn`)
  return row && withSealed(row)
}

/** What the conversation of this person in this place has already: their question before the event `id`, by its key, and the numbers of what the bot has said to them there. */
export async function knownOfPlace(tx: AreaTx, at: { kind: string; place: string; channelPersonId: string; id: string }): Promise<{ since: string | null; sent: string[] }> {
  const sql = sqlOf(tx)
  const question = one(await sql<{ key: string }>`
    select coalesce(about, key) as key from channel_events where area_id = ${tx.area} and kind = ${at.kind} and place = ${at.place} and channel_person_id = ${at.channelPersonId} and turn is not null and id <> ${at.id} order by number desc limit 1`)
  const sent = all(await sql<{ outsideId: string }>`select outside_id as "outsideId" from channel_messages where area_id = ${tx.area} and kind = ${at.kind} and place = ${at.place} and channel_person_id = ${at.channelPersonId} and outside_id is not null`)
  return { since: question?.key ?? null, sent: sent.map(({ outsideId }) => outsideId) }
}

/** The questions of this person in this place whose answers are on their way. */
export async function listAskedOf(tx: AreaTx, by: { channelPersonId: string; kind: string; place: string }): Promise<Array<{ id: string; conversation: string; turn: string }>> {
  return all(await sqlOf(tx)<{ id: string; conversation: string; turn: string }>`
    select id, conversation, turn from channel_events where area_id = ${tx.area} and channel_person_id = ${by.channelPersonId} and kind = ${by.kind} and place = ${by.place} and state = 'asked' and turn is not null order by number`)
}

/** One question whose answer is on its way, and whose it is. */
export async function getAsked(tx: AreaTx, id: string): Promise<{ id: string; channelPersonId: string; conversation: string; turn: string } | null> {
  return one(await sqlOf(tx)<{ id: string; channelPersonId: string; conversation: string; turn: string }>`
    select id, channel_person_id as "channelPersonId", conversation, turn from channel_events where area_id = ${tx.area} and id = ${id} and state = 'asked' and turn is not null`)
}

/**
 * A change or a deletion has come before its message, which is over with that: when it comes now, it is an event that was here before. False: somebody
 * has begun to work on the message, or has answered it.
 */
export async function endBeforeItComes(tx: AreaTx, message: { id: string; kind: string; key: string; place: string; result: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into channel_events (area_id, id, kind, key, place, state, result, received_at, ended_at)
    values (${tx.area}, ${message.id}, ${message.kind}, ${message.key}, ${message.place}, 'done', ${message.result}, ${message.at}, ${message.at})
    on conflict (area_id, kind, key) do update set state = 'done', result = excluded.result, content = null, key_id = null, next_at = null, ended_at = excluded.ended_at
      where channel_events.state = 'waits' and channel_events.tries = 0
    returning id`).length > 0
}

/** Another text for a question that still waits for a word of the person. It waits no shorter for that. */
export async function rewriteHeldEvent(tx: AreaTx, id: string, sealed: Encrypted): Promise<void> {
  await sqlOf(tx)`update channel_events set content = ${sealed.ciphertext}, key_id = ${sealed.keyId} where area_id = ${tx.area} and id = ${id} and state = 'asked' and turn is null`
}

/** The question of before is over: from here on, this change of it is a question like every other. */
export async function changeIsSeenTo(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`update channel_events set result = 'instead' where area_id = ${tx.area} and id = ${id} and state <> 'done'`
}

/** The person is known now: what they asked before is answered. Those questions. */
export async function releaseHeldEvents(tx: AreaTx, channelPersonId: string, now: Date): Promise<Array<{ id: string; sealed: Encrypted }>> {
  return all(await sqlOf(tx)<RawContent & { id: string }>`
    update channel_events set state = 'waits', tries = 0, next_at = ${now} where area_id = ${tx.area} and id in (
      select id from channel_events where area_id = ${tx.area} and channel_person_id = ${channelPersonId} and state = 'asked' and turn is null order by id for update) returning id, content as ciphertext, key_id as "keyId"`).map(withSealed)
}

/** It waits until the person has shown who they are, or has said which agent is meant. When that does not come until `until`, it ends. */
export async function holdChannelEvent(tx: AreaTx, id: string, held: { channelPersonId: string; until: Date }): Promise<void> {
  const sql = sqlOf(tx)
  await keepChannelPerson(tx, { person: held.channelPersonId })
  // the question before it was not chosen for: only the last one goes on
  await sql`
    update channel_events o set state = 'done', result = 'no_choice', content = null, key_id = null, next_at = null, ended_at = o.received_at from channel_events n
    where o.area_id = ${tx.area} and n.area_id = o.area_id and n.id = ${id} and o.kind = n.kind and o.place = n.place and o.channel_person_id = ${held.channelPersonId} and o.state = 'asked' and o.turn is null`
  await sql`update channel_events set state = 'asked', channel_person_id = ${held.channelPersonId}, next_at = ${held.until} where area_id = ${tx.area} and id = ${id} and state = 'waits'`
}

/** What waits in this place for a word of this person about the agent. */
export async function findHeldEvent(tx: AreaTx, at: { kind: string; place: string; channelPersonId: string }): Promise<{ id: string; sealed: Encrypted } | null> {
  const row = one(await sqlOf(tx)<RawContent & { id: string }>`
    select id, content as ciphertext, key_id as "keyId" from channel_events where area_id = ${tx.area} and kind = ${at.kind} and place = ${at.place} and channel_person_id = ${at.channelPersonId} and state = 'asked' and turn is null for update skip locked`)
  return row && withSealed(row)
}

/** With which agent this person talks in this place, and in which conversation. */
export async function getChannelTalk(tx: AreaTx, at: { kind: string; place: string; channelPersonId: string }): Promise<{ agent: string; conversation: string } | null> {
  return one(await sqlOf(tx)<{ agent: string; conversation: string }>`select agent, conversation from channel_talks where area_id = ${tx.area} and kind = ${at.kind} and place = ${at.place} and channel_person_id = ${at.channelPersonId}`)
}

export async function putChannelTalk(tx: AreaTx, talk: { kind: string; place: string; channelPersonId: string; agent: string; conversation: string; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into channel_talks (area_id, kind, place, channel_person_id, agent, conversation, last_at) values (${tx.area}, ${talk.kind}, ${talk.place}, ${talk.channelPersonId}, ${talk.agent}, ${talk.conversation}, ${talk.at})
    on conflict (area_id, kind, place, channel_person_id) do update set agent = excluded.agent, conversation = excluded.conversation, last_at = excluded.last_at`
}

/** The next question of this person in this place begins a new conversation, and with several agents they choose again. */
export async function dropChannelTalk(tx: AreaTx, at: { kind: string; place: string; channelPersonId: string }): Promise<void> {
  await sqlOf(tx)`delete from channel_talks where area_id = ${tx.area} and kind = ${at.kind} and place = ${at.place} and channel_person_id = ${at.channelPersonId}`
}

// ── what goes out ────────────────────────────────────────────────────────────

export interface NewChannelMessage {
  id: string
  kind: string
  place: string
  /** What it is for, such as `answer:<event>`. A second one with the same key is not written down. */
  key: string
  channelPersonId: string | null
  /** It says something that only a person with a role in the area may read. */
  needsRole: boolean
  sealed: Encrypted
  at: Date
}

export async function addChannelMessage(tx: AreaTx, message: NewChannelMessage): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into channel_messages (area_id, id, kind, place, key, channel_person_id, needs_role, content, key_id, next_at, created_at)
    values (${tx.area}, ${message.id}, ${message.kind}, ${message.place}, ${message.key}, ${message.channelPersonId}, ${message.needsRole}, ${message.sealed.ciphertext}, ${message.sealed.keyId}, ${message.at}, ${message.at})
    on conflict (area_id, key) do nothing returning id`).length > 0
}

export interface ChannelMessageRow {
  id: string
  kind: string
  place: string
  key: string
  channelPersonId: string | null
  needsRole: boolean
  sealed: Encrypted
  /** Its number there, when it is there with an earlier text. */
  outsideId: string | null
  /** 1, and one more with each other text. */
  version: number
  /** Somebody was sending it, and nobody knows how it ended: it may be there already. */
  mayBeSent: boolean
  tries: number
  createdAt: Date
}

/**
 * The next message to send, and nobody else gets it until `leaseUntil`. In one place, each waits until the one before it was sent or given up,
 * so an answer never overtakes another one.
 */
export async function takeChannelMessage(tx: AreaTx, now: Date, leaseUntil: Date): Promise<ChannelMessageRow | null> {
  const row = one(await sqlOf(tx)<Omit<ChannelMessageRow, 'sealed'> & RawContent>`
    with next as (
      select m.id, m.state as before from channel_messages m where m.area_id = ${tx.area} and m.state in ('waits', 'sending') and m.next_at <= ${now}
        and not exists (select 1 from channel_messages b where b.area_id = m.area_id and b.kind = m.kind and b.place = m.place and b.state in ('waits', 'sending') and b.number < m.number)
      order by m.next_at, m.number limit 1 for update skip locked)
    update channel_messages m set state = 'sending', next_at = ${leaseUntil}, tries = m.tries + 1 from next where m.area_id = ${tx.area} and m.id = next.id
    returning m.id, m.kind, m.place, m.key, m.channel_person_id as "channelPersonId", m.needs_role as "needsRole", m.content as ciphertext, m.key_id as "keyId", m.outside_id as "outsideId", m.version,
      next.before = 'sending' as "mayBeSent", m.tries, m.created_at as "createdAt"`)
  return row && withSealed(row)
}

/** `isOver`: it was given up. */
export async function getChannelMessage(tx: AreaTx, key: string): Promise<{ id: string; isOver: boolean } | null> {
  return one(await sqlOf(tx)<{ id: string; isOver: boolean }>`select id, state = 'ended' as "isOver" from channel_messages where area_id = ${tx.area} and key = ${key} for no key update`)
}

/** Another text for a message that waits, or is there already: then not within a second after the text before. `needsRole`: as in `NewChannelMessage`, when the new text says another thing. */
export async function rewriteChannelMessage(tx: AreaTx, id: string, sealed: Encrypted, at: Date, needsRole?: boolean): Promise<void> {
  await sqlOf(tx)`
    update channel_messages set content = ${sealed.ciphertext}, key_id = ${sealed.keyId}, version = version + 1, result = null, needs_role = coalesce(${needsRole ?? null}, needs_role),
      state = case state when 'sending' then 'sending' else 'waits' end, next_at = coalesce(next_at, greatest(${at}, ended_at + interval '1 second')),
      tries = case when ended_at is null then tries else 0 end, created_at = case when ended_at is null then created_at else ${at} end, ended_at = null
    where area_id = ${tx.area} and id = ${id}`
}

/** What it says is about another question now. */
export async function moveChannelMessage(tx: AreaTx, key: string, to: string): Promise<void> {
  await sqlOf(tx)`update channel_messages set key = ${to} where area_id = ${tx.area} and key = ${key} and not exists (select 1 from channel_messages o where o.area_id = ${tx.area} and o.key = ${to})`
}

/** Later again. `mayBeThere`: nobody knows whether the chat program took it. `counts`: false when it only asked to wait. */
export async function delayChannelMessage(tx: AreaTx, id: string, nextAt: Date, { mayBeThere, counts }: { mayBeThere: boolean; counts: boolean }): Promise<void> {
  await sqlOf(tx)`update channel_messages set state = ${mayBeThere ? 'sending' : 'waits'}, next_at = ${nextAt}, tries = tries - ${counts ? 0 : 1} where area_id = ${tx.area} and id = ${id} and state = 'sending'`
}

/** It is there, or never will be. Its text goes, unless it has got another one since `version`: then that one waits for its second. */
export async function endChannelMessage(tx: AreaTx, { id, version }: Pick<ChannelMessageRow, 'id' | 'version'>, end: { outsideId: string } | { result: string }, at: Date): Promise<void> {
  const [outsideId, result] = 'outsideId' in end ? [end.outsideId, null] : [null, end.result]
  const sql = sqlOf(tx)
  await sql`
    update channel_messages set state = ${result === null ? 'sent' : 'ended'}, outside_id = coalesce(${outsideId}, outside_id), result = ${result}, content = null, key_id = null, next_at = null, ended_at = ${at}
    where area_id = ${tx.area} and id = ${id} and state in ('waits', 'sending') and version = ${version}`
  await sql`
    update channel_messages set state = 'waits', outside_id = coalesce(${outsideId}, outside_id), next_at = ${at}::timestamptz + interval '1 second', tries = 0
    where area_id = ${tx.area} and id = ${id} and state in ('waits', 'sending') and version > ${version}`
}

/** The chat program takes messages again, so what waits goes at once. How many there are. */
export async function hurryChannelMessages(tx: AreaTx, kind: string, now: Date): Promise<number> {
  return (await sqlOf(tx)`update channel_messages set next_at = ${now} where area_id = ${tx.area} and kind = ${kind} and state = 'waits' and next_at > ${now} returning id`).length
}

/** The numbers of old events, sent messages and old links go. A chat program repeats an event for an hour at most. */
export async function deleteOldChannelRows(tx: AreaTx, before: Date): Promise<number> {
  const sql = sqlOf(tx)
  // a row that somebody holds at this moment is of use to them: it goes the next time
  const gone = await Promise.all([
    sql`delete from channel_cards where area_id = ${tx.area} and id in (select id from channel_cards where area_id = ${tx.area} and state = 'closed' and ended_at < ${before} for update skip locked) returning id`,
    sql`delete from channel_offers where area_id = ${tx.area} and id in (select id from channel_offers where area_id = ${tx.area} and ends_at < ${before} for update skip locked) returning id`,
    sql`delete from channel_events where area_id = ${tx.area} and id in (select id from channel_events where area_id = ${tx.area} and state = 'done' and ended_at < ${before} for update skip locked) returning id`,
    // a card can wait for longer, and changes at its end
    sql`
      delete from channel_messages where area_id = ${tx.area} and id in (
        select m.id from channel_messages m where m.area_id = ${tx.area} and m.state in ('sent', 'ended') and m.ended_at < ${before}
          and not exists (select 1 from channel_cards c where c.area_id = m.area_id and c.state = 'open' and m.key = 'card:' || c.id || ':' || c.round) for update of m skip locked) returning id`,
  ])
  return gone.reduce((sum, rows) => sum + rows.length, 0)
}

// ── the secrets of the bots ─────────────────────────────────────────────────

export interface ChannelSecretRow {
  kind: string
  /** `secret`, `certificate` */
  name: string
  changedBy: string
  /** The name of that person. */
  changedByName: string
  changedAt: Date
}

export async function putChannelSecret(tx: AreaTx, secret: { kind: string; name: string; sealed: Encrypted; by: string; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into channel_secrets (area_id, kind, name, ciphertext, key_id, changed_by, changed_at)
    values (${tx.area}, ${secret.kind}, ${secret.name}, ${secret.sealed.ciphertext}, ${secret.sealed.keyId}, ${secret.by}, ${secret.at})
    on conflict (area_id, kind, name) do update set ciphertext = excluded.ciphertext, key_id = excluded.key_id, changed_by = excluded.changed_by, changed_at = excluded.changed_at`
}

export async function dropChannelSecret(tx: AreaTx, kind: string, name: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from channel_secrets where area_id = ${tx.area} and kind = ${kind} and name = ${name} returning name`).length > 0
}

export async function getChannelSecret(tx: AreaTx, kind: string, name: string): Promise<(Encrypted & { changedAt: Date }) | null> {
  const row = one(await sqlOf(tx)<Encrypted & { changedAt: Date }>`select ciphertext, key_id as "keyId", changed_at as "changedAt" from channel_secrets where area_id = ${tx.area} and kind = ${kind} and name = ${name}`)
  return row && { ...row, ciphertext: new Uint8Array(row.ciphertext) }
}

/** Who gave which one, and when. Never the secret itself. */
export async function listChannelSecrets(tx: AreaTx): Promise<ChannelSecretRow[]> {
  return all(await sqlOf(tx)<ChannelSecretRow>`
    select s.kind, s.name, s.changed_by as "changedBy", coalesce(shown_name(p), s.changed_by) as "changedByName", s.changed_at as "changedAt"
    from channel_secrets s left join people p on p.id = s.changed_by where s.area_id = ${tx.area} order by s.kind, s.name`)
}

export interface EncryptedChannelSecret extends Encrypted {
  kind: string
  name: string
}

export async function takeChannelSecrets(tx: AreaTx, { keys, limit, after }: { keys: readonly string[]; limit: number; after: Pick<EncryptedChannelSecret, 'kind' | 'name'> | null }): Promise<EncryptedChannelSecret[]> {
  const rows = await sqlOf(tx)<EncryptedChannelSecret>`
    select kind, name, ciphertext, key_id as "keyId" from channel_secrets
    where area_id = ${tx.area} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb)) and (kind, name) > (${after?.kind ?? ''}, ${after?.name ?? ''})
    order by kind, name limit ${limit} for no key update skip locked`
  return rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}

export async function putChannelSecretKey(tx: AreaTx, { kind, name, ciphertext, keyId }: EncryptedChannelSecret): Promise<void> {
  await sqlOf(tx)`update channel_secrets set ciphertext = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and kind = ${kind} and name = ${name}`
}

// ── another key ──────────────────────────────────────────────────────────────

/** What is encrypted of a channel: an event that waits, or a message that was not sent yet. */
export interface EncryptedChannelText extends Encrypted {
  what: 'channel_event' | 'channel_message'
  id: string
}

export async function takeChannelTexts(tx: AreaTx, { keys, limit, after }: { keys: readonly string[]; limit: number; after: Pick<EncryptedChannelText, 'what' | 'id'> | null }): Promise<EncryptedChannelText[]> {
  const [what, id] = [after?.what ?? '', after?.id ?? '']
  const sql = sqlOf(tx)
  const names = JSON.stringify(keys)
  const events = what > 'channel_event' ? [] : await sql<Encrypted & { id: string }>`
    select id, content as ciphertext, key_id as "keyId" from channel_events where area_id = ${tx.area} and id > ${what === 'channel_event' ? id : ''} and key_id in (select jsonb_array_elements_text(${names}::text::jsonb))
    order by id limit ${limit} for update skip locked`
  const messages = events.length >= limit ? [] : await sql<Encrypted & { id: string }>`
    select id, content as ciphertext, key_id as "keyId" from channel_messages where area_id = ${tx.area} and id > ${what === 'channel_message' ? id : ''} and key_id in (select jsonb_array_elements_text(${names}::text::jsonb))
    order by id limit ${limit - events.length} for update skip locked`
  const rows = (of: EncryptedChannelText['what'], found: ReadonlyArray<Encrypted & { id: string }>) => found.map((row): EncryptedChannelText => ({ what: of, id: row.id, keyId: row.keyId, ciphertext: new Uint8Array(row.ciphertext) }))
  return [...rows('channel_event', events), ...rows('channel_message', messages)]
}

export async function putChannelText(tx: AreaTx, { what, id, ciphertext, keyId }: EncryptedChannelText): Promise<void> {
  if (what === 'channel_event') await sqlOf(tx)`update channel_events set content = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and id = ${id} and content is not null`
  else await sqlOf(tx)`update channel_messages set content = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and id = ${id} and content is not null`
}
