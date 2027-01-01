/**
 * Rules every GitHub Actions workflow in .github/workflows/ follows (FND-02, docs/ci.md).
 *
 *   bun scripts/ci/workflow-rules.ts        # prints the problems, exits 1 if there are any
 *
 * scripts/__tests__/workflow-rules.test.ts runs the same check on the real
 * workflows and on one fixture per rule.
 *
 * - top-level-permissions: the workflow sets `permissions:` at the top, so its
 *   GITHUB_TOKEN does not get the repository's default (write) permissions.
 * - job-timeout: every job sets `timeout-minutes`, so a hung step ends the job
 *   instead of running until GitHub's 6-hour default.
 * - no-pull-request-target: no workflow uses `pull_request_target`, which runs
 *   with a write token and secrets on code from forks.
 * - no-self-hosted-on-pull-request: a workflow triggered by `pull_request` never
 *   runs a job on a self-hosted runner (it runs branch code; a self-hosted runner
 *   may hold signing tokens, DSK-02).
 * - pinned-action: every action and reusable workflow, GitHub's own (`actions/*`,
 *   `github/*`) included, is pinned to a full commit SHA with its version in a
 *   comment (`uses: owner/repo@<40 hex> # v1.2.3`), and a `docker://` image to its
 *   digest (`docker://image@sha256:<64 hex>`); only a local `./` action or workflow
 *   is exempt (OPS-05 step 2). Dependabot updates the pins.
 * - workflow-run-checkout: a `workflow_run` workflow never checks out the code of
 *   the run that triggered it (it holds a token the triggering run did not have).
 * - own-place-for-the-clock: a workflow that runs for a push and by the clock keeps the two
 *   apart in `concurrency.group`. One run of a group goes on and one waits, so in one group
 *   the next push cancels the run of the night, and nobody sees that it never ran.
 */

import * as yaml from 'js-yaml'
import { existsSync, readdirSync, readFileSync } from 'fs'
import { join, relative, resolve } from 'path'

export type WorkflowRule =
  | 'parse'
  | 'top-level-permissions'
  | 'job-timeout'
  | 'no-pull-request-target'
  | 'no-self-hosted-on-pull-request'
  | 'pinned-action'
  | 'workflow-run-checkout'
  | 'own-place-for-the-clock'

export interface WorkflowFile {
  /** Path shown in problems, for example `.github/workflows/test.yml`. */
  path: string
  text: string
}

export interface WorkflowProblem {
  file: string
  job?: string
  rule: WorkflowRule
  message: string
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type JsonObject = { [key: string]: Json }

const FULL_SHA = /^[0-9a-f]{40}$/
const IMAGE_DIGEST = /@sha256:[0-9a-f]{64}$/

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Event names a workflow's `on:` names (string, list or map form). */
export function triggersOf(workflow: JsonObject): Set<string> {
  // YAML 1.1 parsers read a bare `on` key as `true`; js-yaml keeps the string.
  const on = workflow.on ?? (workflow as Record<string, Json>)['true']
  if (typeof on === 'string') return new Set([on])
  if (Array.isArray(on)) return new Set(on.filter((e): e is string => typeof e === 'string'))
  if (isObject(on)) return new Set(Object.keys(on))
  return new Set()
}

/** Every runner label a job may run on, expanding `${{ matrix.<key> }}` from its matrix. */
export function runnerLabelsOf(job: JsonObject): string[] {
  const runsOn = job['runs-on']
  const raw: string[] = []
  const add = (value: Json | undefined): void => {
    if (typeof value === 'string') raw.push(value)
    else if (Array.isArray(value)) value.forEach(add)
    else if (isObject(value)) add(value.labels)
  }
  add(runsOn)

  const matrix = isObject(job.strategy) && isObject(job.strategy.matrix) ? job.strategy.matrix : undefined
  const labels: string[] = []
  for (const value of raw) {
    const reference = value.match(/^\$\{\{\s*matrix\.([\w-]+)\s*\}\}$/)
    if (!reference || !matrix) {
      labels.push(value)
      continue
    }
    const key = reference[1]!
    const values: Json[] = []
    const direct = matrix[key]
    if (Array.isArray(direct)) values.push(...direct)
    if (Array.isArray(matrix.include)) {
      for (const entry of matrix.include) if (isObject(entry) && entry[key] !== undefined) values.push(entry[key]!)
    }
    const before = labels.length
    for (const entry of values) {
      if (typeof entry === 'string') labels.push(entry)
      else if (Array.isArray(entry)) labels.push(...entry.filter((e): e is string => typeof e === 'string'))
    }
    if (labels.length === before) labels.push(value)
  }
  return labels
}

function stepsOf(job: JsonObject): JsonObject[] {
  return Array.isArray(job.steps) ? job.steps.filter(isObject) : []
}

/** `uses:` values of a job: its steps' actions, or the reusable workflow it calls. */
function usesOf(job: JsonObject): string[] {
  const uses: string[] = []
  if (typeof job.uses === 'string') uses.push(job.uses)
  for (const step of stepsOf(job)) if (typeof step.uses === 'string') uses.push(step.uses)
  return uses
}

/** Problem with one `uses:` value, or undefined when it is local or pinned. */
export function pinProblem(uses: string, text: string): string | undefined {
  if (uses.startsWith('./')) return undefined
  if (uses.startsWith('docker://')) {
    if (IMAGE_DIGEST.test(uses)) return undefined
    return `${uses} is not pinned to an image digest (write \`docker://<image>@sha256:<digest>\`)`
  }
  const [action, ref] = uses.split('@') as [string, string | undefined]
  if (!ref || !FULL_SHA.test(ref)) return `${uses} is not pinned to a full commit SHA (write \`${action}@<sha> # <version>\`)`
  const escaped = uses.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  const line = new RegExp(`uses:\\s*["']?${escaped}["']?\\s*#\\s*v?\\d`)
  if (!line.test(text)) return `${uses} is pinned without its version in a comment (\`# v1.2.3\`)`
  return undefined
}

/** Problems in one workflow file. */
export function checkWorkflow(file: WorkflowFile): WorkflowProblem[] {
  let parsed: unknown
  try {
    parsed = yaml.load(file.text)
  } catch (error) {
    return [{ file: file.path, rule: 'parse', message: `not valid YAML: ${(error as Error).message.split('\n')[0]}` }]
  }
  if (!isObject(parsed as Json)) return [{ file: file.path, rule: 'parse', message: 'not a workflow (the file is not a YAML map)' }]
  const workflow = parsed as JsonObject
  const problems: WorkflowProblem[] = []
  const triggers = triggersOf(workflow)
  const jobs = isObject(workflow.jobs) ? workflow.jobs : {}

  if (workflow.permissions === undefined) {
    problems.push({ file: file.path, rule: 'top-level-permissions', message: 'has no top-level `permissions:` (start with `permissions: contents: read`)' })
  }
  if (triggers.has('pull_request_target')) {
    problems.push({ file: file.path, rule: 'no-pull-request-target', message: 'is triggered by `pull_request_target`, which runs fork code with a write token and secrets' })
  }

  const group = isObject(workflow.concurrency) ? workflow.concurrency.group : workflow.concurrency
  if (triggers.has('schedule') && triggers.has('push') && typeof group === 'string' && !group.includes('github.event_name')) {
    problems.push({ file: file.path, rule: 'own-place-for-the-clock', message: "a push cancels its run by the clock: they share one `concurrency.group` (end it with `${{ github.event_name == 'schedule' && '-nightly' || '' }}`)" })
  }

  for (const [name, value] of Object.entries(jobs)) {
    if (!isObject(value)) continue
    const job = value
    // A job that calls a reusable workflow cannot set timeout-minutes; the called workflow's jobs do.
    if (job['timeout-minutes'] === undefined && typeof job.uses !== 'string') {
      problems.push({ file: file.path, job: name, rule: 'job-timeout', message: `job \`${name}\` has no \`timeout-minutes\`` })
    }
    if (triggers.has('pull_request') || triggers.has('pull_request_target')) {
      const selfHosted = runnerLabelsOf(job).filter(label => label.toLowerCase().includes('self-hosted'))
      if (selfHosted.length > 0) {
        problems.push({ file: file.path, job: name, rule: 'no-self-hosted-on-pull-request', message: `job \`${name}\` runs on a self-hosted runner (${selfHosted.join(', ')}) in a workflow triggered by pull requests` })
      }
    }
    for (const uses of usesOf(job)) {
      const problem = pinProblem(uses, file.text)
      if (problem) problems.push({ file: file.path, job: name, rule: 'pinned-action', message: `job \`${name}\`: ${problem}` })
    }
    if (triggers.has('workflow_run')) {
      for (const step of stepsOf(job)) {
        if (typeof step.uses !== 'string' || !step.uses.toLowerCase().startsWith('actions/checkout@')) continue
        const options = isObject(step.with) ? step.with : {}
        const fields = [options.ref, options.repository].filter((v): v is string => typeof v === 'string')
        if (fields.some(v => /workflow_run\.(head_|pull_requests)/.test(v))) {
          problems.push({ file: file.path, job: name, rule: 'workflow-run-checkout', message: `job \`${name}\` checks out the code of the run that triggered it` })
        }
      }
    }
  }
  return problems
}

/** Problems in several workflow files. */
export function checkWorkflows(files: WorkflowFile[]): WorkflowProblem[] {
  return files.flatMap(checkWorkflow)
}

/** The `.yml`/`.yaml` files of a workflows folder, with paths relative to `root`. */
export function loadWorkflows(dir: string, root: string = dir): WorkflowFile[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter(name => /\.ya?ml$/.test(name))
    .sort()
    .map(name => ({ path: relative(root, join(dir, name)).split('\\').join('/'), text: readFileSync(join(dir, name), 'utf-8') }))
}

export function formatProblem(problem: WorkflowProblem): string {
  return `${problem.file}${problem.job ? ` (job ${problem.job})` : ''}: [${problem.rule}] ${problem.message}`
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, '..', '..')
  const problems = checkWorkflows(loadWorkflows(join(root, '.github', 'workflows'), root))
  for (const problem of problems) console.error(formatProblem(problem))
  if (problems.length > 0) process.exit(1)
  console.log('Workflow rules: no problems.')
}
