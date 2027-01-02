/**
 * SRC-8 (#911): which projects a source is shared with, who says so, and what the Admins of projects ask for.
 *
 * - **Sharing** (`changeSharing`) is the organisation's Owners' and Admins' (`knowledge.connect`, checked by the routes). It
 *   takes effect with the transaction: the next request of somebody who has no role on one of the projects finds nothing.
 *   Nothing is copied, read or indexed for it, so it takes as long for 20,000 files as for one.
 * - What is said is what changes (`add`, `remove`), under the organisation's knowledge lock, so two people who share at once
 *   do not undo each other. What was so before changes and records nothing.
 * - Only a source that a connection keeps, among the organisation's own files, is shared. The files of a script's source are
 *   for everyone in the organisation, as they are for the script's own token; and a source of a project is the project's.
 * - **Asking** (`askForSource`): the Admin of a project says in their own words which documents it needs. The Owners and
 *   Admins of the organisation get a notice, once a day for a project, and the words are on the page of the organisation's
 *   files alone. The ask goes when a source is shared with the project, or when either side takes it away.
 *
 * The audit log has the ids of the projects and never a name, nor the words of an ask.
 */
import type { OrgTx } from '@nexgile/db'
import {
  KNOWLEDGE_SOURCE_ASKS_SHOWN,
  KNOWLEDGE_SOURCE_PROJECTS_MAX,
  type KnowledgeSharedProject,
  type KnowledgeSharedSource,
  type KnowledgeSource,
  type KnowledgeSourceAsk,
  type KnowledgeSourceAskBody,
  type KnowledgeSourceAskList,
  type KnowledgeSourceSharing,
  type KnowledgeSourceSharingBody,
} from '@nexgile/platform-client'
import { peopleWho } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { connectionAt } from '../connections/where.ts'
import { SOURCE_BEING_REMOVED } from '../connections/kinds.ts'
import { lockKnowledge, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { API_SOURCE } from '../source-kind.ts'
import { getSource, recordSource } from '../sources.ts'
import { SOURCE_PREVIEW } from '../sync-preview.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const iso = (d: Date) => d.toISOString()
const ids = (list: readonly string[] | undefined): string[] => [...new Set((list ?? []).map((id) => id.toLowerCase()))]

interface SharedRow {
  id: string
  projectId: string | null
  kind: string
  state: string
  shared: boolean
}

async function sourceRow(tx: OrgTx, sourceId: string, opts: { lock?: boolean } = {}): Promise<SharedRow> {
  const [row] = await tx.named('knowledge.shared.source')<SharedRow>`
    select id, project_id as "projectId", kind, state, shared from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  if (!row) throw new ApiError('not_found')
  return row
}

async function projectsOf(tx: OrgTx, sourceId: string): Promise<KnowledgeSharedProject[]> {
  const rows = await tx.named('knowledge.shared.projects')<Omit<KnowledgeSharedProject, 'sharedAt'> & { sharedAt: Date }>`
    select p.id, p.key, p.name, p.archived_at is not null as archived, g.shared_at as "sharedAt"
    from knowledge_source_projects g join spec_projects p on p.org_id = g.org_id and p.id = g.project_id
    where g.org_id = ${tx.orgId} and g.source_id = ${sourceId}
    order by ${nameOrder(tx, tx.fragment`p.name`)}, p.id`
  return rows.map((r) => ({ ...r, sharedAt: iso(r.sharedAt) }))
}

/** With whom the source is shared, for who may manage connections. */
export async function sharingOf(tx: OrgTx, sourceId: string): Promise<KnowledgeSourceSharing> {
  const { shared } = await sourceRow(tx, sourceId)
  return { only: shared, projects: shared ? await projectsOf(tx, sourceId) : [] }
}

/** A project that is not there, is archived, or is the organisation's hidden one is refused, wherever in the list it is. */
async function requireProjects(tx: OrgTx, named: readonly string[], path: string): Promise<void> {
  if (named.length === 0) return
  const rows = await tx.named('knowledge.shared.projects_there')<{ id: string }>`
    select id from spec_projects where org_id = ${tx.orgId} and id = any(${textArray(ids(named))}::uuid[]) and archived_at is null and kind not in ('org_knowledge', 'private') for key share`
  const there = new Set(rows.map((r) => r.id))
  const others = named.flatMap((id, i) => (there.has(id.toLowerCase()) ? [] : [{ path: `${path}.${i}`, message: 'is not a project of this organisation' }]))
  if (others.length > 0) throw new ApiError('validation_failed', undefined, { details: others.slice(0, 20) })
}

/** Shares a source with projects, takes it from some, or opens it to everyone again. `path`: where the body has the projects to add. */
export async function changeSharing(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sourceId: string, body: KnowledgeSourceSharingBody, path = 'body.add'): Promise<{ changed: boolean; added: string[]; removed: string[] }> {
  await lockKnowledge(tx)
  const source = await sourceRow(tx, sourceId, { lock: true })
  const refuse = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
  if (source.kind === API_SOURCE) throw refuse('source_of_script', 'The files a script sends are for everyone in the organisation. Only a source of a connection can be shared with some projects.')
  if (source.projectId !== null) throw refuse('source_of_project', "This source belongs to one project. To share its files, choose the same place for the organisation's files.")
  if (source.state === SOURCE_BEING_REMOVED) throw refuse('source_removed', 'This source is being removed.')
  if (source.state === SOURCE_PREVIEW) throw refuse('source_not_started', 'This source is not started yet. Say with whom it is shared when you start it.')

  const only = body.only ?? source.shared
  if (!only && (body.add || body.remove)) throw refuse('open_to_everyone', 'This source is open to everyone in the organisation now.')
  await requireProjects(tx, body.add ?? [], path)
  const before = new Set((await tx.named('knowledge.shared.ids')<{ id: string }>`select project_id as id from knowledge_source_projects where org_id = ${tx.orgId} and source_id = ${sourceId}`).map((r) => r.id))
  const added = ids(body.add).filter((id) => !before.has(id))
  const removed = only ? ids(body.remove).filter((id) => before.has(id)) : [...before]
  const total = before.size + added.length - removed.length
  if (added.length > 0 && total > KNOWLEDGE_SOURCE_PROJECTS_MAX) {
    ctx.onLimit?.('knowledge_source_projects')
    throw new ApiError('limit_reached', `The limit knowledge_source_projects (${KNOWLEDGE_SOURCE_PROJECTS_MAX}) is reached.`, { details: { limit: 'knowledge_source_projects', max: KNOWLEDGE_SOURCE_PROJECTS_MAX } })
  }
  // what the projects of `add` asked for is answered, also when it was there already
  if (body.add && body.add.length > 0) await tx.named('knowledge.shared.answered')`delete from knowledge_source_asks where org_id = ${tx.orgId} and project_id = any(${textArray(ids(body.add))}::uuid[])`
  if (only === source.shared && added.length === 0 && removed.length === 0) return { changed: false, added, removed }

  if (only !== source.shared) await tx.named('knowledge.shared.set')`update knowledge_sources set shared = ${only}, updated_at = now() where org_id = ${tx.orgId} and id = ${sourceId}`
  if (removed.length > 0) await tx.named('knowledge.shared.take')`delete from knowledge_source_projects where org_id = ${tx.orgId} and source_id = ${sourceId} and project_id = any(${textArray(removed)}::uuid[])`
  if (added.length > 0) {
    await tx.named('knowledge.shared.give')`
      insert into knowledge_source_projects (org_id, source_id, project_id, shared_by)
      select ${tx.orgId}, ${sourceId}, id, ${actor.userId} from unnest(${textArray(added)}::uuid[]) id`
  }
  await recordSource(tx, ctx, actor, 'specs.knowledge.source_shared', source, { only, was: source.shared, added, removed, projects: only ? total : 0 })
  return { changed: true, added, removed }
}

/** The same, answered as the source is now, for who manages connections. */
export async function shareSource(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, sourceId: string, body: KnowledgeSourceSharingBody): Promise<{ source: KnowledgeSource; sharing: KnowledgeSourceSharing; changed: boolean; added: number; removed: number }> {
  const { changed, added, removed } = await changeSharing(tx, ctx, actor, sourceId, body)
  return { source: await getSource(tx, sourceId, { connects: true, decides: true }), sharing: await sharingOf(tx, sourceId), changed, added: added.length, removed: removed.length }
}

/** The sources that are shared with the project, by name, with how many of their files the transaction's reader may read. */
export async function sourcesSharedWith(tx: OrgTx, projectId: string): Promise<KnowledgeSharedSource[]> {
  const rows = await tx.named('knowledge.shared.with_project')<Omit<KnowledgeSharedSource, 'syncedAt'> & { syncedAt: Date | null }>`
    select s.id, s.name, s.kind, s.state, c.name as "connectionName", ${connectionAt(tx)} as "connectionAt", s.synced_at as "syncedAt",
      (select count(*)::int from knowledge_files f where f.org_id = s.org_id and f.source_id = s.id and f.status <> 'deleted') as "fileCount"
    from knowledge_source_projects g join knowledge_sources s on s.org_id = g.org_id and s.id = g.source_id and s.shared
      left join knowledge_connections c on c.org_id = s.org_id and c.id = s.connection_id
    where g.org_id = ${tx.orgId} and g.project_id = ${projectId} and s.state <> ${SOURCE_BEING_REMOVED}
    order by ${nameOrder(tx, tx.fragment`s.name`)}, s.id`
  return rows.map((r) => ({ ...r, fileCount: Number(r.fileCount), syncedAt: r.syncedAt ? iso(r.syncedAt) : null }))
}

// ── asking for a source ──────────────────────────────────────────────────────

interface AskRow {
  note: string
  askedBy: string | null
  askedAt: Date
}

/** What the project asks for now, or null. */
export async function askOf(tx: OrgTx, projectId: string): Promise<KnowledgeSourceAsk | null> {
  const [row] = await tx.named('knowledge.shared.ask')<AskRow>`
    select a.note, coalesce(u.display_name, '') as "askedBy", a.asked_at as "askedAt" from knowledge_source_asks a left join users u on u.id = a.asked_by
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId}`
  return row ? { note: row.note, askedBy: row.askedBy || null, askedAt: iso(row.askedAt) } : null
}

/** What every project asks for, the oldest first. An archived project asks for nothing. */
export async function listAsks(tx: OrgTx): Promise<KnowledgeSourceAskList> {
  const rows = await tx.named('knowledge.shared.asks')<AskRow & { projectId: string; key: string; name: string; total: number }>`
    select a.note, coalesce(u.display_name, '') as "askedBy", a.asked_at as "askedAt", p.id as "projectId", p.key, p.name, (count(*) over ())::int as total
    from knowledge_source_asks a join spec_projects p on p.org_id = a.org_id and p.id = a.project_id and p.archived_at is null
      left join users u on u.id = a.asked_by
    where a.org_id = ${tx.orgId}
    order by a.asked_at, p.id limit ${KNOWLEDGE_SOURCE_ASKS_SHOWN}`
  return {
    asks: rows.map((r) => ({ note: r.note, askedBy: r.askedBy || null, askedAt: iso(r.askedAt), project: { id: r.projectId, key: r.key, name: r.name } })),
    total: Number(rows[0]?.total ?? 0),
  }
}

/** The Admin of a project asks for documents. The same words again change nothing. */
export async function askForSource(tx: OrgTx, notifier: Notifier, actor: KnowledgeActor, projectId: string, { note, was }: KnowledgeSourceAskBody, now: Date): Promise<{ ask: KnowledgeSourceAsk; changed: boolean }> {
  const [project] = await tx.named('knowledge.shared.asking')<{ key: string; actorName: string | null }>`
    select p.key, (select display_name from users where id = ${actor.userId}) as "actorName" from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${projectId} and p.archived_at is null for no key update of p`
  if (!project) throw new ApiError('not_found')
  const before = await askOf(tx, projectId)
  if (before?.note === note) return { ask: before, changed: false }
  refuseOverwriting({ note: before?.note ?? null }, { note }, was)
  await tx.named('knowledge.shared.put_ask')`
    insert into knowledge_source_asks (org_id, project_id, note, asked_by, asked_at) values (${tx.orgId}, ${projectId}, ${note}, ${actor.userId}, ${now})
    on conflict (org_id, project_id) do update set note = excluded.note, asked_by = excluded.asked_by, asked_at = excluded.asked_at`
  const people = (await peopleWho(tx, 'knowledge.connect')).filter((id) => id !== actor.userId)
  await notifier.notify(tx, {
    type: 'specs.knowledge_source.asked',
    orgId: tx.orgId,
    recipients: people,
    payload: { projectId, projectKey: project.key, actorName: project.actorName?.slice(0, 200) ?? null },
    dedupeKey: `knowledge-source-asked:${projectId}:${iso(now).slice(0, 10)}`,
  })
  return { ask: (await askOf(tx, projectId))!, changed: true }
}

/** The project takes its ask back, or an Owner or Admin of the organisation puts it aside. One that is not there is gone too. */
export async function dropAsk(tx: OrgTx, projectId: string): Promise<boolean> {
  return (await tx.named('knowledge.shared.drop_ask')`delete from knowledge_source_asks where org_id = ${tx.orgId} and project_id = ${projectId} returning project_id`).length > 0
}
