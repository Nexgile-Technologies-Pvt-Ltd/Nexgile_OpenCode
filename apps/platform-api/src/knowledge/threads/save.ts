/**
 * SRC-13 (#916): **Save to Specs**, whatever chat it comes from. Somebody chose a thread there; the chat says who they are, and the
 * address of their account there finds their account here.
 *
 * - **Who may**: a member with that confirmed address who may add files to the project (`knowledge.manage`), asked when the projects
 *   are listed and again when one was picked.
 * - **Where it goes**: each project has one source for a connection to a chat, which is made with its first thread. Its files are read
 *   by whoever sees the thread's channel there (SRC-6), count as conversations (SRC-16), and go when the thread is gone.
 * - **Again**: a thread that is in the project already is read once more.
 * - **Limits**: 50 threads a day for each person, 500 in one project and chat, and those of files.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_SOURCES_PER_PLACE, KNOWLEDGE_THREAD_LIMITS, type ChatConnectionKind, type MeetingConnectionKind } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { listViewableProjects } from '../../specs/reads.ts'
import { knowledgeActionsAt, knowledgeActionsIn, memberByAddress } from '../authz.ts'
import { freeSourceName } from '../connections/choose.ts'
import { checkLimits, lockKnowledge, usageOf, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { neverCopiedFrom } from '../removal/never-copied.ts'
import { listSources, recordSource } from '../sources.ts'
import { beginSyncing, startSync } from '../sync.ts'

/** Projects that are offered, the newest first. */
export const PROJECTS_OFFERED = 500
const DAY_MS = 24 * 60 * 60_000

export interface OfferedProject {
  id: string
  name: string
  key: string
}
export interface Offer {
  userId: string
  projects: OfferedProject[]
  /** There are more than are offered. */
  more: boolean
  /** Where this person's last thread went. */
  last: string | null
}

/** The projects where the person with this address may add files; null: nobody here has it. */
export async function offerTo(tx: OrgTx, kind: ChatConnectionKind, address: string): Promise<Offer | null> {
  const member = await memberByAddress(tx, address)
  if (!member) return null
  const projects: OfferedProject[] = []
  let cursor: string | null = null
  do {
    const page: Awaited<ReturnType<typeof listViewableProjects>> = await listViewableProjects(tx, member.userId, member.who, { limit: 100, ...(cursor ? { cursor } : {}) })
    for (const { project, myRole } of page.items) if (knowledgeActionsIn({ kind: 'project', role: myRole })?.has('knowledge.manage')) projects.push({ id: project.id, name: project.name, key: project.key })
    cursor = page.nextCursor
  } while (cursor && projects.length <= PROJECTS_OFFERED)
  const [last] = await tx.named('knowledge.threads.last')<{ projectId: string }>`
    select s.project_id as "projectId" from knowledge_threads t join knowledge_sources s on s.org_id = t.org_id and s.id = t.source_id
    where t.org_id = ${tx.orgId} and t.saved_by = ${member.userId} and s.kind = ${kind} and s.project_id is not null order by t.saved_at desc limit 1`
  return { userId: member.userId, projects: projects.slice(0, PROJECTS_OFFERED), more: projects.length > PROJECTS_OFFERED, last: last?.projectId ?? null }
}

export interface ThreadToSave {
  kind: ChatConnectionKind
  connectionId: string
  projectId: string
  /** The address of who sends it, as the chat has it. */
  address: string
  externalId: string
  url: string | null
}

export type SaveRefusal = 'not_a_member' | 'may_not_add' | 'connection_paused' | 'connection_gone' | 'over_day' | 'project_full' | 'chat_full' | 'deleted_for_good'
export type Saved =
  | { refused: SaveRefusal }
  /** `again`: it was in the project. `waits`: the source is paused, so it comes when that goes on. */
  | { project: OfferedProject; again: boolean; waits: boolean }

/** In a transaction with every file in sight. */
export async function saveThread(tx: OrgTx, ctx: KnowledgeContext, thread: ThreadToSave, now: Date): Promise<Saved> {
  await lockKnowledge(tx)
  const { projectId, connectionId, externalId } = thread
  const member = await memberByAddress(tx, thread.address)
  if (!member) return { refused: 'not_a_member' }
  const actor: KnowledgeActor = { userId: member.userId }
  if (!(await knowledgeActionsAt(tx, member.userId, projectId))?.has('knowledge.manage')) return { refused: 'may_not_add' }
  const [project] = await tx.named('knowledge.threads.project')<OfferedProject>`select id, name, key from spec_projects where id = ${projectId} and org_id = ${tx.orgId}`
  const [connection] = await tx.named('knowledge.threads.connection')<{ name: string; state: string; system: string | null }>`
    select name, state, coalesce(config ->> 'tenant', config ->> 'address') as system from knowledge_connections where id = ${connectionId} and org_id = ${tx.orgId} and kind = ${thread.kind} for share`
  if (!connection || !project) return { refused: 'connection_gone' }
  if (connection.state === 'paused') return { refused: 'connection_paused' }

  const [source] = await tx.named('knowledge.threads.source')<{ id: string; state: string; threads: number; known: boolean }>`
    select s.id, s.state, (select count(*)::int from knowledge_threads t where t.org_id = s.org_id and t.source_id = s.id) as threads,
      exists (select 1 from knowledge_threads t where t.org_id = s.org_id and t.source_id = s.id and t.external_id = ${externalId}) as known
    from knowledge_sources s where s.org_id = ${tx.orgId} and s.connection_id = ${connectionId} and s.project_id = ${projectId} and s.kind = ${thread.kind} order by s.id limit 1 for no key update of s`
  if ((await neverCopiedFrom(tx, () => ({ kind: thread.kind, system: connection.system }), [externalId])).size > 0) return { refused: 'deleted_for_good' }
  const [today] = await tx.named('knowledge.threads.today')<{ n: number }>`
    select count(*)::int as n from knowledge_threads where org_id = ${tx.orgId} and saved_by = ${member.userId} and saved_at > ${new Date(now.getTime() - DAY_MS)}`
  if (Number(today?.n ?? 0) >= KNOWLEDGE_THREAD_LIMITS.perPersonDay) return { refused: 'over_day' }
  if (!source?.known) {
    if (Number(source?.threads ?? 0) >= KNOWLEDGE_THREAD_LIMITS.perSource) return { refused: 'chat_full' }
    try {
      checkLimits(ctx, await usageOf(tx, projectId), { newFiles: 1, addBytes: 0 })
    } catch (err) {
      if (err instanceof ApiError && err.code === 'limit_reached') return { refused: 'project_full' }
      throw err
    }
  }
  const sourceId = source?.id ?? (await makeSource(tx, ctx, actor, { ...thread, readersRule: 'source' }, connection.name, now))
  if (!sourceId) return { refused: 'project_full' }
  await tx.named('knowledge.threads.save')`
    insert into knowledge_threads (id, org_id, source_id, external_id, url, saved_by, saved_at, due)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${sourceId}, ${externalId}, ${thread.url}, ${member.userId}, ${now}, true)
    on conflict (org_id, source_id, external_id) do update set saved_by = excluded.saved_by, saved_at = excluded.saved_at, due = true, url = coalesce(excluded.url, knowledge_threads.url)`
  await ctx.audit.record(
    { action: 'specs.knowledge.thread_saved', orgId: tx.orgId, actor: { type: 'user', id: member.userId }, target: { type: 'knowledge_source', id: sourceId }, outcome: 'success', details: { project_id: projectId, kind: thread.kind, again: source?.known ?? false } },
    tx,
  )
  const goesOn = !source || source.state === 'active'
  // while a run is open, its end starts the next one (sync.ts)
  if (goesOn) await (source ? startSync(tx, sourceId, { now, askedBy: member.userId }) : beginSyncing(tx, sourceId, now))
  return { project, again: source?.known ?? false, waits: !goesOn }
}

export interface PersonsSource {
  kind: ChatConnectionKind | MeetingConnectionKind
  projectId: string
  connectionId: string
  /** Who reads its files: whoever may there, or everybody of the project. */
  readersRule: 'source' | 'everyone'
}

/** The project's source of a chat, or (KNW-6) of the place where people have their meetings; null when the project has as many sources as it can. */
export async function makeSource(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, { kind, projectId, connectionId, readersRule }: PersonsSource, name: string, now: Date): Promise<string | null> {
  const there = await listSources(tx, projectId)
  if (there.length >= KNOWLEDGE_SOURCES_PER_PLACE) {
    ctx.onLimit?.('knowledge_sources')
    return null
  }
  const id = Bun.randomUUIDv7()
  await tx.named('knowledge.threads.make_source')`
    insert into knowledge_sources (id, org_id, project_id, kind, name, state, connection_id, settings, readers_rule, trust, delete_after_days, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${kind}, ${freeSourceName(name, new Set(there.map((s) => s.name.toLowerCase())))}, 'active', ${connectionId}, '{}'::jsonb, ${readersRule}, 'conversation', 0, ${actor.userId}, ${now}, ${now})`
  await recordSource(tx, ctx, actor, 'specs.knowledge.source_created', { id, projectId }, { project_id: projectId, kind })
  return id
}
