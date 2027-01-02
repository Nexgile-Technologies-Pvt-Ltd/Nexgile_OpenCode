/**
 * Keep `main` green (FND-02 step 10, docs/ci.md): run by .github/workflows/main-health.yml
 * after each Validate or Tests run of a push to `main`, after each scheduled
 * Linux packages run (DSK-03), which tests `main` once a week, and after the
 * nightly Tests run (DSK-12 step 8), the only one with the macOS end-to-end shards.
 *
 * - A failed run on `main` opens one issue titled "main is failing" (label
 *   `ci: main-health`) with the run, the failing jobs and the commit, or comments
 *   on the issue that is already open.
 * - A passing run closes that issue once the latest `main` run of every watched
 *   workflow and event passes (a passing Tests run does not close it while Validate,
 *   or the last nightly Tests run, fails).
 * - Cancelled, skipped and other runs change nothing.
 *
 * It reads only the triggering run's metadata through the REST API and never
 * runs that run's code. `decide()` is pure; the rest talks to GitHub.
 *
 *   GITHUB_TOKEN=… GITHUB_REPOSITORY=owner/repo GITHUB_EVENT_PATH=event.json bun scripts/ci/main-health.ts
 *   MAIN_HEALTH_SIMULATE=failure|success   # workflow_dispatch: test the logic without a real run
 *   MAIN_HEALTH_DRY_RUN=1                  # print what it would do, change nothing
 */

import { readFileSync } from 'fs'

export const ISSUE_TITLE = 'main is failing'
export const ISSUE_LABEL = 'ci: main-health'
/**
 * The workflows whose runs on `main` are watched (their `name:`), their files and the event whose runs count;
 * `nightly` counts the workflow's scheduled runs as well.
 */
export const WATCHED_WORKFLOWS: Record<string, { file: string; event: 'push' | 'schedule'; nightly?: true }> = {
  Validate: { file: 'validate.yml', event: 'push' },
  // The nightly run is the only one with the macOS end-to-end shards (DSK-12 step 8)
  Tests: { file: 'test.yml', event: 'push', nightly: true },
  'Cloud CI': { file: 'cloud-ci.yml', event: 'push' },
  'Linux packages': { file: 'linux-packages.yml', event: 'schedule' },
}

/** The events whose runs of a watched workflow count. */
export function watchedEvents(workflow: string): ('push' | 'schedule')[] {
  const watched = Object.hasOwn(WATCHED_WORKFLOWS, workflow) ? WATCHED_WORKFLOWS[workflow] : undefined
  if (!watched) return []
  return watched.nightly && watched.event !== 'schedule' ? [watched.event, 'schedule'] : [watched.event]
}

export type Action = 'open' | 'comment' | 'close' | 'none'

const FAILING = new Set(['failure', 'timed_out', 'startup_failure'])

export interface DecisionInput {
  /** The triggering run's conclusion (`success`, `failure`, `cancelled`, …). */
  conclusion: string | null | undefined
  /** The open "main is failing" issue, if there is one. */
  openIssue: number | undefined
  /** The latest run on `main` of another watched workflow, or of the same one for its other event, failed (keeps the issue open on a success). */
  otherWorkflowFailing?: boolean
}

/** What to do about the "main is failing" issue after a run on `main`. */
export function decide(input: DecisionInput): Action {
  const conclusion = input.conclusion ?? ''
  if (FAILING.has(conclusion)) return input.openIssue === undefined ? 'open' : 'comment'
  if (conclusion === 'success') return input.openIssue !== undefined && !input.otherWorkflowFailing ? 'close' : 'none'
  return 'none'
}

export interface RunSummary {
  workflow: string
  conclusion: string
  url: string
  sha: string
  /** Jobs that did not pass, as `name (conclusion)`. */
  failingJobs: string[]
  simulated?: boolean
}

export function issueBody(run: RunSummary): string {
  const jobs = run.failingJobs.length > 0 ? run.failingJobs.map(j => `- ${j}`).join('\n') : '- (no job list)'
  return [
    `${run.simulated ? '**Simulated** (workflow_dispatch of main-health). ' : ''}The **${run.workflow}** run on \`main\` ended with **${run.conclusion}**.`,
    '',
    `- Run: ${run.url}`,
    `- Commit: ${run.sha}`,
    '',
    'Failing jobs:',
    jobs,
    '',
    'Whoever pushed the failing commit fixes or reverts it the same day (docs/ci.md). This issue closes itself when the next runs on `main` pass.',
  ].join('\n')
}

export function closeComment(run: RunSummary): string {
  return `${run.simulated ? '**Simulated:** ' : ''}\`main\` passes again: the **${run.workflow}** run ${run.url} (commit ${run.sha}) succeeded${run.simulated ? '' : ' and the latest run of every watched workflow passed'}. Closing.`
}

// ---------------------------------------------------------------------------
// GitHub REST API

export interface Api {
  get<T>(path: string): Promise<T>
  send<T>(method: 'POST' | 'PATCH', path: string, body: unknown): Promise<T>
}

function restApi(token: string, base = process.env.GITHUB_API_URL || 'https://api.github.com'): Api {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`)
    return (await response.json()) as T
  }
  return { get: path => call('GET', path), send: (method, path, body) => call(method, path, body) }
}

interface Issue { number: number; title: string; pull_request?: unknown }
interface Job { name: string; conclusion: string | null }
interface WorkflowRun { id: number; name: string; conclusion: string | null; html_url: string; head_sha: string; head_branch: string; event: string }

export async function findOpenIssue(api: Api, repo: string): Promise<number | undefined> {
  const issues = await api.get<Issue[]>(`/repos/${repo}/issues?state=open&labels=${encodeURIComponent(ISSUE_LABEL)}&per_page=100`)
  return issues.find(i => i.title === ISSUE_TITLE && !i.pull_request)?.number
}

async function failingJobs(api: Api, repo: string, runId: number): Promise<string[]> {
  // A run of Cloud CI has more than the 100 jobs of one page
  const jobs: Job[] = []
  for (let page = 1; page <= 10; page++) {
    const answer = await api.get<{ jobs: Job[] }>(`/repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=100&page=${page}`)
    jobs.push(...answer.jobs)
    if (answer.jobs.length < 100) break
  }
  return jobs.filter(j => j.conclusion !== 'success' && j.conclusion !== 'skipped').map(j => `${j.name} (${j.conclusion ?? 'not finished'})`)
}

/**
 * Whether the latest completed run on `main` of another watched workflow and event failed: Tests' nightly run
 * counts apart from its push runs, so a green push run does not hide a red nightly one.
 */
async function otherWorkflowFailing(api: Api, repo: string, current: { workflow: string; event: string }): Promise<boolean> {
  for (const [name, { file }] of Object.entries(WATCHED_WORKFLOWS)) {
    for (const event of watchedEvents(name)) {
      if (name === current.workflow && event === current.event) continue
      const { workflow_runs: runs } = await api.get<{ workflow_runs: WorkflowRun[] }>(
        `/repos/${repo}/actions/workflows/${file}/runs?branch=main&event=${event}&status=completed&per_page=1`,
      )
      if (runs[0] && FAILING.has(runs[0].conclusion ?? '')) return true
    }
  }
  return false
}

async function ensureLabel(api: Api, repo: string): Promise<void> {
  try {
    await api.get(`/repos/${repo}/labels/${encodeURIComponent(ISSUE_LABEL)}`)
  } catch {
    await api.send('POST', `/repos/${repo}/labels`, { name: ISSUE_LABEL, color: 'B60205', description: 'Opened and closed by the main-health workflow' })
  }
}

export interface Environment {
  token: string
  repo: string
  eventName: string
  event: { workflow_run?: WorkflowRun }
  simulate?: string
  dryRun?: boolean
  /** This run's URL and commit, for simulated runs. */
  selfUrl: string
  sha: string
}

export async function main(env: Environment, api: Api = restApi(env.token)): Promise<Action> {
  let run: RunSummary
  let event = ''
  let othersFailing = false
  if (env.simulate) {
    if (env.simulate !== 'failure' && env.simulate !== 'success') throw new Error(`simulate must be failure or success, not ${env.simulate}`)
    run = { workflow: 'Simulated', conclusion: env.simulate, url: env.selfUrl, sha: env.sha, failingJobs: env.simulate === 'failure' ? ['simulated job (failure)'] : [], simulated: true }
  } else {
    const wr = env.event.workflow_run
    if (!wr) throw new Error(`No workflow_run in the ${env.eventName} event (dispatch with simulate to test)`)
    if (wr.head_branch !== 'main' || !watchedEvents(wr.name).includes(wr.event as 'push' | 'schedule')) {
      console.log(`Not a watched run on main (${wr.name}: ${wr.event} on ${wr.head_branch}); nothing to do.`)
      return 'none'
    }
    event = wr.event
    run = { workflow: wr.name, conclusion: wr.conclusion ?? '', url: wr.html_url, sha: wr.head_sha, failingJobs: FAILING.has(wr.conclusion ?? '') ? await failingJobs(api, env.repo, wr.id) : [] }
  }

  const openIssue = await findOpenIssue(api, env.repo)
  if (!run.simulated && run.conclusion === 'success' && openIssue !== undefined) othersFailing = await otherWorkflowFailing(api, env.repo, { workflow: run.workflow, event })
  const action = decide({ conclusion: run.conclusion, openIssue, otherWorkflowFailing: othersFailing })
  console.log(`${run.workflow} on main: ${run.conclusion}; open issue: ${openIssue ? `#${openIssue}` : 'none'}; action: ${action}${env.dryRun ? ' (dry run)' : ''}`)
  if (env.dryRun || action === 'none') return action

  if (action === 'open') {
    await ensureLabel(api, env.repo)
    const created = await api.send<Issue>('POST', `/repos/${env.repo}/issues`, { title: ISSUE_TITLE, body: issueBody(run), labels: [ISSUE_LABEL] })
    console.log(`Opened #${created.number}`)
  } else if (action === 'comment') {
    await api.send('POST', `/repos/${env.repo}/issues/${openIssue}/comments`, { body: issueBody(run) })
    console.log(`Commented on #${openIssue}`)
  } else if (action === 'close') {
    await api.send('POST', `/repos/${env.repo}/issues/${openIssue}/comments`, { body: closeComment(run) })
    await api.send('PATCH', `/repos/${env.repo}/issues/${openIssue}`, { state: 'closed', state_reason: 'completed' })
    console.log(`Closed #${openIssue}`)
  }
  return action
}

if (import.meta.main) {
  const required = (name: string): string => {
    const value = process.env[name]
    if (!value) throw new Error(`${name} is not set`)
    return value
  }
  const repo = required('GITHUB_REPOSITORY')
  const eventPath = process.env.GITHUB_EVENT_PATH
  await main({
    token: required('GITHUB_TOKEN'),
    repo,
    eventName: process.env.GITHUB_EVENT_NAME ?? '',
    event: eventPath ? JSON.parse(readFileSync(eventPath, 'utf-8')) : {},
    simulate: process.env.MAIN_HEALTH_SIMULATE || undefined,
    dryRun: process.env.MAIN_HEALTH_DRY_RUN === '1',
    selfUrl: `${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID ?? ''}`,
    sha: process.env.GITHUB_SHA ?? '',
  })
}
