/**
 * Lists of demands for named people (SCP-2). Nobody else opens such a list, its clauses or its files, whatever their role
 * in the project or the organisation: the database keeps to it (policy `limited_people`, migration 0257_contract_scope.sql), so
 * that a search, an export or the agent needs no check of its own.
 *
 * - Who is on the list and may edit the project's documents says who else is. Somebody has to stay on it.
 * - Who manages the project but is not on the list sees that it is there, its name and its people, and can change them: a
 *   list whose people all left is not lost. The activity and the audit log say who did.
 * - A list that is read from a file of a limited list begins with the same people, or it would tell what the file says.
 * - A list of the organisation (SCP-7) is for every member, since any project may use it: nothing limits it or its files.
 */
import type { OrgTx } from '@nexgile/db'
import type { DemandLists, SetDemandListPeopleBody } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { knowledgeActionsIn, knowledgeFileScope } from '../../knowledge/authz.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { projectPeople } from '../approvals.ts'
import { notifyRightsChanged } from '../collab/rights.ts'
import { findOrgKnowledgeProject } from '../org-knowledge-project.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { DemandsRefused } from './source.ts'
import { listHeads, peopleOf, staleList, uuids, type ListHead, type ListRow } from './store.ts'

/** The lists for named people that somebody who manages the project is not on. */
export async function limitedLists(tx: OrgTx, projectId: string): Promise<DemandLists['limited']> {
  const lists = (await listHeads(tx, projectId)).filter((l) => l.isHidden)
  const people = await peopleOf(tx, lists.map((l) => l.id))
  return lists.map(({ id, name, kind, revision }) => ({ id, name, kind, revision, people: people.get(id) ?? [] }))
}

/** The files a list is or was read from, also for somebody who may not open it. */
async function filesOf(tx: OrgTx, listId: string): Promise<string[]> {
  const rows = await tx.named('specs.demands.files_of')<{ id: string }>`
    select distinct file_id as id from demand_sections where org_id = ${tx.orgId} and list_id = ${listId} and file_id is not null`
  return rows.map((r) => r.id)
}

interface BesideList {
  id: string
  projectId: string
  isLimited: boolean
  isHidden: boolean
  fileIds: string[]
}
/**
 * The lists connected with these files: read from one of them, or from another file of such a list. The organisation's
 * lists are held until the end of the transaction, so that nobody makes or limits another one of them meanwhile.
 */
const listsBeside = (tx: OrgTx, fileIds: readonly string[]) =>
  tx.named('specs.demands.beside')<BesideList>`
    select id, project_id as "projectId", is_limited as "isLimited", is_hidden as "isHidden", file_ids::text[] as "fileIds" from demand_lists_beside(${uuids(fileIds)}::uuid[])`

/** Taken before the lock of a list or a project, or two people who limit and read again wait for each other. */
export const holdLists = async (tx: OrgTx): Promise<void> => {
  await listsBeside(tx, [])
}

/** Stores who the lists are for (null: everybody), and records it for those that are not new. */
async function limit(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, lists: ReadonlyArray<Pick<BesideList, 'id' | 'projectId' | 'isLimited'> & { isNew?: boolean }>, people: readonly string[] | null, at: Date): Promise<void> {
  if (lists.length === 0) return
  if (people !== null) {
    const organisations = await findOrgKnowledgeProject(tx)
    if (lists.some((l) => l.projectId === organisations?.id)) throw new DemandsRefused('organisations_list')
  }
  const before = await peopleOf(tx, lists.filter((l) => l.isLimited).map((l) => l.id))
  await tx.named('specs.demands.limit')`select limit_demand_lists(${uuids(lists.map((l) => l.id))}::uuid[], ${people === null ? null : uuids(people)}::uuid[], ${actor.userId}::uuid, ${at}::timestamptz)`
  // the notes a list is read from may be open in the editor, and so may the pages below them (KNW-2)
  for (const projectId of new Set(lists.map((l) => l.projectId))) await notifyRightsChanged(tx, projectId)
  for (const { id, projectId, isNew } of lists) {
    if (isNew) continue
    const were = (before.get(id) ?? []).map((p) => p.userId)
    await recordSpecsEvent(tx, ctx, {
      projectId,
      objectType: 'demand_list',
      objectId: id,
      ...eventActor(actor),
      meta: actor.meta,
      verb: 'specs.demand_list.people_changed',
      data: {
        project_id: projectId,
        is_limited: people !== null,
        people: people?.length ?? 0,
        added: people?.filter((p) => !were.includes(p)).length ?? 0,
        removed: people === null ? 0 : were.filter((p) => !people.includes(p)).length,
      },
    })
  }
}

/** 400 for somebody who has no role on the project: naming them would show them nothing. */
async function requireProjectPeople(tx: OrgTx, projectId: string, people: readonly string[]): Promise<void> {
  const known = new Set((await projectPeople(tx, projectId)).map((p) => p.userId))
  const at = people.findIndex((id) => !known.has(id))
  if (at !== -1) throw new ApiError('validation_failed', 'The person has no role in this project.', { details: [{ path: `people[${at}]`, code: 'custom', message: 'has no role in the project' }] })
}

/**
 * Keeps files to named people, so whoever does it has to manage them: a project's Editor hides no file of the whole
 * organisation.
 */
async function requireManaged(tx: OrgTx, actor: SpecsChangeActor, fileIds: ReadonlySet<string>): Promise<void> {
  for (const fileId of fileIds) {
    const scope = await knowledgeFileScope(tx, actor.userId, fileId)
    // a file that was deleted has nobody to be kept from
    if (scope && !knowledgeActionsIn(scope)?.has('knowledge.manage')) throw new DemandsRefused('file_shared', { fileId })
  }
}

/**
 * Settles who a list is for when it is read from `fileIds`: `named` with whoever does it; without any, everybody, or the
 * readers of the files when these belong to limited lists. Lists of the same files that were open are limited with it.
 * Answers whether it is limited now.
 */
export async function settlePeople(
  tx: OrgTx,
  ctx: SpecsContext,
  actor: SpecsChangeActor,
  list: Pick<ListRow, 'id' | 'projectId' | 'isLimited'> & { isNew: boolean },
  fileIds: readonly string[],
  named: readonly string[] | null,
  at: Date,
): Promise<boolean> {
  const beside = (await listsBeside(tx, fileIds)).filter((l) => l.id !== list.id)
  const limited = beside.filter((l) => l.isLimited)
  if (named === null && !list.isLimited && limited.length === 0) return false
  const open = beside.filter((l) => !l.isLimited)
  const kept = new Set(limited.flatMap((l) => l.fileIds))
  await requireManaged(tx, actor, new Set([...fileIds, ...open.flatMap((l) => l.fileIds)].filter((id) => !kept.has(id))))
  let people: string[]
  if (list.isLimited) people = ((await peopleOf(tx, [list.id])).get(list.id) ?? []).map((p) => p.userId)
  else if (named) {
    people = [...new Set([actor.userId, ...named])]
    await requireProjectPeople(tx, list.projectId, people)
  } else {
    // whoever reads each of the files that are kept to somebody
    const of = await peopleOf(tx, limited.map((l) => l.id))
    const readers = fileIds.flatMap((id) => {
      const lists = limited.filter((l) => l.fileIds.includes(id))
      return lists.length === 0 ? [] : [new Set(lists.flatMap((l) => (of.get(l.id) ?? []).map((p) => p.userId)))]
    })
    people = [...new Set([actor.userId, ...[...(readers[0] ?? [])].filter((id) => readers.every((r) => r.has(id)))])]
  }
  await limit(tx, ctx, actor, [...(list.isLimited ? [] : [list]), ...open], people, at)
  return true
}

/** Says who a list is for; null: everybody who reads the project. 409 `stale_revision` when somebody changed the list meanwhile. Answers its files and who reads the list now, when more people do than before. */
export async function setPeople(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, mayManage: boolean, body: SetDemandListPeopleBody): Promise<{ files: string[]; people: string[] | null } | null> {
  await holdLists(tx)
  const list = (await listHeads(tx, projectId)).find((l) => l.id === listId)
  // somebody who only edits is not told that the list is there
  if (!list || (list.isHidden && !mayManage)) throw new ApiError('not_found')
  if (list.revision !== body.revision) throw staleList(list.revision)
  const files = await filesOf(tx, listId)
  const beside = (await listsBeside(tx, files)).filter((l) => l.id !== listId)
  const own = { id: listId, projectId, isLimited: list.isLimited }
  const at = new Date(ctx.now())
  const before = list.isLimited ? ((await peopleOf(tx, [listId])).get(listId) ?? []).map((p) => p.userId) : null
  if (body.people === null) {
    if (before === null) return null
    const others = beside.filter((l) => l.isLimited)
    // it would open what the others keep to their people, and whoever does it cannot even see them
    if (others.some((l) => l.isHidden)) throw new DemandsRefused('file_limited')
    await limit(tx, ctx, actor, [own, ...others], null, at)
    return { files, people: null }
  }
  const people = [...new Set(body.people)]
  if (before !== null && before.length === people.length && people.every((id) => before.includes(id))) return null
  // who is on it already may stay, also after they lost their role
  await requireProjectPeople(tx, projectId, people.filter((id) => !before?.includes(id)))
  const open = before === null ? beside.filter((l) => !l.isLimited) : []
  if (before === null) await requireManaged(tx, actor, new Set([...files, ...open.flatMap((l) => l.fileIds)]))
  await limit(tx, ctx, actor, [own, ...open], people, at)
  return before !== null && people.some((id) => !before.includes(id)) ? { files, people } : null
}
