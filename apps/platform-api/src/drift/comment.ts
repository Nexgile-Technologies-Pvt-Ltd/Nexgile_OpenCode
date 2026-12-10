/**
 * The optional pull request comment of drift checks (SAG-06 step 5): when the project's `drift_comment` is on and the
 * repository is private, one comment per pull request, starting with the hidden marker `<!-- nexgile-drift-check -->`,
 * holds the latest check's summary; each later check updates it in place (GitHub's issue comment routes, with the
 * `drift_check` installation token, which has issues write). Never on a public repository, whatever the setting says.
 *
 * It is the `comment` op of `drift.github_write`, enqueued once the completed check run reached GitHub
 * (`setAfterCompleted`). Its errors end in `staleAfterFailure` as the check run's writes do.
 */
import type { OrgTx } from '@nexgile/db'
import type { JobContext } from '../jobs/registry.ts'
import type { DriftEnv } from './env.ts'
import { detailsUrlOf, enqueueGitHubWrite, forGitHub, staleAfterFailure } from './github-writes.ts'
import { readDriftSettings } from './settings.ts'
import { readCheck, shownStatus, type DriftCheckRow } from './store.ts'
import { COMMENT_MARKER, commentBody, driftVerdictOutput } from './summary.ts'

/** Pages of 100 comments read to find ours (a pull request with more gets a new comment). */
const COMMENT_PAGES = 10

/** Whether a completed check gets the comment: a verdict (not a reason), a private repository, the setting on. */
export function wantsComment(row: Pick<DriftCheckRow, 'repositoryPrivate' | 'reason' | 'counts' | 'status' | 'staleFrom'>, commentSetting: boolean): boolean {
  return commentSetting && row.repositoryPrivate && row.reason === null && row.counts !== null && shownStatus(row) === 'completed'
}

/** After the completed state reached GitHub: the comment, when the check wants one. */
export async function afterDriftCompleted(_env: DriftEnv, tx: OrgTx, row: DriftCheckRow): Promise<void> {
  const settings = await readDriftSettings(tx, row.projectId)
  if (!settings || !wantsComment(row, settings.comment)) return
  await enqueueGitHubWrite(tx, row.id, 'comment', `completed:${row.jobId ?? row.id}:${row.completedAt?.getTime() ?? 0}`)
}

interface IssueComment {
  id: number
  body?: string | null
  user?: { login?: string } | null
}

/** The `comment` op of `drift.github_write`. */
export async function writeDriftComment(env: DriftEnv, ctx: Pick<JobContext, 'attempt' | 'maxAttempts'>, orgId: string, first: DriftCheckRow): Promise<void> {
  const tokens = env.github.tokens
  if (!tokens || !first.repositoryPrivate) return
  const repo = await env.db.withOrg(
    orgId,
    async (tx) => (await tx.named('drift.comment_repository')<{ installationId: string | null; removed: boolean }>`
      select installation_id as "installationId", removed_at is not null as removed from repositories where org_id = ${tx.orgId} and id = ${first.repositoryId}`)[0] ?? null,
    { name: 'drift.comment_repository' },
  )
  if (!repo || repo.removed || !repo.installationId) return
  let op = 'comment_create'
  try {
    const token = (await tokens.installationToken({ orgId, installationId: repo.installationId, repositoryIds: [first.repositoryId], permissionSet: 'drift_check', purpose: 'platform' })).token
    const bot = await env.github.botLogin()
    await env.db.withOrg(
      orgId,
      async (tx) => {
        // one comment write per pull request at a time, so two checks never both create one
        await tx.named('drift.comment_lock')`select pg_advisory_xact_lock(hashtextextended(${`drift.comment:${first.repositoryId}:${first.prNumber}`}, 0))`
        const row = await readCheck(tx, first.id)
        const settings = row ? await readDriftSettings(tx, row.projectId) : null
        if (!row || row.status === 'stale' || !settings || !wantsComment(row, settings.comment)) return
        const output = forGitHub(await driftVerdictOutput(env, tx, row, await detailsUrlOf(env, tx, row)))
        const body = commentBody(output)
        const [owner, name] = row.fullName.split('/') as [string, string]
        const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`
        let ours: IssueComment | null = null
        for (let page = 1; page <= COMMENT_PAGES && !ours; page++) {
          const res = await env.github.client.request<IssueComment[]>({ endpoint: 'drift.comment_list', path: `${repoPath}/issues/${row.prNumber}/comments`, query: { per_page: 100, page }, auth: { kind: 'token', token } })
          const list = Array.isArray(res.data) ? res.data : []
          ours = list.find((c) => typeof c.body === 'string' && c.body.startsWith(COMMENT_MARKER) && (bot === null || c.user?.login === bot)) ?? null
          if (list.length < 100) break
        }
        if (ours) {
          op = 'comment_update'
          await env.github.client.request({ endpoint: 'drift.comment_update', method: 'PATCH', path: `${repoPath}/issues/comments/${ours.id}`, auth: { kind: 'token', token }, json: { body } })
          env.metrics?.githubRequests.inc({ op, status: '200' })
        } else {
          const res = await env.github.client.request<{ id: number }>({ endpoint: 'drift.comment_create', method: 'POST', path: `${repoPath}/issues/${row.prNumber}/comments`, auth: { kind: 'token', token }, json: { body } })
          env.metrics?.githubRequests.inc({ op, status: String(res.status) })
        }
      },
      { name: 'drift.comment' },
    )
  } catch (err) {
    return staleAfterFailure(env, ctx, orgId, first.id, op, err)
  }
}
