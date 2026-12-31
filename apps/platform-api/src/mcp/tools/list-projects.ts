/**
 * `list_projects` (HND-01 step 4): the spec projects the person can view (SPC-01's project list: an organisation owner
 * or admin sees every project, anyone else the organisation-wide ones and those they are a member of), programmes
 * (SGN-4) among them, in the named
 * organisation or in all of theirs, with their role in each; at most 200. With `repositories` each says which code
 * repositories it is connected to: a coding app finds by them the projects of the folder it works in (CWK-1), without
 * telling us which folder that is. It is told too when their organisation does not want that.
 * Of a project the person has a part of (SGN-7) `part` names their features; of one whose system was switched off (RPL-9) `readOnly` is there.
 */
import type { OrgTx } from '@nexgile/db'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { offBy } from '../../cowork/access.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { areasOf } from '../../specs/areas/store.ts'
import { listViewableProjects } from '../../specs/reads.ts'
import { defineSpecsTool } from './define.ts'
import { inOrg, noteScope, OrgRefused, organisationsOf, requireScope } from './lookup.ts'

async function repositoriesOf(tx: OrgTx, projects: string[]): Promise<Map<string, string[]>> {
  const rows = await tx.named('mcp.project_repositories')<{ id: string; names: string[] }>`
    select c.project_id as id, array_agg(r.full_name order by c.created_at, c.id) as names
    from spec_project_repositories c join repositories r on r.id = c.git_repository_id and r.org_id = c.org_id and r.removed_at is null
    where c.org_id = ${tx.orgId} and c.project_id = any(${textArray(projects)}::uuid[])
    group by c.project_id`
  return new Map(rows.map((r) => [r.id, r.names.slice(0, SPECS_MCP_LIMITS.projectRepositories)]))
}

export const listProjectsTool = defineSpecsTool('list_projects', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  if (orgs.length === 1) noteScope(ctx, orgs[0]!)
  const projects: Array<{ organisation: string; id: string; key: string; name: string; myRole: 'owner' | 'admin' | 'editor' | 'commenter' | 'viewer'; kind?: 'programme'; repositories?: string[]; inCowork?: false; part?: string[]; readOnly?: true }> = []
  let isCut = false
  const refused: string[] = []
  for (const org of orgs) {
    const room = SPECS_MCP_LIMITS.projects - projects.length
    if (room <= 0) break
    try {
      const { page, parts, connected, off } = await inOrg(deps, ctx, org, 'list_projects', async (tx) => {
        const page = await listViewableProjects(tx, ctx.principal.userId, org.standing, { limit: room }, { programmes: true })
        const parts = new Map<string, string[]>()
        for (const p of page.items) if (p.isPart) parts.set(p.project.id, (await areasOf(tx, p.project.id, ctx.principal.userId)).map((a) => a.title.slice(0, 200)))
        if (!input.repositories) return { page, parts, connected: null, off: false }
        return { page, parts, connected: await repositoriesOf(tx, page.items.map((p) => p.project.id)), off: (await offBy(deps.app.flags, tx, ctx.principal.userId)) !== null }
      })
      isCut ||= page.nextCursor !== null
      for (const p of page.items) {
        const part = parts.get(p.project.id)
        projects.push({
          organisation: org.slug, id: p.project.id, key: p.project.key, name: p.project.name, myRole: p.myRole, ...(p.project.kind === 'programme' ? { kind: p.project.kind } : {}),
          ...(connected ? { repositories: connected.get(p.project.id) ?? [] } : {}), ...(off ? { inCowork: false as const } : {}),
          ...(part ? { part } : {}), ...(p.switchedOff ? { readOnly: true as const } : {}),
        })
      }
    } catch (err) {
      // an organisation whose gate refuses is left out of a search of all of them, and the answer says why
      if (!(err instanceof OrgRefused) || input.organisation !== undefined) throw err
      refused.push(err.message)
    }
  }
  // SGN-7: who has a part of a project is told so, or the agent says that the project has nothing else
  const roleIn = (p: (typeof projects)[number]) => `${p.myRole}${p.part ? ` of a part: ${p.part.join(', ')}` : ''}${p.readOnly ? ', nobody can change it any more' : ''}`
  const notes = [
    ...(projects.some((p) => p.part) ? ['Of a project with a part, the other tools find what belongs to that part only. Say so when something seems to be missing.'] : []),
    ...(isCut ? [`Only the newest ${SPECS_MCP_LIMITS.projects} are listed. The others are found by their key.`] : []),
  ]
  const text =
    projects.length === 0
      ? 'You can view no spec projects here.'
      : [`${projects.length} project${projects.length === 1 ? '' : 's'}:`, ...projects.map((p) => `- **${p.key}** ${p.name} (${p.kind ? 'programme, ' : ''}${p.organisation}, ${roleIn(p)})${p.repositories?.length ? `: ${p.repositories.join(', ')}` : ''}`)].join('\n')
  return { result: { projects }, text: [text, ...(notes.length > 0 ? ['', ...notes] : []), ...(refused.length > 0 ? ['', 'Left out:', ...refused.map((why) => `- ${why}`)] : [])].join('\n') }
})
