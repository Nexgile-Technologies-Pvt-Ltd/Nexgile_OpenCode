/**
 * Who uses the changed code (PRQ-1): asked of the code graph of the review's workspace, which is that of the default branch. A help for the
 * first look, and no more: without a graph, or when it takes too long, the review goes on without it.
 */
import type { CodeReachRequest } from '@nexgile/shared/protocol'
import { REVIEW_MAX_CALLERS } from '@nexgile/spec-model/agent-jobs-review'
import { reachAnswer } from '../specs/impact/answer.ts'
import type { ReviewEnv } from './env.ts'
import type { ReadFile } from './reading.ts'

const TIMEOUT_MS = 20_000
const MAX_STARTS = 60

/** The changed places in the files as they were before: that is what the graph knows. */
export function startsOf(files: ReadonlyArray<Pick<ReadFile, 'path' | 'previousPath' | 'status' | 'hunks'>>): CodeReachRequest['starts'] {
  const starts: CodeReachRequest['starts'] = []
  for (const f of files) {
    if (f.status === 'added') continue
    for (const h of f.hunks) {
      const changed = h.lines.flatMap((l, i) => (l.sign === ' ' || l.moved ? [] : [i]))
      if (changed.length === 0) continue
      const around = h.lines.slice(Math.max(0, changed[0]! - 1), changed.at(-1)! + 2).flatMap((l) => l.oldLine ?? [])
      if (around.length > 0) starts.push({ file: f.previousPath ?? f.path, from: Math.min(...around), to: Math.max(...around) })
      if (starts.length === MAX_STARTS) return starts
    }
  }
  return starts
}

/** `src/checkout.ts:88 (placeOrder)`, nearest first; without the files that the difference shows anyway. */
export async function callersOf(env: Pick<ReviewEnv, 'codeIndex' | 'logger'>, target: { orgId: string; workspaceId: string }, repository: string, files: ReadonlyArray<ReadFile>): Promise<string[]> {
  if (!env.codeIndex?.enabled(target.orgId)) return []
  const starts = startsOf(files)
  if (starts.length === 0) return []
  try {
    const answer = reachAnswer(await env.codeIndex.call<unknown>(env.codeIndex, target, 'codeGraph:reach', [{ repository, starts } satisfies CodeReachRequest], { timeoutMs: TIMEOUT_MS }), starts.length)
    if (answer?.state !== 'answered') return []
    const shown = new Set(files.flatMap((f) => [f.path, f.previousPath ?? f.path]))
    const { code, routes, jobs, tests } = answer.groups
    return [...[...code.entries, ...routes.entries, ...jobs.entries].sort((a, b) => a.steps - b.steps), ...tests.entries]
      .filter((e) => !shown.has(e.file))
      .slice(0, REVIEW_MAX_CALLERS)
      .map((e) => `${e.file}:${e.line} (${e.name})${e.steps > 1 ? `, ${e.steps} steps away` : ''}`)
  } catch (error) {
    env.logger.info('A review goes without the code graph', { event: 'review.no_graph', org_id: target.orgId, workspace_id: target.workspaceId, error: error instanceof Error ? error.name : 'error' })
    return []
  }
}
