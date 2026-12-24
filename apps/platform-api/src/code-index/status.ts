/**
 * The code index status of a workspace's repositories, as fresh as its runner can say (SAG-07 step 5): while the
 * workspace runs, platform-api asks the runner (`codebaseIndex:status`, acting for the person who asked, `wake: false`,
 * 5 s), keeps each repository's answer on its row and answers the rows; otherwise, or when the runner does not answer
 * in time, it answers what it kept with `cached: true`. The rows are read and kept in short transactions of their own,
 * never held open while the runner is asked. The status route (`workspaces.codeIndex.get`) and BRN-1.1's MCP tool
 * `get_code_index_status` both read it this way.
 */
import type { CodeIndexRepoStatus } from '@nexgile/shared/protocol'
import { RunnerCallError } from '../modules/runners/call-runner.ts'
import { lockRepositoryRows } from '../modules/runners/store.ts'
import type { Logger } from '../observability/logger.ts'
import { callCodeIndex, STATUS_TIMEOUT_MS, type CodeIndexEnv } from './env.ts'
import { indexRows, keepStatus, keptStatus, type IndexRow } from './store.ts'

export interface IndexStatusRead {
  /** The workspace's repositories (removed ones left out), in their order. */
  rows: IndexRow[]
  /** The rows are what platform-api kept: the workspace is not running, or its runner did not answer in 5 s. */
  cached: boolean
}

/**
 * `seen` (the workspace's rows and whether it runs, read by the caller with its own access check) made fresh: the
 * runner's answer kept on each row when the workspace runs and answers, else the rows as they were, `cached`.
 */
export async function freshIndexRows(
  env: Pick<CodeIndexEnv, 'db' | 'runnerCalls' | 'now'>,
  log: Pick<Logger, 'info'>,
  target: { orgId: string; workspaceId: string; userId: string },
  seen: { running: boolean; rows: IndexRow[] },
): Promise<IndexStatusRead> {
  if (!seen.running || seen.rows.length === 0) return { rows: seen.rows, cached: !seen.running }
  let statuses: CodeIndexRepoStatus[]
  try {
    const answer = await callCodeIndex<CodeIndexRepoStatus[]>(env, { orgId: target.orgId, workspaceId: target.workspaceId }, 'codebaseIndex:status', [], {
      timeoutMs: STATUS_TIMEOUT_MS,
      actingFor: { userId: target.userId },
    })
    statuses = Array.isArray(answer) ? answer : []
  } catch (err) {
    if (!(err instanceof RunnerCallError)) throw err
    log.info('The runner did not answer the code index status: the kept one is answered', { event: 'code_index.status_cached', reason: err.reason })
    return { rows: seen.rows, cached: true }
  }
  const at = new Date(env.now())
  const rows = await env.db.withOrg(
    target.orgId,
    async (tx) => {
      await lockRepositoryRows(tx, target.workspaceId)
      for (const row of seen.rows) {
        const s = statuses.find((x) => typeof x?.repository === 'string' && x.repository.toLowerCase() === row.fullName.toLowerCase())
        if (s) await keepStatus(tx, target.workspaceId, row.repositoryId, keptStatus(s), at, { clearPending: false })
      }
      return (await indexRows(tx, target.workspaceId)).filter((r) => !r.removed)
    },
    { userId: target.userId, name: 'code_index.status_keep' },
  )
  return { rows, cached: false }
}
