/**
 * What a change reaches in one repository, for the impact report of a spec (IMP-1, `@nexgile/protocol`'s code-reach.ts):
 * the helper's rows (`reach.cjs`) in the groups the report has, each cut to what is answered and counted whole.
 */
import type { ReachArguments, ReachOfChange } from '@nexgile/code-graph'
import { CODE_REACH_GROUPS, CODE_REACH_LIMITS, CODE_USE_KINDS, type CodeReachAnswer, type CodeReached, type CodeReachGroup, type CodeReachRequest } from '@nexgile/shared/protocol'
import type { CodeGraphAccess } from './answers.ts'
import { withRouteTests, type RouteTestCalls } from './route-tests.ts'
import { askForData, compare } from './uses.ts'

const JOBS = new Set(['job', 'step'])

/** Where the report shows a piece of code; null for one that is too far away to be named. */
export function groupOf(row: Pick<CodeReached, 'what' | 'test' | 'steps'>): CodeReachGroup | null {
  if (!row.test && row.what === 'route') return 'routes'
  if (!row.test && JOBS.has(row.what)) return 'jobs'
  if (row.steps > CODE_REACH_LIMITS.nearSteps) return null
  return row.test ? 'tests' : 'code'
}

/** Nearest first; of those as near, what changes the thing before what reads it, then by file and line. */
const order = (a: CodeReached, b: CodeReached) =>
  a.steps - b.steps || CODE_USE_KINDS.indexOf(a.how) - CODE_USE_KINDS.indexOf(b.how) || compare(a.file, b.file) || a.line - b.line || compare(a.name, b.name)

/** `testCalls`: who calls a route in the repository's tests. Without it only the tests that the graph links count. */
export async function answerCodeReach(access: CodeGraphAccess, { request, folder, workspaceRootPath, testCalls }: { request: CodeReachRequest; folder: string; workspaceRootPath: string; testCalls?: RouteTestCalls }): Promise<CodeReachAnswer> {
  const args: ReachArguments = { starts: request.starts, steps: CODE_REACH_LIMITS.maxSteps, testSteps: CODE_REACH_LIMITS.nearSteps }
  const answer = await askForData<ReachOfChange>(access, 'reach', args, { repository: request.repository, folder, workspaceRootPath })
  if (answer.state !== 'answered') return answer
  const { more } = answer.found
  const { starts, rows } = testCalls ? await withRouteTests(answer.found, testCalls) : answer.found
  const groups = Object.fromEntries(CODE_REACH_GROUPS.map(group => [group, { total: 0, entries: [] as CodeReached[] }])) as Extract<CodeReachAnswer, { state: 'answered' }>['groups']
  const places: Extract<CodeReachAnswer, { state: 'answered' }>['places'] = []
  for (const row of [...rows].sort(order)) {
    const group = groupOf(row)
    if (!group) continue
    if (++groups[group].total <= CODE_REACH_LIMITS.entries) groups[group].entries.push(row)
    if (group !== 'tests') places.push({ file: row.file, start: row.start, end: row.end, steps: row.steps })
  }
  return { state: 'answered', graph: answer.graph, starts: starts.map(({ routes: _, testedBy: __, ...start }) => start), groups, places: places.slice(0, CODE_REACH_LIMITS.maxPlaces), more }
}
