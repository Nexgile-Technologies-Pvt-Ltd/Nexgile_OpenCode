/**
 * The branches that somebody made in the repository of a project (BLD-8, docs/agents/branches.md). One in which the project's folder changed
 * since it left the main branch comes in as a branch of the project by itself. The others with the folder are in the list, and a person takes
 * them in when they want to work on them here; one without the folder is nobody's here.
 *
 * What was seen of each stays with the commit at which it was looked at (`outside` of the main branch's row), so that a look asks the host for
 * nothing but the list while nobody pushed. A branch that was deleted here does not come back by itself.
 *
 * `studio.git.branches` (payload `{ projectId, pushed? }`), the job that looks: after a push to a branch that is not one of the project's, when
 * a person asks for a look, and with the looks at the main branch.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import { STUDIO_GIT_LIMITS as L, studioBranchNameProblem } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { GitBranch, GitHostClient, RepoRef } from '../../specs/repo-sync/git-host.ts'
import { takeInBranch } from '../branches/service.ts'
import type { StudioActor } from '../projects/service.ts'
import { findProject } from '../projects/store.ts'
import { hostOf, PLACE_WAIT_MS, type StudioGitEnv } from './env.ts'
import { folderOf } from './folder.ts'
import { findLink, keepOutside, linkedNames, outsideOf, versionAt, type LinkRow, type OutsideBranch } from './links.ts'
import { PASSING, problemOfHost } from './problems.ts'

export const BRANCHES_JOB = 'studio.git.branches'
/** Branches that one job looks into, and how many of them at once. The next job goes on with the rest. */
const LOOKS = 50
const AT_ONCE = 4
/** Between two such jobs: a large repository shall not use up the calls that its host allows. */
const NEXT_MS = 60_000
const DAY_MS = 86_400_000
/** What this service names the branches of its own pull requests (`branchName` in texts.ts). */
export const OWN_BRANCHES = 'nexgile/studio/'

/** The push that made or moved a branch: its commit, and the member whose linked account it was. */
export interface PushedBranch {
  branch: string
  commit: string
  userId: string | null
}

export async function queueBranches(queue: JobQueue, tx: OrgTx, projectId: string, key: string, { pushed, runAt }: { pushed?: PushedBranch; runAt?: Date } = {}): Promise<void> {
  await queue.enqueue({ kind: BRANCHES_JOB, payload: { projectId, ...(pushed && { pushed }) }, dedupeKey: `${BRANCHES_JOB}:${projectId}:${key}`, ...(runAt && { runAt }) }, tx)
}

/** Whether it is time to look for other branches, after the main one was looked at: at first, and then as often as at that one. */
export function asksForBranches(link: LinkRow, now: Date): boolean {
  if (link.projectId !== link.mainId) return false
  const isTold = link.provider === 'github' || (link.pushReportedAt !== null && now.getTime() - link.pushReportedAt.getTime() < DAY_MS)
  return link.outsideAt === null || now.getTime() - link.outsideAt.getTime() > (isTold ? DAY_MS : (L.lookMinutes - 1) * 60_000)
}

/** What the folder is in a branch, beside what the main one had when the two parted. */
class Look {
  private readonly last = new Map<string, Promise<string | null>>()

  constructor(
    private readonly host: GitHostClient,
    private readonly ref: RepoRef,
    private readonly folder: string,
    private readonly main: string,
  ) {}

  /** The last commit that changed the folder, as of this one. */
  lastAt(commit: string): Promise<string | null> {
    if (this.folder === '' || !this.host.lastChangeOf) return Promise.resolve(commit)
    let last = this.last.get(commit)
    if (!last) this.last.set(commit, (last = this.host.lastChangeOf(this.ref, commit, this.folder).then((found) => found?.commitSha ?? null)))
    return last
  }

  async at(commit: string): Promise<Pick<OutsideBranch, 'has' | 'base'>> {
    const base = commit === this.main ? commit : ((await this.host.mergeBaseOf?.(this.ref, this.main, commit)) ?? null)
    const [last, before] = await Promise.all([this.lastAt(commit), base === null ? null : this.lastAt(base)])
    if (last === null) return { has: 'none', base }
    const isSame = last === before
    const found = await this.host.getCommit(this.ref, commit)
    if (!found) return { has: 'none', base }
    const { entries } = await this.host.readTreeListing(this.ref, found.treeSha, this.folder === '' ? undefined : [this.folder])
    return { has: folderOf(entries, this.folder).files.size === 0 ? 'none' : isSame ? 'same' : 'change', base }
  }
}

export async function lookForBranches(env: StudioGitEnv, orgId: string, projectId: string, pushed: PushedBranch | null = null): Promise<void> {
  if (!env.enabled(orgId) || !env.hasBranches(orgId)) return
  const inOrg = <T>(fn: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(orgId, fn, { name: BRANCHES_JOB })
  const known = await inOrg(async (tx) => {
    const [project, link] = [await findProject(tx, projectId), await findLink(tx, projectId)]
    // the first look at the main one says whether the folder is the project's at all
    if (!project || project.deletedAt || project.branchOf !== null || !link || link.removed || link.place.commit === null) return null
    return { link, outside: await outsideOf(tx, projectId), own: await linkedNames(tx, projectId) }
  })
  if (!known) return
  const { link, outside, own } = known
  const { host, ref } = hostOf(env, orgId, link)
  let listed: Awaited<ReturnType<GitHostClient['listBranches']>>
  const seen = new Map<string, OutsideBranch>()
  let left = 0
  try {
    listed = await host.listBranches(ref, L.outside)
    const others = listed.branches.filter(({ name }) => !own.has(name) && !name.startsWith(OWN_BRANCHES))
    const main = listed.branches.find(({ name }) => name === link.branch)?.commitSha ?? link.place.commit!
    const look = new Look(host, ref, link.folder, main)
    const isNew = ({ name, commitSha }: GitBranch): boolean => outside?.seen[name]?.commit !== commitSha
    for (const { name } of others) if (outside?.seen[name]) seen.set(name, outside.seen[name])
    // the one that somebody just pushed goes first
    const wanted = others.filter(isNew).sort((a, b) => Number(b.name === pushed?.branch) - Number(a.name === pushed?.branch))
    left = Math.max(0, wanted.length - LOOKS)
    for (let i = 0; i < Math.min(LOOKS, wanted.length); i += AT_ONCE) {
      await Promise.all(wanted.slice(i, Math.min(LOOKS, i + AT_ONCE)).map(async ({ name, commitSha }) => {
        const { has, base } = await look.at(commitSha)
        const version = has === 'none' || base === null ? null : await inOrg(async (tx) => versionAt(tx, projectId, base, (await look.lastAt(base)) ?? base))
        seen.set(name, { commit: commitSha, base, version: version?.version ?? null, has, ...(outside?.seen[name]?.left && { left: true as const }) })
      }))
    }
  } catch (err) {
    const why = problemOfHost(err, false)
    if (!why || PASSING.has(why.code)) throw err
    // the look at the main branch meets the same, and the page says it there
    env.logger.info('The branches of a repository cannot be read', { event: BRANCHES_JOB, org_id: orgId, project_id: projectId, provider: link.provider, problem: why.code })
    return
  }
  for (const [name, one] of seen) {
    if (one.has !== 'change' || one.left) continue
    const commit = pushed?.branch === name && pushed.commit === one.commit ? pushed : null
    const why = await takeIn(env, orgId, projectId, { name, ...one }, commit?.userId ?? null)
    if (why === null) seen.delete(name)
    else seen.set(name, { ...one, why })
  }
  await inOrg(async (tx) => {
    await keepOutside(tx, projectId, link, { at: new Date(env.now()).toISOString(), more: listed.truncated || left > 0, seen: Object.fromEntries(seen) }, outside)
    if (left > 0) await queueBranches(env.queue, tx, projectId, `on:${crypto.randomUUID()}`, { runAt: new Date(env.now() + NEXT_MS) })
  })
}

/** Null when the branch is one of the project's now, or why it is not. */
async function takeIn(env: StudioGitEnv, orgId: string, projectId: string, one: OutsideBranch & { name: string }, userId: string | null): Promise<NonNullable<OutsideBranch['why']> | null> {
  if (studioBranchNameProblem(one.name) !== null) return 'name'
  const actor: StudioActor = { userId, audit: userId ? { type: 'user', id: userId } : { type: 'webhook', id: null }, meta: { requestId: null, ip: null, userAgent: null } }
  try {
    // it takes along what belongs to the package of the main one, and reads that
    await env.places.hold({ orgId, userId: null, waitMs: PLACE_WAIT_MS }, () => env.db.withOrg(orgId, (tx) => takeInBranch(env, tx, actor, projectId, one, { pushedBy: userId }), { name: BRANCHES_JOB }))
    return null
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    if (err.code === 'limit_reached') return 'full'
    const reason = (err.details as { reason?: string } | undefined)?.reason
    if (reason === 'step_name') return 'step'
    if (reason === 'name_taken' || reason === 'name_meets' || reason === 'folder_taken') return 'name_taken'
    // somebody deleted or disconnected the project, or took the branch in at the same moment
    if (err.code === 'not_found' || err.code === 'conflict') return 'same'
    throw err
  }
}
