/** The rows of the workstreams that live in a channel (AUT-8): `cowork_chat_homes`, whose migration says what each column means, and their conversations. */
import type { OrgTx } from '@nexgile/db'
import type { ChatHomeHeld } from '@nexgile/platform-client'
import type { WorkstreamNow } from '@nexgile/shared/threads/outside-workstream'
import { mayWork } from '../../threads/service.ts'
import { type ConversationRow, type MessageRow, nameOf, readConversation, wantMessage } from '../store.ts'
import type { Compared, SeenWork } from './summary.ts'

/** How it stood when its workspace spoke last. `isGone`: the workspace does not have it any more. */
export type HomeNow = WorkstreamNow & { isGone?: true }

export interface HomeRow {
  id: string
  programId: string
  roomId: string
  workspaceId: string
  projectId: string
  name: string
  ownerId: string | null
  every: 'day' | 'week'
  day: number
  at: string
  timeZone: string
  nextAt: Date
  wasPrivate: boolean
  startedAt: Date
  now: HomeNow | null
  nowAt: Date | null
  work: SeenWork
  last: Compared | null
  version: number
  /** Of its channel, its chat program, its workspace and its organisation. */
  room: { outsideId: string; name: string | null; isPrivate: boolean; isThere: boolean; isArchived: boolean; isShared: boolean }
  kind: string
  isPaused: boolean
  workspaceName: string
  orgSlug: string
  /** An operator suspended it, or its own key (CTL-9) does not open its data any more. */
  isHalted: boolean
}

const HOME = (tx: OrgTx) => tx.fragment`
  h.id, h.program_id as "programId", h.room_id as "roomId", h.workspace_id as "workspaceId", h.project_id as "projectId", h.name, h.owner_id as "ownerId", h.every, h.day, h.at, h.time_zone as "timeZone",
  h.next_at as "nextAt", h.was_private as "wasPrivate", h.started_at as "startedAt", h.now, h.now_at as "nowAt", h.work, h.last, h.version, p.kind, p.paused_at is not null as "isPaused", w.name as "workspaceName", o.slug as "orgSlug", o.suspended_at is not null or o.key_locked_at is not null as "isHalted",
  jsonb_build_object('outsideId', r.outside_id, 'name', r.name, 'isPrivate', r.is_private, 'isThere', r.is_there, 'isArchived', r.is_archived, 'isShared', r.is_shared) as room`
const FROM = (tx: OrgTx) => tx.fragment`
  cowork_chat_homes h join cowork_chat_rooms r on r.org_id = h.org_id and r.id = h.room_id join cowork_chat_programs p on p.org_id = h.org_id and p.id = h.program_id
  join workspaces w on w.id = h.workspace_id join organizations o on o.id = h.org_id`

const shaped = (row: HomeRow): HomeRow => ({ ...row, work: { threads: row.work.threads ?? {}, cards: row.work.cards ?? {} } })

export async function readHome(tx: OrgTx, id: string, o: { lock?: boolean } = {}): Promise<HomeRow | null> {
  const [row] = await tx.named('cowork_chat.home')<HomeRow>`select ${HOME(tx)} from ${FROM(tx)} where h.org_id = ${tx.orgId} and h.id = ${id} ${o.lock ? tx.fragment`for update of h` : tx.fragment``}`
  return row ? shaped(row) : null
}
/** In the order in which they came there. */
export async function homesWhere(tx: OrgTx, which: { roomId: string } | { workspaceId: string; projectId: string } | null, o: { lock?: boolean; limit?: number } = {}): Promise<HomeRow[]> {
  const where = which === null ? tx.fragment`true` : 'roomId' in which ? tx.fragment`h.room_id = ${which.roomId}` : tx.fragment`h.workspace_id = ${which.workspaceId} and h.project_id = ${which.projectId}`
  const rows = await tx.named('cowork_chat.homes')<HomeRow>`
    select ${HOME(tx)} from ${FROM(tx)} where h.org_id = ${tx.orgId} and ${where} order by h.created_at, h.id limit ${o.limit ?? 200} ${o.lock ? tx.fragment`for update of h` : tx.fragment``}`
  return rows.map(shaped)
}

export interface NewHome {
  id: string
  programId: string
  roomId: string
  workspaceId: string
  projectId: string
  name: string
  every: 'day' | 'week'
  day: number
  at: string
  timeZone: string
  nextAt: Date
  wasPrivate: boolean
}
/** False: this workstream lives there already. */
export async function insertHome(tx: OrgTx, h: NewHome, by: string, at: Date): Promise<boolean> {
  const rows = await tx.named('cowork_chat.connect_home')`
    insert into cowork_chat_homes (id, org_id, program_id, room_id, workspace_id, project_id, name, owner_id, every, day, at, time_zone, next_at, was_private, started_at, created_at, updated_by, updated_at)
    values (${h.id}, ${tx.orgId}, ${h.programId}, ${h.roomId}, ${h.workspaceId}, ${h.projectId}, ${nameOf(h.name)}, ${by}, ${h.every}, ${h.day}, ${h.at}, ${h.timeZone}, ${h.nextAt}, ${h.wasPrivate}, ${at}, ${at}, ${by}, ${at})
    on conflict (org_id, room_id, workspace_id, project_id) do nothing returning id`
  return rows.length > 0
}

export async function saveHome(tx: OrgTx, id: string, set: Pick<HomeRow, 'every' | 'day' | 'at' | 'timeZone' | 'nextAt' | 'ownerId' | 'wasPrivate' | 'startedAt'>, by: string, at: Date): Promise<void> {
  await tx.named('cowork_chat.save_home')`
    update cowork_chat_homes set every = ${set.every}, day = ${set.day}, at = ${set.at}, time_zone = ${set.timeZone}, next_at = ${set.nextAt}, owner_id = ${set.ownerId}, was_private = ${set.wasPrivate}, started_at = ${set.startedAt},
      version = version + 1, updated_by = ${by}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}
export async function removeHomeRow(tx: OrgTx, id: string): Promise<void> {
  await tx.named('cowork_chat.remove_home')`delete from cowork_chat_homes where org_id = ${tx.orgId} and id = ${id}`
}

/** What its workspace said, and what the platform made of it. No person changes this, so the version stays. */
export async function noteHome(tx: OrgTx, id: string, set: { now?: HomeNow; work?: SeenWork; last?: Compared; nextAt?: Date }, at: Date): Promise<void> {
  const text = (value: unknown): string | null => (value === undefined ? null : JSON.stringify(value).replaceAll('\\u0000', ''))
  await tx.named('cowork_chat.note_home')`
    update cowork_chat_homes set now = coalesce(${text(set.now)}::text::jsonb, now), now_at = case when ${set.now !== undefined} then ${at} else now_at end, name = coalesce(${set.now ? nameOf(set.now.name) : null}, name),
      work = coalesce(${text(set.work)}::text::jsonb, work), last = coalesce(${text(set.last)}::text::jsonb, last), next_at = coalesce(${set.nextAt ?? null}::timestamptz, next_at)
    where org_id = ${tx.orgId} and id = ${id}`
}

/** Why it says nothing in its channel now, and takes nothing from it; null: it does both. */
export async function heldOf(tx: OrgTx, h: HomeRow): Promise<ChatHomeHeld | null> {
  const held = heldAs(h, true)
  return held !== null && held !== 'paused' ? held : heldAs(h, await mayWork(tx, h.workspaceId, h.ownerId!))
}
/** The same for a list, whose owners are looked at with one question. */
export function heldAs(h: HomeRow, ownerMayWork: boolean): ChatHomeHeld | null {
  if (h.now?.isGone) return 'gone'
  if (h.now?.isArchived) return 'archived'
  if (!h.room.isThere || h.room.isArchived) return 'left'
  if (h.room.isShared) return 'shared'
  if (h.wasPrivate && !h.room.isPrivate) return 'public'
  // nobody works in an organisation that is halted
  if (h.ownerId === null || h.isHalted || !ownerMayWork) return 'nobody'
  return h.isPaused ? 'paused' : null
}

// ── conversations ──────────────────────────────────────────────────────────

/**
 * What the workstream says first in its channel begins a conversation there, and its place is known only once the chat program has the message. Until then
 * the conversation has a place of ours, and all such messages of a channel wait in one line, so that they come in the order in which they were said.
 */
export const isUnsaid = (place: string): boolean => place.startsWith('^')
export const lineOf = (roomId: string): string => `^${roomId}`

/** The conversation of one of its threads; it begins when there is something to say of the thread. */
export async function conversationOfThread(tx: OrgTx, homeId: string, runnerThread: string): Promise<ConversationRow | null> {
  const [row] = await tx.named('cowork_chat.conversation_of_thread')<{ id: string }>`select id from cowork_chat_conversations where org_id = ${tx.orgId} and home_id = ${homeId} and runner_thread = ${runnerThread}`
  return row ? readConversation(tx, { id: row.id }, { lock: true }) : null
}
export async function beginConversation(tx: OrgTx, h: Pick<HomeRow, 'id' | 'programId' | 'roomId'>, runnerThread: string | null, at: Date): Promise<ConversationRow> {
  const id = Bun.randomUUIDv7()
  await tx.named('cowork_chat.begin_conversation')`
    insert into cowork_chat_conversations (id, org_id, program_id, place, room_id, home_id, runner_thread, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${h.programId}, ${`^${id}`}, ${h.roomId}, ${h.id}, ${runnerThread}, ${at}, ${at})`
  return (await readConversation(tx, { id }))!
}

/** A message of a workstream has its conversation in its slot: until it is said, those of several conversations stand in one line. */
export const slotIn = (c: Pick<ConversationRow, 'id'>, slot: string): string => `${slot}@${c.id}`
export const placeIn = (c: Pick<ConversationRow, 'place' | 'roomId'>): string => (isUnsaid(c.place) ? lineOf(c.roomId!) : c.place)
export const wantIn = (tx: OrgTx, c: ConversationRow, m: { slot: string; kind: string; content: object }, at: Date): Promise<string | null> =>
  wantMessage(tx, { programId: c.programId, place: placeIn(c), conversationId: c.id, slot: slotIn(c, m.slot), kind: m.kind, content: { ...m.content } }, at)

/** The conversation has its place in the chat program now. Somebody may have written there already: then both are one. */
export async function settleConversation(tx: OrgTx, c: ConversationRow, place: string, at: Date): Promise<void> {
  const there = await readConversation(tx, { programId: c.programId, place }, { lock: true })
  const id = there?.id ?? c.id
  await tx.named('cowork_chat.settle_messages')`update cowork_chat_messages set place = ${place}, conversation_id = ${id} where org_id = ${tx.orgId} and conversation_id = ${c.id}`
  if (there) {
    await tx.named('cowork_chat.settle_twice')`delete from cowork_chat_conversations where org_id = ${tx.orgId} and id = ${c.id}`
    await tx.named('cowork_chat.settle_into')`update cowork_chat_conversations set home_id = ${c.homeId}, runner_thread = ${c.runnerThread}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${there.id}`
  } else await tx.named('cowork_chat.settle')`update cowork_chat_conversations set place = ${place}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${c.id}`
}

/** Cards and other messages of a kind that a workstream has said in all conversations of a channel, and that can still change. */
export async function messagesOfHome(tx: OrgTx, homeId: string, kind: string): Promise<Array<Pick<MessageRow, 'id' | 'place' | 'content'> & { isSaid: boolean }>> {
  return tx.named('cowork_chat.messages_of_home')<Pick<MessageRow, 'id' | 'place' | 'content'> & { isSaid: boolean }>`
    select m.id, m.place, m.content, m.sent <> '[]'::jsonb or m.may_be_sent as "isSaid" from cowork_chat_messages m join cowork_chat_conversations c on c.org_id = m.org_id and c.id = m.conversation_id
    where m.org_id = ${tx.orgId} and c.home_id = ${homeId} and m.kind = ${kind} and m.content is not null order by m.position for update of m`
}

/** How much people wrote to it in the last hour. */
export async function heardInHour(tx: OrgTx, homeId: string, since: Date): Promise<number> {
  const [row] = await tx.named('cowork_chat.heard_in_hour')<{ n: number }>`
    select count(*)::int as n from cowork_chat_events e join cowork_chat_conversations c on c.org_id = e.org_id and c.program_id = e.program_id and c.place = e.place
    where e.org_id = ${tx.orgId} and c.home_id = ${homeId} and e.result = 'to_workstream' and e.done_at > ${since}`
  return row?.n ?? 0
}
