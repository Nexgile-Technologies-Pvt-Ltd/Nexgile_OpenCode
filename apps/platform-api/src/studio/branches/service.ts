/**
 * The branches of a project (BLD-8, docs/agents/branches.md): what making, renaming, protecting and deleting one does.
 *
 * - A branch is a project of its own below the main one. So everything that is about one project works for it and for nothing else: a change
 *   of one is never in another. What it takes along when it is made: the files of one version, the business map with what people approved,
 *   the test sets, the cases of classes, and where the project and its texts came from. Chats, tries, reports of tests, releases, locks and
 *   its place in Git begin anew.
 * - Whoever makes one has written none of its words. Those who wrote what no second person has released yet go along with its first version
 *   (`writersSinceRelease`), so nobody approves their own words by way of a branch.
 * - Of a project that is connected to a repository, each branch follows the one of its name there (`joinRepository`). The jobs in ../git make it,
 *   take it away, or bring in one that somebody made there (`takeInBranch`).
 * - Every change holds the project of the main branch first, and then the branch: two people never make the same name, and a branch is not
 *   made while the project goes.
 * - A version that two branches have in common stays (`keepVersions`): how far one is ahead of the other, and later what both changed, is
 *   told from it.
 *
 * Every change writes its audit row in its own transaction, with ids and numbers alone.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import { STUDIO_BRANCH_LIMITS as L, studioBranchesMeet, studioBranchKey, studioBranchNameProblem, type StudioBranch, type StudioBranchConflict, type StudioBranches, type StudioBranchOfProject, type StudioBranchRename, type StudioBranchRules } from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { allowsInProject, studioProjectGrant, type ProjectStanding } from '../../authz/studio-project.ts'
import { ApiError } from '../../http/errors.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { commitPage } from '../../specs/repo-sync/host-pages.ts'
import { copyCases, type ClassEnv } from '../classes/cases.ts'
import { askGit, deleteLink, findLink, keepPusher, noteOutside, outsideOf, overlappingLinks, putLink, putStart, type LinkRow, type LinkStart, type OutsideBranch } from '../git/links.ts'
import { copyMap } from '../ontology/catch-up.ts'
import { beginBranch, holdProject, knownVersion, openProject, refuseGone, type StudioActor } from '../projects/service.ts'
import { keepVersions } from '../projects/sittings.ts'
import { goneBefore, lockProject, markDeleted, type ProjectRow } from '../projects/store.ts'
import { Branches, countAgain } from '../promotions/branches.ts'
import { takeBackAt } from '../promotions/request.ts'
import { writersSinceRelease } from '../releases/service.ts'
import { noProjectRight } from '../rights.ts'
import { stopOrdersOf } from '../runtimes/orders.ts'
import { findOrigin, setOrigin } from '../store/store.ts'
import { copySets } from '../tests/store.ts'
import { copyUses } from '../texts/store.ts'
import { stepOf, wayOf } from '../ways/store.ts'
import { mayReleaseProject, refuseProtected } from './check.ts'
import { beginBranches, branchJson, findBranch, insertBranch, listBranches, ownBranch, renameBranch, setRules, type BranchRow } from './store.ts'

export interface BranchEnv extends ClassEnv {
  queue: JobQueue
  notifier: Notifier
}
export type BranchActor = StudioActor & ProjectStanding & { userId: string }

function record<A extends AuditAction>(env: Pick<BranchEnv, 'audit'>, tx: OrgTx, actor: StudioActor, action: A, mainId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target: { type: 'studio_project', id: mainId }, outcome: 'success', ...actor.meta, details }, tx)
}

const conflict = (reason: string, message: string, more: Record<string, unknown> = {}): ApiError => new ApiError('conflict', message, { details: { reason, ...more } })
const noBranch = (): ApiError => new ApiError('not_found', 'This project has no such branch.')
const changedMeanwhile = (branch: BranchRow): ApiError => conflict('changed_meanwhile', 'Somebody else changed this branch meanwhile. Look at it again.', { branch: { id: branch.id, name: branch.name } })

const mayEdit = (actor: ProjectStanding): boolean => allowsInProject(actor, 'studio.package.edit')
const mayRelease = (actor: ProjectStanding): boolean => allowsInProject(actor, 'studio.release.approve')
const mayRule = (actor: ProjectStanding): boolean => allowsInProject(actor, 'studio.project.share')
const json = (actor: ProjectStanding, row: BranchRow): StudioBranch => branchJson(row, mayRelease(actor), mayEdit(actor))

export async function viewBranches(env: Pick<BranchEnv, 'now'>, tx: OrgTx, actor: BranchActor, projectId: string): Promise<StudioBranches> {
  const project = await openProject(tx, projectId)
  const mainId = project.branchOf ?? project.id
  const rows = await listBranches(tx, mainId, goneBefore(env.now()))
  const all = rows.map((row) => json(actor, row))
  const { way } = await wayOf(tx, mainId)
  const asked = rows.find(({ id }) => id === project.id)
  const nth = way && asked ? stepOf(way.steps, asked) + 1 : 0
  const next = way && nth > 0 && nth < way.steps.length ? rows.find((row) => row.deletedAt === null && stepOf(way.steps, row) === nth) : undefined
  return {
    branches: all.filter(({ deleted }) => deleted === null), deleted: all.filter(({ deleted }) => deleted !== null),
    may: { change: mayEdit(actor), rule: mayRule(actor) }, limit: L.branches, next: next?.id ?? null,
    outside: await outsideJson(tx, mainId, rows),
  }
}

/** The branches of the repository that are not the project's. One whose branch here was deleted is in the list of those. */
async function outsideJson(tx: OrgTx, mainId: string, rows: readonly BranchRow[]): Promise<StudioBranches['outside']> {
  const link = await findLink(tx, mainId)
  if (!link) return null
  const outside = await outsideOf(tx, mainId)
  const own = new Set(rows.map(({ git }) => git?.branch))
  const branches = Object.entries(outside?.seen ?? {})
    .filter(([name, { has }]) => has !== 'none' && !own.has(name))
    .map(([name, { commit, left, why }]) => ({ name, commit, url: commitPage({ provider: link.provider, htmlUrl: link.htmlUrl }, commit), why: left ? ('left' as const) : (why ?? 'same') }))
  return { repository: link.fullName, lookedAt: link.outsideAt && link.outsideAt.getTime() > 0 ? link.outsideAt.toISOString() : null, more: outside?.more ?? false, branches: branches.sort((a, b) => (a.name < b.name ? -1 : 1)) }
}

/** Which branch of its project this is, for the pages of the project. Null: it has one alone. */
export async function branchOfProject(tx: OrgTx, actor: ProjectStanding, projectId: string): Promise<StudioBranchOfProject | null> {
  const own = await ownBranch(tx, projectId)
  if (!own) return null
  const { name, mainId: main, isMain, count, isProtected, mayRelease: released } = own
  return { name, main, isMain, count, protected: isProtected, mayRelease: released, mayChange: mayEdit(actor) && (!isProtected || mayRelease(actor)) }
}

/** Holds the project of the main branch, and asks after that whether the person still may: somebody may have taken the right away while this waited. */
export async function holdMain(tx: OrgTx, actor: BranchActor, projectId: string, action: 'studio.package.edit' | 'studio.project.share' = 'studio.package.edit'): Promise<ProjectRow> {
  const { branchOf } = await openProject(tx, projectId)
  const main = await holdProject(tx, branchOf ?? projectId)
  if (!allowsInProject({ ...actor, studioProject: await studioProjectGrant(tx, main.id, actor.userId, actor.role) }, action)) throw noProjectRight(action, projectId)
  return main
}

/** A branch of this project, held until the end of the transaction. */
export async function holdBranch(tx: OrgTx, main: ProjectRow, branchId: string): Promise<BranchRow> {
  if (branchId !== main.id) await lockProject(tx, branchId)
  const row = await findBranch(tx, branchId)
  if (!row || row.mainId !== main.id || row.deletedAt) throw noBranch()
  return row
}

/** 409 when a branch of the project has the name, also in other letters, or a name that Git cannot keep beside it. */
function refuseTaken(all: readonly BranchRow[], name: string, but: string | null = null): void {
  const meets = all.filter(({ id, name: other }) => id !== but && studioBranchesMeet(name, other))
  const same = meets.find((other) => studioBranchKey(other.name) === studioBranchKey(name))
  const other = same ?? meets[0]
  if (!other) return
  const details: StudioBranchConflict = { reason: same ? 'name_taken' : 'name_meets', branch: { id: other.id, name: other.name } }
  throw new ApiError('conflict', same ? `This project has a branch with the name "${other.name}" already.` : `There is a branch "${other.name}". Git cannot keep both, because the name of one would be the folder of the other.`, { details })
}

const refuseFull = (all: readonly BranchRow[]): void => {
  if (all.length >= L.branches) throw new ApiError('limit_reached', `A project can have at most ${L.branches} branches. Delete one that nobody needs.`, { details: { limit: 'studio_branches', max: L.branches } })
}

/**
 * 409 when a branch would be a later step of the way by its name, and this person may not release the project: otherwise anybody could begin "Live" with something that
 * nobody has looked at (../ways/).
 */
async function refuseStepName(tx: OrgTx, mainId: string, branch: { name: string; isMain: boolean }, userId: string | null): Promise<void> {
  const { way } = await wayOf(tx, mainId)
  const nth = way ? stepOf(way.steps, branch) : 0
  if (nth === 0 || (await mayReleaseProject(tx, mainId, userId))) return
  const { id, name } = way!.steps[nth]!
  throw conflict('step_name', `The branch "${branch.name}" is "${name}" in the way of the organisation. Only somebody who may release the project makes it.`, { step: { id, name } })
}

/** A new branch of the project with the files of a version of another one, and everything that it takes along. */
async function beginFrom(env: BranchEnv, tx: OrgTx, actor: StudioActor, main: ProjectRow, source: BranchRow, version: number, name: string): Promise<string> {
  const from = await openProject(tx, source.id)
  await beginBranches(tx, main.id)
  const [id, at] = [Bun.randomUUIDv7(), new Date(env.now())]
  // what the source has of the main one is what this one has of it too
  const mainVersion = source.isMain ? version : ((await Branches.of(tx, main.id)).history.has({ branch: source.id, version }).get(main.id) ?? 0)
  await insertBranch(tx, { id, name, mainId: main.id, from: source, fromVersion: version, mainVersion, userId: actor.userId, at })
  await beginBranch(env, tx, actor, id, { id: source.id, version }, await writersSinceRelease(tx, source.id, version))
  await copyMap(tx, from, version, await openProject(tx, id))
  await copySets(tx, source.id, id)
  await copyCases(env, tx, source.id, id)
  const origin = await findOrigin(tx, source.id)
  if (origin) await setOrigin(tx, id, origin, at)
  await copyUses(tx, source.id, id, at)
  await keepVersions(tx, main.id, [mainVersion], 'branch')
  if (!source.isMain) await keepVersions(tx, source.id, [version], 'branch')
  await countAgain(tx, main.id, id)
  await record(env, tx, actor, 'studio.branch.made', main.id, { branchId: id, from: source.id, version })
  return id
}

/**
 * Gives a branch its place in the repository of the project: the branch of its name, with the folder of the main one. `written`: the last of
 * its versions that gets no commit of its own there. 409 when another project has the folder on a branch of that name.
 */
export async function joinRepository(
  env: BranchEnv, tx: OrgTx, link: LinkRow, branch: { id: string; name: string; written: number; mode?: LinkRow['mode'] }, by: { userId: string | null; start: LinkStart; startCommit?: string | null },
): Promise<void> {
  const place = { repositoryId: link.repositoryId, branch: branch.name, folder: link.folder }
  if ((await overlappingLinks(tx, branch.id, place)).length > 0) throw conflict('folder_taken', `Another project has this folder on the branch "${branch.name}" of ${link.fullName}. Take another name.`, { branch: { name: branch.name } })
  await putLink(tx, branch.id, {
    ...place, mode: branch.mode ?? link.mode, place: { version: branch.written, commit: null, together: null }, userId: by.userId, at: new Date(env.now()), start: by.start, startCommit: by.startCommit ?? null,
  })
  await noteOutside(tx, link.mainId, branch.name, null)
  await askGit(env.queue, tx, branch.id)
}

/** The version up to which a branch gets no commits when it is joined with the repository: before each one from which another branch was made. */
export function firstWritten(rows: readonly BranchRow[], of: Pick<BranchRow, 'id' | 'version' | 'isMain'>): number {
  const from = rows.filter(({ madeFrom }) => madeFrom === of.id).flatMap(({ madeFromVersion }) => madeFromVersion ?? [])
  return Math.min(of.version, ...from, ...(of.isMain ? rows.filter(({ isMain }) => !isMain).map(({ mainVersion }) => Math.max(1, mainVersion)) : [])) - 1
}

/** A branch that somebody made in the repository becomes one of the project. The job in ../git/round.ts reads what changed in it. */
export async function takeInBranch(
  env: BranchEnv, tx: OrgTx, actor: StudioActor, projectId: string, seen: Pick<OutsideBranch, 'commit' | 'base' | 'version'> & { name: string }, { as = seen.name, pushedBy = null }: { as?: string; pushedBy?: string | null } = {},
): Promise<string> {
  const { branchOf } = await openProject(tx, projectId)
  const main = await holdProject(tx, branchOf ?? projectId)
  const link = await findLink(tx, main.id)
  if (!link) throw conflict('not_connected', 'This project is not connected to a repository.')
  const all = await listBranches(tx, main.id)
  refuseTaken(all, as)
  await refuseStepName(tx, main.id, { name: as, isMain: false }, actor.userId)
  refuseFull(all)
  const source = all.find(({ isMain }) => isMain)!
  const version = Math.min(source.version, seen.version ?? (link.place.version > 0 ? link.place.version : source.version))
  await knownVersion(tx, main.id, version)
  const id = await beginFrom(env, tx, actor, main, source, version, as)
  await joinRepository(env, tx, link, { id, name: seen.name, written: 0 }, { userId: actor.userId, start: 'take', startCommit: seen.base })
  if (pushedBy !== null) await keepPusher(tx, id, seen.commit, pushedBy)
  return id
}

export async function takeInOutside(env: BranchEnv, tx: OrgTx, actor: BranchActor, projectId: string, { name, as }: { name: string; as?: string | undefined }): Promise<StudioBranch> {
  const main = await holdMain(tx, actor, projectId)
  const own = (await listBranches(tx, main.id)).find(({ git }) => git?.branch === name)
  if (own) throw conflict('is_there', `The branch "${name}" is one of this project already.`, { branch: { id: own.id, name: own.name } })
  const seen = (await outsideOf(tx, main.id))?.seen[name]
  if (!seen || seen.has === 'none') throw new ApiError('not_found', 'The repository has no such branch with the folder of this project.')
  const wanted = as ?? name
  const problem = studioBranchNameProblem(wanted)
  if (problem !== null) throw new ApiError('validation_failed', 'This name cannot be one of a branch here. Say which name it shall have.', { details: { reason: 'name', problem } })
  return json(actor, (await findBranch(tx, await takeInBranch(env, tx, actor, main.id, { ...seen, name }, { as: wanted })))!)
}

export async function makeBranch(env: BranchEnv, tx: OrgTx, actor: BranchActor, projectId: string, input: { name: string; from?: string | undefined; version?: number | undefined }): Promise<StudioBranch> {
  const main = await holdMain(tx, actor, projectId)
  const source = await holdBranch(tx, main, input.from ?? projectId)
  const all = await listBranches(tx, main.id)
  refuseTaken(all, input.name)
  await refuseStepName(tx, main.id, { name: input.name, isMain: false }, actor.userId)
  refuseFull(all)
  const version = input.version ?? source.version
  await knownVersion(tx, source.id, version)
  const id = await beginFrom(env, tx, actor, main, source, version, input.name)
  const link = await findLink(tx, main.id)
  if (link) await joinRepository(env, tx, link, { id, name: input.name, written: 0, ...(source.git && { mode: source.git.mode }) }, { userId: actor.userId, start: 'make' })
  return json(actor, (await findBranch(tx, id))!)
}

export async function changeName(env: BranchEnv, tx: OrgTx, actor: BranchActor, projectId: string, branchId: string, { name, was }: StudioBranchRename): Promise<StudioBranch> {
  const main = await holdMain(tx, actor, projectId)
  const branch = await holdBranch(tx, main, branchId)
  // the same press twice, or in two windows
  if (branch.name === name) return json(actor, branch)
  if (branch.name !== was) throw changedMeanwhile(branch)
  await refuseProtected(tx, branch.id, actor)
  refuseTaken(await listBranches(tx, main.id), name, branch.id)
  await refuseStepName(tx, main.id, { name, isMain: branch.isMain }, actor.userId)
  await beginBranches(tx, main.id)
  await renameBranch(tx, branch.id, name)
  await record(env, tx, actor, 'studio.branch.renamed', main.id, { branchId: branch.id })
  return json(actor, (await findBranch(tx, branch.id))!)
}

/** Which branches are protected, and which may be released. */
export async function changeRules(env: BranchEnv, tx: OrgTx, actor: BranchActor, projectId: string, branchId: string, to: StudioBranchRules): Promise<StudioBranch> {
  const main = await holdMain(tx, actor, projectId, 'studio.project.share')
  const branch = await holdBranch(tx, main, branchId)
  if (branch.isProtected === to.protected && branch.mayRelease === to.mayRelease) return json(actor, branch)
  if (branch.isProtected !== to.was.protected || branch.mayRelease !== to.was.mayRelease) throw changedMeanwhile(branch)
  const { ownRules, step } = branch
  // what the way says holds, whatever stands in the rules of the branch itself
  const [byWay, letByWay] = [branch.isProtected && !ownRules.isProtected, branch.mayRelease && !ownRules.mayRelease]
  if ((byWay && !to.protected) || (letByWay && !to.mayRelease)) throw conflict('step', `The branch "${branch.name}" is "${step!.name}" in the way of the organisation, and that says so.`, { step: { id: step!.id, name: step!.name } })
  await beginBranches(tx, main.id)
  await setRules(tx, branch.id, { isProtected: byWay ? false : to.protected, mayRelease: letByWay ? false : to.mayRelease })
  await record(env, tx, actor, 'studio.branch.rules_changed', main.id, { branchId: branch.id, protected: to.protected, mayRelease: to.mayRelease })
  // a commit may wait for this
  await askGit(env.queue, tx, branch.id)
  return json(actor, (await findBranch(tx, branch.id))!)
}

/** `inGit`: the branch of the repository goes too. Otherwise it stays there, and does not come back here by itself. */
export async function deleteBranch(env: BranchEnv, tx: OrgTx, actor: BranchActor, projectId: string, branchId: string, version: number, inGit = false): Promise<void> {
  const main = await holdMain(tx, actor, projectId)
  if (branchId === main.id) throw conflict('is_main', 'The main branch goes only with the whole project.')
  const branch = await holdBranch(tx, main, branchId)
  if (branch.version !== version) throw conflict('newer_version', 'Somebody changed this branch since you looked at it.', { currentVersion: branch.version })
  await refuseGone(env, tx, actor, branch.id)
  await markDeleted(tx, branch.id, { userId: actor.userId, at: new Date(env.now()) })
  await takeBackAt(env, tx, actor, branch.id)
  await stopOrdersOf(env, tx, actor, branch.id)
  if (branch.git) await leaveRepository(env, tx, main.id, branch.id, inGit)
  await record(env, tx, actor, 'studio.branch.deleted', main.id, { branchId: branch.id, version: branch.version, ahead: branch.ahead })
}

async function leaveRepository(env: BranchEnv, tx: OrgTx, mainId: string, id: string, inGit: boolean): Promise<void> {
  const link = (await findLink(tx, id))!
  if (link.problem?.code === 'branch_gone') return
  if (inGit) {
    await putStart(tx, id, 'delete')
    await askGit(env.queue, tx, id)
  } else if (link.place.commit !== null) await noteOutside(tx, mainId, link.branch, { commit: link.place.commit, base: null, version: null, has: 'change', left: true })
}

export async function bringBackBranch(env: BranchEnv, tx: OrgTx, actor: BranchActor, projectId: string, branchId: string): Promise<StudioBranch> {
  const main = await holdMain(tx, actor, projectId)
  await lockProject(tx, branchId)
  const branch = await findBranch(tx, branchId)
  if (!branch || branch.mainId !== main.id) throw noBranch()
  // a second press finds it open already
  if (!branch.deletedAt) return json(actor, branch)
  // the daily job may have begun with it
  if (branch.deletedAt < goneBefore(env.now())) throw noBranch()
  const all = await listBranches(tx, main.id)
  refuseTaken(all, branch.name)
  await refuseStepName(tx, main.id, branch, actor.userId)
  refuseFull(all)
  await markDeleted(tx, branch.id, null)
  await comeBack(env, tx, actor, main.id, branch)
  await record(env, tx, actor, 'studio.branch.brought_back', main.id, { branchId: branch.id, version: branch.version })
  return json(actor, (await findBranch(tx, branch.id))!)
}

/** The branch has its place in the repository again: where it was, or made there once more when that is gone too. */
async function comeBack(env: BranchEnv, tx: OrgTx, actor: BranchActor, mainId: string, branch: BranchRow): Promise<void> {
  const [link, own] = [await findLink(tx, mainId), await findLink(tx, branch.id)]
  if (own && link?.repositoryId === own.repositoryId && link.folder === own.folder) {
    await putStart(tx, branch.id, 'make')
    await noteOutside(tx, mainId, own.branch, null)
    await askGit(env.queue, tx, branch.id)
    return
  }
  // the project was connected to another place meanwhile, or to none
  if (own) await deleteLink(tx, branch.id)
  if (link) await joinRepository(env, tx, link, { id: branch.id, name: branch.name, written: branch.version - 1 }, { userId: actor.userId, start: 'make' })
}
