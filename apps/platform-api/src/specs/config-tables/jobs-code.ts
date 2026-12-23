/**
 * DBR-6: a plan of batch jobs beside the code of a repository, asked of the code graph on the project's agent machine
 * (`codeGraph:jobs`, `@nexgile/protocol`'s code-jobs.ts) each time that somebody looks: what the jobs read and write is
 * stored nowhere.
 *
 * As the answers about uses (code-uses/answer.ts): a runner runs the organisation's code, so nothing of its answer is taken
 * as it is.
 */
import { CODE_USES_LIMITS, CODE_USES_NO_GRAPH, CONFIG_TABLE_LIMITS, type BatchJobsCode } from '@nexgile/platform-client'
import { CODE_JOBS_LIMITS, type CodeJobsRequest } from '@nexgile/shared/protocol'
import { compareWithCode, soughtNames, type JobCode, type JobComparison } from '@nexgile/spec-model/job-plan-code'
import type { PlannedJob } from '@nexgile/spec-model/job-plan'
import { z } from 'zod'
import { callCodeIndex } from '../../code-index/env.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { codeUrl } from '../agent-chat/citations.ts'
import { countOfAnswer as count, fileOfAnswer as file, listOf, nameOfAnswer as name } from '../code-uses/answer.ts'
import { machineOf, notAnswered, onDemandFor, type ConnectedCode } from '../code-uses/machine.ts'
import type { CandidatesDeps } from './ask.ts'

const L = CONFIG_TABLE_LIMITS
/** The runner looks through the names of the repository's files for at most 3 seconds, once its graph answers. */
const JOBS_TIMEOUT_MS = 20_000
/** Files and programs that one line names. */
const NAMED = 20

const said = name.refine((s) => s.trim() !== '')
const Touched = z.object({ file: said, line: count })
const RunnerAnswer = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('answered'),
    graph: z.object({ commit: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/).nullable().catch(null) }),
    jobs: listOf(
      z.object({
        name: said,
        file,
        line: count,
        reads: listOf(Touched, CODE_JOBS_LIMITS.files),
        writes: listOf(Touched, CODE_JOBS_LIMITS.files),
        programs: listOf(z.object({ name: said, file: file.nullable(), line: count }), CODE_JOBS_LIMITS.programs),
      }),
      CODE_JOBS_LIMITS.jobs,
    ),
    found: listOf(z.object({ name: z.string().max(CODE_JOBS_LIMITS.nameChars), file, line: count }), CODE_JOBS_LIMITS.names),
    cut: z.boolean(),
  }),
  z.object({ state: z.literal('building'), current: count, total: count }),
  z.object({ state: z.literal('failed'), code: z.enum(CODE_USES_NO_GRAPH).catch('engine_error') }),
  z.object({ state: z.literal('error'), code: z.enum(['timeout', 'engine_error']).catch('engine_error') }),
])

type NotAnswered = Exclude<BatchJobsCode, { state: 'answered' }>
export interface AnsweredJobs {
  state: 'answered'
  code: JobCode & { commit: string | null }
  comparison: JobComparison
  /** Not everything was looked at: there are more jobs, files or names than one answer has. */
  cut: boolean
}

/** The names that one request may have: those of the first jobs, when there are more. */
export function namesToAsk(jobs: readonly PlannedJob[]): { names: string[]; cut: boolean } {
  let chars = 0
  const all = soughtNames(jobs)
  const names: string[] = []
  for (const one of all) {
    if (one.trim() !== one || one === '' || one.length > CODE_JOBS_LIMITS.nameChars) continue
    if (names.length >= CODE_JOBS_LIMITS.names || chars + one.length > CODE_JOBS_LIMITS.allChars) break
    chars += one.length
    names.push(one)
  }
  return { names, cut: names.length < all.length }
}

/** The runner's answer, checked, beside the plan; null when it does not read. */
export function jobsAnswer(raw: unknown, jobs: readonly PlannedJob[], asked: ReturnType<typeof namesToAsk>): AnsweredJobs | NotAnswered | null {
  const read = RunnerAnswer.safeParse(raw)
  if (!read.success) return null
  const a = read.data
  if (a.state === 'building') return { state: 'building', current: a.current, total: a.total }
  if (a.state === 'failed') return { state: 'no_graph', reason: a.code }
  if (a.state === 'error') return { state: 'unavailable', reason: a.code === 'timeout' ? 'timeout' : 'no_answer' }
  const comparison = compareWithCode(jobs, { jobs: a.jobs, found: a.found })
  const names = new Set(asked.names)
  return {
    state: 'answered',
    code: { jobs: a.jobs, found: a.found, commit: a.graph.commit },
    // of a name that nobody asked for nothing is known
    comparison: { ...comparison, notInCode: comparison.notInCode.filter((job) => names.has(job.runs)) },
    cut: a.cut || asked.cut || comparison.cut,
  }
}

/** `repo`: a repository that is connected to the project, and that the person may read. No transaction is open while the runner is asked. */
export async function askJobs(deps: CandidatesDeps, of: { orgId: string; projectId: string; userId: string }, repo: ConnectedCode, jobs: readonly PlannedJob[]): Promise<AnsweredJobs | NotAnswered> {
  const { orgId, projectId, userId } = of
  if (!deps.flags.isEnabled('cloud.code_graph', { orgId })) return { state: 'no_graph', reason: 'off' }
  const machine = await deps.db.withOrg(orgId, (tx) => machineOf(tx, projectId, repo.gitRepositoryId, onDemandFor(deps, orgId)), { userId, name: 'specs.config_tables.jobs_code' })
  if ('answer' in machine) return machine.answer
  const asked = namesToAsk(jobs)
  // a plan whose jobs all run nothing: the code may have jobs all the same
  const request: CodeJobsRequest = { repository: repo.fullName, names: asked.names.length > 0 ? asked.names : ['-'] }
  let raw: unknown
  try {
    raw = await callCodeIndex<unknown>(deps, { orgId, workspaceId: machine.workspaceId }, 'codeGraph:jobs', [request], { timeoutMs: JOBS_TIMEOUT_MS, actingFor: { userId } })
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    return notAnswered(err)
  }
  const answer = jobsAnswer(raw, jobs, asked)
  if (answer) return answer
  deps.logger.warn('The runner answered the batch jobs of a repository in a form that does not read', { event: 'specs.config_tables.bad_answer', project_id: projectId })
  return { state: 'unavailable', reason: 'no_answer' }
}

const cutName = (text: string) => (text.length > CODE_USES_LIMITS.nameChars ? `${text.slice(0, CODE_USES_LIMITS.nameChars - 1)}…` : text)

/** What the page shows of it. */
export function jobsCodeOf(asked: AnsweredJobs | NotAnswered, repo: ConnectedCode): BatchJobsCode {
  if (asked.state !== 'answered') return asked
  const { code, comparison, cut } = asked
  const { commit } = code
  const at = <T extends { file: string; line: number }>(place: T) => ({ ...place, url: codeUrl(repo, place.file, place.line, commit) })
  const unknownFiles = comparison.plan.jobs.filter((job) => job.unknownFiles.length > 0)
  const first = <T>(list: readonly T[]) => list.slice(0, L.jobFindings)
  return {
    state: 'answered',
    commit,
    found: comparison.places.size,
    withFiles: comparison.files.size,
    findings: first(comparison.findings).map((f) => ({ ...f, files: f.files.slice(0, NAMED).map(cutName), filesTotal: f.files.length })),
    findingsTotal: comparison.findings.length,
    notInCode: first(comparison.notInCode),
    notInCodeTotal: comparison.notInCode.length,
    noProgram: first(comparison.noProgram).map(({ program, ...place }) => at({ ...place, program: cutName(program) })),
    noProgramTotal: comparison.noProgram.length,
    notInPlan: first(comparison.notInPlan).map(({ programs, ...place }) => at({ ...place, job: cutName(place.job), programs: programs.slice(0, NAMED).map(cutName) })),
    notInPlanTotal: comparison.notInPlan.length,
    unknownFiles: first(unknownFiles).map((job) => ({ job: job.name, files: job.unknownFiles.slice(0, NAMED) })),
    unknownFilesTotal: unknownFiles.length,
    cut,
  }
}
