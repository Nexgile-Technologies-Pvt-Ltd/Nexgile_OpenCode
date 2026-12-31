/**
 * `pull-request-files-read.json` in the export of a person's data (PRQ-4): the files of pull requests that they marked as read. What we keep of the pull requests
 * themselves is a copy of what the Git host has, and is no part of an export.
 */
import { type ExportPartContext, registerExportPart } from '../privacy/index.ts'

export const PULL_REQUESTS_EXPORT_PART = 'pull_requests'
const FILE = 'pull-request-files-read.json'
const PAGE = 1_000

interface Read {
  pullRequestId: string
  repositoryId: string
  number: number
  url: string
  path: string
  at: Date
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('pull_requests.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'pull_requests.export_orgs' },
  )
  const mine: object[] = []
  for (const { id: orgId } of orgs) {
    for (let after: Read | null = null; ; ) {
      const rows: Read[] = await ctx.db.withOrg(
        orgId,
        (tx) => tx.named('pull_requests.export_mine')<Read>`
          select f.pull_request_id as "pullRequestId", p.repository_id as "repositoryId", p.number, p.url, f.path, f.read_at as at from pull_request_read_files f join pull_requests p on p.org_id = f.org_id and p.id = f.pull_request_id
          where f.org_id = ${tx.orgId} and f.user_id = ${ctx.userId} and (${after?.pullRequestId ?? null}::uuid is null or (f.pull_request_id, f.path) > (${after?.pullRequestId ?? null}::uuid, ${after?.path ?? null}))
          order by f.pull_request_id, f.path limit ${PAGE}`,
        { name: 'pull_requests.export_mine' },
      )
      mine.push(...rows.map(({ pullRequestId: _, at, ...file }) => ({ orgId, ...file, readAt: at.toISOString() })))
      if (rows.length < PAGE) break
      after = rows.at(-1)!
    }
  }
  ctx.archive.addRedactedJson(FILE, mine)
  ctx.count('pullRequestFilesRead', mine.length)
}

let isRegistered = false

/** Once in a process (main.ts, at the start of the worker). */
export function registerPullRequestExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', PULL_REQUESTS_EXPORT_PART, minePart)
  isRegistered = true
}
