/** The rows of the threads from chat programs (DOR-4): `cowork_chat_*`, whose migration says what each column means. */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { ChannelEvent, Room } from '@nexgile/agent-runtime/chat'
import type { ChatRoomWho } from '@nexgile/platform-client'
import type { Standing } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { type DecryptForOrg, type EncryptForOrg, packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'

const CREDENTIAL_LABEL = 'cowork-chat-program'
const json = (value: unknown): string => JSON.stringify(value).replaceAll('\\u0000', '')
/** What people write anywhere can hold a sign that PostgreSQL does not take, and be longer than it is shown. */
export const nameOf = (text: string, most = 300): string => text.replace(/\p{Cc}+/gu, ' ').trim().slice(0, most).toWellFormed() || '?'

// ── programs ──────────────────────────────────────────────────────────

export interface ProgramRow {
  id: string
  orgId: string
  orgSlug: string
  kind: string
  outsideId: string
  name: string
  botName: string | null
  settings: Record<string, unknown>
  problem: string | null
  problemWord: string | null
  problemAt: Date | null
  heardAt: Date | null
  sendsAfter: Date | null
  pausedAt: Date | null
  /** Rights of the app that it was found to lack. */
  missing: string[]
  version: number
  connectedBy: string | null
  createdAt: Date
}

const PROGRAM = (tx: OrgTx) => tx.fragment`
  p.id, p.org_id as "orgId", o.slug as "orgSlug", p.kind, p.outside_id as "outsideId", p.name, p.bot_name as "botName", p.settings, p.problem, p.problem_word as "problemWord", p.problem_at as "problemAt",
  p.heard_at as "heardAt", p.sends_after as "sendsAfter", p.paused_at as "pausedAt", p.missing_rights as missing, p.version, p.connected_by as "connectedBy", p.created_at as "createdAt"`

export async function readProgram(tx: OrgTx, id: string, o: { lock?: boolean } = {}): Promise<ProgramRow | null> {
  const [row] = await tx.named('cowork_chat.program')<ProgramRow>`
    select ${PROGRAM(tx)} from cowork_chat_programs p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${id} ${o.lock ? tx.fragment`for update of p` : tx.fragment``}`
  return row ?? null
}

export const listPrograms = (tx: OrgTx): Promise<ProgramRow[]> =>
  tx.named('cowork_chat.programs')<ProgramRow>`select ${PROGRAM(tx)} from cowork_chat_programs p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} order by p.created_at, p.id`

export async function credentialOf(tx: OrgTx, decrypt: DecryptForOrg, id: string): Promise<{ credential: Record<string, string>; mark: string } | null> {
  const [row] = await tx.named('cowork_chat.credential')<{ encrypted: Uint8Array | null }>`select credential_encrypted as encrypted from cowork_chat_programs where org_id = ${tx.orgId} and id = ${id}`
  if (!row?.encrypted) return null
  const sealed = new Uint8Array(row.encrypted)
  const plain = await decrypt(tx, { label: CREDENTIAL_LABEL, id }, unpackEncrypted(sealed))
  return { credential: JSON.parse(new TextDecoder().decode(plain)) as Record<string, string>, mark: createHash('sha256').update(sealed).digest('hex') }
}

/** The workspace of the chat program is connected already, under another number, or this number has another workspace. */
export class ProgramTaken extends Error {
  override readonly name = 'ProgramTaken'
}

/** Connects a program, or gives the one that is there another login. Whoever comes with a number that belongs to something else is refused. */
export async function saveProgram(
  tx: OrgTx,
  encrypt: EncryptForOrg,
  p: { id: string; kind: string; outsideId: string; name: string; botName: string | null; settings: Record<string, unknown>; credential: Record<string, string>; by: string; at: Date },
): Promise<{ isNew: boolean }> {
  const { id } = p
  await tx.named('cowork_chat.connect_lock')`select pg_advisory_xact_lock(hashtextextended(${`cowork_chat.connect:${tx.orgId}:${p.kind}`}, 0))`
  const before = await tx.named('cowork_chat.program_of')<{ id: string; kind: string; outsideId: string }>`
    select id, kind, outside_id as "outsideId" from cowork_chat_programs where org_id = ${tx.orgId} and (id = ${id} or (kind = ${p.kind} and outside_id = ${p.outsideId}))`
  if (before.some((one) => one.id !== id || one.kind !== p.kind || one.outsideId !== p.outsideId)) throw new ProgramTaken()
  const sealed = packEncrypted(await encrypt(tx, { label: CREDENTIAL_LABEL, id }, JSON.stringify(p.credential)))
  await tx.named('cowork_chat.save_program')`
    insert into cowork_chat_programs (id, org_id, kind, outside_id, name, bot_name, settings, credential_encrypted, connected_by, created_at, updated_by, updated_at)
    values (${id}, ${tx.orgId}, ${p.kind}, ${p.outsideId}, ${nameOf(p.name)}, ${p.botName === null ? null : nameOf(p.botName)}, ${json(p.settings)}::text::jsonb, ${sealed}, ${p.by}, ${p.at}, ${p.by}, ${p.at})
    on conflict (org_id, kind, outside_id) do update set name = excluded.name, bot_name = excluded.bot_name, settings = excluded.settings, credential_encrypted = excluded.credential_encrypted,
      problem = null, problem_word = null, problem_at = null, sends_after = null, paused_at = null, missing_rights = '{}', checked_at = null, version = cowork_chat_programs.version + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  return { isNew: before.length === 0 }
}

export async function pauseProgram(tx: OrgTx, id: string, paused: boolean, by: string, at: Date): Promise<void> {
  await tx.named('cowork_chat.pause')`
    update cowork_chat_programs set paused_at = ${paused ? at : null}, version = version + 1, updated_by = ${by}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

/** What the program said when something went wrong, with the time since which it does; null: it works. */
export async function noteProblem(tx: OrgTx, id: string, problem: { code: string; word: string } | null, at: Date): Promise<void> {
  await tx.named('cowork_chat.problem')`
    update cowork_chat_programs set problem = ${problem?.code ?? null}, problem_word = ${problem ? nameOf(problem.word, 200) : null}, problem_at = case when ${problem === null} then null when problem = ${problem?.code ?? null} then problem_at else ${at} end
    where org_id = ${tx.orgId} and id = ${id} and (problem is distinct from ${problem?.code ?? null} or problem_word is distinct from ${problem ? nameOf(problem.word, 200) : null})`
}

export async function noteNames(tx: OrgTx, id: string, names: { bot: string; place: string | null }): Promise<void> {
  await tx.named('cowork_chat.names')`
    update cowork_chat_programs set bot_name = ${nameOf(names.bot)}, name = coalesce(${names.place === null ? null : nameOf(names.place)}, name) where org_id = ${tx.orgId} and id = ${id}`
}

/** `<right>@<team>` where each team gives it by itself. */
const RIGHT = /^[\w:.-]{1,100}(?:@[\w:.@-]{1,200})?$/
/** What the chat program said of the rights of the app: all that it lacks, or one more that a call needed. */
export async function noteRights(tx: OrgTx, id: string, rights: { all: readonly string[] } | { one: string }): Promise<void> {
  const [all, one] = 'all' in rights ? [`{${rights.all.filter((name) => RIGHT.test(name)).slice(0, 50).join(',')}}`, null] : [null, RIGHT.test(rights.one) ? rights.one : null]
  if (all === null && one === null) return
  await tx.named('cowork_chat.rights')`
    update cowork_chat_programs set missing_rights = case when ${one}::text is null then ${all}::text[] else array_append(missing_rights, ${one}::text) end
    where org_id = ${tx.orgId} and id = ${id} and (${one}::text is null or (not missing_rights @> array[${one}::text] and cardinality(missing_rights) < 50))`
}

export async function noteChecked(tx: OrgTx, id: string, at: Date): Promise<void> {
  await tx.named('cowork_chat.checked')`update cowork_chat_programs set checked_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

export async function waitBeforeSending(tx: OrgTx, id: string, until: Date): Promise<void> {
  await tx.named('cowork_chat.wait')`update cowork_chat_programs set sends_after = greatest(sends_after, ${until}::timestamptz) where org_id = ${tx.orgId} and id = ${id}`
}

// ── rooms ──────────────────────────────────────────────────────────

export interface RoomRow {
  id: string
  programId: string
  outsideId: string
  name: string | null
  isPrivate: boolean
  isThere: boolean
  isArchived: boolean
  /** Another company reads it too. */
  isShared: boolean
  repositoryId: string | null
  /** Null too when the repository is no longer connected. */
  repository: string | null
  who: ChatRoomWho
  people: string[]
  showsReports: boolean
  showsCode: boolean
  showsCost: boolean
  /** USE-4: answers about the sources of the organisation, with what everybody in it may see. */
  showsData: boolean
  version: number
}

export const ROOM = (tx: OrgTx) => tx.fragment`
  r.id, r.program_id as "programId", r.outside_id as "outsideId", r.name, r.is_private as "isPrivate", r.is_there as "isThere", r.is_archived as "isArchived", r.is_shared as "isShared",
  case when g.removed_at is null then r.repository_id end as "repositoryId", case when g.removed_at is null then g.full_name end as repository, r.who, r.people::text[] as people,
  r.shows_reports as "showsReports", r.shows_code as "showsCode", r.shows_cost as "showsCost", r.shows_data as "showsData", r.version`
export const ROOM_FROM = (tx: OrgTx) => tx.fragment`cowork_chat_rooms r left join repositories g on g.org_id = r.org_id and g.id = r.repository_id`

/** Whether the settings of a channel let this person start something there. */
export const isHeardIn = ({ who: rule, people }: Pick<RoomRow, 'who' | 'people'>, userId: string, who: Standing): boolean =>
  rule === 'linked' || (rule === 'people' ? people.includes(userId) : memberAllows(who, 'cowork.threads.start'))

export async function readRoom(tx: OrgTx, id: string, o: { lock?: boolean } = {}): Promise<RoomRow | null> {
  const [row] = await tx.named('cowork_chat.room')<RoomRow>`select ${ROOM(tx)} from ${ROOM_FROM(tx)} where r.org_id = ${tx.orgId} and r.id = ${id} ${o.lock ? tx.fragment`for update of r` : tx.fragment``}`
  return row ?? null
}

export async function readRoomOf(tx: OrgTx, programId: string, outsideId: string): Promise<RoomRow | null> {
  const [row] = await tx.named('cowork_chat.room_of')<RoomRow>`select ${ROOM(tx)} from ${ROOM_FROM(tx)} where r.org_id = ${tx.orgId} and r.program_id = ${programId} and r.outside_id = ${outsideId}`
  return row ?? null
}

export interface RoomSeen {
  id: string
  /** Left out: nobody said it now, and what is known stays. */
  name?: string
  isPrivate?: boolean
  isThere?: boolean
  isArchived?: boolean
  isShared?: boolean
}

/** What a chat program says of a channel. */
export const roomSeen = ({ id, name, isClosed, isArchived, isShared }: Room, isThere?: boolean): RoomSeen => ({
  id, ...(name ? { name } : {}), ...(isClosed === undefined ? {} : { isPrivate: isClosed }), ...(isArchived === undefined ? {} : { isArchived }), ...(isShared === undefined ? {} : { isShared }), ...(isThere === undefined ? {} : { isThere }),
})

/** Writes down what is known of a channel now. What people chose for it stays. */
export async function seeRoom(tx: OrgTx, programId: string, seen: RoomSeen, at: Date): Promise<string> {
  const { name, isPrivate, isThere, isArchived, isShared } = seen
  const [row] = await tx.named('cowork_chat.see_room')<{ id: string }>`
    insert into cowork_chat_rooms as r (id, org_id, program_id, outside_id, name, is_private, is_there, is_archived, is_shared, created_at, updated_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${programId}, ${seen.id}, ${name === undefined ? null : nameOf(name)}, ${isPrivate ?? false}, ${isThere ?? true}, ${isArchived ?? false}, ${isShared ?? false}, ${at}, ${at})
    on conflict (org_id, program_id, outside_id) do update set name = coalesce(excluded.name, r.name), is_private = coalesce(${isPrivate ?? null}, r.is_private),
      is_there = coalesce(${isThere ?? null}, r.is_there), is_archived = coalesce(${isArchived ?? null}, r.is_archived), is_shared = coalesce(${isShared ?? null}, r.is_shared)
    returning id`
  return row!.id
}

/** Those whose number begins with `prefix` and that are not in the list are not there any more. */
export async function roomsLeft(tx: OrgTx, programId: string, prefix: string, there: readonly string[]): Promise<void> {
  await tx.named('cowork_chat.rooms_left')`
    update cowork_chat_rooms set is_there = false where org_id = ${tx.orgId} and program_id = ${programId} and is_there and starts_with(outside_id, ${prefix}) 
      and not exists (select 1 from jsonb_array_elements_text(${JSON.stringify(there)}::text::jsonb) as t(id) where t.id = outside_id)`
}

/** The numbers of the channels in which the bot is, as the chat program calls them. */
export async function knownRooms(tx: OrgTx, programId: string): Promise<string[]> {
  const rows = await tx.named('cowork_chat.known_rooms')<{ id: string }>`select outside_id as id from cowork_chat_rooms where org_id = ${tx.orgId} and program_id = ${programId} and is_there order by updated_at desc limit 5000`
  return rows.map(({ id }) => id)
}

/** The teams of channels that have one: `<team>/<channel>` is called `<its name> / <name of the channel>`. */
export async function teamNames(tx: OrgTx): Promise<{ programId: string; id: string; name: string }[]> {
  return tx.named('cowork_chat.team_names')<{ programId: string; id: string; name: string }>`
    select distinct on (program_id, split_part(outside_id, '/', 1)) program_id as "programId", split_part(outside_id, '/', 1) as id, regexp_replace(name, ' / [^/]*$', '') as name
    from cowork_chat_rooms where org_id = ${tx.orgId} and outside_id like '%/%' and name like '% / %' order by program_id, split_part(outside_id, '/', 1), updated_at desc`
}

export async function saveRoom(tx: OrgTx, id: string, set: Partial<Pick<RoomRow, 'repositoryId' | 'who' | 'people' | 'showsReports' | 'showsCode' | 'showsCost' | 'showsData'>>, by: string, at: Date): Promise<void> {
  const people = set.people === undefined ? null : `{${set.people.join(',')}}`
  await tx.named('cowork_chat.save_room')`
    update cowork_chat_rooms set repository_id = case when ${set.repositoryId === undefined} then repository_id else ${set.repositoryId ?? null}::uuid end, who = coalesce(${set.who ?? null}, who),
      people = coalesce(${people}::uuid[], people), shows_reports = coalesce(${set.showsReports ?? null}, shows_reports), shows_code = coalesce(${set.showsCode ?? null}, shows_code),
      shows_cost = coalesce(${set.showsCost ?? null}, shows_cost), shows_data = coalesce(${set.showsData ?? null}, shows_data), version = version + 1, updated_by = ${by}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
}

// ── accounts ──────────────────────────────────────────────────────────

export type Stranger = 'guest' | 'other_company' | 'bot'

export interface AccountRow {
  id: string
  programId: string
  outsideId: string
  name: string
  stranger: Stranger | null
  userId: string | null
  privatePlace: string | null
  askedAt: Date | null
  toldAt: Date | null
  offerId: string | null
  offerEndsAt: Date | null
  codeHash: string | null
  claimedBy: string | null
  tries: number
  guessedUntil: Date | null
}

const ACCOUNT = (tx: OrgTx) => tx.fragment`
  a.id, a.program_id as "programId", a.outside_id as "outsideId", a.name, a.stranger, a.user_id as "userId", a.private_place as "privatePlace", a.asked_at as "askedAt", a.told_at as "toldAt",
  a.offer_id as "offerId", a.offer_ends_at as "offerEndsAt", a.code_hash as "codeHash", a.claimed_by as "claimedBy", a.tries, a.guessed_until as "guessedUntil"`

export async function readAccount(tx: OrgTx, by: { id: string } | { offerHash: string } | { programId: string; outsideId: string }, o: { lock?: boolean } = {}): Promise<AccountRow | null> {
  const which = 'id' in by ? tx.fragment`a.id = ${by.id}` : 'outsideId' in by ? tx.fragment`a.program_id = ${by.programId} and a.outside_id = ${by.outsideId}` : tx.fragment`a.offer_hash = ${by.offerHash}`
  const [row] = await tx.named('cowork_chat.account')<AccountRow>`select ${ACCOUNT(tx)} from cowork_chat_accounts a where a.org_id = ${tx.orgId} and ${which} ${o.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** The account that a person has connected in a program, and what the chat program said of the channels that they read there (`sees_rooms`). */
export interface OwnAccount {
  id: string
  programId: string
  outsideId: string
  sees: Record<string, boolean>
}
export const accountsOf = (tx: OrgTx, userId: string): Promise<OwnAccount[]> =>
  tx.named('cowork_chat.accounts_of')<OwnAccount>`select id, program_id as "programId", outside_id as "outsideId", sees_rooms as sees from cowork_chat_accounts where org_id = ${tx.orgId} and user_id = ${userId} and stranger is null`

/** What the chat program said, by the ids of the channels. */
export async function noteSees(tx: OrgTx, accountId: string, sees: Readonly<Record<string, boolean>>): Promise<void> {
  if (Object.keys(sees).length === 0) return
  await tx.named('cowork_chat.note_sees')`update cowork_chat_accounts set sees_rooms = sees_rooms || ${json(sees)}::text::jsonb where org_id = ${tx.orgId} and id = ${accountId} and not sees_rooms @> ${json(sees)}::text::jsonb`
}

/** Writes down who wrote. The number of the account counts, never its name. The row is locked. */
export async function seeAccount(tx: OrgTx, programId: string, seen: { id: string; name: string; stranger: Stranger | null; privatePlace: string | null }, at: Date): Promise<AccountRow> {
  const [row] = await tx.named('cowork_chat.see_account')<AccountRow>`
    insert into cowork_chat_accounts as a (id, org_id, program_id, outside_id, name, stranger, private_place, last_message_at, created_at, updated_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${programId}, ${seen.id}, ${nameOf(seen.name)}, ${seen.stranger}, ${seen.privatePlace}, ${at}, ${at}, ${at})
    on conflict (org_id, program_id, outside_id) do update set name = excluded.name, stranger = excluded.stranger, private_place = coalesce(excluded.private_place, a.private_place), last_message_at = excluded.last_message_at,
      user_id = case when excluded.stranger is null then a.user_id end, linked_at = case when excluded.stranger is null then a.linked_at end, updated_at = excluded.updated_at
    returning ${ACCOUNT(tx)}`
  return row!
}

type AccountPatch = Partial<Pick<AccountRow, 'privatePlace' | 'askedAt' | 'toldAt' | 'offerId' | 'offerEndsAt' | 'codeHash' | 'claimedBy' | 'tries' | 'guessedUntil'>> & { offerHash?: string | null; refused?: true }
const ACCOUNT_COLUMNS: Record<Exclude<keyof AccountPatch, 'refused'>, string> = {
  privatePlace: 'private_place', askedAt: 'asked_at', toldAt: 'told_at', offerId: 'offer_id', offerHash: 'offer_hash', offerEndsAt: 'offer_ends_at', codeHash: 'code_hash', claimedBy: 'claimed_by', tries: 'tries', guessedUntil: 'guessed_until',
}
/** What an offer of a link leaves behind when it is over. */
export const NO_OFFER = { offerId: null, offerHash: null, offerEndsAt: null, codeHash: null, claimedBy: null, tries: 0 } as const satisfies AccountPatch

export async function saveAccount(tx: OrgTx, id: string, patch: AccountPatch, at: Date): Promise<void> {
  const has = (key: keyof typeof ACCOUNT_COLUMNS): boolean => key in patch
  await tx.named('cowork_chat.save_account')`
    update cowork_chat_accounts set
      private_place = case when ${has('privatePlace')} then ${patch.privatePlace ?? null} else private_place end, asked_at = case when ${has('askedAt')} then ${patch.askedAt ?? null}::timestamptz else asked_at end,
      told_at = case when ${has('toldAt')} then ${patch.toldAt ?? null}::timestamptz else told_at end, offer_id = case when ${has('offerId')} then ${patch.offerId ?? null}::uuid else offer_id end,
      offer_hash = case when ${has('offerHash')} then ${patch.offerHash ?? null} else offer_hash end, offer_ends_at = case when ${has('offerEndsAt')} then ${patch.offerEndsAt ?? null}::timestamptz else offer_ends_at end,
      code_hash = case when ${has('codeHash')} then ${patch.codeHash ?? null} else code_hash end, claimed_by = case when ${has('claimedBy')} then ${patch.claimedBy ?? null}::uuid else claimed_by end,
      tries = case when ${has('tries')} then ${patch.tries ?? 0} else tries end, guessed_until = case when ${has('guessedUntil')} then ${patch.guessedUntil ?? null}::timestamptz else guessed_until end, refused = refused + ${patch.refused ? 1 : 0}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
}

/** From now on this account is this person's. Another one that they had in the program is so no more: each person has one there. */
export async function linkAccount(tx: OrgTx, account: Pick<AccountRow, 'id' | 'programId'>, userId: string, at: Date): Promise<void> {
  await tx.named('cowork_chat.link_lock')`select pg_advisory_xact_lock(hashtextextended(${`cowork_chat.link:${account.programId}:${userId}`}, 0))`
  await tx.named('cowork_chat.link_before')`update cowork_chat_accounts set user_id = null, linked_at = null, updated_at = ${at} where org_id = ${tx.orgId} and program_id = ${account.programId} and user_id = ${userId} and id <> ${account.id}`
  await tx.named('cowork_chat.link')`update cowork_chat_accounts set user_id = ${userId}, linked_at = ${at}, refused = 0 where org_id = ${tx.orgId} and id = ${account.id}`
  await saveAccount(tx, account.id, NO_OFFER, at)
}

/** Answers whose it was, or null: it was nobody's. */
export async function unlinkAccount(tx: OrgTx, id: string, at: Date): Promise<string | null> {
  const [row] = await tx.named('cowork_chat.unlink')<{ userId: string }>`
    with before as (select id, user_id from cowork_chat_accounts where org_id = ${tx.orgId} and id = ${id} and user_id is not null for update)
    update cowork_chat_accounts a set user_id = null, linked_at = null, asked_at = null, updated_at = ${at} from before b where a.org_id = ${tx.orgId} and a.id = b.id returning b.user_id as "userId"`
  return row?.userId ?? null
}

/** The names of members, as the app shows them. */
export async function namesOf(tx: OrgTx, userIds: readonly string[]): Promise<Map<string, string>> {
  const rows = await tx.named('cowork_chat.people_names')<{ id: string; name: string }>`
    select u.id, coalesce(nullif(u.display_name, ''), 'A colleague') as name from users u join memberships m on m.user_id = u.id and m.org_id = ${tx.orgId} where u.id = any(${`{${userIds.join(',')}}`}::uuid[])`
  return new Map(rows.map((row) => [row.id, row.name]))
}

// ── conversations ──────────────────────────────────────────────────────────

export interface ConversationRow {
  id: string
  programId: string
  place: string
  roomId: string | null
  accountId: string | null
  threadId: string | null
  round: number
  repositoryId: string | null
  repositoryAt: Date | null
  lastAt: Date | null
  stoppedAt: Date | null
  told: string[]
  /** The last message of the thread's chat that was looked at, for words that somebody writes in the app. */
  appSeen: string | null
  /** AUT-8: it belongs to a workstream that lives in the channel, and to this thread of it; null: to its coordinator. */
  homeId: string | null
  runnerThread: string | null
}

const CONVERSATION = (tx: OrgTx) => tx.fragment`
  c.id, c.program_id as "programId", c.place, c.room_id as "roomId", c.account_id as "accountId", c.thread_id as "threadId", c.round, c.repository_id as "repositoryId", c.repository_at as "repositoryAt",
  c.last_at as "lastAt", c.stopped_at as "stoppedAt", c.told, c.app_seen as "appSeen", c.home_id as "homeId", c.runner_thread as "runnerThread"`

export async function readConversation(tx: OrgTx, by: { id: string } | { threadId: string } | { programId: string; place: string }, o: { lock?: boolean } = {}): Promise<ConversationRow | null> {
  const which = 'id' in by ? tx.fragment`c.id = ${by.id}` : 'threadId' in by ? tx.fragment`c.thread_id = ${by.threadId}` : tx.fragment`c.program_id = ${by.programId} and c.place = ${by.place}`
  const [row] = await tx.named('cowork_chat.conversation')<ConversationRow>`select ${CONVERSATION(tx)} from cowork_chat_conversations c where c.org_id = ${tx.orgId} and ${which} ${o.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

export async function openConversation(tx: OrgTx, c: { programId: string; place: string; roomId: string | null; accountId: string | null; homeId?: string }, at: Date): Promise<ConversationRow> {
  const [row] = await tx.named('cowork_chat.open_conversation')<ConversationRow>`
    insert into cowork_chat_conversations as c (id, org_id, program_id, place, room_id, account_id, home_id, created_at, updated_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${c.programId}, ${c.place}, ${c.roomId}, ${c.accountId}, ${c.homeId ?? null}, ${at}, ${at})
    on conflict (org_id, program_id, place) do update set updated_at = excluded.updated_at, home_id = coalesce(c.home_id, excluded.home_id) returning ${CONVERSATION(tx)}`
  return row!
}

type ConversationPatch = Partial<Pick<ConversationRow, 'accountId' | 'threadId' | 'round' | 'repositoryId' | 'repositoryAt' | 'lastAt' | 'stoppedAt' | 'told' | 'appSeen' | 'homeId'>>
/** So many keys of messages are kept: what somebody wrote longer ago comes no second time. */
const MOST_TOLD = 300

export async function saveConversation(tx: OrgTx, before: ConversationRow, patch: ConversationPatch, at: Date): Promise<ConversationRow> {
  const next = { ...before, ...patch, told: (patch.told ?? before.told).slice(-MOST_TOLD) }
  await tx.named('cowork_chat.save_conversation')`
    update cowork_chat_conversations set account_id = ${next.accountId}, thread_id = ${next.threadId}, round = ${next.round}, repository_id = ${next.repositoryId}, repository_at = ${next.repositoryAt}, last_at = ${next.lastAt},
      stopped_at = ${next.stoppedAt}, told = ${json(next.told)}::text::jsonb, app_seen = ${next.appSeen}, home_id = ${next.homeId}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${before.id}`
  return next
}

/** So far somebody looked for words that were written in the app. Nothing of it counts for another thread that began here meanwhile. */
export async function noteAppSeen(tx: OrgTx, id: string, threadId: string, last: string): Promise<void> {
  await tx.named('cowork_chat.app_seen')`update cowork_chat_conversations set app_seen = ${last} where org_id = ${tx.orgId} and id = ${id} and thread_id = ${threadId}`
}

// ── what a program told ──────────────────────────────────────────────────────────

export interface EventRow {
  id: string
  programId: string
  key: string
  place: string
  content: ChannelEvent & { /** It waited here for an answer, and is not late. */ hasWaited?: true }
  writtenAt: Date
  heardAt: Date
  tries: number
}

export async function keepEvent(tx: OrgTx, programId: string, event: ChannelEvent, place: string, at: Date): Promise<boolean> {
  const written = event.writtenAt === undefined ? at : new Date(event.writtenAt)
  const rows = await tx.named('cowork_chat.keep_event')`
    insert into cowork_chat_events (id, org_id, program_id, key, place, kind, written_at, heard_at, content)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${programId}, ${event.key}, ${place}, ${event.kind}, ${Number.isNaN(written.getTime()) || written > at ? at : written}, ${at}, ${json(event)}::text::jsonb)
    on conflict (org_id, program_id, key) do nothing returning id`
  await tx.named('cowork_chat.heard')`update cowork_chat_programs set heard_at = ${at} where org_id = ${tx.orgId} and id = ${programId} and (heard_at is null or heard_at < ${new Date(at.getTime() - 10_000)})`
  return rows.length > 0
}

export const lockPlace = async (tx: OrgTx, what: 'hear' | 'say', programId: string, place: string): Promise<void> => {
  await tx.named('cowork_chat.lock')`select pg_advisory_xact_lock(hashtextextended(${`cowork_chat.${what}:${programId}:${place}`}, 0))`
}

/** The next event of a place, for one worker at a time. `held`: somebody else works there, and goes on with what comes. */
export async function takeEvent(tx: OrgTx, programId: string, place: string, worker: string, now: Date, until: Date): Promise<EventRow | 'held' | 'nothing' | { due: Date }> {
  await lockPlace(tx, 'hear', programId, place)
  const [next] = await tx.named('cowork_chat.next_event')<{ id: string; dueAt: Date | null; heldBy: string | null; heldUntil: Date | null }>`
    select id, due_at as "dueAt", held_by as "heldBy", held_until as "heldUntil" from cowork_chat_events where org_id = ${tx.orgId} and program_id = ${programId} and place = ${place} and done_at is null
    order by (held_until > ${now}) desc nulls last, written_at, id limit 1`
  if (!next) return 'nothing'
  if (next.heldUntil && next.heldUntil > now && next.heldBy !== worker) return 'held'
  if (next.dueAt && next.dueAt > now) return { due: next.dueAt }
  const [row] = await tx.named('cowork_chat.take_event')<EventRow>`
    update cowork_chat_events set held_by = ${worker}, held_until = ${until}, tries = tries + 1 where org_id = ${tx.orgId} and id = ${next.id}
    returning id, program_id as "programId", key, place, content, written_at as "writtenAt", heard_at as "heardAt", tries`
  return row!
}

/** Somebody else works on the event by now: this process was too slow, and what it wanted to write is not written. */
export class EventLost extends Error {
  override readonly name = 'EventLost'
}

/** It is done. `keeps`: its words are needed again, once somebody has answered. Throws when `worker` does not hold it any more. */
export async function endEvent(tx: OrgTx, id: string, worker: string, result: string, at: Date, o: { keeps?: boolean } = {}): Promise<void> {
  const rows = await tx.named('cowork_chat.end_event')`
    update cowork_chat_events set done_at = ${at}, result = ${result}, held_by = null, held_until = null, due_at = null, content = case when ${o.keeps === true} then content end
    where org_id = ${tx.orgId} and id = ${id} and held_by = ${worker} and done_at is null returning id`
  if (rows.length === 0) throw new EventLost()
}

export async function putOffEvent(tx: OrgTx, id: string, worker: string, until: Date): Promise<void> {
  await tx.named('cowork_chat.put_off_event')`update cowork_chat_events set held_by = null, held_until = null, due_at = ${until} where org_id = ${tx.orgId} and id = ${id} and held_by = ${worker}`
}

/** What waits for an answer: a link of its writer, or a repository. */
type Waiting = { programId: string } & ({ result: 'waits_repository'; place: string } | { result: 'waits_link'; personId: string })
const waiting = (tx: OrgTx, w: Waiting) =>
  tx.fragment`org_id = ${tx.orgId} and program_id = ${w.programId} and result = ${w.result} and content is not null and ${'place' in w ? tx.fragment`place = ${w.place}` : tx.fragment`content->'person'->>'id' = ${w.personId}`}`

/** Events that waited are looked at again. Answers the places in which they are. */
export async function reopenEvents(tx: OrgTx, w: Waiting): Promise<string[]> {
  const rows = await tx.named('cowork_chat.reopen')<{ place: string }>`
    update cowork_chat_events set done_at = null, result = null, tries = 0, content = jsonb_set(content, '{hasWaited}', 'true') where ${waiting(tx, w)} returning place`
  return [...new Set(rows.map((row) => row.place))]
}
/** Nobody waits for them any more. */
export async function dropEvents(tx: OrgTx, w: Waiting, result: string): Promise<number> {
  return (await tx.named('cowork_chat.drop')`update cowork_chat_events set content = null, result = ${result} where ${waiting(tx, w)} returning id`).length
}

/** Whether somebody talks with the bot in this place, or is about to. The change of a message that never came is no talk. */
export async function isKnownPlace(tx: OrgTx, programId: string, place: string): Promise<boolean> {
  const rows = await tx.named('cowork_chat.known_place')`
    select 1 from cowork_chat_conversations where org_id = ${tx.orgId} and program_id = ${programId} and place = ${place}
    union all select 1 from cowork_chat_events where org_id = ${tx.orgId} and program_id = ${programId} and place = ${place} and content is not null
      and result is distinct from 'words_changed' limit 1`
  return rows.length > 0
}

/** A chat program may send the same event again until then, and its button may be pressed. */
export const KEPT_MS = 30 * 86_400_000

/** What became of an event; null: nobody told it yet. */
export async function resultOfEvent(tx: OrgTx, programId: string, key: string): Promise<{ result: string | null; waits: boolean } | null> {
  const [row] = await tx.named('cowork_chat.event_result')<{ result: string | null; waits: boolean }>`
    select result, content is not null as waits from cowork_chat_events where org_id = ${tx.orgId} and program_id = ${programId} and key = ${key}`
  return row ?? null
}

/** What the writer of a message has made of it since, as far as somebody told it. `text` null: it was taken back. */
export async function laterWords(tx: OrgTx, programId: string, place: string, key: string, at: Date): Promise<{ text: string | null } | null> {
  const [row] = await tx.named('cowork_chat.later_words')<{ kind: string; text: string | null }>`
    select kind, content->>'text' as text from cowork_chat_events
    where org_id = ${tx.orgId} and program_id = ${programId} and place = ${place} and kind in ('changed', 'deleted') and content->>'about' = ${key} order by (kind = 'deleted') desc, written_at desc, id desc limit 1`
  if (!row) return null
  // these words count from the start, so nobody is told afterwards that a change came too late. They stay, for a message that is read once more
  await tx.named('cowork_chat.end_changes')`
    update cowork_chat_events set done_at = ${at}, result = 'words_changed', due_at = null
    where org_id = ${tx.orgId} and program_id = ${programId} and place = ${place} and kind in ('changed', 'deleted') and content->>'about' = ${key} and done_at is null`
  return { text: row.kind === 'deleted' ? null : row.text }
}

// ── what the bot says ──────────────────────────────────────────────────────────

export interface MessageRow {
  id: string
  programId: string
  place: string
  conversationId: string | null
  accountId: string | null
  slot: string
  kind: string
  content: Record<string, unknown>
  version: number
  sent: Array<{ id: string; digest: string }>
  mayBeSent: boolean
  sentAt: Date | null
  tries: number
  createdAt: Date
}

const MESSAGE = (tx: OrgTx) => tx.fragment`
  m.id, m.program_id as "programId", m.place, m.conversation_id as "conversationId", m.account_id as "accountId", m.slot, m.kind, m.content, m.version, m.sent, m.may_be_sent as "mayBeSent", m.sent_at as "sentAt", m.tries, m.created_at as "createdAt"`

export interface NewMessage {
  programId: string
  place: string
  conversationId?: string | null
  accountId?: string | null
  /** Which message of the place it is: one that is there already is not said again. */
  slot: string
  kind: string
  content: Record<string, unknown>
}

/** Writes down what is to be said. False: it was said before. */
export async function wantMessage(tx: OrgTx, m: NewMessage, at: Date): Promise<string | null> {
  const [row] = await tx.named('cowork_chat.want_message')<{ id: string }>`
    insert into cowork_chat_messages (id, org_id, program_id, place, conversation_id, account_id, slot, kind, content, due_at, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${m.programId}, ${m.place}, ${m.conversationId ?? null}, ${m.accountId ?? null}, ${m.slot}, ${m.kind}, ${json(m.content)}::text::jsonb, ${at}, ${at})
    on conflict (org_id, program_id, place, slot) do nothing returning id`
  return row?.id ?? null
}

export async function readMessage(tx: OrgTx, by: { id: string } | { programId: string; place: string; slot: string }, o: { lock?: boolean } = {}): Promise<MessageRow | null> {
  const which = 'id' in by ? tx.fragment`m.id = ${by.id}` : tx.fragment`m.program_id = ${by.programId} and m.place = ${by.place} and m.slot = ${by.slot}`
  const [row] = await tx.named('cowork_chat.message')<MessageRow>`select ${MESSAGE(tx)} from cowork_chat_messages m where m.org_id = ${tx.orgId} and ${which} ${o.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** The open messages of a kind in a conversation: those that somebody can still answer, or that still change. */
export const messagesOf = (tx: OrgTx, conversationId: string, kinds: readonly string[]): Promise<MessageRow[]> =>
  tx.named('cowork_chat.messages_of')<MessageRow>`
    select ${MESSAGE(tx)} from cowork_chat_messages m where m.org_id = ${tx.orgId} and m.conversation_id = ${conversationId} and m.kind = any(${`{${kinds.join(',')}}`}::text[]) and m.content is not null order by m.position for update`

/** It is to say something else. `at`: when it is changed at the earliest. */
export async function changeMessage(tx: OrgTx, id: string, content: Record<string, unknown> | null, at: Date): Promise<void> {
  await tx.named('cowork_chat.change_message')`
    update cowork_chat_messages set content = coalesce(${content === null ? null : json(content)}::text::jsonb, content), version = version + 1, tries = 0,
      due_at = case when held_until is null then least(due_at, ${at}::timestamptz) else ${at}::timestamptz end
    where org_id = ${tx.orgId} and id = ${id} and content is not null`
}

/** The next message of a place that is due, for one worker at a time and in the order in which they were wanted. */
export async function takeMessage(tx: OrgTx, programId: string, place: string, worker: string, now: Date, until: Date): Promise<MessageRow | 'held' | 'nothing' | { due: Date }> {
  await lockPlace(tx, 'say', programId, place)
  const open = await tx.named('cowork_chat.next_message')<{ id: string; dueAt: Date; isThere: boolean; heldBy: string | null; heldUntil: Date | null }>`
    select id, due_at as "dueAt", sent_version > 0 as "isThere", held_by as "heldBy", held_until as "heldUntil" from cowork_chat_messages
    where org_id = ${tx.orgId} and program_id = ${programId} and place = ${place} and due_at is not null order by position limit 200`
  if (open.some((m) => m.heldUntil && m.heldUntil > now && m.heldBy !== worker)) return 'held'
  // a new message never overtakes another new one; a change of one that is there waits for nobody
  const firstNew = open.find((m) => !m.isThere)
  const can = open.filter((m) => m.isThere || m === firstNew)
  const next = can.find((m) => m.dueAt <= now)
  if (!next) return can.length === 0 ? 'nothing' : { due: new Date(Math.min(...can.map((m) => m.dueAt.getTime()))) }
  const [row] = await tx.named('cowork_chat.take_message')<MessageRow>`
    update cowork_chat_messages m set held_by = ${worker}, held_until = ${until}, tries = tries + 1 where m.org_id = ${tx.orgId} and m.id = ${next.id} returning ${MESSAGE(tx)}`
  return row!
}

export async function notePart(tx: OrgTx, id: string, set: { mayBeSent: true } | { sent: MessageRow['sent']; at: Date }): Promise<void> {
  if ('mayBeSent' in set) await tx.named('cowork_chat.may_be_sent')`update cowork_chat_messages set may_be_sent = true where org_id = ${tx.orgId} and id = ${id}`
  else await tx.named('cowork_chat.part_sent')`update cowork_chat_messages set sent = ${json(set.sent)}::text::jsonb, may_be_sent = false, sent_at = ${set.at} where org_id = ${tx.orgId} and id = ${id}`
}

/** What was found out for it when it was sent. It says nothing else than before because of it. */
export async function keepContent(tx: OrgTx, id: string, version: number, content: Record<string, unknown>): Promise<void> {
  await tx.named('cowork_chat.keep_content')`update cowork_chat_messages set content = ${json(content)}::text::jsonb where org_id = ${tx.orgId} and id = ${id} and version = ${version}`
}

/** It is as it should be. `version`: the one that was sent; when it is to say something else by now, it stays due. `again`: when it is looked at again. */
export async function endMessage(tx: OrgTx, id: string, set: { version: number; again: Date | null; forget: boolean; problem?: string; word?: string; at: Date }): Promise<void> {
  await tx.named('cowork_chat.end_message')`
    update cowork_chat_messages set held_by = null, held_until = null, tries = 0, sent_version = ${set.version}, problem = ${set.problem ?? null}, problem_word = ${set.word ?? null}, problem_at = ${set.problem ? set.at : null},
      due_at = case when version > ${set.version} then coalesce(due_at, ${set.at}) else ${set.again}::timestamptz end, content = case when ${set.forget} and version = ${set.version} then null else content end
    where org_id = ${tx.orgId} and id = ${id}`
}

/** A message that was not sent yet comes after everything that is wanted by now. */
export async function sayAfterwards(tx: OrgTx, { programId, place, slot }: { programId: string; place: string; slot: string }, at: Date): Promise<void> {
  await tx.named('cowork_chat.say_afterwards')`
    update cowork_chat_messages set position = default, held_by = null, held_until = null, tries = 0, due_at = ${at}
    where org_id = ${tx.orgId} and program_id = ${programId} and place = ${place} and slot = ${slot} and sent = '[]'::jsonb and not may_be_sent and due_at is not null`
}

export async function putOffMessage(tx: OrgTx, id: string, until: Date, problem: { code: string; word: string; at: Date }): Promise<void> {
  await tx.named('cowork_chat.put_off_message')`
    update cowork_chat_messages set held_by = null, held_until = null, due_at = ${until}, problem = ${problem.code}, problem_word = ${problem.word}, problem_at = ${problem.at} where org_id = ${tx.orgId} and id = ${id}`
}
