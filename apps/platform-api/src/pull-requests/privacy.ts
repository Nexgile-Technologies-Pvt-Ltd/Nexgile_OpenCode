/**
 * In the export of a person's data (PRQ-4): `pull-request-files-read.json`, the files of pull requests that they marked as read, and
 * `pull-request-explanations.json`, the pull requests that they had a model explain. What we keep of the pull requests
 * themselves is a copy of what the Git host has, and is no part of an export.
 */
import { type ExportPartContext, registerExportPart } from '../privacy/index.ts'

export const PULL_REQUESTS_EXPORT_PART = 'pull_requests'
const READ_FILE = 'pull-request-files-read.json'
const ASKED_FILE = 'pull-request-explanations.json'
const PAGE = 1_000

interface Read {
  pullRequestId: string
  repositoryId: string
  number: number
  url: string
  path: string
  at: Date
}

interface Asked {
  id: string
  repositoryId: string
  number: number
  url: string
  at: Date
}

async function minePart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('pull_requests.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'pull_requests.export_orgs' },
  )
  const read: object[] = []
  const asked: object[] = []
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
      read.push(...rows.map(({ pullRequestId: _, at, ...file }) => ({ orgId, ...file, readAt: at.toISOString() })))
      if (rows.length < PAGE) break
      after = rows.at(-1)!
    }
    for (let after: string | null = null; ; ) {
      const rows: Asked[] = await ctx.db.withOrg(
        orgId,
        (tx) => tx.named('pull_requests.export_asked')<Asked>`
          select e.id, p.repository_id as "repositoryId", p.number, p.url, e.asked_at as at from pull_request_explanations e join pull_requests p on p.org_id = e.org_id and p.id = e.pull_request_id
          where e.org_id = ${tx.orgId} and e.asked_by = ${ctx.userId} and (${after}::uuid is null or e.id > ${after}::uuid) order by e.id limit ${PAGE}`,
        { name: 'pull_requests.export_asked' },
      )
      asked.push(...rows.map(({ id: _, at, ...of }) => ({ orgId, ...of, askedAt: at.toISOString() })))
      if (rows.length < PAGE) break
      after = rows.at(-1)!.id
    }
  }
  ctx.archive.addRedactedJson(READ_FILE, read)
  ctx.archive.addRedactedJson(ASKED_FILE, asked)
  ctx.count('pullRequestFilesRead', read.length)
  ctx.count('pullRequestExplanationsAsked', asked.length)
}

let isRegistered = false

/** Once in a process (main.ts, at the start of the worker). */
export function registerPullRequestExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', PULL_REQUESTS_EXPORT_PART, minePart)
  isRegistered = true
}
