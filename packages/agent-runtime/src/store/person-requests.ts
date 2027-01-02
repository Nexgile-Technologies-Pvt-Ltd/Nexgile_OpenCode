/**
 * What people ask about their own data, from the day it came to the day it was done (GRD-2, docs/agents/requests-of-people.md), and where in this area
 * something of them was found. Who asks, and what is looked for, is encrypted here and opened by `../person-requests` alone. The texts that are read on the way
 * to find somebody are given back page by page, and nothing of them is written down.
 */
import { type RequestAnswer, type RequestKind, type RequestLaw, type RequestsOfDay, type RequestWhy, TOLD_REQUESTS_OF_A_DAY, type ToldRequest } from '@nexgile/agent-spec/content-rules'
import type { Json, JsonObject } from '../contracts/index.ts'
import type { Encrypted, TakeOptions } from './encrypted.ts'
import type { EventMessageRow } from './event-addresses.ts'
import { all, type AreaTx, one, pageSize, partOf, sqlOf } from './internal.ts'

export const CAME_BY = ['letter', 'email', 'phone', 'page', 'in_person', 'agent'] as const
export type CameBy = (typeof CAME_BY)[number]
export const PROVEN_HOW = ['signed_in', 'known_contact', 'paper', 'in_person', 'agent_paper'] as const
export type ProvenHow = (typeof PROVEN_HOW)[number]
/** The places in which the program looks and deletes by itself. */
export const FIND_PLACES = ['cases', 'memory', 'kept', 'bases', 'channels', 'messages', 'starts'] as const
export type FindPlace = (typeof FIND_PLACES)[number]
export const FIND_STATES = ['found', 'delete', 'gone', 'right', 'stays', 'not_them'] as const
export type FindState = (typeof FIND_STATES)[number]
export type FindWhy = 'open' | 'held' | 'away' | 'outside' | 'record'
export type RequestState = 'open' | 'answered' | 'over'
export type RequestWork = 'look' | 'delete'

export interface PersonRequestRow {
  number: number
  what: RequestKind
  laws: RequestLaw[]
  cameOn: string
  cameBy: CameBy
  /** Null: the request is over. */
  who: Encrypted | null
  dueOn: string
  wasDueOn: string | null
  provenHow: ProvenHow | null
  provenAt: Date | null
  state: RequestState
  answer: RequestAnswer | null
  why: RequestWhy | null
  words: string | null
  answeredOn: string | null
  doneOn: string | null
  places: JsonObject
  work: RequestWork | null
  tries: number
  after: Date | null
  version: number
  notedBy: string
  notedAt: Date
  changedAt: Date
}
type Raw = Omit<PersonRequestRow, 'who' | 'laws' | 'places'> & { who: Uint8Array | null; keyId: string | null; laws: string; places: string }
const rowOf = ({ who, keyId, laws, places, ...row }: Raw): PersonRequestRow => ({
  ...row, laws: JSON.parse(laws) as RequestLaw[], places: JSON.parse(places) as JsonObject, who: who && keyId !== null ? { ciphertext: new Uint8Array(who), keyId } : null,
})
const columns = (tx: AreaTx) => partOf(tx)`
  number, what, laws::text as laws, to_char(came_on, 'YYYY-MM-DD') as "cameOn", came_by as "cameBy", who, key_id as "keyId", to_char(due_on, 'YYYY-MM-DD') as "dueOn", to_char(was_due_on, 'YYYY-MM-DD') as "wasDueOn",
  proven_how as "provenHow", proven_at as "provenAt", state, answer, why, words, to_char(answered_on, 'YYYY-MM-DD') as "answeredOn", to_char(done_on, 'YYYY-MM-DD') as "doneOn", places::text as places, work, tries, after, version,
  noted_by as "notedBy", noted_at as "notedAt", changed_at as "changedAt"`

export interface NewPersonRequest extends Pick<PersonRequestRow, 'what' | 'laws' | 'cameOn' | 'cameBy' | 'dueOn' | 'places' | 'notedBy'> {
  /** Of the form that somebody has sent: twice the same is one request. */
  key: string
  who(number: number): Encrypted
  at: Date
}
/** The caller holds the area (`holdArea`), so two at the same moment get two numbers. `isNew` false: this form was here before. */
export async function addPersonRequest(tx: AreaTx, { key, what, laws, cameOn, cameBy, dueOn, places, notedBy, who, at }: NewPersonRequest): Promise<{ number: number; isNew: boolean }> {
  const sql = sqlOf(tx)
  const before = one(await sql<{ number: number }>`select number from person_requests where area_id = ${tx.area} and key = ${key}::uuid`)
  if (before) return { number: before.number, isNew: false }
  const number = one(await sql<{ next: number }>`select coalesce(max(number), 0) + 1 as next from person_requests where area_id = ${tx.area}`)!.next
  const { ciphertext, keyId } = who(number)
  await sql`
    insert into person_requests (area_id, number, key, what, laws, came_on, came_by, who, key_id, due_on, places, noted_by, noted_at, changed_at)
    values (${tx.area}, ${number}, ${key}::uuid, ${what}, ${JSON.stringify(laws)}::text::jsonb, ${cameOn}::text::date, ${cameBy}, ${ciphertext}, ${keyId}, ${dueOn}::text::date, ${JSON.stringify(places)}::text::jsonb, ${notedBy}, ${at}, ${at})`
  return { number, isNew: true }
}

export async function getPersonRequest(tx: AreaTx, number: number, { hold = false }: { hold?: boolean } = {}): Promise<PersonRequestRow | null> {
  const found = one(await sqlOf(tx)<Raw>`select ${columns(tx)} from person_requests where area_id = ${tx.area} and number = ${number} ${hold ? partOf(tx)`for no key update` : partOf(tx)``}`)
  return found && rowOf(found)
}

export interface RequestsAsked {
  /** `open`: whoever asked still waits for something. */
  state?: 'open' | 'over' | null
  what?: RequestKind | null
  /** Behind this one, in the order of the list. */
  after?: { day: string; number: number } | null
  limit?: number
}
/** Those that are open, what is due first in front; or those that are over, what was done last in front. */
export async function listPersonRequests(tx: AreaTx, { state = 'open', what = null, after = null, limit }: RequestsAsked = {}): Promise<PersonRequestRow[]> {
  const part = partOf(tx)
  const kind = part`(${what}::text is null or what = ${what})`
  const rows = state === 'over'
    ? await sqlOf(tx)<Raw>`
      select ${columns(tx)} from person_requests where area_id = ${tx.area} and state = 'over' and ${kind}
        and (${after?.day ?? null}::text is null or (done_on, number) < (${after?.day ?? null}::text::date, ${after?.number ?? null}::int))
      order by done_on desc, number desc limit ${pageSize(limit, 1001)}`
    : await sqlOf(tx)<Raw>`
      select ${columns(tx)} from person_requests where area_id = ${tx.area} and state <> 'over' and ${kind}
        and (${after?.day ?? null}::text is null or (due_on, number) > (${after?.day ?? null}::text::date, ${after?.number ?? null}::int))
      order by due_on, number limit ${pageSize(limit, 1001)}`
  return all(rows).map(rowOf)
}

/** Those that came before the end of this time and were not over before it began, by their numbers. Both days count. */
export async function listRequestsOfTime(tx: AreaTx, { from, to }: { from: string; to: string }, { after, limit }: { after: number; limit: number }): Promise<PersonRequestRow[]> {
  return all(await sqlOf(tx)<Raw>`
    select ${columns(tx)} from person_requests where area_id = ${tx.area} and number > ${after} and came_on <= ${to}::text::date and (done_on is null or done_on >= ${from}::text::date)
    order by number limit ${pageSize(limit, 1000)}`).map(rowOf)
}

/** How many wait for something, and how many of them for longer than their law allows. `today`: the day that it is in the area. */
export async function countPersonRequests(tx: AreaTx, today: string): Promise<{ open: number; late: number; over: number }> {
  return one(await sqlOf(tx)<{ open: number; late: number; over: number }>`
    select (count(*) filter (where state <> 'over'))::int as open, (count(*) filter (where state = 'open' and due_on < ${today}::text::date))::int as late, (count(*) filter (where state = 'over'))::int as over
    from person_requests where area_id = ${tx.area}`)!
}

/** What wants an answer until this day, or should have had one: the oldest first. */
export async function listRequestsDue(tx: AreaTx, until: string): Promise<Array<Pick<PersonRequestRow, 'number' | 'what' | 'dueOn'>>> {
  return all(await sqlOf(tx)<Pick<PersonRequestRow, 'number' | 'what' | 'dueOn'>>`
    select number, what, to_char(due_on, 'YYYY-MM-DD') as "dueOn" from person_requests where area_id = ${tx.area} and state = 'open' and due_on <= ${until}::text::date order by due_on, number limit 100`)
}

/** The next request is mostly of the same laws. */
export async function lawsOfNewestRequest(tx: AreaTx): Promise<RequestLaw[]> {
  const row = one(await sqlOf(tx)<{ laws: string }>`select laws::text as laws from person_requests where area_id = ${tx.area} order by number desc limit 1`)
  return row ? (JSON.parse(row.laws) as RequestLaw[]) : []
}

export type RequestChange = Partial<Pick<PersonRequestRow, 'dueOn' | 'wasDueOn' | 'provenHow' | 'provenAt' | 'state' | 'answer' | 'why' | 'words' | 'answeredOn' | 'doneOn' | 'work' | 'places'> & { who: Encrypted }>
/** The caller holds the row. Without `work` what the program does goes on as before; with one it begins at once. */
export async function changePersonRequest(tx: AreaTx, number: number, change: RequestChange, at: Date): Promise<void> {
  const part = partOf(tx)
  const has = (name: keyof RequestChange): boolean => Object.hasOwn(change, name)
  const text = (name: keyof RequestChange): string | null => (change[name] ?? null) as string | null
  const day = (name: 'dueOn' | 'wasDueOn' | 'answeredOn' | 'doneOn', column: ReturnType<typeof part>) => (has(name) ? part`${text(name)}::text::date` : column)
  const word = (name: 'provenHow' | 'state' | 'answer' | 'why' | 'words', column: ReturnType<typeof part>) => (has(name) ? part`${text(name)}::text` : column)
  await sqlOf(tx)`
    update person_requests set version = version + 1, changed_at = ${at},
      due_on = ${day('dueOn', part`due_on`)}, was_due_on = ${day('wasDueOn', part`was_due_on`)}, answered_on = ${day('answeredOn', part`answered_on`)}, done_on = ${day('doneOn', part`done_on`)},
      proven_how = ${word('provenHow', part`proven_how`)}, state = ${word('state', part`state`)}, answer = ${word('answer', part`answer`)}, why = ${word('why', part`why`)}, words = ${word('words', part`words`)},
      proven_at = ${has('provenAt') ? part`${change.provenAt ?? null}::timestamptz` : part`proven_at`},
      places = ${change.places ? part`${JSON.stringify(change.places)}::text::jsonb` : part`places`}
      ${change.who ? part`, who = ${change.who.ciphertext}, key_id = ${change.who.keyId}` : part``}
      ${has('work') ? part`, work = ${change.work ?? null}, tries = 0, after = null, holder = null, held_until = null` : part``}
    where area_id = ${tx.area} and number = ${number}`
}

/** Nothing is open any more: who asked, and what was found of them, goes. The days and the answer stay. */
export async function endPersonRequest(tx: AreaTx, number: number, doneOn: string, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from person_request_finds where area_id = ${tx.area} and number = ${number}`
  await sql`
    update person_requests set state = 'over', done_on = ${doneOn}::text::date, who = null, key_id = null, work = null, tries = 0, after = null, holder = null, held_until = null, version = version + 1, changed_at = ${at}
    where area_id = ${tx.area} and number = ${number}`
}

/** Those that were over before then. The last number stays, so that no other request gets it. Gives how many went. */
export async function deleteOldPersonRequests(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`
    delete from person_requests r where area_id = ${tx.area} and state = 'over' and changed_at < ${before} and number < (select max(number) from person_requests where area_id = ${tx.area}) returning number`).length
}

// ── what the program does ────────────────────────────────────────────────────

/** The next one with something to do that no other program has. */
export async function takePersonRequest(tx: AreaTx, holder: string, { now, until }: { now: Date; until: Date }): Promise<PersonRequestRow | null> {
  const found = one(await sqlOf(tx)<Raw>`
    update person_requests set holder = ${holder}, held_until = ${until}
    where area_id = ${tx.area} and number = (
      select number from person_requests where area_id = ${tx.area} and work is not null and (after is null or after <= ${now}) and (held_until is null or held_until <= ${now})
      order by after nulls first, number limit 1 for no key update skip locked)
    returning ${columns(tx)}`)
  return found && rowOf(found)
}
const mine = (tx: AreaTx, number: number, holder: string) => partOf(tx)`area_id = ${tx.area} and number = ${number} and holder = ${holder}`
/** False: another program has it, or somebody has said something new about it. */
export async function holdPersonRequest(tx: AreaTx, number: number, holder: string, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`update person_requests set held_until = ${until} where ${mine(tx, number, holder)} returning number`).length > 0
}
export async function letGoPersonRequests(tx: AreaTx, holder: string): Promise<void> {
  await sqlOf(tx)`update person_requests set holder = null, held_until = null where area_id = ${tx.area} and holder = ${holder}`
}
/** How far the places are. What a person has said meanwhile of the others stays. False: this program does not have it any more, and nothing of it may stay. */
export async function noteRequestPlaces(tx: AreaTx, number: number, holder: string, places: JsonObject, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`update person_requests set places = places || ${JSON.stringify(places)}::text::jsonb, changed_at = ${at} where ${mine(tx, number, holder)} returning number`).length > 0
}
/** This piece of work is over, or waits. */
export async function endRequestWork(tx: AreaTx, number: number, holder: string, { work, after = null }: { work: RequestWork | null; after?: Date | null }, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`
    update person_requests set work = ${work}, after = ${after}, tries = case when ${after}::timestamptz is null then 0 else tries + 1 end, holder = null, held_until = null, changed_at = ${at}
    where ${mine(tx, number, holder)} returning number`).length > 0
}

// ── what was found ───────────────────────────────────────────────────────────

export interface FindKey { place: FindPlace; id: string }
export interface FindRow extends FindKey {
  about: Encrypted
  state: FindState
  why: FindWhy | null
  tries: number
  by: string | null
  changedAt: Date
}
type RawFind = Omit<FindRow, 'about'> & Encrypted
const findOf = ({ ciphertext, keyId, ...row }: RawFind): FindRow => ({ ...row, about: { ciphertext: new Uint8Array(ciphertext), keyId } })
const findColumns = (tx: AreaTx) => partOf(tx)`place, id, about as ciphertext, key_id as "keyId", state, why, tries, by_whom as by, changed_at as "changedAt"`

/** Notes what was found. What somebody has said of it stays. One that was deleted and is there again is found anew. `isGone`: it was deleted here before, and what is left stands where nobody can change it. */
export async function putFinds(tx: AreaTx, number: number, finds: ReadonlyArray<FindKey & { about: Encrypted; isGone?: boolean }>, at: Date): Promise<void> {
  for (const { place, id, about: { ciphertext, keyId }, isGone = false } of finds) {
    await sqlOf(tx)`
      insert into person_request_finds as f (area_id, number, place, id, about, key_id, state, why, changed_at, seen_at)
      values (${tx.area}, ${number}, ${place}, ${id}, ${ciphertext}, ${keyId}, ${isGone ? 'gone' : 'found'}, ${isGone ? 'record' : null}, ${at}, ${at})
      on conflict (area_id, number, place, id) do update set about = excluded.about, key_id = excluded.key_id, seen_at = excluded.seen_at,
        state = case when f.state = 'gone' then excluded.state when excluded.state = 'gone' then 'gone' else f.state end,
        why = case when f.state = 'gone' or excluded.state = 'gone' then excluded.why else f.why end`
  }
}
/** What nobody has said anything about and what is not there any more: it went by itself, such as a memory whose time was over. */
export async function dropUnseenFinds(tx: AreaTx, number: number, place: FindPlace, since: Date): Promise<number> {
  return (await sqlOf(tx)`delete from person_request_finds where area_id = ${tx.area} and number = ${number} and place = ${place} and state = 'found' and seen_at < ${since} returning id`).length
}

export async function listFinds(tx: AreaTx, number: number, { place = null, state = null, after = null, limit }: { place?: FindPlace | null; state?: FindState | null; after?: FindKey | null; limit?: number } = {}): Promise<FindRow[]> {
  return all(await sqlOf(tx)<RawFind>`
    select ${findColumns(tx)} from person_request_finds where area_id = ${tx.area} and number = ${number} and (${place}::text is null or place = ${place}) and (${state}::text is null or state = ${state})
      and (${after?.place ?? null}::text is null or (place, id) > (${after?.place ?? null}::text, ${after?.id ?? null}::text))
    order by place, id limit ${pageSize(limit, 1001)}`).map(findOf)
}
export interface FindCount { place: FindPlace; state: FindState; why: FindWhy | null; count: number }
export async function countFinds(tx: AreaTx, number: number): Promise<FindCount[]> {
  return all(await sqlOf(tx)<FindCount>`select place, state, why, count(*)::int as count from person_request_finds where area_id = ${tx.area} and number = ${number} group by place, state, why order by place, state, why`)
}
/** What a person says of these, or of all of a place that nobody has said anything about (`ids` null). What is deleted stays deleted. Gives how many there were. */
export async function decideFinds(tx: AreaTx, number: number, { place, ids, as, by }: { place: FindPlace; ids: readonly string[] | null; as: Exclude<FindState, 'gone'>; by: string }, at: Date): Promise<number> {
  return (await sqlOf(tx)`
    update person_request_finds set state = ${as}, why = null, tries = 0, after = null, by_whom = ${by}, changed_at = ${at}
    where area_id = ${tx.area} and number = ${number} and place = ${place} and state <> 'gone' and state <> ${as}
      and case when ${ids === null}::boolean then state = 'found' else id in (select jsonb_array_elements_text(${JSON.stringify(ids ?? [])}::text::jsonb)) end returning id`).length
}
/** The next one to delete whose time has come. */
export async function nextFindToDelete(tx: AreaTx, number: number, now: Date): Promise<FindRow | null> {
  const found = one(await sqlOf(tx)<RawFind>`
    select ${findColumns(tx)} from person_request_finds where area_id = ${tx.area} and number = ${number} and state = 'delete' and (after is null or after <= ${now}) order by after nulls first, place, id limit 1`)
  return found && findOf(found)
}
/** What came of a deletion. False: somebody has said something else of it meanwhile. */
export async function noteFind(tx: AreaTx, number: number, { place, id }: FindKey, end: { state: 'gone' | 'delete'; why: FindWhy | null; after: Date | null; about?: Encrypted }, at: Date): Promise<boolean> {
  const part = partOf(tx)
  return (await sqlOf(tx)`
    update person_request_finds set state = ${end.state}, why = ${end.why}, after = ${end.after}, tries = tries + 1, changed_at = ${at} ${end.about ? part`, about = ${end.about.ciphertext}, key_id = ${end.about.keyId}` : part``}
    where area_id = ${tx.area} and number = ${number} and place = ${place} and id = ${id} and state = 'delete' returning id`).length > 0
}
/** When the first of those that wait can be tried again. Null: none waits. */
export async function nextTryOfFinds(tx: AreaTx, number: number): Promise<Date | null> {
  return one(await sqlOf(tx)<{ at: Date | null }>`select min(after) as at from person_request_finds where area_id = ${tx.area} and number = ${number} and state = 'delete'`)?.at ?? null
}

// ── what the places hold, page by page ───────────────────────────────────────

export interface MemoryText { memory: string; number: number; version: number; text: string; isLast: boolean; package: string; agent: string; subject: string; kind: string | null; at: Date; isHeld: boolean }
/** Every version of every entry, also those whose time is over and that nobody has deleted yet. Without those of tries, which go with their case. */
export async function pageMemoryTexts(tx: AreaTx, after: { memory: string; number: number; version: number } | null, limit: number): Promise<MemoryText[]> {
  return all(await sqlOf(tx)<MemoryText>`
    select e.memory_id as memory, e.number, e.version, e.text, e.version = s.version as "isLast", m.package, m.agent, m.subject, s.kind, e.written_at as at, memory_is_held(s.area_id, s.memory_id, s.number) as "isHeld"
    from agent_memory_entries e join agent_memory_state s on s.area_id = e.area_id and s.memory_id = e.memory_id and s.number = e.number join agent_memories m on m.area_id = e.area_id and m.id = e.memory_id
    where e.area_id = ${tx.area} and m.try_case = '' and s.deletion_id is null
      and (${after?.memory ?? null}::text is null or (e.memory_id, e.number, e.version) > (${after?.memory ?? null}::text, ${after?.number ?? null}::int, ${after?.version ?? null}::int))
    order by e.memory_id, e.number, e.version limit ${limit}`)
}
export interface ProposalText { id: string; memory: string; subject: string; package: string; agent: string; kind: string | null; text: string; sentence: string; at: Date }
/** What a model has found worth keeping, and nobody has said yes or no to it yet. */
export async function pageProposalTexts(tx: AreaTx, after: string | null, limit: number): Promise<ProposalText[]> {
  return all(await sqlOf(tx)<ProposalText>`
    select p.id, p.memory_id as memory, m.subject, p.package, p.agent, p.kind, coalesce(p.text, '') as text, coalesce(p.sentence, '') as sentence, p.at from agent_memory_proposals p join agent_memories m on m.area_id = p.area_id and m.id = p.memory_id
    where p.area_id = ${tx.area} and p.decided_at is null and p.id > ${after ?? ''} order by p.id limit ${limit}`)
}
export async function deleteMemoryProposal(tx: AreaTx, id: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from agent_memory_proposals where area_id = ${tx.area} and id = ${id} and decided_at is null returning id`).length > 0
}
/** Whether it has to stay for a legal case. */
export async function isMemoryHeld(tx: AreaTx, memory: string, number: number): Promise<boolean> {
  return (await sqlOf(tx)`select from agent_memory_state where area_id = ${tx.area} and memory_id = ${memory} and number = ${number} and memory_is_held(area_id, memory_id, number)`).length > 0
}
/** A memory in which nothing stands or waits: whom it was about goes too. */
export async function dropEmptyMemory(tx: AreaTx, memory: string): Promise<void> {
  const sql = sqlOf(tx)
  // held by a statement of its own: one that waited here for somebody who writes an entry down would delete it with the memory
  await sql`select from agent_memories where area_id = ${tx.area} and id = ${memory} for update`
  await sql`
    delete from agent_memories m where m.area_id = ${tx.area} and m.id = ${memory} and not exists (select from agent_memory_entries e where e.area_id = m.area_id and e.memory_id = m.id)
      and not exists (select from agent_memory_proposals p where p.area_id = m.area_id and p.memory_id = m.id and p.decided_at is null)`
}
/** Whether an outside memory still has something of this entry: it is deleted there too, and it may take a while. */
export async function isMemoryOutside(tx: AreaTx, memory: string, number: number): Promise<boolean> {
  return (await sqlOf(tx)`select from memory_outside where area_id = ${tx.area} and memory_id = ${memory} and number = ${number} limit 1`).length > 0
}

export interface KeptText { id: string; package: string; workflow: string; name: string; key: string; value: Json; changes: Json; changedAt: Date }
/** What workflows keep, with what stood there before. Of a long list there are only digests. */
export async function pageKeptTexts(tx: AreaTx, after: string | null, limit: number): Promise<KeptText[]> {
  return all(await sqlOf(tx)<Omit<KeptText, 'value' | 'changes'> & { value: string | null; changes: string | null }>`
    select v.id, v.package, v.workflow, v.name, v.key, v.value::text as value, v.changed_at as "changedAt",
      (select json_agg(json_build_array(c.before, c.after))::text from kept_changes c where c.area_id = v.area_id and c.value_id = v.id) as changes
    from kept_values v where v.area_id = ${tx.area} and v.try_case = '' and v.version > 0 and v.id > ${after ?? ''} order by v.id limit ${limit}`)
    .map(({ value, changes, ...row }) => ({ ...row, value: value === null ? null : (JSON.parse(value) as Json), changes: changes === null ? null : (JSON.parse(changes) as Json) }))
}

export interface BaseText { base: string; baseTitle: string; document: string; name: string; title: string; number: number; place: string; text: string; about: Json }
/** Every part of every document of the knowledge bases, also of the versions of before. A document without a text has one line, with the part 0. */
export async function pageBaseTexts(tx: AreaTx, after: { document: string; number: number } | null, limit: number): Promise<BaseText[]> {
  return all(await sqlOf(tx)<Omit<BaseText, 'about'> & { about: string }>`
    select b.id as base, b.title as "baseTitle", d.id::text as document, d.name, d.title, coalesce(p.number, 0) as number, coalesce(p.place, '') as place, coalesce(p.text, '') as text,
      case when coalesce(p.number, 1) = 1 then (d.about - 'file')::text else '{}' end as about
    from search_documents d join knowledge_bases b on b.area_id = d.area_id and b.shelf_id = d.shelf_id left join search_parts p on p.area_id = d.area_id and p.document_id = d.id
    where d.area_id = ${tx.area} and (${after?.document ?? null}::text is null or (d.id, coalesce(p.number, 0)) > (${after?.document ?? null}::text::uuid, ${after?.number ?? null}::int))
    order by d.id, coalesce(p.number, 0) limit ${limit}`).map(({ about, ...row }) => ({ ...row, about: JSON.parse(about) as Json }))
}
/** Documents that stand in no version, by their name and what came with them: one that is not read yet, and one that nobody could read. Nobody knows what stands in it. */
export async function pageUnreadTexts(tx: AreaTx, after: string | null, limit: number): Promise<Array<Omit<BaseText, 'document' | 'number' | 'place' | 'text'> & { id: string }>> {
  return all(await sqlOf(tx)<{ id: string; base: string; baseTitle: string; name: string; title: string; about: string }>`
    select i.id::text as id, i.base_id as base, b.title as "baseTitle", i.name, coalesce(i.title, '') as title, jsonb_build_array(i.address, i.fields, i.about)::text as about
    from knowledge_items i join knowledge_bases b on b.area_id = i.area_id and b.id = i.base_id
    where i.area_id = ${tx.area} and i.what = 'put' and (${after}::text is null or i.id > ${after}::text::uuid) order by i.id limit ${limit}`).map(({ about, ...row }) => ({ ...row, about: JSON.parse(about) as Json }))
}
export interface QuestionText { id: string; base: string; baseTitle: string; question: string; draft: string; marks: string[] }
/** The questions by which a knowledge base is measured, what a model has made up as their answer, and what somebody has marked as the right place: its words stay when the document goes. */
export async function pageQuestionTexts(tx: AreaTx, after: string | null, limit: number): Promise<QuestionText[]> {
  return all(await sqlOf(tx)<QuestionText>`
    select q.id::text as id, q.base_id as base, b.title as "baseTitle", q.question, coalesce(q.draft_answer, '') as draft,
      array(select x from knowledge_marks m cross join lateral unnest(array[m.name, m.title, m.place, m.passage]) x where m.area_id = q.area_id and m.question_id = q.id and x is not null order by m.number) as marks
    from knowledge_questions q join knowledge_bases b on b.area_id = q.area_id and b.id = q.base_id
    where q.area_id = ${tx.area} and (${after}::text is null or q.id > ${after}::text::uuid) order by q.id limit ${limit}`)
}
/** What the document is called in the database and in an index outside, in each of its versions. */
export async function documentIds(tx: AreaTx, shelf: string, name: string): Promise<string[]> {
  return all(await sqlOf(tx)<{ id: string }>`select id::text as id from search_documents where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and name = ${name} order by id`).map(({ id }) => id)
}
/** Whether an index at a vendor still has a part of these documents: it is taken out there too, and it may take a while. */
export async function areDocumentsOutside(tx: AreaTx, documents: readonly string[]): Promise<boolean> {
  return (await sqlOf(tx)`select from outside_documents where area_id = ${tx.area} and document_id in (select (jsonb_array_elements_text(${JSON.stringify(documents)}::text::jsonb))::uuid) limit 1`).length > 0
}

export interface ChannelPersonText { id: string; kind: string; name: string; outsideId: string; hasAccount: boolean; lastAt: Date }
/** Who has written to the agents of this area over a channel, such as Teams or email. */
export async function pageChannelPeople(tx: AreaTx, after: string | null, limit: number): Promise<ChannelPersonText[]> {
  return all(await sqlOf(tx)<ChannelPersonText>`
    select id, kind, name, outside_id as "outsideId", person_id is not null as "hasAccount", last_at as "lastAt" from channel_people where area_id = ${tx.area} and id > ${after ?? ''} order by id limit ${limit}`)
}
/** With the messages that wait there for them. Whoever writes again is new. */
export async function deleteChannelPerson(tx: AreaTx, id: string): Promise<{ kind: string } | null> {
  return one(await sqlOf(tx)<{ kind: string }>`delete from channel_people where area_id = ${tx.area} and id = ${id} returning kind`)
}

/** `arrival`: its line in what arrived at the address. */
type MessageAt = EventMessageRow & { address: string; arrival: string | null }
/** What other systems have sent to the addresses of this area, as it came. A case takes some of its fields, and some begin none. A page of them: they may be large. */
export async function pageEventMessages(tx: AreaTx, after: string | null, limit: number): Promise<MessageAt[]> {
  return all(await sqlOf(tx)<MessageAt>`
    select m.id, m.trigger_id as address, (select a.id from event_arrivals a where a.area_id = m.area_id and a.message_id = m.id order by a.at, a.part, a.id limit 1) as arrival, m.at, m.size, m.body, m.ciphertext, m.key_id as "keyId"
    from event_messages m where m.area_id = ${tx.area} and m.id > ${after ?? ''} order by m.id limit ${limit}`)
    .map((row) => ({ ...row, body: new Uint8Array(row.body), ciphertext: new Uint8Array(row.ciphertext) }))
}
/** Whether a case that it has begun, or belongs to, has to stay for a legal case. */
export async function isEventMessageHeld(tx: AreaTx, id: string): Promise<boolean> {
  return (await sqlOf(tx)`
    select from event_arrivals a join runs r on r.area_id = a.area_id and r.id = a.run_id join legal_holds h on h.area_id = r.area_id and h.kind = 'case' and h.target = r.case_id and h.ended_at is null
    where a.area_id = ${tx.area} and a.message_id = ${id} limit 1`).length > 0
}
/** The message, and what the other system called it. That something came, and what became of it, stays for its 30 days. */
export async function deleteEventMessage(tx: AreaTx, id: string): Promise<{ address: string } | null> {
  const sql = sqlOf(tx)
  await sql`update event_arrivals set event_id = null where area_id = ${tx.area} and message_id = ${id} and event_id is not null`
  return one(await sql<{ address: string }>`delete from event_messages where area_id = ${tx.area} and id = ${id} returning trigger_id as address`)
}

/** The conversation behind a case. Null: it is none. */
export async function conversationOfCase(tx: AreaTx, caseId: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ id: string }>`select id from conversations where area_id = ${tx.area} and case_id = ${caseId}`)?.id ?? null
}
/** Whether a service outside still has something of this conversation. */
export async function isTalkOutside(tx: AreaTx, conversation: string): Promise<boolean> {
  return (await sqlOf(tx)`select from talks_outside where area_id = ${tx.area} and conversation_id = ${conversation} limit 1`).length > 0
}

/** The people with an account here, by their names and addresses. Accounts come from the sign-in of the company, and are ended there. */
export async function pagePeopleHere(tx: AreaTx, after: string | null, limit: number): Promise<Array<{ id: string; name: string; email: string | null }>> {
  return all(await sqlOf(tx)<{ id: string; name: string; email: string | null }>`
    select p.id, p.name, p.email from people p where p.id > ${after ?? ''} and exists (select from area_roles r where r.area_id = ${tx.area} and r.person_id = p.id) order by p.id limit ${limit}`)
}

// ── what goes into the copy for the person ───────────────────────────────────

/** Every version of an entry, the oldest first. */
export async function readMemoryTexts(tx: AreaTx, memory: string, number: number): Promise<Array<{ text: string; at: Date }>> {
  return all(await sqlOf(tx)<{ text: string; at: Date }>`select text, written_at as at from agent_memory_entries where area_id = ${tx.area} and memory_id = ${memory} and number = ${number} order by version`)
}
export async function readProposalText(tx: AreaTx, id: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ text: string | null }>`select text from agent_memory_proposals where area_id = ${tx.area} and id = ${id}`)?.text ?? null
}
export async function readKeptText(tx: AreaTx, id: string): Promise<Json> {
  const row = one(await sqlOf(tx)<{ value: string | null }>`select value::text as value from kept_values where area_id = ${tx.area} and id = ${id}`)
  return row?.value ? (JSON.parse(row.value) as Json) : null
}
/** The text of the newest version of a document, part by part. */
export async function readDocumentTexts(tx: AreaTx, base: string, name: string): Promise<Array<{ place: string; text: string }>> {
  return all(await sqlOf(tx)<{ place: string; text: string }>`
    select p.place, p.text from search_parts p where p.area_id = ${tx.area} and p.document_id = (
      select d.id from search_documents d join knowledge_bases b on b.area_id = d.area_id and b.shelf_id = d.shelf_id where d.area_id = ${tx.area} and b.id = ${base} and d.name = ${name} order by upper(d.editions) desc nulls first, d.id desc limit 1)
    order by p.number`)
}
export async function readChannelPerson(tx: AreaTx, id: string): Promise<{ outsideId: string; firstAt: Date; lastAt: Date } | null> {
  return one(await sqlOf(tx)<{ outsideId: string; firstAt: Date; lastAt: Date }>`select outside_id as "outsideId", first_at as "firstAt", last_at as "lastAt" from channel_people where area_id = ${tx.area} and id = ${id}`)
}

// ── for the report, and for another key ──────────────────────────────────────

/** What came of each request that somebody has noted, answered or ended in this time, as it stands now. Null: there is none. */
export async function requestsOfDay(tx: AreaTx, { from, to }: { from: Date; to: Date }): Promise<RequestsOfDay | null> {
  const found = all(await sqlOf(tx)<Omit<ToldRequest, 'laws'> & { laws: string }>`
    select number, what, laws::text as laws, to_char(came_on, 'YYYY-MM-DD') as came, to_char(due_on, 'YYYY-MM-DD') as due, to_char(answered_on, 'YYYY-MM-DD') as answered, answer, to_char(done_on, 'YYYY-MM-DD') as done
    from person_requests where area_id = ${tx.area} and changed_at >= ${from} and changed_at < ${to} order by number limit ${TOLD_REQUESTS_OF_A_DAY}`).map(({ laws, ...row }) => ({ ...row, laws: JSON.parse(laws) as RequestLaw[] }))
  if (found.length < TOLD_REQUESTS_OF_A_DAY) return found.length === 0 ? null : { list: found, left: 0 }
  const { count } = one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from person_requests where area_id = ${tx.area} and changed_at >= ${from} and changed_at < ${to}`)!
  return { list: found, left: count - found.length }
}

export async function takeRequestSeals(tx: AreaTx, { keys, after, limit }: TakeOptions & { after: number | null }): Promise<Array<Encrypted & { number: number }>> {
  return all(await sqlOf(tx)<Encrypted & { number: number }>`
    select number, who as ciphertext, key_id as "keyId" from person_requests where area_id = ${tx.area} and number > ${after ?? 0} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))
    order by number limit ${limit} for no key update skip locked`).map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}
export async function putRequestSeal(tx: AreaTx, { number, ciphertext, keyId }: Encrypted & { number: number }): Promise<void> {
  await sqlOf(tx)`update person_requests set who = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and number = ${number} and who is not null`
}
export interface FindSeal extends Encrypted, FindKey { number: number }
export async function takeFindSeals(tx: AreaTx, { keys, after, limit }: TakeOptions & { after: ({ number: number } & FindKey) | null }): Promise<FindSeal[]> {
  return all(await sqlOf(tx)<FindSeal>`
    select number, place, id, about as ciphertext, key_id as "keyId" from person_request_finds where area_id = ${tx.area} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))
      and (${after?.number ?? null}::int is null or (number, place, id) > (${after?.number ?? null}::int, ${after?.place ?? null}::text, ${after?.id ?? null}::text))
    order by number, place, id limit ${limit} for no key update skip locked`).map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}
export async function putFindSeal(tx: AreaTx, { number, place, id, ciphertext, keyId }: FindSeal): Promise<void> {
  await sqlOf(tx)`update person_request_finds set about = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and number = ${number} and place = ${place} and id = ${id}`
}
