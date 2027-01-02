/**
 * Agents for people without an account (#2177): which of them an administrator has opened, who came, whose conversation is whose, what a visitor has
 * proven, and how much there was in a day. `src/public-agents` has the rules; here are only the queries. docs/agents/public-agents.md is the page.
 */
import type { Decimal } from '../contracts/json.ts'
import { all, one, type AreaTx, pageSize, partOf, sqlOf } from './internal.ts'

/** In `people`, all visitors of one agent are one person, whom nobody is and who can never sign in. Which of them it was stands in `public_talks`. */
export const VISITORS = 'visitors'
export const visitorsPerson = (publicId: string): string => `${VISITORS}:${publicId}`
/** The number of the opened agent when this is the person of its visitors, and null for everybody else. */
export const publicIdOf = (person: string): string | null => (person.startsWith(`${VISITORS}:`) ? person.slice(VISITORS.length + 1) : null)

export const PUBLIC_DOORS = ['page', 'window', 'a2a'] as const
export type PublicDoor = (typeof PUBLIC_DOORS)[number]
/**
 * What is counted for each day. `messages`, `visitors`, `wrong` and `codes` have in `who` whom a limit is about, and the others are only shown.
 * `too_fast`: a visitor had to wait. `site`: a website that nobody has named wanted the window. `riddle`: somebody had to solve one.
 */
export const PUBLIC_COUNTS = ['messages', 'visitors', 'wrong', 'codes', 'too_fast', 'limit', 'site', 'riddle', 'money', 'content', 'handed_over', 'answered'] as const
export type PublicCount = (typeof PUBLIC_COUNTS)[number]
export const PUBLIC_QUESTION_SAID = ['found', 'nothing_found', 'asked_again', 'wants_person'] as const
export type PublicQuestionSaid = (typeof PUBLIC_QUESTION_SAID)[number]
/** Why a question counts as one without an answer. */
export const UNANSWERED_WHY = ['failed', 'nothing_found', 'asked_again', 'wants_person'] as const
export type UnansweredWhy = (typeof UNANSWERED_WHY)[number]

/** What an administrator says about an opened agent. */
export interface PublicTerms {
  name: string
  byLink: boolean
  byWindow: boolean
  byA2a: boolean
  sites: string[]
  perVisitor: number
  perNetwork: number
  /** Null: no limit for all together. */
  forAll: number | null
  dayUsd: Decimal
  keepDays: number
}
export interface PublicAgentRow extends PublicTerms {
  id: string
  package: string
  agent: string
  personId: string
  state: 'open' | 'closed'
  /** One more with each change. */
  version: number
  reason: string
  openedBy: string
  openedAt: Date
  changedBy: string
  changedAt: Date
}

const columns = (tx: AreaTx) => partOf(tx)`id, name, package, agent, person_id as "personId", state, by_link as "byLink", by_window as "byWindow", by_a2a as "byA2a", to_jsonb(sites)::text as sites,
  per_visitor as "perVisitor", per_network as "perNetwork", for_all as "forAll", trim_scale(day_usd)::text as "dayUsd", keep_days as "keepDays", version, reason,
  opened_by as "openedBy", opened_at as "openedAt", changed_by as "changedBy", changed_at as "changedAt"`
type Raw = Omit<PublicAgentRow, 'sites'> & { sites: string }
const toRow = ({ sites, ...row }: Raw): PublicAgentRow => ({ ...row, sites: JSON.parse(sites) as string[] })

export async function listPublicAgents(tx: AreaTx): Promise<PublicAgentRow[]> {
  return (await sqlOf(tx)<Raw>`select ${columns(tx)} from public_agents where area_id = ${tx.area} order by state = 'open' desc, name`).map(toRow)
}

/** By its number, or by the name in its address. `hold`: nobody else changes it until the end of the transaction. `isOpenFor`: the same for many at once, so that nothing begins while somebody closes it. */
export async function getPublicAgent(tx: AreaTx, by: { id: string } | { name: string } | { package: string; agent: string }, { hold = false, isOpenFor = false }: { hold?: boolean; isOpenFor?: boolean } = {}): Promise<PublicAgentRow | null> {
  const part = partOf(tx)
  const which = 'id' in by ? part`id = ${by.id}` : 'name' in by ? part`name = ${by.name}` : part`package = ${by.package} and agent = ${by.agent}`
  const rows = await sqlOf(tx)<Raw>`select ${columns(tx)} from public_agents where area_id = ${tx.area} and ${which} ${hold ? part`for update` : isOpenFor ? part`for share` : part``}`
  return rows[0] ? toRow(rows[0]) : null
}

/** `name`: another agent has this address. `agent`: this one is there already, and is opened again with `changePublicAgent`. */
export async function addPublicAgent(tx: AreaTx, row: PublicTerms & { id: string; package: string; agent: string; title: string; reason: string; by: string; at: Date }): Promise<'added' | 'name' | 'agent'> {
  const sql = sqlOf(tx)
  const taken = await sql<{ isIt: boolean }>`select package = ${row.package} and agent = ${row.agent} as "isIt" from public_agents where area_id = ${tx.area} and (name = ${row.name} or (package = ${row.package} and agent = ${row.agent}))`
  if (taken.length > 0) return taken.some(({ isIt }) => isIt) ? 'agent' : 'name'
  const person = visitorsPerson(row.id)
  await sql`insert into people (id, issuer, subject, email, name, created_at) values (${person}, ${VISITORS}, ${row.id}, null, ${row.title}, ${row.at})`
  const added = await sql`
    insert into public_agents (area_id, id, name, package, agent, person_id, state, by_link, by_window, by_a2a, sites, per_visitor, per_network, for_all, day_usd, keep_days, reason, opened_by, opened_at, changed_by, changed_at)
    values (${tx.area}, ${row.id}, ${row.name}, ${row.package}, ${row.agent}, ${person}, 'open', ${row.byLink}, ${row.byWindow}, ${row.byA2a}, ${row.sites}::text[], ${row.perVisitor}, ${row.perNetwork}, ${row.forAll}, ${row.dayUsd}::text::numeric,
      ${row.keepDays}, ${row.reason}, ${row.by}, ${row.at}, ${row.by}, ${row.at})
    on conflict do nothing returning id`
  if (added.length > 0) return 'added'
  await sql`delete from people where id = ${person}`
  return 'name'
}

/** Null: somebody else was faster, so it has another version now. */
export async function changePublicAgent(tx: AreaTx, { id, version }: { id: string; version: number }, now: PublicTerms & { state: 'open' | 'closed'; opens: boolean; title: string | null; reason: string; by: string; at: Date }): Promise<PublicAgentRow | null | 'name'> {
  const sql = sqlOf(tx)
  if ((await sql`select 1 from public_agents where area_id = ${tx.area} and name = ${now.name} and id <> ${id}`).length > 0) return 'name'
  const rows = await sql<Raw>`
    update public_agents set name = ${now.name}, state = ${now.state}, by_link = ${now.byLink}, by_window = ${now.byWindow}, by_a2a = ${now.byA2a}, sites = ${now.sites}::text[], per_visitor = ${now.perVisitor},
      per_network = ${now.perNetwork}, for_all = ${now.forAll}, day_usd = ${now.dayUsd}::text::numeric, keep_days = ${now.keepDays}, version = version + 1, reason = ${now.reason}, changed_by = ${now.by}, changed_at = ${now.at},
      opened_by = case when ${now.opens} then ${now.by} else opened_by end, opened_at = case when ${now.opens} then ${now.at} else opened_at end
    where area_id = ${tx.area} and id = ${id} and version = ${version} returning ${columns(tx)}`
  if (rows[0] && now.title !== null) await sql`update people set name = ${now.title} where id = ${rows[0].personId}`
  return rows[0] ? toRow(rows[0]) : null
}

/** Whether somebody still talks under this name: an agent that is closed has no visitors. */
export async function isPublicOpen(tx: AreaTx, id: string): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from public_agents where area_id = ${tx.area} and id = ${id} and state = 'open'`).length > 0
}

// --- Visitors and what they say ---------------------------------------------------------------------------------------------------------------

export interface VisitorRow {
  id: string
  publicId: string
  door: PublicDoor
  site: string | null
  language: string
  /** Digest of the name that the browser gave to its last message. The same again is no other message, whatever a limit says. */
  lastKey: string | null
  createdAt: Date
  lastAt: Date
}
const VISITOR = (tx: AreaTx) => partOf(tx)`v.id, v.public_id as "publicId", v.door, v.site, v.language, v.last_key as "lastKey", v.created_at as "createdAt", v.last_at as "lastAt"`

/** False: the riddle has opened the door for somebody already. */
export async function addPublicVisitor(tx: AreaTx, { id, publicId, secret, door, site, language, riddle, at }: Omit<VisitorRow, 'lastKey' | 'createdAt' | 'lastAt'> & { secret: string; riddle: string | null; at: Date }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    insert into public_visitors (area_id, id, public_id, secret, door, site, language, riddle, created_at, last_at) values (${tx.area}, ${id}, ${publicId}, ${secret}, ${door}, ${site}, ${language}, ${riddle}, ${at}, ${at})
    on conflict do nothing returning id`
  return rows.length > 0
}

/** Who comes with this secret. */
export async function findPublicVisitor(tx: AreaTx, publicId: string, secret: string): Promise<VisitorRow | null> {
  return one(await sqlOf(tx)<VisitorRow>`select ${VISITOR(tx)} from public_visitors v where v.area_id = ${tx.area} and v.public_id = ${publicId} and v.secret = ${secret}`)
}

export async function getPublicVisitor(tx: AreaTx, id: string): Promise<VisitorRow | null> {
  return one(await sqlOf(tx)<VisitorRow>`select ${VISITOR(tx)} from public_visitors v where v.area_id = ${tx.area} and v.id = ${id}`)
}

export async function seePublicVisitor(tx: AreaTx, id: string, { language, key, at }: { language: string; key: string; at: Date }): Promise<void> {
  await sqlOf(tx)`update public_visitors set last_at = greatest(last_at, ${at}), language = ${language}, last_key = ${key} where area_id = ${tx.area} and id = ${id}`
}

/** With everything that they have proven. Their conversations are deleted by themselves. */
export async function deletePublicVisitor(tx: AreaTx, id: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from public_visitors where area_id = ${tx.area} and id = ${id} returning id`).length > 0
}

export async function addPublicTalk(tx: AreaTx, { conversation, publicId, visitorId, at }: { conversation: string; publicId: string; visitorId: string; at: Date }): Promise<void> {
  await sqlOf(tx)`insert into public_talks (area_id, conversation_id, public_id, visitor_id, begun_at) values (${tx.area}, ${conversation}, ${publicId}, ${visitorId}, ${at})`
}

/** Those of a visitor that nobody has deleted, the newest first. */
export async function listPublicTalks(tx: AreaTx, visitorId: string, limit = 50): Promise<Array<{ conversation: string; begunAt: Date; isOpen: boolean }>> {
  return all(await sqlOf(tx)<{ conversation: string; begunAt: Date; isOpen: boolean }>`
    select t.conversation_id as conversation, t.begun_at as "begunAt", c.state = 'open' as "isOpen" from public_talks t join conversations c on c.area_id = t.area_id and c.id = t.conversation_id
    where t.area_id = ${tx.area} and t.visitor_id = ${visitorId} and c.state <> 'deleting' order by t.begun_at desc, t.conversation_id desc limit ${pageSize(limit)}`)
}

export async function isPublicTalkOf(tx: AreaTx, visitorId: string, conversation: string): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from public_talks where area_id = ${tx.area} and conversation_id = ${conversation} and visitor_id = ${visitorId}`).length > 0
}

/** The visitor whose message this run answers. */
export interface VisitorOfRun extends VisitorRow {
  conversation: string
  turn: number
  /** The agent is open at this moment. */
  isOpen: boolean
}
/** Null: nobody without an account waits for this run. */
export async function visitorOfRun(tx: AreaTx, runId: string): Promise<VisitorOfRun | null> {
  return one(await sqlOf(tx)<VisitorOfRun>`
    select ${VISITOR(tx)}, t.conversation_id as conversation, t.number as turn, p.state = 'open' as "isOpen"
    from conversation_turns t join public_talks k on k.area_id = t.area_id and k.conversation_id = t.conversation_id join public_visitors v on v.area_id = k.area_id and v.id = k.visitor_id
      join public_agents p on p.area_id = v.area_id and p.id = v.public_id
    where t.area_id = ${tx.area} and t.run_id = ${runId}`)
}

// --- Questions without an answer --------------------------------------------------------------------------------------------------------------

/** What a program knows of a question. What a visitor says after the answer is the last word about it, and one read that has found something is enough. */
export async function notePublicQuestion(tx: AreaTx, { conversation, turn, said, at }: { conversation: string; turn: number; said: PublicQuestionSaid; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into public_questions as q (area_id, conversation_id, turn, said, at) select ${tx.area}, ${conversation}, ${turn}, ${said}, ${at}
    where exists (select 1 from public_talks where area_id = ${tx.area} and conversation_id = ${conversation})
    on conflict (area_id, conversation_id, turn) do update set said = excluded.said, at = excluded.at
      where (excluded.said = 'found' and q.said = 'nothing_found') or (excluded.said in ('asked_again', 'wants_person') and q.said in ('found', 'nothing_found'))`
}

export interface UnansweredRow {
  conversation: string
  turn: number
  /** `failed`: there was no answer at all. */
  why: UnansweredWhy
  at: Date
}
/** Of all opened agents of the area, or of one. */
interface UnansweredAsked { publicId?: string; from?: Date; to?: Date; after?: Pick<UnansweredRow, 'at' | 'conversation' | 'turn'>; limit: number | null }
/**
 * Runs that have failed are few and have an index of their own, and so have the questions about which a program knows more. So this reads neither all
 * talks nor all runs, however many there were (`offset 0`: each row is looked up for its question).
 */
const unanswered = (tx: AreaTx, { publicId, from, to, after, limit }: UnansweredAsked) => {
  const part = partOf(tx)
  const which = (at: ReturnType<typeof part>, conversation: ReturnType<typeof part>, turn: ReturnType<typeof part>) => part`
    ${publicId === undefined ? part`` : part`and k.public_id = ${publicId}`} ${from ? part`and ${at} >= ${from}` : part``} ${to ? part`and ${at} < ${to}` : part``}
    ${after ? part`and (${at}, ${conversation}, ${turn}) < (${after.at}, ${after.conversation}, ${after.turn})` : part``} order by ${at} desc, ${conversation} desc, ${turn} desc ${limit === null ? part`` : part`limit ${limit}`}`
  return part`(
    select k.public_id, t.conversation_id as conversation, t.number as turn, r.created_at as at, 'failed' as why
    from public_agents p join runs r on r.area_id = p.area_id and r.package = p.package and r.workflow = 'chat:' || p.agent and r.state in ('failed', 'overdue')
      join conversation_turns t on t.area_id = r.area_id and t.run_id = r.id and t.answered is null join public_talks k on k.area_id = t.area_id and k.conversation_id = t.conversation_id and k.public_id = p.id
      join conversations c on c.area_id = k.area_id and c.id = k.conversation_id and c.state <> 'deleting'
    where p.area_id = ${tx.area} ${which(part`r.created_at`, part`t.conversation_id`, part`t.number`)}
  ) union all (
    select k.public_id, q.conversation_id, q.turn, q.at, q.said from public_questions q join public_talks k on k.area_id = q.area_id and k.conversation_id = q.conversation_id
      join conversations c on c.area_id = k.area_id and c.id = k.conversation_id and c.state <> 'deleting'
    where q.area_id = ${tx.area} and q.said <> 'found' and not exists (
      select 1 from conversation_turns t join runs r on r.area_id = t.area_id and r.id = t.run_id and r.state in ('failed', 'overdue')
      where t.area_id = q.area_id and t.conversation_id = q.conversation_id and t.number = q.turn and t.answered is null offset 0
    ) ${which(part`q.at`, part`q.conversation_id`, part`q.turn`)}
  )`
}
/** Questions whose answer has failed or was none, the newest first. `after`: the last one of the page before. */
export async function listUnanswered(tx: AreaTx, publicId: string, { after, limit }: { after?: Pick<UnansweredRow, 'at' | 'conversation' | 'turn'>; limit?: number } = {}): Promise<UnansweredRow[]> {
  const most = pageSize(limit)
  return all(await sqlOf(tx)<UnansweredRow>`
    select u.conversation, u.turn, u.why, u.at from (${unanswered(tx, { publicId, limit: most, ...(after && { after }) })}) u order by u.at desc, u.conversation desc, u.turn desc limit ${most}`)
}

// --- What a visitor has proven ----------------------------------------------------------------------------------------------------------------

export interface PublicProofRow {
  id: string
  visitorId: string
  conversation: string
  /** The tool whose answer waits for it. */
  tool: string
  kind: 'email' | 'number'
  /** Digest of the true value. Null: there is no such thing, and nobody hears that. */
  value: string | null
  /** Digest of the code that was sent. */
  code: string | null
  sentAt: Date | null
  /** Encrypted: where one more code goes. Null: nobody is written to. */
  address: string | null
  tries: number
  /** `closed`: too many wrong ones, or another one is asked for now. */
  state: 'open' | 'proven' | 'closed'
  createdAt: Date
  provenAt: Date | null
}
const PROOF = (tx: AreaTx) => partOf(tx)`id, visitor_id as "visitorId", conversation_id as conversation, tool, kind, value, code, sent_at as "sentAt", address, tries, state, created_at as "createdAt", proven_at as "provenAt"`

/** Whatever this conversation was asked for before with the same tool is closed: the window shows one field for it. */
export async function addPublicProof(tx: AreaTx, { id, visitorId, conversation, tool, kind, value, address, at }: Pick<PublicProofRow, 'id' | 'visitorId' | 'conversation' | 'tool' | 'kind' | 'value' | 'address'> & { at: Date }): Promise<void> {
  const sql = sqlOf(tx)
  // the visitor first, as whoever forgets them: their proofs go with them
  await sql`select 1 from public_visitors where area_id = ${tx.area} and id = ${visitorId} for key share`
  await sql`update public_proofs set state = 'closed', address = null, code = null where area_id = ${tx.area} and visitor_id = ${visitorId} and conversation_id = ${conversation} and tool = ${tool} and state = 'open'`
  await sql`insert into public_proofs (area_id, id, visitor_id, conversation_id, tool, kind, value, address, state, created_at) values (${tx.area}, ${id}, ${visitorId}, ${conversation}, ${tool}, ${kind}, ${value}, ${address}, 'open', ${at})`
}

/** One that is asked for at this moment, of a visitor. */
export async function getPublicProof(tx: AreaTx, visitorId: string, id: string, { hold = false } = {}): Promise<PublicProofRow | null> {
  const part = partOf(tx)
  return one(await sqlOf(tx)<PublicProofRow>`select ${PROOF(tx)} from public_proofs where area_id = ${tx.area} and visitor_id = ${visitorId} and id = ${id} ${hold ? part`for update` : part``}`)
}

/** What the window asks for beside a conversation. */
export async function listOpenProofs(tx: AreaTx, visitorId: string, conversation: string): Promise<PublicProofRow[]> {
  return all(await sqlOf(tx)<PublicProofRow>`
    select ${PROOF(tx)} from public_proofs where area_id = ${tx.area} and visitor_id = ${visitorId} and conversation_id = ${conversation} and state = 'open' order by created_at, id`)
}

/** Whether this visitor has shown one of these values since then. `tool`: of a number, which says something only to this one. */
export async function hasProven(tx: AreaTx, visitorId: string, { kind, tool, values, since }: { kind: PublicProofRow['kind']; tool: string | null; values: readonly string[]; since: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    select 1 from public_proofs where area_id = ${tx.area} and visitor_id = ${visitorId} and kind = ${kind} and state = 'proven' and value = any(${values as string[]}::text[]) and proven_at > ${since}
      and (${tool}::text is null or tool = ${tool}::text) limit 1`).length > 0
}

export async function changePublicProof(tx: AreaTx, id: string, now: Pick<PublicProofRow, 'code' | 'sentAt' | 'address' | 'tries' | 'state' | 'provenAt'>): Promise<void> {
  await sqlOf(tx)`
    update public_proofs set code = ${now.code}, sent_at = ${now.sentAt}, address = ${now.address}, tries = ${now.tries}, state = ${now.state}, proven_at = ${now.provenAt} where area_id = ${tx.area} and id = ${id}`
}

// --- Counts -----------------------------------------------------------------------------------------------------------------------------------

/** Counts one more, unless there are `most` already. Null: there are. Two at the same moment never get more together than there is. */
export async function countPublic(tx: AreaTx, { publicId, day, what, who = '', most = null }: { publicId: string; day: string; what: PublicCount; who?: string; most?: number | null }): Promise<number | null> {
  const rows = await sqlOf(tx)<{ count: number }>`
    insert into public_counts as c (area_id, public_id, day, what, who, count) values (${tx.area}, ${publicId}, ${day}::text::date, ${what}, ${who}, 1)
    on conflict (area_id, public_id, day, what, who) do update set count = c.count + 1 where ${most}::int is null or c.count < ${most}::int returning count`
  return rows[0]?.count ?? null
}

/** The same for one, and then once more for all of them together (`who` empty), which nothing limits. */
export async function countPublicFor(tx: AreaTx, about: { publicId: string; day: string; what: PublicCount }, who: string): Promise<void> {
  await countPublic(tx, { ...about, who })
  await countPublic(tx, about)
}

/** Whoever writes what is counted could fill the table with it: of names that others choose, a day has so many. */
export async function countPublicName(tx: AreaTx, about: { publicId: string; day: string; what: PublicCount }, who: string, mostNames: number): Promise<void> {
  const sql = sqlOf(tx)
  const isFull = (await sql`
    select 1 from public_counts where area_id = ${tx.area} and public_id = ${about.publicId} and day = ${about.day}::text::date and what = ${about.what} and who <> '' and who <> ${who} offset ${mostNames - 1} limit 1`).length > 0
  if (!isFull) await countPublic(tx, { ...about, who })
  await countPublic(tx, about)
}

export async function listPublicNames(tx: AreaTx, { publicId, day, what }: { publicId: string; day: string; what: PublicCount }): Promise<Array<{ who: string; count: number }>> {
  return all(await sqlOf(tx)<{ who: string; count: number }>`
    select who, count from public_counts where area_id = ${tx.area} and public_id = ${publicId} and day = ${day}::text::date and what = ${what} and who <> '' order by count desc, who limit 50`)
}

/** What the visitors of an agent have cost on a day. */
export async function readPublicUsd(tx: AreaTx, personId: string, day: string): Promise<Decimal> {
  return one(await sqlOf(tx)<{ usd: Decimal }>`
    select trim_scale(coalesce(sum(usd + guessed_usd), 0))::text as usd from budget_days where area_id = ${tx.area} and kind = 'person' and subject = ${personId} and day = ${day}::text::date`)!.usd
}

/** Conversations in which an answer is on its way. */
export async function listPublicAtWork(tx: AreaTx, publicId: string): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`
    select distinct k.conversation_id as id from public_talks k join conversation_turns t on t.area_id = k.area_id and t.conversation_id = k.conversation_id
    where k.area_id = ${tx.area} and k.public_id = ${publicId} and t.answered is null and t.stopped_at is null
      and exists (select 1 from runs r where r.area_id = t.area_id and r.id = t.run_id and r.ended_at is null offset 0) order by 1`
  return rows.map(({ id }) => id)
}

export async function readPublicCount(tx: AreaTx, { publicId, day, what, who = '' }: { publicId: string; day: string; what: PublicCount; who?: string }): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count from public_counts where area_id = ${tx.area} and public_id = ${publicId} and day = ${day}::text::date and what = ${what} and who = ${who}`)?.count ?? 0
}

export interface PublicDay {
  publicId: string
  talks: number
  unanswered: number
  usd: Decimal
  /** What was counted, and by how many visitors or networks, or from how many websites, it came. */
  counts: Partial<Record<PublicCount, { count: number; who: number }>>
}
/** One day of every opened agent. `from`, `to`: the same day as moments, in the time zone of the area. What had no answer is found once for all of them, and not once for each. */
export async function readPublicDay(tx: AreaTx, { day, from, to }: { day: string; from: Date; to: Date }): Promise<PublicDay[]> {
  const rows = await sqlOf(tx)<Omit<PublicDay, 'counts'> & { counts: string }>`
    with missed as materialized (select public_id, count(distinct conversation)::int as talks from (${unanswered(tx, { from, to, limit: null })}) u group by 1)
    select p.id as "publicId",
      (select count(*)::int from public_talks k where k.area_id = p.area_id and k.public_id = p.id and k.begun_at >= ${from} and k.begun_at < ${to}) as talks,
      coalesce((select m.talks from missed m where m.public_id = p.id), 0) as unanswered,
      trim_scale(coalesce((select sum(b.usd + b.guessed_usd) from budget_days b where b.area_id = p.area_id and b.kind = 'person' and b.subject = p.person_id and b.day = ${day}::text::date), 0))::text as usd,
      coalesce((select jsonb_object_agg(what, jsonb_build_object('count', count, 'who', who)) from (
        select what, coalesce(max(count) filter (where who = ''), 0)::int as count, count(*) filter (where who <> '')::int as who from public_counts c where c.area_id = p.area_id and c.public_id = p.id and c.day = ${day}::text::date group by what) one), '{}')::text as counts
    from public_agents p where p.area_id = ${tx.area}`
  return rows.map(({ counts, ...row }) => ({ ...row, counts: JSON.parse(counts) as PublicDay['counts'] }))
}

/** Visitors who were not here since then and have no conversation any more, the counts of days before `day`, and the addresses of proofs from before `proofs`. How many visitors went. */
export async function deleteOldPublic(tx: AreaTx, { before, day, proofs }: { before: Date; day: string; proofs: Date }): Promise<number> {
  const sql = sqlOf(tx)
  await sql`delete from public_counts where area_id = ${tx.area} and day < ${day}::text::date`
  // the visitors before the proofs, which go with them. One whom somebody holds is there at this moment, and their turn comes the next time
  const { length } = await sql`
    delete from public_visitors where area_id = ${tx.area} and id in (
      select v.id from public_visitors v where v.area_id = ${tx.area} and v.last_at < ${before}
        and not exists (select 1 from public_talks k where k.area_id = v.area_id and k.visitor_id = v.id) for update skip locked) returning id`
  await sql`
    update public_proofs set address = null, code = null where area_id = ${tx.area} and id in (
      select id from public_proofs where area_id = ${tx.area} and address is not null and created_at < ${proofs} for no key update skip locked)`
  return length
}
