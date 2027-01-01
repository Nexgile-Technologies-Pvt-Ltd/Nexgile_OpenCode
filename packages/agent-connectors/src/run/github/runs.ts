/**
 * The workflows of a repository, their runs and what a run leaves (https://docs.github.com/en/rest/actions).
 *
 * A workflow is a program of the repository, and it can do what the repository can, with its secrets. So a person says yes before an agent starts one, and
 * no agent writes the file of one (`guard.ts`). There is no action that lets a run through that waits for a person: that is an approval, and it stays
 * with people.
 */
import { endOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { filled, inAnswer, isText, textOrNull } from '../common.ts'
import type { AppFunction, Choice, FunctionParts } from '../index.ts'
import { type Asks, isSamePerson, list, loginOf, nameOf, named, PAGE, pagesOf, personFor, type Repo, REPO_PATH, repoOf, since } from './common.ts'
import { canBeChanged, placeOf } from './place.ts'
import { RESULTS } from './pulls.ts'
import { idIn } from './releases.ts'
import { fits, sizeOf } from '../files.ts'
import { endInStore, fromStore } from './stores.ts'

const ACTIONS = `${REPO_PATH}/actions`
const RUN = `${ACTIONS}/runs/{run}`
const runIn = (input: JsonObject) => ({ ...repoOf(input.repo), run: idIn(input, 'run', 'a run') })

// ── Workflows ────────────────────────────────────────────────────────────────

const FOLDER = '.github/workflows/'
/** `ci.yml`. One that GitHub brings itself has no file in the repository, and only a number. */
const workflowOf = ({ id, path }: JsonObject): string | null => { const at = String(path).split('@')[0]!; return at.startsWith(FOLDER) ? at.slice(FOLDER.length) : textOrNull(id) }
const allWorkflows = ({ ask }: Asks, repo: Repo, most = 10 * PAGE): Promise<JsonObject[]> =>
  pagesOf((page) => ask({ method: 'GET', path: `${ACTIONS}/workflows`, query: { per_page: PAGE, page } }, { ...repo }), { most, isWanted: ({ state }) => state !== 'deleted' }, (value) => (value as JsonObject).workflows)
const listWorkflows: AppFunction = async ({ input, ask, limit }) => ({
  workflows: (await allWorkflows({ ask }, repoOf(input.repo), limit + 1)).slice(0, limit + 1).map((one) => ({ workflow: workflowOf(one), name: one.name!, path: one.path!, isOn: one.state === 'active', link: one.html_url! })),
})
/** For whoever builds an agent and chooses one. */
export const workflowsOf = async (parts: Asks, repo: string): Promise<Choice[]> => (await allWorkflows(parts, repoOf(repo))).flatMap((one) => {
  const value = workflowOf(one)
  return value === null ? [] : [{ value, title: isText(one.name) ? one.name : value, ...(isText(one.path) && { about: one.path }) }]
})
export function workflowIn(input: JsonObject): string {
  const value = isText(input.workflow) ? input.workflow.trim().replace(/^\/?\.github\/workflows\//, '') : ''
  if (!/^[^\s/\\?#%]+$/.test(value) || /^\.+$/.test(value)) throw new BadInput('"workflow" has to be the file of a workflow, such as "ci.yml", as "list-workflows" gives it.')
  return value
}

// ── Their runs ───────────────────────────────────────────────────────────────

const resultOf = ({ status, conclusion }: JsonObject): string => (status === 'completed' ? (RESULTS[String(conclusion)] ?? 'failed') : status === 'waiting' ? 'waits' : 'runs')
export const runFrom = (one: JsonObject): JsonObject => ({
  run: textOrNull(one.id), workflow: workflowOf({ id: one.workflow_id!, path: one.path ?? '' }), name: one.name ?? null, title: one.display_title ?? null, number: one.run_number!, attempt: one.run_attempt ?? 1, because: one.event!, by: loginOf(one.triggering_actor) ?? loginOf(one.actor),
  result: resultOf(one), branch: one.head_branch ?? null, commit: one.head_sha!, pulls: list<JsonObject>(one.pull_requests).map(({ number }) => number!), startedAt: one.run_started_at ?? one.created_at!, changedAt: one.updated_at!, link: one.html_url!,
})
/** GitHub takes one word for each question, and has several for what is the same to a person. */
const STATES: Readonly<Record<string, readonly string[]>> = {
  passed: ['success', 'neutral'], failed: ['failure', 'timed_out', 'startup_failure'], cancelled: ['cancelled', 'stale'], skipped: ['skipped'], waits: ['action_required', 'waiting'], runs: ['in_progress', 'queued', 'requested', 'pending'],
}
/** "This endpoint will return up to 1,000 results for each search" */
export const MOST_RUNS = 1_000
/** The conclusions with which nothing was reached. GitHub gives them for the same word "status", one at a time. */
export const FAILURES = ['failure', 'timed_out', 'startup_failure'] as const
export const runsPath = (workflow: string | null): string => (workflow === null ? `${ACTIONS}/runs` : `${ACTIONS}/workflows/{workflow}/runs`)
const listRuns: AppFunction = async ({ input, ask, limit, note }) => {
  const { branch, commit, startedSince, by } = input
  const workflow = input.workflow === undefined ? null : workflowIn(input)
  const query = {
    ...(isText(branch) && { branch: '${input.branch}' }), ...(isText(commit) && { head_sha: '${input.commit}' }), ...(isText(by) && { actor: personFor(by, 'by') }), ...(isText(input.because) && { event: '${input.because}' }), ...(isText(startedSince) && { created: `>=${since(startedSince, 'startedSince')}` }),
  }
  const path = runsPath(workflow)
  const values = { ...repoOf(input.repo), workflow, branch: branch ?? null, commit: commit ?? null, because: input.because ?? null }
  const all: JsonObject[] = []
  for (const status of isText(input.result) ? STATES[input.result]! : [null]) all.push(...(await pagesOf((page) => ask({ method: 'GET', path, query: { ...query, ...(status !== null && { status }), per_page: PAGE, page } }, values), { most: Math.min(MOST_RUNS, limit + 1) }, (value) => (value as JsonObject).workflow_runs)))
  if (limit >= MOST_RUNS && all.length >= MOST_RUNS) note('GitHub gives the first 1,000 runs for a question. Say since when, or name a workflow, to find others.')
  // the numbers go up with the time
  return { runs: all.sort((one, other) => Number(other.id) - Number(one.id)).slice(0, limit + 1).map(runFrom) }
}
const runAt = async ({ ask }: Asks, input: JsonObject): Promise<JsonObject> => (await ask({ method: 'GET', path: RUN }, runIn(input))).value as JsonObject

// ── One run, with the end of its logs ────────────────────────────────────────

const FAILED: ReadonlySet<Json> = new Set(['failure', 'timed_out', 'startup_failure', 'cancelled'])
const jobFrom = (one: JsonObject): JsonObject => ({
  job: textOrNull(one.id), name: one.name!, result: resultOf(one), startedAt: one.started_at ?? null, endedAt: one.completed_at ?? null, failedAt: list<JsonObject>(one.steps).filter(({ conclusion }) => FAILED.has(conclusion ?? null)).map(({ name }) => name!), link: one.html_url ?? null,
})
/** The logs of so many jobs stand in one answer, and of each its last lines. */
const MOST_LOGS = 3
const MOST_LINES = 200
const MOST_SIGNS = 16_000
/** Without the time before each line, and without the signs that only make colours. */
const plainLog = (text: string): string => text.replace(/^\uFEFF/, '').replaceAll(/\r\n/g, '\n').replaceAll(/\u001B\[[\d;]*[A-Za-z]/g, '').replaceAll(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/gm, '').trimEnd()
function lastLines(text: string): string {
  const lines = text.split('\n').slice(-MOST_LINES)
  let signs = 0
  let from = lines.length
  while (from > 0 && signs + lines[from - 1]!.length + 1 <= MOST_SIGNS) signs += lines[--from]!.length + 1
  // one line that is longer than all of it
  return from === lines.length ? endOf(lines.at(-1)!, MOST_SIGNS) : lines.slice(from).join('\n')
}
async function logOf({ ask, note }: Pick<FunctionParts, 'ask' | 'note'>, repo: Repo, job: JsonObject): Promise<JsonObject | null> {
  const answer = await ask({ method: 'GET', path: `${ACTIONS}/jobs/{job}/logs` }, { ...repo, job: inAnswer(textOrNull(job.id), 'the number of the job') }, { takes: [302, 404, 410] })
  if (answer.status !== 302) {
    note(`GitHub has no log of the job "${textOrNull(job.name) ?? textOrNull(job.id)}": it has not begun, or its log was deleted because of its age.`)
    return null
  }
  const { text, bytes, isWhole } = await endInStore({ ask }, answer)
  const plain = plainLog(text)
  const end = lastLines(plain)
  return { job: textOrNull(job.id), name: job.name!, end, isWhole: isWhole && end === plain, bytes }
}
const readRun: AppFunction = async ({ input, ask, note }) => {
  const [values, wanted] = [runIn(input), input.job === undefined ? null : idIn(input, 'job', 'a job')]
  const one = await runAt({ ask }, input)
  const under = (path: string, name: string) => pagesOf((page) => ask({ method: 'GET', path: `${RUN}/${path}`, query: { per_page: PAGE, page } }, values), { most: 5 * PAGE, onCut: () => note(`Only the first ${5 * PAGE} ${name} were read.`) }, (value) => (value as JsonObject)[path])
  const [jobs, artifacts] = [await under('jobs', 'jobs'), await under('artifacts', 'files')]
  const failed = jobs.filter(({ status, conclusion }) => status === 'completed' && FAILED.has(conclusion ?? null))
  const chosen = wanted === null ? failed.slice(0, MOST_LOGS) : jobs.filter(({ id }) => String(id) === wanted)
  if (wanted !== null && chosen.length === 0) throw new BadInput(`This run has no job ${wanted}. Its jobs: ${named(jobs.flatMap(({ id, name }) => filled`${id}: ${name}` ?? textOrNull(id) ?? []))}.`)
  if (wanted === null && failed.length > MOST_LOGS) note(`${failed.length} jobs have failed, and the logs of the first ${MOST_LOGS} stand here. Name a "job" to read another one.`)
  const logs: JsonObject[] = []
  for (const job of chosen) {
    const log = await logOf({ ask, note }, repoOf(input.repo), job)
    if (log) logs.push(log)
  }
  return { ...runFrom(one), jobs: jobs.map(jobFrom), logs, files: artifacts.map((each) => ({ artifact: textOrNull(each.id), name: each.name!, bytes: each.size_in_bytes!, isGone: each.expired === true, until: each.expires_at ?? null })) }
}
const readArtifact: AppFunction = async ({ input, ask, keep }) => {
  const values = { ...repoOf(input.repo), artifact: idIn(input, 'artifact', 'a file of a run') }
  const one = (await ask({ method: 'GET', path: `${ACTIONS}/artifacts/{artifact}` }, values)).value as JsonObject
  const called = inAnswer(one.name, 'the name of the file') as string
  if (one.expired === true) throw new BadInput(`GitHub has deleted "${called}"${isText(one.expires_at) ? ` on ${one.expires_at.slice(0, 10)}` : ''}, because its time was over. Run the workflow again to get it.`)
  fits(Number(one.size_in_bytes), `"${called}"`)
  const answer = await ask({ method: 'GET', path: `${ACTIONS}/artifacts/{artifact}/zip` }, values, { takes: [302] })
  const name = `${called.replace(/\.zip$/i, '')}.zip`
  const came = await fromStore({ ask }, answer, { name, type: 'application/zip' })
  return { artifact: values.artifact, name, bytes: sizeOf(came), content: keep(came) }
}

// ── Starting, repeating and stopping ─────────────────────────────────────────

/** "The maximum number of top-level properties for inputs is 25" */
const MOST_INPUTS = 25
function inputsIn(input: JsonObject): JsonObject {
  const all = list<{ name: string; value: string }>(input.inputs)
  if (all.length > MOST_INPUTS) throw new BadInput(`A workflow takes at most ${MOST_INPUTS} inputs.`)
  const twice = all.find(({ name }, at) => all.findIndex((one) => one.name === name) !== at)
  if (twice) throw new BadInput(`"inputs" has "${twice.name}" twice.`)
  return Object.fromEntries(all.map(({ name, value }) => [name, value]))
}
const WORKFLOW = `${ACTIONS}/workflows/{workflow}`
const startedBy = async ({ ask }: Asks, values: JsonObject): Promise<JsonObject[]> =>
  list<JsonObject>(((await ask({ method: 'GET', path: `${WORKFLOW}/runs`, query: { event: 'workflow_dispatch', per_page: PAGE } }, values, { mayRepeat: true })).value as JsonObject).workflow_runs)
const startedFrom = (one: JsonObject): JsonObject => ({ run: textOrNull(one.id), link: one.html_url! })
const LOOKS_MS = [500, 1_000, 2_000, 3_000]

const startWorkflow: AppFunction = async ({ input, ask, note, wait, writeDown }) => {
  const [workflow, inputs] = [workflowIn(input), inputsIn(input)]
  const { place } = await placeOf({ ask, note }, repoOf(input.repo))
  canBeChanged(place)
  const values = { ...place.repo, workflow }
  const branch = isText(input.branch) ? input.branch : place.main
  if (branch === null) throw new BadInput(`"${nameOf(place.repo)}" is empty, so there is no workflow in it.`)
  const { status, value } = await ask({ method: 'GET', path: WORKFLOW }, values, { takes: [404] })
  if (status === 404) {
    const all = (await allWorkflows({ ask }, place.repo)).map(workflowOf).filter(isText)
    throw new BadInput(`"${nameOf(place.repo)}" has no workflow "${workflow}"${all.length === 0 ? ', and no other one' : `. Its workflows: ${named(all)}`}.`)
  }
  if ((value as JsonObject).state !== 'active') throw new BadInput(`The workflow "${workflow}" is switched off. A person switches it on at GitHub.`)
  const after = Math.max(0, ...(await startedBy({ ask }, values)).map(({ id }) => Number(id)))
  await writeDown({ after, branch })
  const { value: said } = await ask({ method: 'POST', path: `${WORKFLOW}/dispatches`, body: { ref: '${input.branch}', ...(Object.keys(inputs).length > 0 && { inputs: '${input.inputs}' }) } }, { ...values, branch, inputs })
  const { workflow_run_id: id, html_url: link } = (said ?? {}) as JsonObject
  if (id !== undefined) return { run: String(id), link: link! }
  // an older GitHub only says that it has heard it
  for (const ms of LOOKS_MS) {
    await wait(ms)
    const [found] = ours(await startedBy({ ask }, values), { after, branch, me: place.me })
    if (found) return startedFrom(found)
  }
  note('GitHub has taken the order, and the run is not there yet. "list-workflow-runs" shows it in a moment.')
  return { run: null, link: filled`${place.link}/actions/workflows/${encodeURIComponent(workflow)}` }
}
const ours = (all: readonly JsonObject[], { after, branch, me }: { after: number; branch: Json; me: string | null }): JsonObject[] => all.filter((one) => Number(one.id) > after && one.head_branch === branch && isSamePerson(loginOf(one.actor), me))
const startedWorkflow: AppFunction = async ({ input, ask, known }) => {
  if (typeof known?.after !== 'number') return { found: [] }
  const { place: { repo, me } } = await placeOf({ ask }, repoOf(input.repo))
  return { found: ours(await startedBy({ ask }, { ...repo, workflow: workflowIn(input) }), { after: known.after, branch: known.branch ?? null, me }).map(startedFrom) }
}

const runAgain: AppFunction = async ({ input, ask, writeDown }) => {
  const one = await runAt({ ask }, input)
  if (one.status !== 'completed') throw new BadInput('This run is still at work. Wait for its end, or stop it first.')
  if (input.all !== true && !FAILED.has(one.conclusion ?? null)) throw new BadInput('Nothing in this run has failed. Say "all" to run all of it once more.')
  await writeDown({ attempt: one.run_attempt ?? 1 })
  await ask({ method: 'POST', path: `${RUN}/${input.all === true ? 'rerun' : 'rerun-failed-jobs'}` }, runIn(input))
  return { attempt: Number(one.run_attempt ?? 1) + 1, link: one.html_url! }
}
const ranAgain: AppFunction = async ({ input, ask, known }) => {
  if (typeof known?.attempt !== 'number') return { found: [] }
  const one = await runAt({ ask }, input)
  return { found: Number(one.run_attempt) > known.attempt ? [{ attempt: one.run_attempt!, link: one.html_url! }] : [] }
}
const stopRun: AppFunction = async ({ input, ask }) => {
  const over = 'This run has come to its end already, so there is nothing to stop.'
  if ((await runAt({ ask }, input)).status === 'completed') throw new BadInput(over)
  // it can end between our look and our order
  const { status } = await ask({ method: 'POST', path: `${RUN}/cancel` }, runIn(input), { takes: [409] })
  if (status === 409) throw new BadInput(over)
  return {}
}
const stoppedRun: AppFunction = async ({ input, ask }) => ({ found: (await runAt({ ask }, input)).conclusion === 'cancelled' ? [{}] : [] })

export const RUNS: Readonly<Record<string, AppFunction>> = {
  'list-workflows': listWorkflows, 'list-runs': listRuns, 'read-run': readRun, 'read-artifact': readArtifact, 'start-workflow': startWorkflow, 'started-workflow': startedWorkflow, 'run-again': runAgain, 'ran-again': ranAgain, 'stop-run': stopRun, 'stopped-run': stoppedRun,
}
