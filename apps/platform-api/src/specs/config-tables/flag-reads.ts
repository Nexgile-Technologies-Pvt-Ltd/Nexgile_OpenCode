/**
 * DBR-5: where the code of a repository reads the flags of an imported list, asked of the code graph on the project's agent
 * machine (`codeGraph:flagReads`, `@nexgile/protocol`'s code-flags.ts), for a person and for an agent.
 *
 * As the answers about uses (code-uses/answer.ts): a runner runs the organisation's code, so nothing of its answer is taken
 * as it is. It is asked for the names of the list, and only what it says of these counts.
 */
import { CODE_USES_LIMITS, CODE_USES_NO_GRAPH, CONFIG_TABLE_LIMITS, type FeatureFlagReads } from '@nexgile/platform-client'
import { CODE_FLAGS_LIMITS, type CodeFlagsRequest } from '@nexgile/shared/protocol'
import { z } from 'zod'
import { callCodeIndex } from '../../code-index/env.ts'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { codeUrl } from '../agent-chat/citations.ts'
import { countOfAnswer as count, fileOfAnswer as file, listOf, nameOfAnswer as name } from '../code-uses/answer.ts'
import { machineOf, notAnswered, onDemandFor, type ConnectedCode } from '../code-uses/machine.ts'
import type { CandidatesDeps } from './ask.ts'
import { flagsNow, type FlagNow } from './flags.ts'
import { requireFlags } from './service.ts'

const L = CONFIG_TABLE_LIMITS
/** The runner looks through every file of the repository, for at most 9 seconds, once its graph answers. */
const READS_TIMEOUT_MS = 20_000

const Place = z.object({ name, file, line: count })
const RunnerAnswer = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('answered'),
    graph: z.object({ commit: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/).nullable().catch(null) }),
    flags: listOf(z.object({ name: z.string().max(CODE_FLAGS_LIMITS.nameChars), reads: count, at: listOf(Place.extend({ through: name.nullable() }), L.readsOfFlag), tests: count, elsewhere: Place.nullable().catch(null), perhaps: count }), CODE_FLAGS_LIMITS.names),
    unknown: listOf(z.object({ name: name.refine((s) => s.trim() !== ''), reads: count, at: listOf(Place, 3) }), L.reportedReads),
    unknownTotal: count,
    unresolved: listOf(Place.extend({ pattern: name.nullable() }), L.reportedReads),
    unresolvedTotal: count,
    readers: listOf(name, 20),
    cut: z.boolean(),
  }),
  z.object({ state: z.literal('building'), current: count, total: count }),
  z.object({ state: z.literal('failed'), code: z.enum(CODE_USES_NO_GRAPH).catch('engine_error') }),
  z.object({ state: z.literal('error'), code: z.enum(['timeout', 'engine_error']).catch('engine_error') }),
])

/** The names that one request may have: those of the first flags, when there are more. */
export function namesToAsk(all: readonly string[]): string[] {
  let chars = 0
  const out: string[] = []
  for (const one of all) {
    if (one.length > CODE_FLAGS_LIMITS.nameChars) continue
    chars += one.length
    if (out.length >= CODE_FLAGS_LIMITS.names || chars > CODE_FLAGS_LIMITS.allChars) break
    out.push(one)
  }
  return out
}

export interface ReadsSource {
  /** The flags of the list, in its order, and the names of those that were asked about. */
  list: ReadonlyArray<Pick<FlagNow, 'name' | 'livePath'>>
  asked: readonly string[]
  url: (file: string, line: number | null, commit: string | null) => string | null
}

/** The runner's answer, checked and in the order of the list; null when it does not read. */
export function flagReadsAnswer(raw: unknown, { list, asked, url }: ReadsSource): FeatureFlagReads | null {
  const read = RunnerAnswer.safeParse(raw)
  if (!read.success) return null
  const a = read.data
  if (a.state === 'building') return { state: 'building', current: a.current, total: a.total }
  if (a.state === 'failed') return { state: 'no_graph', reason: a.code }
  if (a.state === 'error') return { state: 'unavailable', reason: a.code === 'timeout' ? 'timeout' : 'no_answer' }
  const { commit } = a.graph
  const at = <T extends { file: string; line: number }>(place: T) => ({ ...place, url: url(place.file, place.line, commit) })
  const said = new Map(a.flags.map((f) => [f.name, f]))
  const known = new Map(list.map((flag) => [flag.name, flag.livePath]))
  const flags = asked.flatMap((one) => {
    const f = said.get(one)
    return f ? [{ ...f, livePath: known.get(one) ?? 'unknown', at: f.at.map(at), elsewhere: f.elsewhere && at(f.elsewhere) }] : []
  })
  const unknown = a.unknown.filter((u) => !known.has(u.name))
  return {
    state: 'answered',
    commit,
    flags,
    unknown: unknown.map((u) => ({ ...u, at: u.at.map(at) })),
    unknownTotal: Math.max(unknown.length, a.unknownTotal - (a.unknown.length - unknown.length)),
    unresolved: a.unresolved.map(at),
    unresolvedTotal: Math.max(a.unresolved.length, a.unresolvedTotal),
    readers: a.readers.map((r) => Array.from(r).slice(0, CODE_USES_LIMITS.nameChars).join('')),
    // a flag that nothing was said of was not looked for
    cut: a.cut || flags.length < list.length,
  }
}

/** `repo`: a repository that is connected to the project, and that the person may read. No transaction is open while the runner is asked. */
export async function askFlagReads(deps: CandidatesDeps, of: { orgId: string; projectId: string; userId: string; tableId: string }, repo: ConnectedCode): Promise<FeatureFlagReads> {
  const { orgId, projectId, userId, tableId } = of
  if (!deps.flags.isEnabled('cloud.code_graph', { orgId })) return { state: 'no_graph', reason: 'off' }
  const { machine, list } = await deps.db.withOrg(
    orgId,
    async (tx) => ({ machine: await machineOf(tx, projectId, repo.gitRepositoryId, onDemandFor(deps, orgId)), list: await flagsNow(tx, await requireFlags(tx, projectId, tableId)) }),
    { userId, name: 'specs.config_tables.flag_reads' },
  )
  if ('answer' in machine) return machine.answer
  const asked = namesToAsk(list.map((flag) => flag.name))
  const request: CodeFlagsRequest = { repository: repo.fullName, names: asked }
  let raw: unknown
  try {
    raw = await callCodeIndex<unknown>(deps, { orgId, workspaceId: machine.workspaceId }, 'codeGraph:flagReads', [request], { timeoutMs: READS_TIMEOUT_MS, actingFor: { userId } })
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    return notAnswered(err)
  }
  const answer = flagReadsAnswer(raw, { list, asked, url: (path, line, commit) => codeUrl(repo, path, line, commit) })
  if (answer) return answer
  deps.logger.warn('The runner answered the reads of feature flags in a form that does not read', { event: 'specs.config_tables.bad_answer', project_id: projectId })
  return { state: 'unavailable', reason: 'no_answer' }
}
