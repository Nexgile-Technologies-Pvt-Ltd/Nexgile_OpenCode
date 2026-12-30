/**
 * What people do with the connection of a project to a repository (STU-11): connect, disconnect, look, decide. The job does the rest.
 *
 * The main branch says which repository and which folder it is, and every other branch follows with the branch of its name (BLD-8): they are
 * connected and disconnected with it. One of them can be taken out, come back, and say how its versions get there.
 */
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_GIT_DECISIONS, STUDIO_GIT_LIMITS as L, STUDIO_MAIN_BRANCH, studioBranchNameProblem, studioBranchesMeet,
  type StudioGit, type StudioGitCommit, type StudioGitConnect, type StudioGitConnection, type StudioGitDecide,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { WEBHOOK_HEARD_HOURS } from '../../modules/git/push-look.ts'
import { commitPage } from '../../specs/repo-sync/host-pages.ts'
import { syncsWith } from '../../specs/repo-sync/store.ts'
import { refuseProtected } from '../branches/check.ts'
import { deleteBranch, firstWritten, joinRepository, type BranchActor, type BranchEnv } from '../branches/service.ts'
import { beginBranches, findBranch, listBranches, renameBranch } from '../branches/store.ts'
import { holdProject, openProject, type StudioActor, type StudioEnv } from '../projects/service.ts'
import { person, type ProjectRow } from '../projects/store.ts'
import { askGit, changeMode, commitsOf, deleteLink, deleteLinksOf, findLink, overlappingLinks, putDecision, putLink, type LinkRow } from './links.ts'
import { queueBranches } from './outside.ts'

export interface GitServiceEnv extends BranchEnv {
  /** Whether projects have branches there (`studio.gaps.lib`). */
  hasBranches: (orgId: string) => boolean
  /** Refuses a host that is not set up here, or switched off for the person. */
  assertHost: (who: { orgId: string; userId: string }, provider: string) => void
}

type Person = StudioActor & { userId: string }

export function record<A extends AuditAction>(env: StudioEnv, tx: OrgTx, actor: StudioActor, action: A, projectId: string, details: AuditDetailsOf<A>): Promise<void> {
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
  if (project.branchOf !== null) return connectBranch(env, tx, actor, project, wanted)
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
    const rows = await listBranches(tx, projectId)
    // Of an empty folder, the first commit is the newest version, or the one from which the first branch was made; with `history` the first one of all.
    const first = (of: (typeof rows)[number]): number => (wanted.history ? 0 : firstWritten(rows, of))
    // an empty repository gets its first commit; one that has some keeps them
    const start = env.hasBranches(tx.orgId) && branch === (repo.defaultBranch ?? branch) ? ('begin' as const) : null
    await putLink(tx, projectId, { repositoryId, folder, branch, mode, start, place: { version: first(rows.find(({ isMain }) => isMain)!), commit: null, together: null }, userId: actor.userId, at: new Date(env.now()) })
    // in another folder or repository each of them begins again; in the same one they stay where they are
    if (now?.repositoryId !== repositoryId || now.folder !== folder) {
      await deleteLinksOf(tx, projectId)
      const link = (await findLink(tx, projectId))!
      for (const row of rows) if (!row.isMain) await joinRepository(env, tx, link, { id: row.id, name: row.name, written: first(row) }, { userId: actor.userId, start: 'make' })
    }
    await nameMain(tx, rows, branch)
  }
  await askGit(env.queue, tx, projectId)
  await record(env, tx, actor, 'studio.git.connected', projectId, { repositoryId, mode, history: wanted.history, again: now !== null })
  return answer(tx, project, env.now())
}

/** A main branch that nobody gave a name is called here what it is called there. */
async function nameMain(tx: OrgTx, rows: Awaited<ReturnType<typeof listBranches>>, name: string): Promise<void> {
  const main = rows.find(({ isMain }) => isMain)!
  if (rows.length < 2 || main.name !== STUDIO_MAIN_BRANCH || main.name === name || studioBranchNameProblem(name) !== null) return
  if (rows.some((row) => !row.isMain && studioBranchesMeet(row.name, name))) return
  await beginBranches(tx, main.id)
  await renameBranch(tx, main.id, name)
}

/** A branch that was taken out comes back to its place, or gets its versions there in another way. The main one says where that is. */
async function connectBranch(env: GitServiceEnv, tx: OrgTx, actor: Person, project: ProjectRow, wanted: z.output<typeof StudioGitConnect>): Promise<StudioGit> {
  const main = await findLink(tx, project.branchOf!)
  const own = (await findBranch(tx, project.id))!
  if (!main || main.repositoryId !== wanted.repositoryId || main.folder !== wanted.folder || (wanted.branch !== undefined && wanted.branch !== (own.git?.branch ?? own.name))) {
    throw conflict('The main branch says which repository and which folder it is. Connect that one, and the others follow.', { reason: 'main_decides', main: project.branchOf })
  }
  if (own.git?.mode === wanted.mode) return answer(tx, project, env.now())
  if (own.git) {
    await changeMode(tx, project.id, wanted.mode)
    await askGit(env.queue, tx, project.id)
  } else await joinRepository(env, tx, main, { id: project.id, name: own.name, written: wanted.history ? 0 : firstWritten(await listBranches(tx, project.branchOf!), own), mode: wanted.mode }, { userId: actor.userId, start: 'make' })
  await record(env, tx, actor, 'studio.git.connected', project.id, { repositoryId: wanted.repositoryId, mode: wanted.mode, history: wanted.history, again: own.git !== null })
  return answer(tx, project, env.now())
}

/** Of the main branch, all others go with it. */
export async function disconnectGit(env: GitServiceEnv, tx: OrgTx, actor: Person, projectId: string): Promise<void> {
  await holdProject(tx, projectId)
  const link = await findLink(tx, projectId)
  if (!link || !(await deleteLink(tx, projectId))) return
  if (link.mainId === projectId) await deleteLinksOf(tx, projectId)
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
  // a person who looks wants to see the branches that others made too
  const main = project.branchOf ?? project.id
  if (env.hasBranches(tx.orgId) && (await findLink(tx, main))) await queueBranches(env.queue, tx, main, `look:${crypto.randomUUID()}`)
  return answer(tx, project, env.now())
}

export async function decideGit(env: GitServiceEnv, tx: OrgTx, actor: BranchActor, projectId: string, decision: z.output<typeof StudioGitDecide>): Promise<StudioGit> {
  const project = await holdProject(tx, projectId)
  const { problem } = connected(await findLink(tx, projectId))
  const takes = problem && STUDIO_GIT_DECISIONS[problem.code]
  if (!takes || problem.commit !== decision.commit || problem.version !== decision.version || project.version !== decision.version) {
    throw conflict('Something changed since. Look at what it is about now, and decide again.', { reason: 'something_changed', currentVersion: project.version })
  }
  if (problem.code === 'branch_gone') return decideGone(env, tx, actor, project, decision)
  if (!takes.includes(decision.take)) throw new ApiError('validation_failed', 'Git has no files that Studio could take. Repair them there, or take those of Studio.', { details: { reason: 'nothing_to_take' } })
  if (decision.take === 'studio' && project.fileCount === 0) throw new ApiError('validation_failed', 'This project has no files yet, and those in Git would be gone.', { details: { reason: 'nothing_to_take' } })
  // a protected branch, and what stands over there for it, is changed by those alone who may release the project
  await refuseProtected(tx, projectId, actor)
  await putDecision(tx, projectId, { ...decision, code: problem.code }, actor.userId)
  await askGit(env.queue, tx, projectId)
  await record(env, tx, actor, 'studio.git.decided', projectId, { problem: problem.code, take: decision.take, version: decision.version, files: decision.files.length })
  return answer(tx, project, env.now())
}

/** Somebody deleted the branch over there: it is made again, or goes here too. */
async function decideGone(env: GitServiceEnv, tx: OrgTx, actor: BranchActor, project: ProjectRow, { commit, version, take, files }: z.output<typeof StudioGitDecide>): Promise<StudioGit> {
  const wanted = { commit, version, take, files, code: 'branch_gone' as const }
  const said = { problem: wanted.code, take, version, files: files.length }
  if (take === 'git') {
    if (project.branchOf === null) throw new ApiError('validation_failed', 'The main branch goes only with the whole project. Make it again in Git, or connect the project to another branch.', { details: { reason: 'nothing_to_take' } })
    const shown = await answer(tx, project, env.now())
    await deleteBranch(env, tx, actor, project.id, project.id, version)
    await record(env, tx, actor, 'studio.git.decided', project.id, said)
    return shown
  }
  await refuseProtected(tx, project.id, actor)
  await putDecision(tx, project.id, wanted, actor.userId)
  await askGit(env.queue, tx, project.id)
  await record(env, tx, actor, 'studio.git.decided', project.id, said)
  return answer(tx, project, env.now())
}
