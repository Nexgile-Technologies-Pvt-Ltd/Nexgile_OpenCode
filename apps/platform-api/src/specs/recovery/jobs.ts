/**
 * RPO-7.1: the two jobs of a long recovery run that read the Git hosts.
 *
 * `specs.recovery.plan` lists the areas of a run that is `planning`: every connected repository (or those a person chose)
 * at the head of its default branch, its files sorted as the code coverage sorts them, and what documents describe already
 * (design-docs/coverage.ts) and what is probably never used as the last look at the repository found it (DBR-8,
 * unused-code/service.ts), then plan.ts. A repository whose list of files is still being read, and a host that asks for
 * a later try, make the whole plan wait; one that cannot be read is in the plan with its reason and without areas. Only when
 * none can be read the run fails, and with `paused` when recovery runs were switched off meanwhile. The plan is written only while
 * the run still waits for it.
 *
 * WHL-1: a run that makes a tree has no areas yet: its plan is what is to be read (reading-plan.ts).
 *
 * `specs.recovery.compare` runs once a run ended: for each area that is done, how many of its files are different at the
 * head of the default branch from the commit they were read at (a file that is gone and one that came count too), so that
 * documents which may be behind their code can be found. Unknown stays null: a commit or a list that is not there whole is
 * never taken for "nothing changed".
 *
 * Nothing is read but lists of files, the rule files and CODEOWNERS (RPO-12). Logs hold ids, codes and counts, never a path or a repository's name.
 */
import type { Db } from '@nexgile/db'
import { RECOVERY_LIMITS, type RecoveryError, type RecoveryRepository } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { RetryJobAt, type JobContext, type JobRegistry } from '../../jobs/registry.ts'
import { findOpenProject } from '../authz.ts'
import { ownersAt, type OwnersFileEnv } from '../code-owners/files.ts'
import { coverageErrorOf, exclusionsOf, headCode, isFile, leftOutOf, readProject, unreadable, type CoverageEnv, type CoverageExclusions } from '../design-docs/coverage.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import { failureOf } from '../design-docs/link-check.ts'
import type { RepositoryTree } from '../design-docs/tree-cache.ts'
import { listOfCommit } from '../design-docs/tree-store.ts'
import type { GitHostClient, RepoRef } from '../repo-sync/git-host.ts'
import { unusedFiles } from '../unused-code/service.ts'
import { findRunMap, type RunMapEnv } from './draw-map.ts'
import type { HiddenFromAgent } from '../design-docs/agent-ignore.ts'
import type { PersonScopeCheck } from '../agent-jobs/person-scope.ts'
import { areaFinder, LeftOutFiles, planRepository, type PlanFile, type PlannedArea } from './plan.ts'
import { planReading, type ReadingPlan } from './reading-plan.ts'
import { insertReadings } from './reading-store.ts'
import { RECOVERY_COMPARE_ATTEMPTS, RECOVERY_COMPARE_JOB, RECOVERY_PLAN_ATTEMPTS, RECOVERY_PLAN_JOB, said } from './service.ts'
import type { RunMap } from './run-map.ts'
import { areaWords } from './source-words.ts'
import { insertAreas, readAreas, readRun, writeChangedFiles, writePlanned, writeRun, writeRunMap, type AreaRow, type NewArea, type RunRow } from './store.ts'
import { storedLeftOut } from './stored-tree.ts'
import { writeBeside } from './tree-store.ts'
import { enqueueWork } from './work-store.ts'

export interface RecoveryPlanEnv extends CoverageEnv, OwnersFileEnv {
  audit: AuditSink
  /** The kill switch `specs.recovery_runs` for an organisation. */
  recoveryEnabled: (orgId: string) => boolean
  /** The kill switch `specs.unused_code`: while it is off, nothing is left out for being unused. */
  unusedEnabled: (orgId: string) => boolean
  map: RunMapEnv
  /** WHL-1: what `.nexgileignore` keeps from agents. */
  hidden: (host: GitHostClient, ref: RepoRef, repo: ProjectRepository) => Promise<HiddenFromAgent>
  /** BRN-4: what a person may have the agent read. */
  personScope: PersonScopeCheck
  /** Whether Knowledge is on for a person. */
  knowledgeOn: (who: { orgId: string; userId: string }) => boolean
  /** Whether an agent may look up copied tickets for them. */
  ticketsOn: (who: { orgId: string; userId: string }) => boolean
}

/** Between two looks at a list of files that is still being read. */
const READING_WAIT_MS = 30_000
/** Tries of a host that does not answer, before its repository is planned as one that cannot be read. */
const HOST_TRIES = 5

/** Whether a document describes a file: a code link names it, or a folder above it. */
function coveredBy(targets: ReadonlySet<string>): (path: string) => boolean {
  return (path) => {
    if (targets.has(path)) return true
    for (let i = path.lastIndexOf('/'); i > 0; i = path.lastIndexOf('/', i - 1)) if (targets.has(path.slice(0, i))) return true
    return false
  }
}

/** The files of a tree that count as code, with what documents describe; the others are added to `out`. */
export function planFiles(tree: Pick<RepositoryTree, 'files'>, targets: ReadonlySet<string>, excluded: CoverageExclusions, out: LeftOutFiles): PlanFile[] {
  const covered = coveredBy(targets)
  const files: PlanFile[] = []
  for (const [path, file] of tree.files) {
    if (!isFile(file)) continue
    const why = leftOutOf(path, file, excluded)
    if (why) out.add(why.reason, path)
    else files.push({ path, covered: covered(path) })
  }
  return files
}

/** Waits for a host that may answer later; else says why the repository is not read (also of `feature-rechecks/look.ts`). */
export function errorOrWait(env: Pick<CoverageEnv, 'now' | 'logger'>, repo: Pick<ProjectRepository, 'id'>, err: unknown, job: Pick<JobContext, 'attempt' | 'maxAttempts'>, event = 'specs.recovery.repository_failed'): Exclude<RecoveryError, 'no_code' | 'no_source'> {
  if (err instanceof RetryJobAt) throw err
  const now = env.now()
  const f = failureOf(err, now)
  const last = job.attempt >= job.maxAttempts
  if (!last && f.error === 'reading_files') throw new RetryJobAt(new Date(now + READING_WAIT_MS), 'The files of a repository are still being read')
  if (!last && f.retry instanceof Date) throw new RetryJobAt(f.retry, 'The Git host limits calls')
  if (!last && f.retry === 'backoff' && job.attempt < HOST_TRIES) throw err
  env.logger.warn('A repository could not be read for a run over all code', { event, repository_id: repo.id, error: f.error, github_status: f.githubStatus })
  return coverageErrorOf(err, now).error
}

export async function planRun(env: RecoveryPlanEnv, orgId: string, runId: string, job: Pick<JobContext, 'attempt' | 'maxAttempts'>): Promise<void> {
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await readRun(tx, runId)
      return run?.state === 'planning' ? { run, project: await readProject(tx, run.projectId) } : null
    },
    { name: 'specs.recovery.plan_read' },
  )
  if (!read) return
  const { run, project } = read
  if (run.way === 'tree') {
    const plan = await planReading(env, orgId, run, project, job)
    return endReadingPlan(env, orgId, runId, { ...plan, map: plan.error || plan.isNew ? null : await mapOrNone(env, orgId, run, job) })
  }
  const leavesUnused = !run.withUnused && env.unusedEnabled(orgId)
  const chosen = run.repositoryIds ? project.repositories.filter((r) => run.repositoryIds!.includes(r.id)) : project.repositories.filter((r) => !r.forkOf)
  const repositories: RecoveryRepository[] = []
  const areas: NewArea[] = []
  // one after another: the lists of 200 repositories are not in memory together
  for (const repo of chosen) {
    const none = (error: RecoveryError) => repositories.push({ id: repo.id, fullName: repo.fullName, commitSha: null, files: null, planned: null, leftOut: [], truncated: false, error })
    const why = unreadable(env, orgId, repo)
    if (why) {
      none(why)
      continue
    }
    let code: Awaited<ReturnType<typeof headCode>>
    let owners: Awaited<ReturnType<typeof ownersAt>>
    try {
      code = await headCode(env, orgId, repo, { stale: false, cachedHead: false })
      owners = await ownersAt(env, orgId, env.host(orgId, repo), repo, code.tree)
    } catch (err) {
      none(errorOrWait(env, repo, err, job))
      continue
    }
    const { tree } = code
    const out = new LeftOutFiles()
    const targets = new Set(project.links.filter((l) => l.repositoryId === repo.id).map((l) => l.targetPath))
    const files = planFiles(tree, targets, { ...exclusionsOf(project, repo), code: code.code.of }, out)
    const unused = leavesUnused ? await env.db.withOrg(orgId, (tx) => unusedFiles(tx, run.projectId, repo.id), { name: 'specs.recovery.unused' }) : []
    const { areas: own, planned } = planRepository(files, out, { filesPerArea: run.filesPerArea, withCovered: run.withCovered, withTests: run.withTests, repository: repo.fullName, room: RECOVERY_LIMITS.areas - areas.length, unused: new Set(unused), ...(owners ? { ownersOf: (path) => owners.of(path) } : {}) })
    const words = run.withSources ? wordsOfAreas(own, files) : []
    for (const [i, a] of own.entries()) areas.push({ ...a, words: words[i] ?? [], id: Bun.randomUUIDv7(), position: areas.length + 1, repositoryId: repo.id, repositoryName: repo.fullName, state: 'waiting', reason: null, commitSha: tree.commitSha })
    repositories.push({ id: repo.id, fullName: repo.fullName, commitSha: tree.commitSha, files: files.length, planned, leftOut: out.rows(), truncated: tree.truncated, error: null })
  }
  // the first error is said when no repository could be read; without any repository they were disconnected meanwhile
  const error = repositories.some((r) => r.error === null) ? null : (repositories[0]?.error ?? 'repository_removed')
  // DGN-1: the parts of the system are found with the plan, and drawn once a person started the run
  const map = error === null && areas.length > 0 ? await mapOrNone(env, orgId, run, job) : null
  await endPlanning(env, orgId, runId, error, { repositories, areas, map })
}

/** Tries again as a host is tried again; a run without a map is still worth its documents. */
async function mapOrNone(env: RecoveryPlanEnv, orgId: string, run: RunRow, job: Pick<JobContext, 'attempt' | 'maxAttempts'>): Promise<RunMap | null> {
  try {
    return await findRunMap(env.map, orgId, run)
  } catch (err) {
    if (job.attempt < Math.min(HOST_TRIES, job.maxAttempts)) throw err
    env.logger.warn('The parts of a system were not found for a recovery run', { event: 'specs.recovery.map_failed', run_id: run.id, error: err instanceof Error ? err.name : 'error' })
    return null
  }
}

/** SOU-1: what the files of each area are about, for the search in what people wrote. */
function wordsOfAreas(areas: readonly PlannedArea[], files: ReadonlyArray<{ path: string }>): string[][] {
  const at = areaFinder(areas)
  const byArea = Map.groupBy(files, (f) => at(f.path))
  return areas.map((area) => areaWords({ name: area.name, paths: byArea.get(area) ?? area.paths }))
}

/** Writes the plan, or why there is none, unless the run was stopped meanwhile. */
async function endPlanning(env: RecoveryPlanEnv, orgId: string, runId: string, error: RecoveryError | null, plan: { repositories: RecoveryRepository[]; areas: NewArea[]; map: RunMap | null }): Promise<void> {
  const at = new Date(env.now())
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await readRun(tx, runId, { lock: true })
      if (run?.state !== 'planning') return
      await insertAreas(tx, run, plan.areas, at)
      await writePlanned(tx, run.id, plan.repositories, at)
      if (plan.map) await writeRunMap(tx, run.id, plan.map, at)
      await writeRun(tx, { ...run, state: error ? 'failed' : 'planned', error, endedAt: error ? at : null }, at)
      await said(tx, env, null, run, error ? 'plan_failed' : 'planned', { areas: plan.areas.length, files: plan.areas.reduce((n, a) => n + a.files, 0) })
    },
    { name: 'specs.recovery.plan_write' },
  )
}

/** WHL-1: writes what is to be read, or why there is nothing, unless the run was stopped meanwhile. */
async function endReadingPlan(env: RecoveryPlanEnv, orgId: string, runId: string, plan: ReadingPlan & { map: RunMap | null }): Promise<void> {
  const at = new Date(env.now())
  await env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await readRun(tx, runId, { lock: true })
      if (run?.state !== 'planning') return
      await writePlanned(tx, run.id, plan.repositories, at, plan.isNew)
      await writeBeside(tx, run.id, { read: plan.read, leftOut: storedLeftOut(plan.leftOut, new Map(plan.repositories.map((r) => [r.id, r.fullName]))), shared: [] }, at)
      await insertReadings(tx, run, plan.readings, at)
      if (plan.map) await writeRunMap(tx, run.id, plan.map, at)
      await writeRun(tx, { ...run, state: plan.error ? 'failed' : 'reading', error: plan.error, endedAt: plan.error ? at : null }, at)
      if (plan.error) return said(tx, env, null, run, 'plan_failed')
      await enqueueWork(tx, run.id, 'reading', at)
    },
    { name: 'specs.recovery.reading_plan' },
  )
}

// ---- once a run ended ----

/** The files that differ between a commit and the head's tree; null when one of the two lists is not there whole. */
async function changedSince(db: Db, host: GitHostClient, ref: RepoRef, gitRepositoryId: string, commitSha: string, head: RepositoryTree): Promise<string[] | null> {
  if (commitSha === head.commitSha) return []
  if (host.changedFiles) {
    const c = await host.changedFiles(ref, commitSha, head.commitSha)
    return c && !c.truncated ? [...new Set(c.files.map((f) => f.path))] : null
  }
  const commit = await host.getCommit(ref, commitSha)
  if (!commit || head.truncated) return null
  const then = await listOfCommit(db, host, ref, gitRepositoryId, commit)
  if (then.truncated) return null
  const before = new Map(then.entries.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]))
  const changed = [...before].filter(([path, sha]) => head.files.get(path)?.sha !== sha).map(([path]) => path)
  for (const [path, file] of head.files) if (file.type === 'blob' && !before.has(path)) changed.push(path)
  return changed
}

type Place = Pick<AreaRow, 'id' | 'state' | 'repositoryId' | 'commitSha' | 'paths'>

export async function compareRun(env: RecoveryPlanEnv, orgId: string, runId: string, job: Pick<JobContext, 'attempt' | 'maxAttempts'>): Promise<void> {
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      const run = await readRun(tx, runId)
      if (!run?.endedAt || !(await findOpenProject(tx, run.projectId))) return null
      // a branch of a tree has places in other repositories too (WHL-1)
      const places = (await readAreas(tx, runId, { codeOnly: true })).flatMap(({ id, state, repositoryId, commitSha, paths, branch }): Place[] => [{ id, state, repositoryId, commitSha, paths }, ...(branch?.others ?? []).map((o) => ({ id, state, repositoryId: o.repositoryId, commitSha: o.commitSha, paths: o.paths }))])
      return { project: await readProject(tx, run.projectId), areas: places.filter((a) => a.repositoryId && a.commitSha) }
    },
    { name: 'specs.recovery.compare_read' },
  )
  if (!read) return
  const { project, areas } = read
  const counts = new Map<string, number>()
  for (const repo of project.repositories) {
    const of = areas.filter((a) => a.repositoryId === repo.id)
    if (!of.some((a) => a.state === 'done') || unreadable(env, orgId, repo)) continue
    try {
      const { tree, code } = await headCode(env, orgId, repo, { stale: false, cachedHead: false })
      const excluded = { ...exclusionsOf(project, repo), code: code.of }
      const isCode = (path: string) => {
        const file = tree.files.get(path)
        // a file that is gone was code when the plan took it, or it is in no area
        return !file || (isFile(file) && leftOutOf(path, file, excluded) === null)
      }
      // every area of the repository, so that a file is counted in its own area only
      const areaOf = areaFinder<Place>(of)
      const commits = new Set(of.filter((a) => a.state === 'done').map((a) => a.commitSha!))
      for (const commit of commits) {
        const changed = await changedSince(env.db, env.host(orgId, repo), { orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }, repo.gitRepositoryId, commit, tree)
        if (!changed) continue
        const files = new Map<string, number>()
        for (const path of changed) {
          const area = isCode(path) ? areaOf(path) : null
          if (area) files.set(area.id, (files.get(area.id) ?? 0) + 1)
        }
        for (const a of of) if (a.state === 'done' && a.commitSha === commit) counts.set(a.id, (counts.get(a.id) ?? 0) + (files.get(a.id) ?? 0))
      }
    } catch (err) {
      errorOrWait(env, repo, err, job)
    }
  }
  await env.db.withOrg(orgId, (tx) => writeChangedFiles(tx, [...counts].map(([id, files]) => ({ id, files }))), { name: 'specs.recovery.compare_write' })
}

export function registerRecoveryJobs(registry: JobRegistry, env: () => RecoveryPlanEnv): void {
  if (registry.has(RECOVERY_PLAN_JOB)) return
  const samplePayload = { runId: '00000000-0000-4000-8000-000000000001' }
  registry.register(RECOVERY_PLAN_JOB, {
    samplePayload,
    maxAttempts: RECOVERY_PLAN_ATTEMPTS,
    async handler(payload, ctx) {
      const { orgId } = ctx
      if (!orgId) return
      const e = env()
      try {
        if (!e.recoveryEnabled(orgId)) return await endPlanning(e, orgId, String(payload.runId), 'paused', { repositories: [], areas: [], map: null })
        await planRun(e, orgId, String(payload.runId), ctx)
      } catch (err) {
        // a run is never left waiting for a plan that nobody makes any more
        if (ctx.attempt >= ctx.maxAttempts) await endPlanning(e, orgId, String(payload.runId), 'internal', { repositories: [], areas: [], map: null })
        throw err
      }
    },
  })
  registry.register(RECOVERY_COMPARE_JOB, {
    samplePayload,
    maxAttempts: RECOVERY_COMPARE_ATTEMPTS,
    async handler(payload, ctx) {
      if (ctx.orgId) await compareRun(env(), ctx.orgId, String(payload.runId), ctx)
    },
  })
}
