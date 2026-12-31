/**
 * Where a thread from outside works (DOR-1): the workspace that is named; else the person's workspace that holds the repository,
 * the one they used last when there are several; else a new one with that repository, after the checks of the page New workspace.
 *
 * A person's workspaces are those that they own or edit: one that they only read, and one that is being deleted, is left out.
 * One that failed is taken only when no other holds the repository. What is refused names what the person can do about it, and
 * never whether a workspace or a repository exists that is not theirs to see.
 */
import type { OrgTx } from '@nexgile/db'
import { type CoworkThreadWorkspaceChoice, mayThere } from '@nexgile/platform-client'
import { standingIn } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { mostRecentlyUsed, repositoryArchived, runnableWorkspaces, type RunnableWorkspace } from '../../handoff/workspaces.ts'
import { ApiError } from '../../http/errors.ts'
import { closedPlace, workspaceClosed } from '../../modules/repository-rights/places.ts'
import { placeFor } from '../../modules/runners/access.ts'
import { isArchivedSql } from '../../specs/repo-sync/unread.ts'
import { isUuid } from './store.ts'

export interface Repository {
  id: string
  fullName: string
  provider: string
  archived: boolean
}

export interface Chosen {
  id: string
  name: string
  choice: CoworkThreadWorkspaceChoice
  /** Others of the person's that hold the repository too. */
  others: Array<{ id: string; name: string }>
  repository: Repository
}

export interface Wanted {
  userId: string
  workspaceId?: string
  /** Its id, or `owner/name`. */
  repository?: string
  /** The caller may use no other workspaces than these, and make none. */
  only: readonly string[] | null
  /** It only reads, so that a repository to which nobody can push will do. */
  readOnly: boolean
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/** The organisation's repositories of that name or id: more than one when two Git hosts have the name. */
async function repositoriesNamed(tx: OrgTx, wanted: string): Promise<Repository[]> {
  const id = isUuid(wanted) ? wanted : null
  return tx.named('cowork.threads.repositories')<Repository>`
    select r.id, r.full_name as "fullName", r.provider, ${isArchivedSql(tx)} as archived from repositories r
    where r.org_id = ${tx.orgId} and r.removed_at is null and r.provider <> 'import' and (r.id = ${id}::uuid or (${id}::uuid is null and lower(r.full_name) = lower(${wanted})))
    order by r.full_name, r.id limit 20`
}

async function repositoriesOfWorkspace(tx: OrgTx, workspaceId: string): Promise<Repository[]> {
  return tx.named('cowork.threads.workspace_repositories')<Repository>`
    select r.id, r.full_name as "fullName", r.provider, ${isArchivedSql(tx)} as archived from workspace_repositories wr join repositories r on r.id = wr.repository_id and r.org_id = wr.org_id
    where wr.org_id = ${tx.orgId} and wr.workspace_id = ${workspaceId} and r.removed_at is null and r.provider <> 'import' order by wr.position`
}

const sameRepository = (r: Repository, wanted: string): boolean => r.id === wanted.toLowerCase() || r.fullName.toLowerCase() === wanted.toLowerCase()
const names = (list: readonly Repository[]): string => list.slice(0, 5).map((r) => r.fullName).join(', ')

/** Of the workspaces that hold it: one that works before one that failed, then the one that the person used last. */
export function bestOf(workspaces: readonly RunnableWorkspace[]): RunnableWorkspace | null {
  const working = workspaces.filter((w) => w.state !== 'failed')
  return mostRecentlyUsed(working.length > 0 ? working : workspaces)
}

/** The name of a new workspace: that of the repository, without its owner. */
export const workspaceNameFor = (fullName: string): string => (fullName.split('/').pop() || fullName).replace(/\p{Cc}/gu, '').slice(0, 80) || 'Workspace'

/** The workspace that was named, and the repository in it. */
async function named(tx: OrgTx, wanted: Wanted & { workspaceId: string }): Promise<Chosen> {
  const { workspaceId } = wanted
  const mayName = isUuid(workspaceId) && (wanted.only === null || wanted.only.includes(workspaceId.toLowerCase()))
  const place = mayName ? await placeFor(tx, workspaceId, wanted.userId) : null
  if (place === null) {
    const closed = mayName ? await closedPlace(tx, workspaceId, wanted.userId) : null
    throw closed ? workspaceClosed(closed) : new ApiError('not_found', 'This workspace was not found.')
  }
  if (!mayThere(place, 'cowork.threads.start')) throw new ApiError('forbidden', "Only the workspace's owner and its editors can start work in it.", { details: { workspaceRole: place.role } })
  const held = await repositoriesOfWorkspace(tx, workspaceId)
  const fitting = wanted.repository === undefined ? held : held.filter((r) => sameRepository(r, wanted.repository!))
  const [repository, second] = fitting
  if (!repository) {
    if (held.length === 0) throw invalid('workspaceId', 'has no repository, and a thread needs one: name another workspace, or only a repository')
    throw invalid('repository', `is not in this workspace, which has ${names(held)}`)
  }
  if (second) throw invalid('repository', wanted.repository === undefined ? `is needed, since this workspace has several: ${names(held)}` : 'is there twice in this workspace: give the id of one')
  const [ws] = await tx.named('cowork.threads.workspace_name')<{ name: string }>`select name from workspaces where org_id = ${tx.orgId} and id = ${workspaceId}`
  return { id: workspaceId.toLowerCase(), name: ws!.name, choice: 'named', others: [], repository }
}

/**
 * See the file comment. `make` creates a workspace with the repository, in the same transaction, after the checks of the page New
 * workspace; it answers the new one's id.
 */
export async function chooseWorkspace(tx: OrgTx, wanted: Wanted, make: (repository: Repository, name: string) => Promise<string>): Promise<Chosen> {
  const chosen = wanted.workspaceId !== undefined ? await named(tx, { ...wanted, workspaceId: wanted.workspaceId }) : await holding(tx, wanted, make)
  if (chosen.repository.archived && !wanted.readOnly) throw repositoryArchived([chosen.repository.fullName])
  return chosen
}

async function holding(tx: OrgTx, wanted: Wanted, make: (repository: Repository, name: string) => Promise<string>): Promise<Chosen> {
  if (wanted.repository === undefined) throw invalid('repository', 'name a repository, or a workspace')
  const found = await repositoriesNamed(tx, wanted.repository)
  const all = await runnableWorkspaces(tx, wanted.userId, found.map((r) => r.id))
  const mine = all.filter((w) => wanted.only === null || wanted.only.includes(w.id))
  const held = found.filter((r) => mine.some((w) => w.repositories.includes(r.id)))
  // who can make no workspace hears the same about a repository that is there and one that is not
  const who = await standingIn(tx, wanted.userId)
  const mayMake = wanted.only === null && who !== null && memberAllows(who, 'workspace.create')
  if (held.length === 0 && !mayMake) throw new ApiError('not_found', 'No workspace of yours holds this repository.')
  const candidates = held.length > 0 ? held : found
  const [repository, second] = candidates
  if (!repository) throw new ApiError('not_found', 'This repository was not found among those that are connected to the organisation.')
  if (second) {
    throw new ApiError('conflict', `Several Git hosts have a repository ${repository.fullName}: give the id of one, or name the workspace.`, {
      details: { reason: 'repository_ambiguous', repositories: candidates.map(({ id, provider }) => ({ id, provider })) },
    })
  }
  const holds = mine.filter((w) => w.repositories.includes(repository.id))
  const best = bestOf(holds)
  if (best) return { id: best.id, name: best.name, choice: 'holds_repository', others: holds.filter((w) => w.id !== best.id).map(({ id, name }) => ({ id, name })), repository }
  if (repository.archived && !wanted.readOnly) throw repositoryArchived([repository.fullName])
  const name = workspaceNameFor(repository.fullName)
  return { id: await make(repository, name), name, choice: 'made', others: [], repository }
}
