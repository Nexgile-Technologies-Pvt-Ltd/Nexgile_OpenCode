/**
 * DBR-8: asking the project's agent machine for the code of one repository that nothing uses (`codeGraph:unused`,
 * `@nexgile/protocol`'s code-unused.ts). As the answers about uses (code-uses/answer.ts): a runner runs the organisation's code, so
 * nothing of its answer is taken as it is.
 */
import { CODE_USES_NO_GRAPH, UNUSED_CODE_LIMITS, UNUSED_CODE_REASONS, type UnusedCodeReason } from '@nexgile/platform-client'
import type { CodeUnusedRequest } from '@nexgile/shared/protocol'
import { z } from 'zod'
import { callCodeIndex } from '../../code-index/env.ts'
import type { AppDeps } from '../../http/deps.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { countOfAnswer as count, fileOfAnswer as file, filesRead, GraphBuilding, listOf, nameOfAnswer as name, textOfAnswer } from '../code-uses/answer.ts'
import { machineOf, notAnswered, onDemandFor, type ConnectedCode, type NotAnswered } from '../code-uses/machine.ts'

const L = UNUSED_CODE_LIMITS
/** The runner answers within 10 seconds, also that it still looks: a repository of 6,000 files takes it a minute. */
const LOOK_TIMEOUT_MS = 13_000

export type LookDeps = Pick<AppDeps, 'db' | 'flags' | 'logger'> & Parameters<typeof callCodeIndex>[0]

const REASONS = UNUSED_CODE_REASONS.filter((why): why is Exclude<UnusedCodeReason, 'started_outside'> => why !== 'started_outside')
const own = { name: name.refine((s) => s.trim() !== ''), what: textOfAnswer(40), sort: z.enum(['route', 'program', 'routine']).nullable().catch(null), in: name.nullable(), file, line: count }
const Found = z.object({ ...own, lines: count, why: z.enum(REASONS as [(typeof REASONS)[number], ...typeof REASONS]), by: name.nullable(), whole: z.boolean() })
const Startable = z.object({ ...own, used: z.boolean(), runs: z.object({ name, file, line: count }).nullable().catch(null), service: z.string().max(1_000).nullable().optional().catch(null) })
/** `at.name`: the name that stands at the place, when it is not the thing's own (#1293). A runner of before has none. */
const Named = z.object({ name: own.name, what: own.what, in: own.in, file, line: count, at: z.object({ file: file.nullable(), line: count.nullable(), name: own.name.optional().catch(undefined) }) })

/** The look goes on, and its answer is there for the next question. */
export interface StillLooking {
  state: 'looking'
}

const RunnerAnswer = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('answered'),
    graph: z.object({ commit: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/).nullable().catch(null) }),
    found: listOf(Found, L.found),
    foundTotal: count,
    named: listOf(Named, L.named),
    namedTotal: count,
    startable: listOf(Startable, L.startable),
    startableTotal: count,
    files: count,
    cut: z.boolean(),
  }),
  GraphBuilding,
  z.object({ state: z.literal('failed'), code: z.enum(CODE_USES_NO_GRAPH).catch('engine_error') }),
  z.object({ state: z.literal('error'), code: z.enum(['timeout', 'engine_error']).catch('engine_error') }),
])

export type LookFound = z.output<typeof Found>
export type LookStartable = z.output<typeof Startable>
export type LookNamed = z.output<typeof Named>
export interface LookAnswer {
  state: 'answered'
  commit: string | null
  found: LookFound[]
  foundTotal: number
  startable: LookStartable[]
  startableTotal: number
  named: LookNamed[]
  namedTotal: number
  files: number
  cut: boolean
}

/** The runner's answer, checked; null when it does not read. */
export function lookAnswer(raw: unknown): LookAnswer | StillLooking | NotAnswered | null {
  const read = RunnerAnswer.safeParse(raw)
  if (!read.success) return null
  const a = read.data
  if (a.state === 'building') return a.phase === 'looking' ? { state: 'looking' } : filesRead(a)
  if (a.state === 'failed') return { state: 'no_graph', reason: a.code }
  if (a.state === 'error') return { state: 'unavailable', reason: a.code === 'timeout' ? 'timeout' : 'no_answer' }
  const { graph, ...rest } = a
  return { ...rest, commit: graph.commit, foundTotal: Math.max(a.foundTotal, a.found.length), startableTotal: Math.max(a.startableTotal, a.startable.length), namedTotal: Math.max(a.namedTotal, a.named.length) }
}

/** `repo`: a repository that is connected to the project, and that the person may read. No transaction is open while the runner is asked. */
export async function askUnused(deps: LookDeps, of: { orgId: string; projectId: string; userId: string }, repo: ConnectedCode, opts: { timeoutMs?: number } = {}): Promise<LookAnswer | StillLooking | NotAnswered> {
  const { orgId, projectId, userId } = of
  if (!deps.flags.isEnabled('cloud.code_graph', { orgId })) return { state: 'no_graph', reason: 'off' }
  const machine = await deps.db.withOrg(orgId, (tx) => machineOf(tx, projectId, repo.gitRepositoryId, onDemandFor(deps, orgId)), { userId, name: 'specs.unused_code.machine' })
  if ('answer' in machine) return machine.answer
  const request: CodeUnusedRequest = { repository: repo.fullName }
  let raw: unknown
  try {
    raw = await callCodeIndex<unknown>(deps, { orgId, workspaceId: machine.workspaceId }, 'codeGraph:unused', [request], { timeoutMs: Math.min(opts.timeoutMs ?? LOOK_TIMEOUT_MS, LOOK_TIMEOUT_MS), actingFor: { userId } })
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    return notAnswered(err)
  }
  const answer = lookAnswer(raw)
  if (answer) return answer
  deps.logger.warn('The runner answered the unused code of a repository in a form that does not read', { event: 'specs.unused_code.bad_answer', project_id: projectId })
  return { state: 'unavailable', reason: 'no_answer' }
}
