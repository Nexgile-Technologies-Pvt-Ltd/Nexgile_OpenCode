/**
 * Brings a project and its folder in step (STU-11): takes the project for itself, does rounds (`round.ts`) until everything that was asked
 * for is done, and keeps why it cannot go on. What passes by itself (a host that does not answer or limits calls) is tried again later, by
 * a job of its own.
 */
import type { Db } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'
import { GitHostBranchMovedError, type GitHostClient } from '../../specs/repo-sync/git-host.ts'
import { ownerAndName } from '../../specs/repo-sync/store.ts'
import type { StudioEnv } from '../projects/service.ts'
import { findProject } from '../projects/store.ts'
import type { PackagePlaces } from '../reading/places.ts'
import { dropLease, findLink, finishRound, queueSync, takeLease, type LinkRow, type Problem } from './links.ts'
import { OutOfStep, PASSING, problemOfHost, type ProblemFacts } from './problems.ts'
import { HandOver, LeaseLost, Round } from './round.ts'
import type { InOrg } from './versions.ts'

export interface HostRepository {
  installationId: string
  gitRepositoryId: string
  provider: string
}

export interface StudioGitEnv extends StudioEnv {
  db: Db
  places: PackagePlaces
  host: (orgId: string, repo: HostRepository) => GitHostClient
  /** The flag `studio.enabled` for an organisation. */
  enabled: (orgId: string) => boolean
  publicUrl: string
  logger: Pick<Logger, 'info' | 'warn'>
  /** How long one job works on a project, in ms: with a hundred versions to write, others get their turn in between. */
  workMs?: number
  /** Waits so many ms before the next round of a branch to which others push. */
  rest?: (ms: number) => Promise<void>
}

const WORK_MS = 4 * 60_000
/** Rounds in a row that somebody's push made useless. */
const MOVED_MAX = 5
/** The first wait after such a round. It doubles, and chance makes it shorter: jobs of several projects in one repository would meet again and again. */
const REST_MS = 200
/** Jobs in a row that gave up on such a branch before the page says so, and how long the next one waits at most. */
const CROWDED_MAX = 6
const CROWDED_MS = 8_000
const SOONEST_MS = 60_000
const LATEST_MS = 30 * 60_000

export async function syncProject(env: StudioGitEnv, orgId: string, projectId: string, crowded = 0): Promise<void> {
  if (!env.enabled(orgId)) return
  const inOrg: InOrg = (fn) => env.db.withOrg(orgId, fn, { name: 'studio.git.sync' })
  const now = () => new Date(env.now())
  const leaseId = crypto.randomUUID()
  const until = env.now() + (env.workMs ?? WORK_MS)
  let link = await inOrg((tx) => takeLease(tx, projectId, leaseId, now()))
  for (let moved = 0; link; ) {
    const { asked } = link
    let facts: ProblemFacts | null
    try {
      // whoever brings a deleted project back asks again
      facts = (await isLive(inOrg, projectId)) ? await round(env, inOrg, orgId, link, leaseId, until) : null
    } catch (err) {
      if (err instanceof LeaseLost) return
      if (err instanceof GitHostBranchMovedError && ++moved < MOVED_MAX) {
        await (env.rest ?? Bun.sleep)(Math.random() * REST_MS * 2 ** moved)
        link = await inOrg((tx) => findLink(tx, projectId))
        continue
      }
      if (err instanceof GitHostBranchMovedError && crowded < CROWDED_MAX) {
        await inOrg(async (tx) => {
          await dropLease(tx, projectId, leaseId, null)
          await queueSync(env.queue, tx, projectId, `crowded:${leaseId}`, { runAt: new Date(env.now() + CROWDED_MS * (0.25 + 0.75 * Math.random())), crowded: crowded + 1 })
        })
        return
      }
      if (err instanceof HandOver) {
        await inOrg(async (tx) => {
          await dropLease(tx, projectId, leaseId, null)
          await queueSync(env.queue, tx, projectId, `on:${leaseId}`)
        })
        return
      }
      facts = err instanceof GitHostBranchMovedError ? { code: 'not_answering', said: err.message.slice(0, 300) } : problemOfHost(err, false)
      if (!facts) {
        await inOrg((tx) => dropLease(tx, projectId, leaseId, null))
        throw err
      }
    }
    const problem = facts && problemOf(facts, link, await newestOf(inOrg, projectId), now())
    if (problem) env.logger.info('A project of Studio is not in step with its repository', { event: 'studio.git.stopped', org_id: orgId, project_id: projectId, provider: link.provider, problem: problem.code })
    if (problem?.retryAt) {
      const retryAt = new Date(problem.retryAt)
      await inOrg(async (tx) => {
        await dropLease(tx, projectId, leaseId, problem)
        await queueSync(env.queue, tx, projectId, `again:${leaseId}`, { runAt: retryAt })
      })
      return
    }
    link = await inOrg(async (tx) => ((await finishRound(tx, projectId, leaseId, now(), asked, problem)) ? findLink(tx, projectId) : null))
  }
}

const isLive = async (inOrg: InOrg, projectId: string): Promise<boolean> => (await inOrg((tx) => findProject(tx, projectId)))?.deletedAt === null
const newestOf = async (inOrg: InOrg, projectId: string): Promise<number> => (await inOrg((tx) => findProject(tx, projectId)))?.version ?? 1

/** Null when the two are in step. */
async function round(env: StudioGitEnv, inOrg: InOrg, orgId: string, link: LinkRow, leaseId: string, until: number): Promise<ProblemFacts | null> {
  if (link.removed) return { code: 'repository_gone' }
  const about = await inOrg(async (tx) => {
    const [org] = await tx.named('studio.git.org')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
    return { title: (await findProject(tx, link.projectId))!.title, slug: org!.slug }
  })
  try {
    await new Round({
      env, inOrg, link, leaseId, until,
      host: env.host(orgId, { installationId: link.installationId, gitRepositoryId: link.repositoryId, provider: link.provider }),
      ref: { orgId, repositoryId: link.repositoryId, ...ownerAndName(link.fullName) },
      title: about.title,
      address: new URL(`/o/${encodeURIComponent(about.slug)}/studio/projects/${link.projectId}`, env.publicUrl).href,
    }).run()
    return null
  } catch (err) {
    if (err instanceof OutOfStep) return err.facts
    throw err
  }
}

function problemOf(facts: ProblemFacts, link: LinkRow, newest: number, now: Date): Problem {
  const { retryAt, ...rest } = facts
  const known = { commit: null, version: newest, ...rest }
  const since = link.problem?.code === facts.code ? link.problem.since : now.toISOString()
  if (facts.code === 'locked') return { ...known, since, ...(retryAt && { retryAt: retryAt.toISOString() }) }
  // a host that is away for longer is asked less often
  const soon = retryAt ?? new Date(now.getTime() + Math.min(LATEST_MS, Math.max(SOONEST_MS, now.getTime() - Date.parse(since))))
  return { ...known, since, ...(PASSING.has(facts.code) && { retryAt: soon.toISOString() }) }
}
