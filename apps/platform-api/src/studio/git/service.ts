/** What people do with the connection of a project to a repository (STU-11): connect, disconnect, look, decide. The job does the rest. */
import type { JobQueue, OrgTx } from '@nexgile/db'
import {
  STUDIO_GIT_DECISIONS, STUDIO_GIT_LIMITS as L,
  type StudioGit, type StudioGitCommit, type StudioGitConnect, type StudioGitConnection, type StudioGitDecide,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { WEBHOOK_HEARD_HOURS } from '../../modules/git/push-look.ts'
import { commitPage } from '../../specs/repo-sync/host-pages.ts'
import { syncsWith } from '../../specs/repo-sync/store.ts'
import { refuseProtected } from '../branches/check.ts'
import { holdProject, openProject, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { person, type ProjectRow } from '../projects/store.ts'
import { askGit, changeMode, commitsOf, deleteLink, findLink, overlappingLinks, putDecision, putLink, type LinkRow } from './links.ts'

export interface GitServiceEnv extends StudioEnv {
  queue: JobQueue
  /** Refuses a host that is not set up here, or switched off for the person. */
  assertHost: (who: { orgId: string; userId: string }, provider: string) => void
}

type Person = StudioActor & { userId: string }

function record<A extends AuditAction>(env: StudioEnv, tx: OrgTx, actor: StudioActor, action: A, projectId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target: { type: 'studio_project', id: projectId }, outcome: 'success', ...actor.meta, details }, tx)
}

const conflict = (message: string, details: Record<string, unknown>): ApiError => new ApiError('conflict', message, { details })

export async function gitOf(tx: OrgTx, projectId: string, nowMs: number): Promise<StudioGit> {
  return answer(tx, await openProject(tx, projectId), nowMs)
}

async function answer(tx: OrgTx, project: ProjectRow, nowMs: number): Promise<StudioGit> {
  const link = await findLink(tx, project.id)
  return { connection: link && (await connectionJson(tx, link, project, nowMs)) }
}

async function connectionJson(tx: OrgTx, link: LinkRow, project: ProjectRow, nowMs: number): Promise<StudioGitConnection> {
  const { place, request, problem } = link
  const stopped = problem !== null && (link.asked === link.done || problem.retryAt !== undefined)
  const stands = place.commit !== null && place.together === null && place.version > 0 ? place.version : null
  const urlOf = (commit: string): string | null => commitPage({ provider: link.provider, htmlUrl: link.htmlUrl }, commit)
  const page = (commit: string, author: string | null): StudioGitCommit['read'] => ({ commit, url: urlOf(commit), author })
  return {
    repository: { id: link.repositoryId, fullName: link.fullName, provider: link.provider, url: link.htmlUrl, removed: link.removed },
    folder: link.folder,
    branch: link.branch,
    mode: link.mode,
    connectedAt: link.connectedAt.toISOString(),
    connectedBy: person(link.connectedBy, link.connectedByName),
    state: stopped ? 'stopped' : link.asked !== link.done ? 'working' : request?.open && stands !== project.version ? 'waiting' : 'in_step',
    version: stands,
    lookedAt: link.lookedAt?.toISOString() ?? null,
    toldOfPushes: link.provider === 'github' || (link.pushReportedAt !== null && nowMs - link.pushReportedAt.getTime() < WEBHOOK_HEARD_HOURS * 3_600_000),
    request: request?.number ? { number: request.number, url: request.url ?? '', version: Math.max(1, request.version), open: request.open } : null,
    problem: stopped ? { ...problem, url: problem.commit && urlOf(problem.commit) } : null,
    others: link.others,
    commits: (await commitsOf(tx, project.id, L.commits)).map((row) => ({
      version: row.version,
      read: row.readCommit === null ? null : page(row.readCommit, row.readAuthor),
      written: row.writtenCommit === null ? null : page(row.writtenCommit, null),
      within: row.within,
    })),
  }
}

export async function connectGit(env: GitServiceEnv, tx: OrgTx, actor: Person, projectId: string, wanted: z.output<typeof StudioGitConnect>): Promise<StudioGit> {
  const project = await holdProject(tx, projectId)
  const [repo] = await tx.named('studio.git.repository')<{ provider: string; fullName: string; defaultBranch: string | null; removed: boolean }>`
    select provider, full_name as "fullName", default_branch as "defaultBranch", (removed_at is not null) as removed from repositories where org_id = ${tx.orgId} and id = ${wanted.repositoryId}`
  if (!repo) throw new ApiError('not_found', 'This repository does not exist.')
  if (repo.removed) throw conflict('This repository is not connected to the organisation any more.', { reason: 'repository_removed' })
  if (!syncsWith(repo.provider)) throw conflict('The files of repositories on this Git host are not read.', { reason: 'provider_not_supported', provider: repo.provider })
  env.assertHost({ orgId: tx.orgId, userId: actor.userId }, repo.provider)
  const { repositoryId, folder, mode } = wanted
  const branch = wanted.branch ?? repo.defaultBranch
  if (!branch) throw conflict('This repository has no branch yet. Make a first commit there, a README for example.', { reason: 'no_branch' })

  const [other] = await overlappingLinks(tx, projectId, { repositoryId, branch, folder })
  if (other) throw conflict(`${other.project ? `The project "${other.project.title}"` : 'Another project'} is connected to this folder, or to one in it or around it.`, {
    reason: 'folder_taken', project: other.project,
    // a folder is often named after its project
    folder: other.project && other.folder,
  })

  const now = await findLink(tx, projectId)
  const samePlace = now?.repositoryId === repositoryId && now.branch === branch && now.folder === folder
  if (samePlace && now.mode === mode) return answer(tx, project, env.now())
  if (samePlace) await changeMode(tx, projectId, mode)
  else {
    // Of an empty folder, the first commit is the newest version, or with `history` the first one of all.
    await putLink(tx, projectId, { repositoryId, folder, branch, mode, place: { version: wanted.history ? 0 : project.version - 1, commit: null, together: null }, userId: actor.userId, at: new Date(env.now()) })
  }
  await askGit(env.queue, tx, projectId)
  await record(env, tx, actor, 'studio.git.connected', projectId, { repositoryId, mode, history: wanted.history, again: now !== null })
  return answer(tx, project, env.now())
}

export async function disconnectGit(env: GitServiceEnv, tx: OrgTx, actor: Person, projectId: string): Promise<void> {
  await holdProject(tx, projectId)
  const link = await findLink(tx, projectId)
  if (!link || !(await deleteLink(tx, projectId))) return
  await record(env, tx, actor, 'studio.git.disconnected', projectId, { repositoryId: link.repositoryId })
}

const connected = (link: LinkRow | null): LinkRow => {
  if (link) return link
  throw new ApiError('not_found', 'This project is not connected to a repository.')
}

export async function lookAtGit(env: GitServiceEnv, tx: OrgTx, projectId: string): Promise<StudioGit> {
  const project = await openProject(tx, projectId)
  connected(await findLink(tx, projectId))
  await askGit(env.queue, tx, projectId)
  return answer(tx, project, env.now())
}

export async function decideGit(env: GitServiceEnv, tx: OrgTx, actor: Person, projectId: string, decision: z.output<typeof StudioGitDecide>): Promise<StudioGit> {
  const project = await holdProject(tx, projectId)
  const { problem } = connected(await findLink(tx, projectId))
  const takes = problem && STUDIO_GIT_DECISIONS[problem.code]
  if (!takes || problem.commit !== decision.commit || problem.version !== decision.version || project.version !== decision.version) {
    throw conflict('Something changed since. Look at what it is about now, and decide again.', { reason: 'something_changed', currentVersion: project.version })
  }
  if (!takes.includes(decision.take)) throw new ApiError('validation_failed', 'Git has no files that Studio could take. Repair them there, or take those of Studio.', { details: { reason: 'nothing_to_take' } })
  if (decision.take === 'studio' && project.fileCount === 0) throw new ApiError('validation_failed', 'This project has no files yet, and those in Git would be gone.', { details: { reason: 'nothing_to_take' } })
  // a protected branch, and what stands over there for it, is changed by those alone who may release the project
  await refuseProtected(tx, projectId, actor)
  await putDecision(tx, projectId, { ...decision, code: problem.code }, actor.userId)
  await askGit(env.queue, tx, projectId)
  await record(env, tx, actor, 'studio.git.decided', projectId, { problem: problem.code, take: decision.take, version: decision.version, files: decision.files.length })
  return answer(tx, project, env.now())
}
