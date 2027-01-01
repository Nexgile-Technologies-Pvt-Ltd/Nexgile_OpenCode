/**
 * PRQ-8: Azure Pipelines of the made-up Azure DevOps: the builds of a project, the timeline of each with its stages, jobs and tasks,
 * their logs, and the runs of tests that a build published.
 *
 * Shapes are of https://learn.microsoft.com/en-us/rest/api/azure/devops/build/ (builds, timeline, logs) and `…/test/` (runs, results),
 * 7.1, read on 2026-12-31. A build without stages has one with the name `__default`, as there. It was not compared with a real one:
 * the steps for that are in #2294.
 */
import { createHash } from 'node:crypto'
import { logBytes, stateOfRun, timesOf, type MadeUpJob, type MadeUpJobState } from './pipelines.ts'
import { countOf, type SourceAnswer, type SourceRequest } from './source-server.ts'

interface Kept {
  id: number
  projectId: string
  repositoryId: string
  branch: string
  commit: string
  pipeline: string
  jobs: MadeUpJob[]
  at?: number
}

export interface NewBuild {
  projectId: string
  repositoryId: string
  branch: string
  commit: string
  /** Its pipeline's name: the newest build of each counts. */
  pipeline?: string
  jobs: readonly MadeUpJob[]
  /** When it was queued. */
  at?: number
}

const guidOf = (text: string) => {
  const h = createHash('sha256').update(text).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}
const numberOf = (text: string) => Number.parseInt(createHash('sha256').update(text).digest('hex').slice(0, 7), 16)

const RECORD: Readonly<Record<MadeUpJobState, { state: string; result: string | null }>> = {
  failed: { state: 'completed', result: 'failed' }, passed: { state: 'completed', result: 'succeeded' }, cancelled: { state: 'completed', result: 'canceled' },
  skipped: { state: 'completed', result: 'skipped' }, running: { state: 'inProgress', result: null }, waiting: { state: 'pending', result: null }, manual: { state: 'pending', result: null },
}
/** A build's own fields: `status` and `result`, and when its jobs, one after another, began and ended. */
const ENDED_AS = (jobs: readonly MadeUpJob[]) => {
  const { state, result } = RECORD[stateOfRun(jobs)]
  const { from, to } = timesOf(jobs.some((j) => j.minutes !== undefined) ? jobs.reduce((all, j) => all + (j.minutes ?? 0), 0) : undefined)
  return { status: state === 'pending' ? 'notStarted' : state, ...(result ? { result, ...(to ? { finishTime: to } : {}) } : {}), ...(from ? { startTime: from } : {}) }
}
const ran = (job: MadeUpJob) => ['failed', 'passed', 'running', 'cancelled'].includes(job.state ?? 'passed')

export function createFakeAzureBuilds(refused: (status: number, message: string, typeKey: string) => SourceAnswer) {
  const builds: Kept[] = []
  let ids = 4_100
  const listOf = (value: object[]): SourceAnswer => ({ status: 200, body: { count: value.length, value } })
  /** The logs of a job: its own, and the one of its step. */
  const logOf = (build: Kept, log: number): MadeUpJob | undefined => build.jobs.find((_, i) => i * 2 + 11 === log || i * 2 + 10 === log)

  /** `Stage` → `Phase` → `Job` → `Task`, as a timeline has them; a job that waits for a person has a checkpoint with its stage. */
  function timeline(build: Kept): object[] {
    const stages = [...new Set(build.jobs.map((j) => j.stage ?? '__default'))]
    const record = (key: string, type: string, name: string, parent: string | null, order: number, is: { state: string; result: string | null }, more: object = {}) =>
      ({ id: guidOf(`${build.id}:${key}`), parentId: parent === null ? null : guidOf(`${build.id}:${parent}`), type, name, order, ...is, startTime: null, finishTime: null, attempt: 1, issues: [], log: null, ...more })
    const log = (id: number) => ({ id, type: 'Container', url: `https://dev.azure.com/_apis/build/builds/${build.id}/logs/${id}` })
    return [
      ...stages.map((s, i) => record(`stage:${s}`, 'Stage', s, null, i + 1, RECORD[stateOfRun(build.jobs.filter((j) => (j.stage ?? '__default') === s))])),
      ...build.jobs.flatMap((j, i) => {
        const [stage, is] = [`stage:${j.stage ?? '__default'}`, RECORD[j.state ?? 'passed']]
        const said = j.state === 'failed' ? [{ type: 'error', category: 'General', message: j.reason ?? 'Bash exited with code \'1\'.' }] : []
        if (j.state === 'manual') return [record(`check:${i}`, 'Checkpoint', 'Checkpoint', stage, 0, { state: 'inProgress', result: null }), record(`approval:${i}`, 'Checkpoint.Approval', 'Checkpoint.Approval', `check:${i}`, 0, { state: 'inProgress', result: null })]
        return [
          record(`phase:${i}`, 'Phase', j.name, stage, i + 1, is),
          // `continueOnError`: the job ends as succeeded with issues
          record(`job:${i}`, 'Job', j.name, `phase:${i}`, 1, j.state === 'failed' && j.allowedToFail ? { state: 'completed', result: 'succeededWithIssues' } : is, { ...(ran(j) && j.log !== null ? { log: log(i * 2 + 10) } : {}) }),
          ...(ran(j) ? [record(`task:${i}`, 'Task', 'Run the tests', `job:${i}`, 2, is, { issues: said, ...(j.log === null ? {} : { log: log(i * 2 + 11) }) })] : []),
        ]
      }),
    ]
  }

  const noBuild = (id: string) => refused(404, `The requested build ${id} could not be found.`, 'BuildNotFoundException')

  return {
    /** A new build; its number. */
    run(build: NewBuild): number {
      const id = ++ids
      builds.push({ ...build, id, pipeline: build.pipeline ?? 'checks', jobs: [...build.jobs] })
      return id
    },
    stateOf: (id: number): MadeUpJobState => stateOfRun(builds.find((b) => b.id === id)?.jobs ?? []),
    /** `parts`: after `_apis`. */
    answer(request: SourceRequest, projectId: string, parts: string[]): SourceAnswer {
      const query = request.url.searchParams
      const [area, resource, id, what, third] = parts
      const mine = builds.filter((b) => b.projectId === projectId)
      if (area === 'build' && resource === 'builds' && !id) {
        const branch = query.get('branchName')
        const found = mine.filter((b) => (!query.get('repositoryId') || b.repositoryId === query.get('repositoryId')) && (branch === null || branch === `refs/heads/${b.branch}`)).reverse()
        return listOf(found.slice(0, countOf(query.get('$top'), 1000, 5000)).map((b) => ({ id: b.id, buildNumber: `20261231.${b.id}`, sourceBranch: `refs/heads/${b.branch}`, sourceVersion: b.commit, definition: { id: numberOf(b.pipeline), name: b.pipeline }, ...ENDED_AS(b.jobs) })))
      }
      if (area === 'build' && resource === 'builds') {
        const build = mine.find((b) => String(b.id) === id)
        if (!build) return noBuild(id!)
        if (!what) return { status: 200, body: { id: build.id, buildNumber: `20261231.${build.id}`, sourceBranch: `refs/heads/${build.branch}`, sourceVersion: build.commit, queueTime: new Date(build.at ?? 0).toISOString(), definition: { id: numberOf(build.pipeline), name: build.pipeline }, ...ENDED_AS(build.jobs) } }
        if (what === 'timeline') return { status: 200, body: { id: guidOf(`timeline:${build.id}`), changeId: 40, records: timeline(build) } }
        const job = what === 'logs' ? logOf(build, Number(third)) : undefined
        if (!job || job.log === null) return refused(404, `The log ${third} of the build ${id} could not be found.`, 'BuildLogNotFoundException')
        return { status: 200, headers: { 'content-type': 'text/plain' }, body: logBytes(job.log ?? '') }
      }
      const runId = (build: Kept, i: number) => build.id * 100 + i
      if (area === 'test' && resource?.toLowerCase() === 'runs' && !id) {
        const build = mine.find((b) => query.get('buildUri') === `vstfs:///Build/Build/${b.id}`)
        return listOf((build?.jobs ?? []).flatMap((j, i) => (j.tests ? [{ id: runId(build!, i), name: `Tests of ${j.name}`, state: 'Completed', totalTests: j.tests.length + 5, unanalyzedTests: j.tests.length, pipelineReference: { pipelineId: build!.id, stageReference: { stageName: j.stage ?? '__default' }, phaseReference: { phaseName: j.name }, jobReference: { attempt: 1, jobName: j.name } } }] : [])))
      }
      if (area === 'test' && resource?.toLowerCase() === 'runs' && what?.toLowerCase() === 'results') {
        const job = mine.flatMap((b) => b.jobs.map((j, i) => ({ j, id: runId(b, i) }))).find((x) => String(x.id) === id)?.j
        return listOf((job?.tests ?? []).map((t, n) => ({ id: 100_000 + n, testCaseTitle: t.name, automatedTestName: t.name, outcome: 'Failed', errorMessage: t.message ?? null, stackTrace: null })))
      }
      return { status: 404, headers: { 'content-type': 'text/html' }, body: '<html><body>The resource cannot be found.</body></html>' }
    },
  }
}
