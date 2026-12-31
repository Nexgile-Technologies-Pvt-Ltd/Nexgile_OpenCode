/**
 * PRQ-8: what GitLab, Azure Pipelines, Bitbucket Pipelines and GitHub Actions answer about the jobs of a run, as `HostJob` and
 * `FailedTest` (`failed-jobs.ts`). The clients in `apps/cloud-runner/src/{gitlab,azure-devops,bitbucket}` and `ThreadGitHub` make the
 * calls. The documents, all read 2026-12-31:
 *
 * - GitLab: https://docs.gitlab.com/api/jobs/, https://docs.gitlab.com/api/pipelines/. A job's newest try is what the list gives; a
 *   job with `allow_failure` does not count; a pipeline that a job started (`strategy: depend` or `mirror`) counts with its own jobs.
 * - Azure DevOps: https://learn.microsoft.com/rest/api/azure/devops/build/timeline/get and `test/results/list`. A job with
 *   `continueOnError` ends as `succeededWithIssues`, which is no failure. The log is the one of the step that failed.
 * - Bitbucket Cloud: https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pipelines/. A step that failed in a pipeline that
 *   succeeded all the same does not count.
 *
 * Pure and browser-safe. A field that is missing or of another type is left out, never guessed.
 */
import { isToRepair, jobName, type FailedTest, type HostJob, type HostJobState } from './failed-jobs.ts'
import type { PrCheck } from './pr-watch.ts'
import { checkFailed, latestChecks } from './pr-watch.ts'

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)
const objects = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : [])
const webAddress = (v: unknown): { url?: string } => (typeof v === 'string' && /^https?:\/\/\S+$/.test(v) ? { url: v } : {})
/** `script_failure` as words. */
const words = (v: unknown): { reason?: string } => (text(v) ? { reason: String(v).replace(/_/g, ' ') } : {})

// ─── GitLab ─────────────────────────────────────────────────────────────────

const GITLAB_STATE: Readonly<Record<string, HostJobState>> = {
  failed: 'failed', success: 'passed', running: 'running', manual: 'manual', canceled: 'cancelled', canceling: 'cancelled', skipped: 'skipped',
}
const gitlabState = (v: unknown): HostJobState => GITLAB_STATE[String(v)] ?? 'waiting'

export function gitlabJobsOf(json: unknown, project: string | number): HostJob[] {
  return objects(json).flatMap((j): HostJob[] => {
    const [name, run] = [text(j.name), obj(j.pipeline).id]
    if (typeof j.id !== 'number' || !name || typeof run !== 'number') return []
    return [{
      id: String(j.id),
      name,
      ...(text(j.stage) ? { stage: String(j.stage) } : {}),
      state: gitlabState(j.status),
      ...(j.allow_failure === true ? { isAllowedToFail: true as const } : {}),
      ...webAddress(j.web_url),
      ...words(j.failure_reason),
      hasLog: text(j.started_at) !== null && !text(j.erased_at),
      at: { run, project },
    }]
  })
}

/** A pipeline that a job of another one started. */
export interface GitLabChild {
  /** The job that started it. */
  job: HostJob
  pipeline: { id: number; project: string | number } | null
}

export function gitlabChildrenOf(json: unknown): GitLabChild[] {
  return objects(json).flatMap((j): GitLabChild[] => {
    const name = text(j.name)
    if (typeof j.id !== 'number' || !name) return []
    const child = obj(j.downstream_pipeline)
    const named = typeof child.project_id === 'number' ? child.project_id : /^https?:\/\/[^/]+\/(.+)\/-\/pipelines\/\d+$/.exec(text(child.web_url) ?? '')?.[1]
    return [{
      job: {
        id: String(j.id),
        name,
        ...(text(j.stage) ? { stage: String(j.stage) } : {}),
        state: gitlabState(j.status),
        ...(j.allow_failure === true ? { isAllowedToFail: true as const } : {}),
        ...webAddress(child.web_url ?? j.web_url),
        ...words(j.failure_reason),
        hasLog: false,
      },
      pipeline: typeof child.id === 'number' && named !== undefined ? { id: child.id, project: named } : null,
    }]
  })
}

/** The failed tests of the suite that has the job's name. */
export function failedTestsOfGitLab(json: unknown, job: string): FailedTest[] {
  // the jobs of a matrix share a suite: "tests: [a, b]" and "tests 1/3" stand in "tests"
  const base = job.replace(/(?:: \[.*\]| \d+\/\d+)$/, '')
  return objects(obj(json).test_suites).filter((s) => s.name === job || s.name === base).flatMap((s) => objects(s.test_cases)).flatMap((c): FailedTest[] => {
    const name = text(c.name)
    if (!name || (c.status !== 'failed' && c.status !== 'error')) return []
    const said = text(c.system_output) ?? text(obj(c.system_output).message) ?? text(c.stack_trace)
    return [{ name: text(c.classname) && c.classname !== name ? `${String(c.classname)} ${name}` : name, ...(said ? { message: said } : {}) }]
  })
}

// ─── Azure Pipelines ────────────────────────────────────────────────────────

/** `page`: the run's page. */
export function azureJobsOf(json: unknown, build: number, page: string): HostJob[] {
  const records = objects(obj(json).records)
  const byId = new Map(records.map((r) => [r.id, r]))
  const above = (r: Json, type: string): Json | undefined => {
    let at: Json | undefined = r
    for (let steps = 0; at && steps < 10; steps++) {
      if (at.type === type) return at
      at = byId.get(at.parentId)
    }
    return undefined
  }
  const order = (r: Json) => (typeof r.order === 'number' ? r.order : 0)
  const errorOf = (r: Json) => text(objects(r.issues).find((i) => i.type === 'error')?.message)
  const jobs = records.filter((r) => r.type === 'Job').sort((a, b) => order(above(a, 'Stage') ?? {}) - order(above(b, 'Stage') ?? {}) || order(a) - order(b)).flatMap((job): HostJob[] => {
    const name = text(job.name)
    if (!name) return []
    const stage = text(above(job, 'Stage')?.name)
    const state: HostJobState = job.state === 'completed'
      ? job.result === 'failed' || job.result === 'abandoned' ? 'failed' : job.result === 'canceled' ? 'cancelled' : job.result === 'skipped' ? 'skipped' : 'passed'
      : job.state === 'inProgress' ? 'running' : 'waiting'
    const step = records.filter((r) => r.type === 'Task' && r.parentId === job.id && r.result === 'failed').sort((a, b) => order(a) - order(b))[0]
    const log = obj(step?.log).id ?? obj(job.log).id
    const why = (step && errorOf(step)) ?? errorOf(job)
    const reason = step && text(step.name) ? `step "${String(step.name)}"${why ? `: ${why}` : ''}` : why
    return [{
      id: typeof log === 'number' ? `${build}-${log}` : `${build}-${String(job.id).slice(0, 8)}`,
      name,
      ...(stage && stage !== '__default' ? { stage } : {}),
      state,
      url: `${page}&view=logs&j=${encodeURIComponent(String(job.id))}${step ? `&t=${encodeURIComponent(String(step.id))}` : ''}`,
      ...(state === 'failed' && reason ? { reason } : {}),
      hasLog: typeof log === 'number',
      check: String(build),
      at: { run: build, ...(typeof log === 'number' ? { step: String(log) } : {}) },
    }]
  })
  const asked = records.filter((r) => String(r.type).startsWith('Checkpoint.') && r.state === 'inProgress').flatMap((r): HostJob[] => {
    const stage = above(r, 'Stage')
    const name = text(stage?.name)
    return name ? [{ id: `${build}-${String(r.id).slice(0, 8)}`, name: name === '__default' ? 'Approval' : name, state: 'manual', url: page, hasLog: false, check: String(build), at: { run: build } }] : []
  })
  return [...jobs, ...asked]
}

/** The runs of tests that a build published, with the name of the job in which it did. */
export const azureTestRunsOf = (json: unknown): Array<{ id: number; job: string | null }> =>
  objects(obj(json).value).flatMap((r) => (typeof r.id === 'number' ? [{ id: r.id, job: text(obj(obj(r.pipelineReference).jobReference).jobName) }] : []))

export const failedTestsOfAzure = (json: unknown): FailedTest[] =>
  objects(obj(json).value).flatMap((r): FailedTest[] => {
    const name = text(r.testCaseTitle) ?? text(r.automatedTestName)
    if (!name || r.outcome !== 'Failed') return []
    const said = [text(r.errorMessage), text(r.stackTrace)].filter(Boolean).join('\n')
    return [{ name, ...(said ? { message: said } : {}) }]
  })

// ─── Bitbucket Pipelines ────────────────────────────────────────────────────

export interface BitbucketPipeline {
  uuid: string
  number: number
  /** Another one for a branch, a pull request or a custom pipeline: only the newest of each counts. */
  target: string
  isPaused: boolean
  isPassed: boolean
}

/** The pipelines of a commit, the newest first; of each kind the newest only. */
export function bitbucketPipelinesOf(json: unknown): BitbucketPipeline[] {
  const seen = new Set<string>()
  return objects(obj(json).values).flatMap((p) => {
    if (!text(p.uuid) || typeof p.build_number !== 'number') return []
    const [target, state] = [obj(p.target), obj(p.state)]
    const selector = obj(target.selector)
    return [{
      uuid: String(p.uuid), number: p.build_number,
      target: JSON.stringify([target.type, target.ref_name ?? target.source, selector.type, selector.pattern]),
      isPaused: obj(state.stage).name === 'PAUSED', isPassed: obj(state.result).name === 'SUCCESSFUL',
    }]
  }).sort((a, b) => b.number - a.number).filter((p) => !seen.has(p.target) && seen.add(p.target))
}

const BITBUCKET_ENDED: Readonly<Record<string, HostJobState>> = { SUCCESSFUL: 'passed', FAILED: 'failed', ERROR: 'failed', EXPIRED: 'failed', STOPPED: 'cancelled', NOT_RUN: 'skipped' }

/** `page`: the pipeline's page. */
export function bitbucketStepsOf(json: unknown, pipeline: BitbucketPipeline, page: string): HostJob[] {
  let isFirstWaiting = true
  return objects(obj(json).values).flatMap((s, i): HostJob[] => {
    const uuid = text(s.uuid)
    if (!uuid) return []
    const state = obj(s.state)
    const ended = text(obj(state.result).name)
    let is: HostJobState = state.name === 'COMPLETED' ? BITBUCKET_ENDED[ended ?? ''] ?? 'cancelled' : state.name === 'IN_PROGRESS' ? 'running' : 'waiting'
    if (is === 'waiting') {
      if (/manual/i.test(String(obj(s.trigger).type)) || (pipeline.isPaused && isFirstWaiting)) is = 'manual'
      isFirstWaiting = false
    }
    const said = text(obj(obj(state.result).error).message) ?? (ended === 'EXPIRED' ? 'it took too long' : null)
    return [{
      id: `${pipeline.number}-${i + 1}`,
      name: text(s.name) ?? `Step ${i + 1}`,
      state: is,
      ...(is === 'failed' && pipeline.isPassed ? { isAllowedToFail: true as const } : {}),
      url: `${page}/steps/${encodeURIComponent(uuid)}`,
      ...(is === 'failed' && said ? { reason: said } : {}),
      hasLog: text(s.started_on) !== null,
      check: String(pipeline.number),
      at: { run: pipeline.uuid, step: uuid },
    }]
  })
}

/** The failed cases of a step's report: their addresses, which have the reasons. */
export const bitbucketFailedCasesOf = (json: unknown): Array<{ uuid: string | null; name: string }> =>
  objects(obj(json).values).flatMap((c) => {
    const name = text(c.fully_qualified_name) ?? text(c.name)
    return name && (c.status === 'FAILED' || c.status === 'ERROR') ? [{ uuid: text(c.uuid), name }] : []
  })

export const bitbucketReasonOf = (json: unknown): string | null => {
  const said = objects(obj(json).values).flatMap((r) => [text(r.message), text(r.stack_trace)].filter((t) => t !== null))
  return said.length > 0 ? said.join('\n') : null
}

// ─── The jobs in a list of checks ──────────────────────────────────────────

/** The run that a check's address names: `…/-/pipelines/12`, `…?buildId=12`, `…/pipelines/results/12`. */
export const runOfAddress = (url: string | null | undefined): string | null => /\/-\/pipelines\/(\d+)|[?&]buildId=(\d+)|\/pipelines\/results\/(\d+)/.exec(url ?? '')?.slice(1).find(Boolean) ?? null

/** The checks with each failed run replaced by its failed jobs, so that a card and a message name those. */
export function checksWithJobs(checks: readonly PrCheck[], jobs: readonly HostJob[]): PrCheck[] {
  return checks.flatMap((c): PrCheck[] => {
    const run = checkFailed(c) ? runOfAddress(c.detailsUrl ?? c.targetUrl) : null
    const own = run === null ? [] : jobs.filter((j) => j.check === run && isToRepair(j))
    if (run === null || own.length === 0) return [c]
    const ofRun = { id: run, jobs: jobs.filter((j) => j.check === run).length }
    return own.map((j) => ({ __typename: 'CheckRun', name: jobName(j), ...(c.workflowName ? { workflowName: c.workflowName } : {}), status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: j.url ?? c.detailsUrl ?? c.targetUrl ?? null, ofRun }))
  })
}

// ─── A list of checks ───────────────────────────────────────────────────────

/**
 * The checks of a request where the host has no jobs behind them: those of GitHub, whose Actions name the job in their address, and
 * the build statuses that another program wrote. Only GitHub's own have a log.
 */
export function jobsOfChecks(checks: readonly PrCheck[] | null | undefined): HostJob[] {
  return latestChecks(checks).flatMap((c, i): HostJob[] => {
    const name = text(c.name) ?? text(c.context)
    if (!name) return []
    const url = c.detailsUrl ?? c.targetUrl
    const [, run, job] = /^https:\/\/[^/]+\/[^/]+\/[^/]+\/actions\/runs\/(\d+)\/job\/(\d+)/.exec(url ?? '') ?? []
    const status = (c.status ?? '').toUpperCase()
    const conclusion = (c.conclusion ?? c.state ?? '').toUpperCase()
    const state: HostJobState = checkFailed(c) ? (conclusion === 'ACTION_REQUIRED' ? 'manual' : 'failed')
      : conclusion === 'CANCELLED' ? 'cancelled' : conclusion === 'SKIPPED' || conclusion === 'NEUTRAL' ? 'skipped'
      : conclusion === 'SUCCESS' ? 'passed' : status === 'IN_PROGRESS' ? 'running' : 'waiting'
    return [{
      id: job ?? `check-${i + 1}`,
      name,
      ...(text(c.workflowName) ? { stage: c.workflowName } : {}),
      state,
      ...webAddress(url),
      ...(conclusion === 'TIMED_OUT' ? { reason: 'it took too long' } : {}),
      hasLog: job !== undefined,
      ...(run ? { at: { run } } : {}),
    }]
  })
}
