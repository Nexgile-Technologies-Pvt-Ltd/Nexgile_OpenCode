/**
 * What people set for the threads from chat programs (DOR-4): the page Settings, Chat programs. Administrators connect programs, say what holds in
 * a channel and end links of others (`knowledge.connect`); everybody sees what is connected, the open channels and their own link.
 *
 * The name of a private channel is shown to administrators only. What went wrong is a word of the chat program, never a text of a message.
 */
import type { OrgTx } from '@nexgile/db'
import { type Channel, ChannelProblem, problemOf, wordOf } from '@nexgile/agent-runtime/chat'
import {
  CHAT_PROGRAM_LIMITS as L, type ChatAccount, type ChatPeopleList, type ChatPerson, type ChatProblem, type ChatProgram, type ChatProgramList, type ChatRoom, type ChatRoomDetails, type ChatRoomList,
  type ConnectChatProgramBody, type PageQuery, type UpdateChatProgramBody, type UpdateChatRoomBody,
} from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import type { ConnectionCaller } from '../../knowledge/connections/service.ts'
import { likePattern } from '../../automations/test-runs.ts'
import { isArchivedSql } from '../../specs/repo-sync/unread.ts'
import { channelOf, type ChatEnv } from './env.ts'
import {
  listPrograms, noteNames, noteProblem, pauseProgram, type ProgramRow, readAccount, readProgram, readRoom, ROOM, ROOM_FROM, type RoomRow, saveProgram, saveRoom, seeRoom, unlinkAccount,
} from './store.ts'

/** A transaction with the caller's rights checked in it. */
export type Run = <T>(work: (tx: OrgTx) => Promise<T>) => Promise<T>
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const notFound = () => new ApiError('not_found')
const changedMeanwhile = (current: number) => new ApiError('conflict', undefined, { details: { reason: 'version_conflict', version: current } })
const iso = (at: Date | null): string | null => at?.toISOString() ?? null

async function record<A extends 'cowork_chat.program_connected' | 'cowork_chat.program_changed' | 'cowork_chat.program_removed' | 'cowork_chat.room_changed' | 'cowork_chat.account_unlinked'>(
  tx: OrgTx, env: ChatEnv, caller: ConnectionCaller, action: A, target: { type: 'cowork_chat_program' | 'cowork_chat_room' | 'cowork_chat_account'; id: string }, details: AuditDetailsOf<A>,
): Promise<void> {
  await env.audit.record({ action, orgId: caller.orgId, actor: { type: 'user', id: caller.userId }, target, outcome: 'success', details, ...caller.meta }, tx)
}

// ── programs ──────────────────────────────────────────────────────────

/** Words with which the chat programs say that a right is missing which the company has to give. */
const isMissing = (word: string | null): boolean => word !== null && /scope|consent|permission|forbidden|not_allowed/i.test(word)

function stateOf(p: ProgramRow): ChatProgram['state'] {
  if (p.pausedAt) return 'paused'
  if (p.problem === null) return 'works'
  return isMissing(p.problemWord) ? 'missing' : p.problem === 'login' ? 'login' : 'away'
}

async function programsJson(tx: OrgTx, env: ChatEnv, rows: readonly ProgramRow[], mayChange: boolean): Promise<ChatProgram[]> {
  const counts = await tx.named('cowork_chat.counts')<{ id: string; rooms: number; linked: number; by: string | null }>`
    select p.id, (select count(*)::int from cowork_chat_rooms r where r.org_id = p.org_id and r.program_id = p.id and r.is_there) as rooms,
      (select count(*)::int from cowork_chat_accounts a where a.org_id = p.org_id and a.program_id = p.id and a.user_id is not null) as linked,
      (select u.display_name from users u where u.id = p.connected_by) as by
    from cowork_chat_programs p where p.org_id = ${tx.orgId}`
  return rows.map((p) => {
    const count = counts.find((c) => c.id === p.id)
    const state = stateOf(p)
    return {
      id: p.id, kind: p.kind, title: env.kinds.get(p.kind)?.title ?? p.kind, name: p.name, botName: p.botName, state,
      word: state === 'works' || state === 'paused' ? null : p.problemWord, since: iso(state === 'paused' ? p.pausedAt : p.problemAt), heardAt: iso(p.heardAt),
      rooms: count?.rooms ?? 0, linked: count?.linked ?? 0,
      address: mayChange ? `${env.publicUrl.replace(/\/+$/, '')}/api/v1/webhooks/chat/${p.id}` : null,
      connectedBy: p.connectedBy ? { userId: p.connectedBy, displayName: count?.by ?? null } : null, createdAt: p.createdAt.toISOString(), version: p.version,
    }
  })
}

async function programJson(tx: OrgTx, env: ChatEnv, id: string): Promise<ChatProgram> {
  const row = await readProgram(tx, id)
  if (!row) throw notFound()
  return (await programsJson(tx, env, [row], true))[0]!
}

export async function chatPrograms(tx: OrgTx, env: ChatEnv, viewer: { userId: string; mayChange: boolean }): Promise<ChatProgramList> {
  const rows = await listPrograms(tx)
  const mine = await tx.named('cowork_chat.mine')<{ accountId: string; programId: string; name: string; linkedAt: Date }>`
    select id as "accountId", program_id as "programId", name, linked_at as "linkedAt" from cowork_chat_accounts where org_id = ${tx.orgId} and user_id = ${viewer.userId} order by linked_at limit ${L.programs}`
  return {
    items: await programsJson(tx, env, rows.slice(0, L.programs), viewer.mayChange),
    kinds: [...env.kinds.values()].map(({ kind, title, guide, fields }) => ({ kind, title, guide, fields: viewer.mayChange ? [...fields] : [] })),
    mine: mine.map((m) => ({ ...m, linkedAt: m.linkedAt.toISOString() })),
    mayChange: viewer.mayChange,
  }
}

const refusedBy = (title: string, problem: ChannelProblem) =>
  new ApiError('conflict', `${title} did not take this (${wordOf(problem)}). Nothing was changed.`, { details: { reason: isMissing(problem.word) ? 'missing' : problem.code, word: wordOf(problem) } })

/** The channels in which the bot is now, as far as the chat program tells. */
async function roomsOf(channel: Channel): Promise<Awaited<ReturnType<NonNullable<Channel['rooms']>>>> {
  try {
    return (await channel.rooms?.()) ?? []
  } catch {
    // they come by themselves when somebody writes there
    return []
  }
}
const seeRooms = async (tx: OrgTx, programId: string, rooms: Awaited<ReturnType<typeof roomsOf>>, at: Date): Promise<void> => {
  for (const { id, name, isClosed, isArchived } of rooms.slice(0, 2_000)) await seeRoom(tx, programId, { id, isThere: true, ...(name === undefined ? {} : { name }), ...(isClosed === undefined ? {} : { isPrivate: isClosed }), ...(isArchived === undefined ? {} : { isArchived }) }, at)
}

/** The chat program is asked between two transactions, and nothing is kept of a login that it does not take. */
export async function connectProgram(env: ChatEnv, caller: ConnectionCaller, body: ConnectChatProgramBody, run: Run): Promise<ChatProgram> {
  const kind = env.kinds.get(body.kind)
  if (!kind) throw invalid('body.kind', 'is no chat program that can be connected here')
  const fields: Record<string, string> = {}
  for (const { name, label } of kind.fields) {
    const value = body.fields[name]?.trim()
    if (!value) throw invalid(`body.fields.${name}`, `is missing: ${label}`)
    fields[name] = value
  }
  // whoever may not do this asks no chat program either
  await run(async () => undefined)
  let found
  let rooms: Awaited<ReturnType<typeof roomsOf>> = []
  try {
    found = await kind.connect(fields, env.kindDeps)
    rooms = await roomsOf(kind.open({ id: Bun.randomUUIDv7(), ...found }, env.kindDeps))
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw refusedBy(kind.title, problemOf(error))
  }
  return run(async (tx) => {
    const at = new Date(env.now())
    const others = (await listPrograms(tx)).filter((one) => one.kind !== body.kind || one.outsideId !== found.outsideId)
    if (others.length >= L.programs) throw new ApiError('quota_exceeded', `An organisation can connect ${L.programs} chat programs.`, { details: { limitKey: 'cowork_chat.programs', limit: L.programs } })
    const { id, isNew } = await saveProgram(tx, env.encryptForOrg, { kind: body.kind, ...found, by: caller.userId, at })
    await seeRooms(tx, id, rooms, at)
    await record(tx, env, caller, 'cowork_chat.program_connected', { type: 'cowork_chat_program', id }, { kind: body.kind, isNew })
    return programJson(tx, env, id)
  })
}

export async function updateProgram(tx: OrgTx, env: ChatEnv, caller: ConnectionCaller, id: string, body: UpdateChatProgramBody): Promise<ChatProgram> {
  const row = await readProgram(tx, id, { lock: true })
  if (!row) throw notFound()
  if (row.version !== body.version) throw changedMeanwhile(row.version)
  if ((row.pausedAt !== null) !== body.paused) {
    await pauseProgram(tx, id, body.paused, caller.userId, new Date(env.now()))
    await record(tx, env, caller, 'cowork_chat.program_changed', { type: 'cowork_chat_program', id }, { kind: row.kind, paused: body.paused })
  }
  return programJson(tx, env, id)
}

/** Asks the chat program whether the login still holds, and where the bot is. */
export async function checkProgram(env: ChatEnv, id: string, run: Run): Promise<ChatProgram> {
  const channel = await run(async (tx) => {
    const row = await readProgram(tx, id)
    if (!row) throw notFound()
    return channelOf(env, tx, row)
  })
  let names: Awaited<ReturnType<Channel['about']>> | null = null
  let problem: ChannelProblem | null = null
  let rooms: Awaited<ReturnType<typeof roomsOf>> = []
  try {
    if (!channel) throw new ChannelProblem('login', 'no_login')
    names = await channel.about()
    rooms = await roomsOf(channel)
  } catch (error) {
    problem = problemOf(error)
  }
  return run(async (tx) => {
    const at = new Date(env.now())
    if (names) await noteNames(tx, id, names)
    await noteProblem(tx, id, problem && { code: problem.code, word: wordOf(problem) }, at)
    await seeRooms(tx, id, rooms, at)
    return programJson(tx, env, id)
  })
}

/** Everything of the program goes; the threads that were started from it go on in the app. */
export async function removeProgram(env: ChatEnv, caller: ConnectionCaller, id: string, run: Run): Promise<void> {
  const channel = await run(async (tx) => {
    const row = await readProgram(tx, id)
    if (!row) throw notFound()
    return channelOf(env, tx, row)
  })
  await run(async (tx) => {
    const row = await readProgram(tx, id, { lock: true })
    if (!row) throw notFound()
    await tx.named('cowork_chat.remove')`delete from cowork_chat_programs where org_id = ${tx.orgId} and id = ${id}`
    await record(tx, env, caller, 'cowork_chat.program_removed', { type: 'cowork_chat_program', id }, { kind: row.kind })
  })
  await channel?.leave?.().catch((error: unknown) => env.logger.info('A chat program did not hear that nobody wants the bot any more', { event: 'cowork_chat.not_left', program_id: id, code: problemOf(error).code }))
}

/** What went wrong lately: messages that did not go out, and events that came to nothing. */
export async function programProblems(tx: OrgTx, id: string): Promise<ChatProblem[]> {
  if (!(await readProgram(tx, id))) throw notFound()
  const rows = await tx.named('cowork_chat.problems')<{ at: Date; code: string; word: string | null; room: string | null }>`
    select x.at, x.code, x.word, case when r.is_private then null else r.name end as room from (
      select m.problem_at as at, m.problem as code, m.problem_word as word, m.place from cowork_chat_messages m where m.org_id = ${tx.orgId} and m.program_id = ${id} and m.problem is not null
      union all select e.done_at, e.result, null, e.place from cowork_chat_events e where e.org_id = ${tx.orgId} and e.program_id = ${id} and e.result in ('failed', 'too_old', 'approval_unknown')
    ) x left join cowork_chat_conversations c on c.org_id = ${tx.orgId} and c.program_id = ${id} and c.place = x.place left join cowork_chat_rooms r on r.org_id = ${tx.orgId} and r.id = c.room_id
    order by x.at desc nulls last limit ${L.problems}`
  return rows.filter((row) => row.at !== null).map(({ at, ...row }) => ({ at: at.toISOString(), ...row }))
}

// ── channels ──────────────────────────────────────────────────────────

async function roomsJson(tx: OrgTx, rows: readonly RoomRow[]): Promise<ChatRoom[]> {
  const ids = [...new Set(rows.flatMap((r) => r.people))]
  const people = await tx.named('cowork_chat.room_people')<{ userId: string; displayName: string | null }>`
    select u.id as "userId", u.display_name as "displayName" from users u join memberships m on m.user_id = u.id and m.org_id = ${tx.orgId} where u.id = any(${`{${ids.join(',')}}`}::uuid[])`
  const of = new Map(people.map((p) => [p.userId, p]))
  return rows.map((r) => ({
    id: r.id, programId: r.programId, name: r.name, isPrivate: r.isPrivate, isThere: r.isThere, isArchived: r.isArchived,
    repository: r.repositoryId && r.repository ? { id: r.repositoryId, fullName: r.repository } : null, who: r.who, people: r.people.flatMap((id) => of.get(id) ?? []),
    shows: { reports: r.showsReports, code: r.showsCode, cost: r.showsCost }, version: r.version,
  }))
}

type Search = PageQuery & { q?: string | undefined }
const cursorOf = (parts: readonly string[]): string => Buffer.from(JSON.stringify(parts), 'utf8').toString('base64url')
function partsOf(cursor: string | undefined): [string, string, string] | null {
  if (cursor === undefined) return null
  try {
    const parts = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown
    if (Array.isArray(parts) && parts.length === 3 && parts.every((p) => typeof p === 'string') && /^[01]$/.test(parts[0] as string) && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(parts[2] as string)) return parts as [string, string, string]
  } catch {
    // below
  }
  throw invalid('query.cursor', 'is not a cursor of this list')
}

export async function chatRooms(tx: OrgTx, mayChange: boolean, query: Search): Promise<ChatRoomList> {
  const limit = Number(query.limit ?? 25)
  const like = likePattern(query.q)
  const after = partsOf(query.cursor)
  const name = tx.fragment`lower(coalesce(r.name, ''))`
  const gone = tx.fragment`(not r.is_there or r.is_archived)`
  const found = tx.fragment`${ROOM_FROM(tx)} where r.org_id = ${tx.orgId} and (${mayChange} or not r.is_private) and (${like}::text is null or r.name ilike ${like}::text or g.full_name ilike ${like}::text)`
  const rows = await tx.named('cowork_chat.rooms')<RoomRow & { cursorName: string }>`
    select ${ROOM(tx)}, ${name} as "cursorName" from ${found} and (${after === null} or (${gone}, ${name}, r.id) > (${after?.[0] === '1'}, ${after?.[1] ?? ''}, ${after?.[2] ?? null}::uuid)) order by ${gone}, ${name}, r.id limit ${limit + 1}`
  const [all] = await tx.named('cowork_chat.rooms_count')<{ n: number }>`select count(*)::int as n from ${found}`
  const shown = rows.slice(0, limit)
  const last = shown.at(-1)
  return { items: await roomsJson(tx, shown), nextCursor: rows.length > limit && last ? cursorOf([last.isThere && !last.isArchived ? '0' : '1', last.cursorName, last.id]) : null, total: all?.n ?? 0 }
}

export async function chatRoom(tx: OrgTx, id: string): Promise<ChatRoomDetails> {
  const row = await readRoom(tx, id)
  if (!row) throw notFound()
  const repositories = await tx.named('cowork_chat.room_repositories')<{ id: string; fullName: string }>`
    select r.id, r.full_name as "fullName" from repositories r where r.org_id = ${tx.orgId} and r.removed_at is null and r.provider <> 'import' and (not ${isArchivedSql(tx)} or r.id = ${row.repositoryId}) order by lower(r.full_name), r.id limit ${L.repositories}`
  const people = await tx.named('cowork_chat.room_members')<{ userId: string; displayName: string | null }>`
    select u.id as "userId", u.display_name as "displayName" from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} order by lower(coalesce(u.display_name, '')), u.id limit ${L.people}`
  return { item: (await roomsJson(tx, [row]))[0]!, repositories: [...repositories], people: [...people] }
}

export async function updateRoom(tx: OrgTx, env: ChatEnv, caller: ConnectionCaller, id: string, body: UpdateChatRoomBody): Promise<ChatRoom> {
  const row = await readRoom(tx, id, { lock: true })
  if (!row) throw notFound()
  if (row.version !== body.version) throw changedMeanwhile(row.version)
  const { repositoryId, who, shows } = body
  const people = body.people && [...new Set(body.people.map((one) => one.toLowerCase()))]
  if (repositoryId) {
    const [repository] = await tx.named('cowork_chat.repository_there')`select 1 from repositories r where r.org_id = ${tx.orgId} and r.id = ${repositoryId} and r.removed_at is null and r.provider <> 'import'`
    if (!repository) throw invalid('body.repositoryId', 'is not a repository of this organisation')
  }
  if (people && people.length > 0) {
    const [{ n } = { n: 0 }] = await tx.named('cowork_chat.members_named')<{ n: number }>`select count(*)::int as n from memberships where org_id = ${tx.orgId} and user_id = any(${`{${people.join(',')}}`}::uuid[])`
    if (n !== people.length) throw invalid('body.people', 'names somebody who is no member')
  }
  const after = {
    who: who ?? row.who, people: people ?? row.people, repositoryId: repositoryId === undefined ? row.repositoryId : repositoryId,
    showsReports: shows?.reports ?? row.showsReports, showsCode: shows?.code ?? row.showsCode, showsCost: shows?.cost ?? row.showsCost,
  }
  if (after.who === 'people' && after.people.length === 0) throw invalid('body.people', 'must name somebody, when only some people may write here')
  await saveRoom(tx, id, after, caller.userId, new Date(env.now()))
  const program = await readProgram(tx, row.programId)
  await record(tx, env, caller, 'cowork_chat.room_changed', { type: 'cowork_chat_room', id }, {
    programId: row.programId, kind: program!.kind, repositoryId: after.repositoryId, who: after.who, showsReports: after.showsReports, showsCode: after.showsCode, showsCost: after.showsCost,
  })
  return (await roomsJson(tx, [(await readRoom(tx, id))!]))[0]!
}

// ── people ──────────────────────────────────────────────────────────

/** Members with a link first, then accounts of which nobody knows whose they are. */
export async function chatPeople(tx: OrgTx, query: Search): Promise<ChatPeopleList> {
  const limit = Number(query.limit ?? 25)
  const like = likePattern(query.q)
  const after = partsOf(query.cursor)
  const groups = tx.fragment`(
    select coalesce(a.user_id, a.id) as id, a.user_id is null as unknown, min(lower(coalesce(nullif(u.display_name, ''), a.name))) as name, max(u.id::text) as "userId", max(u.display_name) as "displayName"
    from cowork_chat_accounts a left join users u on u.id = a.user_id
    where a.org_id = ${tx.orgId} and (${like}::text is null or a.name ilike ${like}::text or a.outside_id ilike ${like}::text or u.display_name ilike ${like}::text) group by coalesce(a.user_id, a.id), a.user_id is null) g`
  const rows = await tx.named('cowork_chat.people')<{ id: string; unknown: boolean; name: string; userId: string | null; displayName: string | null }>`
    select g.* from ${groups} where ${after === null} or (g.unknown, g.name, g.id) > (${after?.[0] === '1'}, ${after?.[1] ?? ''}, ${after?.[2] ?? null}::uuid) order by g.unknown, g.name, g.id limit ${limit + 1}`
  const [all] = await tx.named('cowork_chat.people_count')<{ n: number }>`select count(*)::int as n from ${groups}`
  const shown = rows.slice(0, limit)
  const accounts = await tx.named('cowork_chat.people_accounts')<{
    id: string; key: string; programId: string; outsideId: string; name: string; stranger: 'guest' | 'other_company' | 'bot' | null; isLinked: boolean; refused: number; lastMessageAt: Date | null
  }>`
    select a.id, coalesce(a.user_id, a.id) as key, a.program_id as "programId", a.outside_id as "outsideId", a.name, a.stranger, a.user_id is not null as "isLinked", a.refused, a.last_message_at as "lastMessageAt"
    from cowork_chat_accounts a where a.org_id = ${tx.orgId} and coalesce(a.user_id, a.id) = any(${`{${shown.map((r) => r.id).join(',')}}`}::uuid[]) order by a.created_at, a.id`
  const items = shown.map((r): ChatPerson => ({
    person: r.userId ? { userId: r.userId, displayName: r.displayName } : null,
    accounts: accounts.filter((a) => a.key === r.id).slice(0, L.programs).map(({ key: _key, stranger, isLinked, lastMessageAt, ...a }): ChatAccount => ({
      ...a, state: stranger ?? (isLinked ? 'linked' : a.refused > 0 ? 'refused' : 'asked'), lastMessageAt: iso(lastMessageAt),
    })),
  }))
  const last = shown.at(-1)
  return { items, nextCursor: rows.length > limit && last ? cursorOf([last.unknown ? '1' : '0', last.name, last.id]) : null, total: all?.n ?? 0 }
}

/** One's own link, or that of somebody else for an administrator. Somebody else's is not there for all others. */
export async function unlink(tx: OrgTx, env: ChatEnv, caller: ConnectionCaller, mayChange: boolean, accountId: string): Promise<void> {
  const account = await readAccount(tx, { id: accountId }, { lock: true })
  if (!account || (account.userId !== caller.userId && !mayChange)) throw notFound()
  const userId = await unlinkAccount(tx, accountId, new Date(env.now()))
  if (userId === null) return
  const program = await readProgram(tx, account.programId)
  await record(tx, env, caller, 'cowork_chat.account_unlinked', { type: 'cowork_chat_account', id: accountId }, { programId: account.programId, kind: program!.kind, userId })
}
