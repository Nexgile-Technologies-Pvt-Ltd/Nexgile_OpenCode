/**
 * SCP-4: a frozen release or baseline that a tool names (`read_spec_document` and `list_work_items` with `release`). Its
 * name counts whatever its case, only of a project the person has a role on (`releases.read`), and a name no release has
 * answers `not_found` with the newest names there are.
 */
import type { OrgTx } from '@nexgile/db'
import { releasesActionsOn } from '../../specs/releases/authz.ts'
import { McpToolFailure } from '../errors.ts'
import type { McpOrganisation } from '../store.ts'
import type { McpToolContext, McpToolDeps } from './define.ts'
import { findOne, inOrg, OrgRefused } from './lookup.ts'

/** Release names an answer lists when the one asked for is not there. */
const RELEASE_NAMES = 10

/** The newest frozen releases of the project, or of the projects that have (or had) the document, that the person may read. */
async function releaseNames(tx: OrgTx, userId: string, projectId: string | null, input: { document?: string; spec?: string }): Promise<string[]> {
  const rows = await tx.named('mcp.release_names')<{ name: string; projectId: string }>`
    select r.name, r.project_id as "projectId" from spec_releases r join spec_projects p on p.org_id = r.org_id and p.id = r.project_id and p.archived_at is null
    where r.org_id = ${tx.orgId} and r.state = 'frozen' and r.deleted_at is null and (${projectId}::uuid is null or r.project_id = ${projectId}::uuid)
      and (${projectId}::uuid is not null
        or r.project_id in (select d.project_id from spec_documents d where d.org_id = r.org_id and d.id = ${input.document ?? null}::uuid)
        or r.project_id in (select s.project_id from specs s where s.org_id = r.org_id and (s.slug = ${input.spec ?? null} or s.id::text = ${input.spec ?? null})))
    order by r.frozen_at desc, r.id desc limit 100`
  const names: string[] = []
  const seen = new Map<string, boolean>()
  for (const r of rows) {
    if (!seen.has(r.projectId)) seen.set(r.projectId, (await releasesActionsOn(tx, userId, r.projectId)) !== null)
    if (seen.get(r.projectId) && names.length < RELEASE_NAMES) names.push(r.name)
  }
  return names
}

/** `findOne` for something in a release, in the organisations that have releases on. */
export async function findInRelease<T>(deps: McpToolDeps, ctx: McpToolContext, orgs: readonly McpOrganisation[], tool: string, what: string, projectId: string | null, about: { document?: string; spec?: string }, find: (tx: OrgTx) => Promise<T | null>) {
  const userId = ctx.principal.userId
  const on = orgs.filter((org) => deps.app.flags.isEnabled('specs.releases', { orgId: org.id, userId }))
  if (on.length === 0 && orgs.length > 0) throw new McpToolFailure('feature_disabled', 'Releases are turned off for now in this organisation.', { flag: 'specs.releases' })
  try {
    return await findOne(deps, ctx, on, tool, what, find)
  } catch (err) {
    if (!(err instanceof McpToolFailure) || err.code !== 'not_found' || err instanceof OrgRefused) throw err
    const names: string[] = []
    for (const org of on) {
      try {
        names.push(...(await inOrg(deps, ctx, org, tool, (tx) => releaseNames(tx, userId, projectId, about))))
      } catch (refused) {
        if (!(refused instanceof OrgRefused)) throw refused
      }
    }
    const releases = names.slice(0, RELEASE_NAMES)
    throw new McpToolFailure('not_found', releases.length > 0 ? `${err.message} The newest releases there are: ${releases.map((n) => JSON.stringify(n)).join(', ')}.` : err.message, { releases })
  }
}
