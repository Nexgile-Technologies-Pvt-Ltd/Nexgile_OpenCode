/**
 * Workflows of the made-up GitHub (`fake-github-issues.ts`), their runs, logs and artifacts.
 *
 * - **A workflow** is a file below `.github/workflows` of the main branch. Its file says whether somebody can start it by hand, and with which inputs.
 * - **Nothing runs here.** A run that somebody has started or repeated by a call waits two seconds, works three, and then has passed. A test says what else
 *   becomes of it, and what stands in its logs.
 * - **A log and an artifact** lie in a store (`fake-github-releases.ts`), and a call leads there.
 *
 * Read on 30 December 2026: https://docs.github.com/en/rest/actions/workflows, https://docs.github.com/en/rest/actions/workflow-runs,
 * https://docs.github.com/en/rest/actions/workflow-jobs, https://docs.github.com/en/rest/actions/artifacts and
 * https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax. It was not compared with a real one.
 */
import type { GithubInside, GithubPerson, GithubRepo, GithubToken } from './fake-github-issues.ts'
import type { Commit } from './fake-github-more.ts'
import type { GithubStores } from './fake-github-releases.ts'
import type { SourceAnswer, SourceRequest } from './source-server.ts'

export type GithubConclusion = 'success' | 'failure' | 'neutral' | 'cancelled' | 'skipped' | 'timed_out' | 'action_required' | 'startup_failure'
interface Job {
  id: number
  name: string
  conclusion: GithubConclusion | null
  startedAt: number | null
  endedAt: number | null
  steps: Array<{ name: string; conclusion: GithubConclusion | null }>
  /** Null: there is none, or it was deleted because of its age. */
  log: Uint8Array | null
}
interface Artifact { id: number; name: string; zip: Uint8Array; until: number }
export interface Run {
  id: number
  /** The way to its file. */
  workflow: string
  number: number
  attempt: number
  event: string
  branch: string | null
  commit: Commit
  title: string
  by: GithubPerson
  /** Who has started this attempt. */
  again: GithubPerson
  inputs: Record<string, string>
  status: 'queued' | 'in_progress' | 'waiting' | 'completed'
  conclusion: GithubConclusion | null
  at: number
  startedAt: number
  changedAt: number
  jobs: Job[]
  artifacts: Artifact[]
}
export interface GithubRuns {
  /** By the way to the file. Those that somebody has switched off. */
  off: Set<string>
  numbers: Map<string, number>
  /** The newest first. */
  runs: Run[]
}
export const newRuns = (): GithubRuns => ({ off: new Set(), numbers: new Map(), runs: [] })
/** What somebody says of a run, for a test. */
export interface SayRun {
  workflow?: string
  /** One that is there already: what becomes of it. */
  run?: number
  result?: GithubConclusion | null
  event?: string
  branch?: string
  title?: string
  by?: string
  at?: number
  /** One that failed has a step with the result of the run. `log`: null for one that is gone. */
  jobs?: Array<{ name: string; result?: GithubConclusion | null; step?: string; log?: string | Uint8Array | null }>
  artifacts?: Array<{ name: string; zip: Uint8Array; until?: number }>
}

interface More {
  stores: GithubStores
  stamp(at: number): string
  person(who: GithubPerson): object
  paged<T>(items: readonly T[], url: URL, body?: (page: T[]) => unknown): SourceAnswer
  notFound(): SourceAnswer
  notFor(token: GithubToken): SourceAnswer
  mayRead(token: GithubToken, what: 'actions'): boolean
  mayWrite(token: GithubToken, what: 'actions'): boolean
  writes(repo: GithubRepo, who: GithubPerson): boolean
  commitAt(repo: GithubRepo, ref: string | null): Commit | undefined
  newId(): number
}

/** A ZIP file in which nothing is made smaller (https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT). */
export function zipOf(files: Record<string, string>): Uint8Array {
  const [parts, ends]: [Buffer[], Buffer[]] = [[], []]
  let at = 0
  for (const [name, text] of Object.entries(files)) {
    const [way, data, about] = [Buffer.from(name), Buffer.from(text), Buffer.alloc(26)]
    // the version, no flags, stored, 1 January 1980, the sum, both sizes and the length of the name
    about.writeUInt16LE(20, 0)
    about.writeUInt16LE(0x21, 8)
    about.writeUInt32LE(Bun.hash.crc32(data), 10)
    about.writeUInt32LE(data.length, 14)
    about.writeUInt32LE(data.length, 18)
    about.writeUInt16LE(way.length, 22)
    const end = Buffer.alloc(14)
    end.writeUInt32LE(at, 10)
    ends.push(Buffer.from('PK\u0001\u0002\u0014\0', 'latin1'), about, end, way)
    parts.push(Buffer.from('PK\u0003\u0004', 'latin1'), about, way, data)
    at += 30 + way.length + data.length
  }
  const [end, list] = [Buffer.alloc(18), Buffer.concat(ends)]
  const many = Object.keys(files).length
  end.writeUInt16LE(many, 4)
  end.writeUInt16LE(many, 6)
  end.writeUInt32LE(list.length, 8)
  end.writeUInt32LE(at, 12)
  return Buffer.concat([...parts, list, Buffer.from('PK\u0005\u0006', 'latin1'), end])
}

const FOLDER = '.github/workflows/'
const WAITS_MS = 2_000
const WORKS_MS = 3_000
const DAY = 86_400_000
/** "up to 30 days after the initial run" */
const AGAIN_MS = 30 * DAY
const ARTIFACT_MS = 90 * DAY
const FAILED: ReadonlySet<unknown> = new Set(['failure', 'timed_out', 'cancelled', 'startup_failure'])

type Input = { type?: string; required?: boolean; default?: unknown; options?: unknown[] }
/** The inputs of `workflow_dispatch`. Null: nobody can start it by hand. */
function byHand(text: string): { name: string | null; inputs: Record<string, Input> | null } {
  const said = Bun.YAML.parse(text) as Record<string, unknown> | null
  // YAML of the older kind reads the word "on" as "true"
  const on = said?.on ?? said?.true
  const name = typeof said?.name === 'string' ? said.name : null
  if (on === 'workflow_dispatch' || (Array.isArray(on) && on.includes('workflow_dispatch'))) return { name, inputs: {} }
  if (typeof on !== 'object' || on === null || !('workflow_dispatch' in on)) return { name, inputs: null }
  return { name, inputs: (on.workflow_dispatch as { inputs?: Record<string, Input> } | null)?.inputs ?? {} }
}

export function runsOfGithub(inside: GithubInside, more: More) {
  const { address, api, now, problem, pathOf } = inside
  const { stamp, person, paged, notFound, notFor } = more
  const filesOf = (repo: GithubRepo) => [...(repo.code.branches.get(repo.code.branch)?.files ?? [])].filter(([path]) => path.startsWith(FOLDER) && /\.ya?ml$/.test(path)).map(([path, { bytes }]) => ({ path, text: Buffer.from(bytes).toString() }))
  const idOf = (repo: GithubRepo, path: string): number => {
    const { numbers } = repo.code.actions
    if (!numbers.has(path)) numbers.set(path, more.newId())
    return numbers.get(path)!
  }
  const jobOf = (name: string, conclusion: GithubConclusion | null, at: number, { step = 'Run the tests', log }: { step?: string; log?: string | Uint8Array | null } = {}): Job => {
    const line = (text: string) => `${new Date(at).toISOString().replace('Z', '0000Z')} ${text}\n`
    const usual = conclusion === null ? null : [line('##[group]Runner Image'), line('Ubuntu 24.04'), line('##[endgroup]'), line(`Job ${name}`), line(conclusion === 'success' ? 'Done.' : '##[error]Process completed with exit code 1.')].join('')
    const said = log === undefined ? usual : log
    return {
      id: more.newId(), name, conclusion, startedAt: conclusion === null ? null : at, endedAt: conclusion === null ? null : at + 60_000, steps: [{ name: 'Set up job', conclusion: conclusion === null ? null : 'success' }, { name: step, conclusion }],
      log: said === null ? null : typeof said === 'string' ? Buffer.from(said) : said,
    }
  }
  const told = (repo: GithubRepo, run: Run, action: string) => inside.tell('workflow_run', repo, { action, workflow_run: runBody(repo, run), workflow: { id: idOf(repo, run.workflow), path: run.workflow, name: nameOf(repo, run.workflow) } }, run.again)
  const nameOf = (repo: GithubRepo, path: string): string => { const file = filesOf(repo).find((one) => one.path === path); return (file && byHand(file.text).name) ?? path }
  function ended(repo: GithubRepo, run: Run, conclusion: GithubConclusion, at: number): void {
    Object.assign(run, { status: 'completed', conclusion, changedAt: at })
    for (const job of run.jobs) if (job.conclusion === null) Object.assign(job, { ...jobOf(job.name, conclusion, run.startedAt, { step: job.steps.at(-1)!.name }), id: job.id })
    told(repo, run, 'completed')
  }
  /** Runs that a call has begun go on with the time. */
  const starting = new Map<Run, { repo: GithubRepo; at: number }>()
  function settle(): void {
    for (const [run, { repo, at }] of starting) {
      if (run.status === 'completed') starting.delete(run)
      else if (now() >= at + WAITS_MS + WORKS_MS) { starting.delete(run); ended(repo, run, 'success', at + WAITS_MS + WORKS_MS) }
      else if (now() >= at + WAITS_MS && run.status === 'queued') { Object.assign(run, { status: 'in_progress', changedAt: at + WAITS_MS }); for (const job of run.jobs) if (job.conclusion === null) job.startedAt = at + WAITS_MS }
    }
  }
  function begin(repo: GithubRepo, run: Omit<Run, 'id' | 'number' | 'attempt' | 'startedAt' | 'changedAt' | 'again'>): Run {
    const { actions } = repo.code
    const made: Run = { ...run, id: more.newId(), number: actions.runs.filter(({ workflow }) => workflow === run.workflow).length + 1, attempt: 1, startedAt: run.at, changedAt: run.at, again: run.by }
    actions.runs.unshift(made)
    return made
  }

  const workflowBody = (repo: GithubRepo, path: string) => {
    const at = repo.code.branches.get(repo.code.branch)!.at
    const link = `${address}/${pathOf(repo)}/blob/${repo.code.branch}/${path}`
    return { id: idOf(repo, path), node_id: `W_${idOf(repo, path)}`, name: nameOf(repo, path), path, state: repo.code.actions.off.has(path) ? 'disabled_manually' : 'active', created_at: stamp(at), updated_at: stamp(at), url: `${api}/repos/${pathOf(repo)}/actions/workflows/${idOf(repo, path)}`, html_url: link, badge_url: '' }
  }
  const runBody = (repo: GithubRepo, run: Run) => {
    const url = `${api}/repos/${pathOf(repo)}/actions/runs/${run.id}`
    const pulls = [...repo.code.pulls].filter(([, one]) => one.from === run.branch && one.head === run.commit).map(([number]) => ({ number }))
    return {
      id: run.id, name: nameOf(repo, run.workflow), node_id: `WFR_${run.id}`, head_branch: run.branch, head_sha: run.commit.sha, path: run.workflow, display_title: run.title, run_number: run.number, run_attempt: run.attempt, event: run.event, status: run.status, conclusion: run.conclusion, workflow_id: idOf(repo, run.workflow), url,
      html_url: `${address}/${pathOf(repo)}/actions/runs/${run.id}`, pull_requests: pulls, created_at: stamp(run.at), updated_at: stamp(run.changedAt), actor: person(run.by), triggering_actor: person(run.again), run_started_at: stamp(run.startedAt), jobs_url: `${url}/jobs`, logs_url: `${url}/logs`, artifacts_url: `${url}/artifacts`,
      repository: { full_name: pathOf(repo) }, head_repository: { full_name: pathOf(repo) },
    }
  }
  const jobBody = (repo: GithubRepo, run: Run, job: Job) => ({
    id: job.id, run_id: run.id, run_attempt: run.attempt, name: job.name, workflow_name: nameOf(repo, run.workflow), head_branch: run.branch, head_sha: run.commit.sha, status: job.conclusion === null ? run.status : 'completed', conclusion: job.conclusion, created_at: stamp(run.at), started_at: job.startedAt === null ? null : stamp(job.startedAt), completed_at: job.endedAt === null ? null : stamp(job.endedAt),
    steps: job.steps.map((step, at) => ({ number: at + 1, name: step.name, status: step.conclusion === null ? 'queued' : 'completed', conclusion: step.conclusion })), html_url: `${address}/${pathOf(repo)}/actions/runs/${run.id}/job/${job.id}`, labels: ['ubuntu-latest'], runner_name: null,
  })
  const artifactBody = (repo: GithubRepo, run: Run, one: Artifact) => ({
    id: one.id, node_id: `MDg6${one.id}`, name: one.name, size_in_bytes: one.zip.length, url: `${api}/repos/${pathOf(repo)}/actions/artifacts/${one.id}`, archive_download_url: `${api}/repos/${pathOf(repo)}/actions/artifacts/${one.id}/zip`, expired: one.until <= now(), created_at: stamp(run.at), updated_at: stamp(run.at), expires_at: stamp(one.until),
    workflow_run: { id: run.id, head_branch: run.branch, head_sha: run.commit.sha },
  })

  function dispatch(repo: GithubRepo, path: string, given: Record<string, unknown>, by: GithubPerson): SourceAnswer {
    const [ref, inputs] = [given.ref, (given.inputs ?? {}) as Record<string, unknown>]
    if (typeof ref !== 'string' || ref === '') return problem(422, 'Invalid request.\n\n"ref" wasn\'t supplied.')
    const commit = more.commitAt(repo, ref)
    if (!commit || /^[0-9a-f]{40}$/.test(ref)) return problem(422, `No ref found for: ${ref}`)
    if (repo.code.actions.off.has(path)) return problem(422, "Cannot trigger a 'workflow_dispatch' on a disabled workflow")
    const there = commit.files.get(path)
    const asked = there ? byHand(Buffer.from(there.bytes).toString()).inputs : null
    if (asked === null) return problem(422, "Workflow does not have 'workflow_dispatch' trigger")
    const strange = Object.keys(inputs).filter((name) => !(name in asked))
    if (strange.length > 0) return problem(422, `Unexpected inputs provided: ${JSON.stringify(strange)}`)
    for (const [name, { required, default: usual, options }] of Object.entries(asked)) {
      const value = inputs[name] ?? usual
      if (required && (value === undefined || value === '')) return problem(422, `Required input '${name}' not provided`)
      if (options && value !== undefined && !options.map(String).includes(String(value))) return problem(422, `Provided value '${String(value)}' for input '${name}' not in the list of allowed values`)
    }
    const at = now()
    const run = begin(repo, { workflow: path, event: 'workflow_dispatch', branch: ref.replace(/^refs\/(?:heads|tags)\//, ''), commit, title: nameOf(repo, path), by, inputs: Object.fromEntries(Object.entries(inputs).map(([name, value]) => [name, String(value)])), status: 'queued', conclusion: null, at, jobs: [], artifacts: [] })
    run.jobs = [jobOf('build', null, at)]
    starting.set(run, { repo, at })
    inside.wrote(`${pathOf(repo)}/${path}`, 'run', `started from ${ref}${Object.keys(run.inputs).length > 0 ? ` with ${JSON.stringify(run.inputs)}` : ''}`, by.login)
    told(repo, run, 'requested')
    // "Response including the workflow run ID and URLs", since the version of 2026-03-10 of the API. A server says it only when it is asked for it, from 3.21 on
    if (inside.own !== null && !(given.return_run_details === true && inside.own !== '3.19')) return { status: 204 }
    return { status: 200, body: { workflow_run_id: run.id, run_url: `${api}/repos/${pathOf(repo)}/actions/runs/${run.id}`, html_url: `${address}/${pathOf(repo)}/actions/runs/${run.id}` } }
  }
  function again(repo: GithubRepo, run: Run, isAll: boolean, by: GithubPerson): SourceAnswer {
    if (run.status !== 'completed') return problem(403, 'This workflow is already running')
    if (now() - run.at > AGAIN_MS) return problem(403, 'Unable to retry this workflow run because it was created over a month ago')
    if (!isAll && !FAILED.has(run.conclusion)) return problem(403, 'This workflow run cannot be retried: it has no failed jobs')
    const at = now()
    run.jobs = run.jobs.map((job) => (isAll || FAILED.has(job.conclusion) ? { ...jobOf(job.name, null, at, { step: job.steps.at(-1)!.name }) } : { ...job, id: more.newId() }))
    Object.assign(run, { attempt: run.attempt + 1, status: 'queued', conclusion: null, startedAt: at, changedAt: at, again: by })
    starting.set(run, { repo, at })
    inside.wrote(`${pathOf(repo)}/${run.workflow}`, 'run', `run ${run.number} again: ${isAll ? 'all of it' : 'what failed'}`, by.login)
    told(repo, run, 'requested')
    return { status: 201, body: {} }
  }

  function answer(repo: GithubRepo, request: SourceRequest, below: string, token: GithubToken): SourceAnswer {
    const { method, url } = request
    settle()
    const { actions } = repo.code
    if (!more.mayRead(token, 'actions')) return notFor(token)
    const q = url.searchParams
    const wanted = (run: Run) => {
      const [status, created] = [q.get('status'), /^>=(.+)$/.exec(q.get('created') ?? '')?.[1]]
      return (status === null || run.status === status || run.conclusion === status) && (q.get('branch') ?? run.branch) === run.branch && (q.get('head_sha') ?? run.commit.sha) === run.commit.sha && (q.get('event') ?? run.event) === run.event && (q.get('actor') ?? run.by.login).toLowerCase() === run.by.login.toLowerCase()
        && (created === undefined || run.at >= Date.parse(created))
    }
    // "This endpoint will return up to 1,000 results for each search when using the following parameters"
    const listed = (all: Run[]) => { const found = all.filter(wanted).slice(0, 1_000); return paged(found, url, (page) => ({ total_count: found.length, workflow_runs: page.map((run) => runBody(repo, run)) })) }
    const [, part, name, rest] = /^\/(workflows|runs|jobs|artifacts)(?:\/([^/]+)(?:\/([a-z-]+))?)?$/.exec(below) ?? []
    const run = part === 'runs' ? actions.runs.find((one) => String(one.id) === name) : undefined
    const path = part === 'workflows' && name !== undefined ? filesOf(repo).map((one) => one.path).find((one) => one === FOLDER + decodeURIComponent(name) || String(idOf(repo, one)) === name) : undefined
    if (method === 'GET') {
      if (part === 'workflows' && name === undefined) { const all = filesOf(repo); return paged(all, url, (page) => ({ total_count: all.length, workflows: page.map((one) => workflowBody(repo, one.path)) })) }
      if (part === 'workflows' && path !== undefined) return rest === 'runs' ? listed(actions.runs.filter(({ workflow }) => workflow === path)) : { status: 200, body: workflowBody(repo, path) }
      if (part === 'runs' && name === undefined) return listed(actions.runs)
      if (run && rest === undefined) return { status: 200, body: runBody(repo, run) }
      if (run && rest === 'jobs') return paged(run.jobs, url, (page) => ({ total_count: run.jobs.length, jobs: page.map((job) => jobBody(repo, run, job)) }))
      if (run && rest === 'artifacts') return paged(run.artifacts, url, (page) => ({ total_count: run.artifacts.length, artifacts: page.map((one) => artifactBody(repo, run, one)) }))
      if (part === 'jobs' && rest === 'logs') {
        const job = actions.runs.flatMap(({ jobs }) => jobs).find((one) => String(one.id) === name)
        if (!job || job.conclusion === null) return notFound()
        return job.log === null ? problem(410, 'The logs for this run have expired and are no longer available.') : more.stores.lead('logs', `${job.name}.txt`, 'text/plain', job.log)
      }
      if (part === 'artifacts') {
        const of = actions.runs.find(({ artifacts }) => artifacts.some((one) => String(one.id) === name))
        const one = of?.artifacts.find((each) => String(each.id) === name)
        if (!of || !one) return notFound()
        if (rest !== 'zip') return { status: 200, body: artifactBody(repo, of, one) }
        return one.until <= now() ? problem(410, 'Artifact has expired') : more.stores.lead('logs', `${one.name}.zip`, 'application/zip', one.zip)
      }
      return notFound()
    }
    if (method !== 'POST') return notFound()
    if (!more.mayWrite(token, 'actions')) return notFor(token)
    if (!more.writes(repo, token.person)) return problem(403, 'Must have admin rights to Repository.')
    if (repo.code.isArchived) return problem(403, 'Repository was archived so is read-only.')
    if (path !== undefined && rest === 'dispatches') return dispatch(repo, path, JSON.parse(new TextDecoder().decode(request.body) || '{}') as Record<string, unknown>, token.person)
    if (run && (rest === 'rerun' || rest === 'rerun-failed-jobs')) return again(repo, run, rest === 'rerun', token.person)
    if (run && rest === 'cancel') {
      if (run.status === 'completed') return problem(409, 'Cannot cancel a workflow run that is completed.')
      inside.wrote(`${pathOf(repo)}/${run.workflow}`, 'run', `run ${run.number} stopped`, token.person.login)
      ended(repo, run, 'cancelled', now())
      return { status: 202, body: {} }
    }
    return notFound()
  }

  return {
    answer, settle,
    /** Somebody has pushed, or a run that waits comes to its end. Answers its number. */
    say(repo: GithubRepo, { workflow, run: id, result = 'success', event = 'push', branch = repo.code.branch, title, by = 'octavia', at = now(), jobs, artifacts = [] }: SayRun): number {
      settle()
      const makes = (said: NonNullable<SayRun['jobs']>): Job[] => said.map(({ name, result: own = result, step, log }) => jobOf(name, own, at, { ...(step !== undefined && { step }), ...(log !== undefined && { log }) }))
      const kept = artifacts.map(({ name, zip, until = at + ARTIFACT_MS }): Artifact => ({ id: more.newId(), name, zip, until }))
      if (id !== undefined) {
        const run = repo.code.actions.runs.find((one) => one.id === id)
        if (!run) throw new Error(`there is no run ${id}`)
        if (jobs) run.jobs = makes(jobs)
        run.artifacts.push(...kept)
        if (result !== null) ended(repo, run, result, now())
        return run.id
      }
      const path = FOLDER + (workflow ?? 'ci.yml')
      const commit = more.commitAt(repo, branch)
      if (!commit || !commit.files.has(path)) throw new Error(`${pathOf(repo)} has no ${path} in ${branch}`)
      const run = begin(repo, { workflow: path, event, branch, commit, title: title ?? commit.message.split('\n')[0]!, by: inside.person(by), inputs: {}, status: result === null ? 'in_progress' : 'completed', conclusion: result, at, jobs: makes(jobs ?? [{ name: 'tests' }]), artifacts: kept })
      if (result !== null) { run.changedAt = at + 60_000; told(repo, run, 'completed') }
      return run.id
    },
    switch: (repo: GithubRepo, workflow: string, on: boolean) => { if (on) repo.code.actions.off.delete(FOLDER + workflow); else repo.code.actions.off.add(FOLDER + workflow) },
    all: (repo: GithubRepo) => { settle(); return repo.code.actions.runs.map((run) => ({ run: String(run.id), workflow: run.workflow.slice(FOLDER.length), event: run.event, branch: run.branch, result: run.conclusion ?? run.status, attempt: run.attempt, by: run.again.login, inputs: run.inputs })) },
  }
}
