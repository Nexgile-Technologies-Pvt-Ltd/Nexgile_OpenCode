/**
 * What Git servers said about a person, in their own export (CTL-5): `git-repository-rights.json`, only when a server was asked for them. A repository
 * that they may not read is there by its id alone: its name is not for them. An organisation's export has none of it: the server has it, and says it again.
 */
import { type ExportPartContext, registerExportPart } from '../../privacy/index.ts'

const PART = 'repository_rights'

interface Server {
  server: string
  account: string | null
  askedAt: Date | null
  triedAt: Date
  problem: string | null
}

interface Right {
  server: string
  repositoryId: string
  fullName: string | null
  mayRead: boolean
  askedAt: Date
}

export async function personalRights(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('repository_rights.export_orgs')<{ id: string }>`
      select m.org_id as id from memberships m join organizations o on o.id = m.org_id where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'repository_rights.export_orgs' },
  )
  const mine: object[] = []
  for (const { id: orgId } of orgs) {
    const { servers, rights } = await ctx.db.withOrg(
      orgId,
      async (tx) => ({
        servers: await tx.named('repository_rights.export_servers')<Server>`
          select base_url as server, account, asked_at as "askedAt", tried_at as "triedAt", problem from repository_rights_looks where org_id = ${orgId} and user_id = ${ctx.userId} order by base_url`,
        rights: await tx.named('repository_rights.export_rights')<Right>`
          select x.base_url as server, x.repository_id as "repositoryId", case when x.can_read then r.full_name end as "fullName", x.can_read as "mayRead", x.asked_at as "askedAt"
          from repository_rights x join repositories r on r.org_id = x.org_id and r.id = x.repository_id where x.org_id = ${orgId} and x.user_id = ${ctx.userId} order by x.base_url, x.repository_id`,
      }),
      { name: 'repository_rights.export' },
    )
    mine.push(...servers.map((s) => ({ orgId, ...s, repositories: rights.filter((r) => r.server === s.server).map(({ server: _, ...r }) => r) })))
  }
  if (mine.length === 0) return
  ctx.archive.addRedactedJson('git-repository-rights.json', mine)
  ctx.count('repositoryRights', mine.length)
}

let isRegistered = false

/** Once in a process (main.ts, at the start of the worker). */
export function registerRepositoryRightsExportPart(): void {
  if (isRegistered) return
  registerExportPart('personal', PART, personalRights)
  isRegistered = true
}
