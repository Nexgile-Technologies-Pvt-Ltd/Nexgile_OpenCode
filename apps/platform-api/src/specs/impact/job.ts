/**
 * Works out the impact report that a person asked for (IMP-1.1, job `specs.impact.report`): reads what the spec starts
 * from, asks the code graph of each connected repository once for all of it (`codeGraph:reach`), adds what Nexgile has on
 * the code that is touched, and keeps the result.
 *
 * - The runner is asked as the `code-index` service and is never woken from here. What a sleeping machine, a graph that is
 *   being built or a runner that did not answer could not say is named in the report (`missing`); the rest is there.
 * - A person who asked for it had the machine woken (`wake`, routes.ts): then the job looks again every 15 seconds, for
 *   15 minutes at most, while the machine starts, fetches the repository or builds its graph.
 * - A second question asks, for the rules that turned out to rest on touched code, which tests reach their lines (IMP-2).
 *   A repository without one test file needs no graph for that: the list of its files says it (`no-tests.ts`).
 * - No row is held while the runner is asked. Names, paths and rules never go into a log line.
 */
import type { Db } from '@nexgile/db'
import type { ImpactMissingReason } from '@nexgile/platform-client'
import { CODE_REACH_LIMITS, type CodeReachRequest } from '@nexgile/shared/protocol'
import { callCodeIndex, type CodeIndexEnv } from '../../code-index/env.ts'
import { RetryJobAt, type JobRegistry } from '../../jobs/registry.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import type { Logger } from '../../observability/logger.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { codeUrl } from '../agent-chat/citations.ts'
import { connectedCode, machineOf, notAnswered, type ConnectedCode, type Machine, type NotAnswered } from '../code-uses/machine.ts'
import { readDesignFiles } from '../overlaps/files.ts'
import { getSpecRow } from '../store.ts'
import { reachAnswer, type Reach } from './answer.ts'
import { filesTouched, joinCode, type AskedRepository, type TouchedFiles } from './join.ts'
import { nexgileGroups, rulesTouched } from './nexgile.ts'
import { evidenceOf, startsOf, type PlannedStart, type Starts } from './starts.ts'
import { designSha, holdUnreadSpecOf, openReport, setStatus, writeReport, type AskedReport, type Missing } from './store.ts'

export const IMPACT_FLAG = 'specs.impact'
export const IMPACT_JOB = 'specs.impact.report'
/** The helper answers within 45 s, and stops looking after 25. */
const REACH_TIMEOUT_MS = 60_000
/** How often, and for how long, a machine that was woken is asked again. */
const LOOK_AGAIN_MS = 15_000
export const WAIT_MS = 15 * 60_000
export const IMPACT_JOB_ATTEMPTS = 80

export interface ImpactEnv {
  db: Db
  runnerCalls: CodeIndexEnv['runnerCalls']
  /** The audit sink and the counter of subscriber jobs, for the events that tell open pages to read again. */
  events: SpecsEventContext
  logger: Logger
  now: () => number
  enabled: (orgId: string) => boolean
  /** IMP-7: whether what looks wrong on purpose is named (`specs.oddities`). */
  odditiesEnabled?: (orgId: string) => boolean
  /** Whether repositories past the first ones are opened on demand (`onDemandFor`). */
  onDemand: (orgId: string) => boolean
  /** Whether a repository of the project surely has no test at all (`no-tests.ts`); nobody knows it when not given (unit tests). */
  hasNoTest?: (at: { orgId: string; projectId: string; gitRepositoryId: string }) => Promise<boolean>
}

const reasonOf = (answer: NotAnswered): ImpactMissingReason => (answer.state === 'no_graph' || answer.state === 'unavailable' ? answer.reason : answer.state)
/** What passes by itself once the machine runs. */
const PASSES: readonly ImpactMissingReason[] = ['starting', 'not_fetched', 'building']

/** The places in `planned` of what one repository is asked for: its files, and every name. */
const askedOf = (planned: readonly PlannedStart[], repositoryId: string): number[] => planned.flatMap((p, i) => (p.origin === 'name' || p.gitRepositoryId === repositoryId ? [i] : []))

async function ask(env: ImpactEnv, orgId: string, report: AskedReport, repo: ConnectedCode, machine: Machine, starts: CodeReachRequest['starts']): Promise<Reach | ImpactMissingReason> {
  if ('answer' in machine) return reasonOf(machine.answer)
  const request: CodeReachRequest = { repository: repo.fullName, starts }
  let raw: unknown
  try {
    raw = await callCodeIndex<unknown>(env, { orgId, workspaceId: machine.workspaceId }, 'codeGraph:reach', [request], { timeoutMs: REACH_TIMEOUT_MS, ...(report.askedBy ? { actingFor: { userId: report.askedBy } } : {}) })
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    return reasonOf(notAnswered(err))
  }
  const answer = reachAnswer(raw, starts.length)
  if (!answer) {
    env.logger.warn('The runner answered what a change reaches in a form that does not read', { event: 'specs.impact.bad_answer', org_id: orgId, project_id: report.projectId })
    return 'no_answer'
  }
  if (answer.state === 'answered') return { ...answer, graph: { ...answer.graph, newer: answer.graph.newer || (machine.pendingCommit !== null && machine.pendingCommit !== answer.graph.commit) } }
  if (answer.state === 'building') return 'building'
  return answer.state === 'failed' || answer.code === 'timeout' ? answer.code : 'no_answer'
}

const placeKey = (repositoryId: string, start: CodeReachRequest['starts'][number]) => ('file' in start ? JSON.stringify([repositoryId, start.file, start.from, start.to, start.routine]) : '')

/**
 * How many pieces of test code reach the code of each rule of the report (IMP-2 step 1). A rule is left out when nobody
 * can tell: no code is named for it, or the graph did not answer for one of its places, whose repository may have tests, and
 * no test reaches the others.
 */
async function testsOfRules(env: ImpactEnv, { orgId, projectId }: { orgId: string; projectId: string }, starts: Starts, touched: TouchedFiles, answers: readonly AskedRepository[], askAgain: (repositoryId: string, starts: CodeReachRequest['starts']) => Promise<Reach | null>): Promise<Map<string, number>> {
  const evidence = await env.db.withOrg(
    orgId,
    async (tx) => {
      const near = await rulesTouched(tx, starts.changedRules, touched)
      const rows = await evidenceOf(tx, [...new Set([...near.values()].map((n) => n.row.documentId))])
      return rows.flatMap((e) => (near.has(e.ruleId) ? [{ ruleId: e.ruleId, steps: near.get(e.ruleId)!.steps, repositoryId: e.gitRepositoryId, start: { file: e.path, from: e.lineFrom, to: e.lineTo, ...(e.routine ? { routine: e.routine } : {}) } }] : [])).sort((a, b) => a.steps - b.steps)
    },
    { name: 'specs.impact.rule_places' },
  )
  /** By place; null: the graph does not know. */
  const tests = new Map<string, number | null>()
  const note = (repositoryId: string, of: readonly CodeReachRequest['starts'][number][], reach: Reach | null) => of.forEach((start, i) => {
    const got = reach?.starts[i]
    tests.set(placeKey(repositoryId, start), got?.state === 'found' ? got.tests : null)
  })
  for (const r of answers) note(r.gitRepositoryId, r.asked.map((i) => starts.planned[i]!.ask), r.reach)
  for (const { gitRepositoryId, reach } of answers) {
    if (!reach) continue
    const left = [...new Map(evidence.filter((e) => e.repositoryId === gitRepositoryId && !tests.has(placeKey(gitRepositoryId, e.start))).map((e) => [placeKey(gitRepositoryId, e.start), e.start])).values()].slice(0, CODE_REACH_LIMITS.maxStarts)
    if (left.length > 0) note(gitRepositoryId, left, await askAgain(gitRepositoryId, left))
  }
  // what the graph could not say: a sleeping machine, a file it does not have
  const unsure = Map.groupBy(evidence.filter((e) => e.repositoryId !== null && (tests.get(placeKey(e.repositoryId, e.start)) ?? null) === null), (e) => e.repositoryId!)
  for (const [gitRepositoryId, places] of unsure) {
    if (await env.hasNoTest?.({ orgId, projectId, gitRepositoryId })) for (const { start } of places) tests.set(placeKey(gitRepositoryId, start), 0)
  }
  const out = new Map<string, number>()
  for (const [ruleId, places] of Map.groupBy(evidence, (e) => e.ruleId)) {
    const counts = places.map((p) => (p.repositoryId === null ? null : (tests.get(placeKey(p.repositoryId, p.start)) ?? null)))
    const most = Math.max(...counts.map((n) => n ?? 0))
    if (most > 0 || !counts.includes(null)) out.set(ruleId, most)
  }
  return out
}

/** `waiting`: the machine was woken and is not ready. `gone`: nobody waits for this report any more. */
export async function makeReport(env: ImpactEnv, orgId: string, reportId: string): Promise<'done' | 'waiting' | 'gone'> {
  const started = env.now()
  const at = new Date(started)
  const read = await env.db.withOrg(
    orgId,
    async (tx) => {
      await holdUnreadSpecOf(tx, reportId)
      const report = await openReport(tx, reportId)
      const spec = report && (await getSpecRow(tx, report.specId))
      if (!report) return null
      if (!spec) {
        await setStatus(tx, reportId, 'failed', at)
        return null
      }
      await readDesignFiles(tx, spec, at)
      const starts = await startsOf(tx, spec, report.names)
      const repositories = await connectedCode(tx, report.projectId)
      const asked = []
      for (const repo of repositories) {
        const places = askedOf(starts.planned, repo.gitRepositoryId)
        if (places.length > 0) asked.push({ repo, places, machine: repo.removed ? null : await machineOf(tx, report.projectId, repo.gitRepositoryId, env.onDemand(orgId)) })
      }
      return { report, spec, starts, asked, isConnected: repositories.length > 0, design: await designSha(tx, spec.id) }
    },
    { name: 'specs.impact.read' },
  )
  if (!read) return 'gone'
  const { report, spec, starts, asked } = read
  const missing: Missing = []
  if (starts.cut) missing.push({ reason: 'too_many_starts', repository: null })
  if (starts.planned.length > 0 && !read.isConnected) missing.push({ reason: 'no_repository', repository: null })
  else for (const name of new Set(starts.planned.flatMap((p) => (p.origin !== 'name' && !p.gitRepositoryId && p.repository ? [p.repository] : [])))) missing.push({ reason: 'no_repository', repository: name })

  const answers: AskedRepository[] = []
  let passes = false
  // one after the other: the project's repositories are on one machine
  for (const { repo, places, machine } of asked) {
    const got = machine ? await ask(env, orgId, report, repo, machine, places.map((i) => starts.planned[i]!.ask)) : 'repository_removed'
    const reach = typeof got === 'string' ? null : got
    if (typeof got === 'string') {
      missing.push({ reason: got, repository: repo.fullName })
      passes ||= PASSES.includes(got)
    }
    answers.push({ gitRepositoryId: repo.gitRepositoryId, fullName: repo.fullName, asked: places, reach, url: (file, line, commit) => codeUrl(repo, file, line, commit) })
  }
  if (report.wake && passes && started - report.askedAt.getTime() < WAIT_MS) {
    await env.db.withOrg(orgId, (tx) => setStatus(tx, reportId, 'waiting', at), { name: 'specs.impact.waiting' })
    return 'waiting'
  }

  const code = joinCode(starts.planned, answers)
  const testsInCode = await testsOfRules(env, { orgId, projectId: report.projectId }, starts, code.touched, answers, async (repositoryId, of) => {
    const one = asked.find((a) => a.repo.gitRepositoryId === repositoryId)
    const got = one?.machine ? await ask(env, orgId, report, one.repo, one.machine, of) : null
    return typeof got === 'string' ? null : got
  })
  const looked = answers.flatMap((r) => (r.reach ? [{ gitRepositoryId: r.gitRepositoryId, fullName: r.fullName, commit: r.reach.graph.commit, builtAt: new Date(r.reach.graph.builtAt) }] : []))
  const written = await env.db.withOrg(
    orgId,
    async (tx) => {
      if (!(await openReport(tx, reportId))) return null
      const { groups: known, rulesWithoutTest, rulesTestUnknown } = await nexgileGroups(tx, spec, starts, code.touched, testsInCode, { oddities: env.odditiesEnabled?.(orgId) ?? true })
      const groups = { ...code.groups, ...known }
      const counts = { ...filesTouched(code.touched), routes: groups.routes.total, jobs: groups.jobs.total, rules: groups.rules.total, rulesWithoutTest, rulesTestUnknown, specs: groups.specs.total }
      await writeReport(tx, report, { starts: code.starts, groups, counts, missing: [...missing, ...code.missing], startsKey: starts.key, designSha: read.design, at: new Date(env.now()), repositories: looked, touched: code.touched })
      await recordSpecsEvent(tx, env.events, {
        projectId: spec.projectId,
        verb: 'specs.impact.reported',
        objectType: 'spec_impact_report',
        objectId: reportId,
        specId: spec.id,
        source: 'system',
        data: { project_id: spec.projectId, spec_id: spec.id, starts: starts.planned.length, repositories: looked.length, missing: missing.length + code.missing.length },
      })
      return groups
    },
    { name: 'specs.impact.write' },
  )
  if (!written) return 'gone'
  env.logger.info('An impact report was worked out', {
    event: 'specs.impact.reported',
    org_id: orgId,
    spec_id: spec.id,
    starts: starts.planned.length,
    repositories: looked.length,
    missing: missing.length + code.missing.length,
    entries: Object.values(written).reduce((n, g) => n + g.total, 0),
    duration_ms: Math.round(env.now() - started),
  })
  return 'done'
}

export function registerImpactJobs(registry: JobRegistry, env: () => ImpactEnv): void {
  if (registry.has(IMPACT_JOB)) return
  registry.register(IMPACT_JOB, {
    samplePayload: { reportId: '00000000-0000-4000-8000-000000000001', askedAt: 1_800_000_000_000 },
    maxAttempts: IMPACT_JOB_ATTEMPTS,
    async handler(payload, ctx) {
      const { reportId, askedAt } = payload
      const { orgId } = ctx
      if (!orgId || typeof reportId !== 'string' || typeof askedAt !== 'number') return
      const e = env()
      const fail = () => e.db.withOrg(orgId, (tx) => setStatus(tx, reportId, 'failed', new Date(e.now())), { name: 'specs.impact.failed' })
      if (!e.enabled(orgId)) return void (await fail())
      let outcome
      try {
        outcome = await makeReport(e, orgId, reportId)
      } catch (err) {
        // tried again for as long as a person may wait; then they are told
        if (e.now() - askedAt < WAIT_MS && ctx.attempt < ctx.maxAttempts) throw err
        await fail()
        e.logger.error('An impact report could not be worked out', { event: 'specs.impact.failed', org_id: orgId, error: err instanceof Error ? err.name : 'unknown' })
        return
      }
      if (outcome === 'waiting') throw new RetryJobAt(new Date(e.now() + LOOK_AGAIN_MS), 'the machine of the agent is not ready yet')
    },
  })
}
