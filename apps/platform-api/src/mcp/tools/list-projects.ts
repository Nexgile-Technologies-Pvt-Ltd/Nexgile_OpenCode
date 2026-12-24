/**
 * `list_projects` (HND-01 step 4): the spec projects the person can view (SPC-01's project list: an organisation owner
 * or admin sees every project, anyone else the organisation-wide ones and those they are a member of), programmes
 * (SGN-4) among them, in the named
 * organisation or in all of theirs, with their role in each; at most 200.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { listViewableProjects } from '../../specs/reads.ts'
import { defineSpecsTool } from './define.ts'
import { inOrg, noteScope, OrgRefused, organisationsOf, requireScope } from './lookup.ts'

export const listProjectsTool = defineSpecsTool('list_projects', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  if (orgs.length === 1) noteScope(ctx, orgs[0]!)
  const projects: Array<{ organisation: string; id: string; key: string; name: string; myRole: 'owner' | 'admin' | 'editor' | 'commenter' | 'viewer'; kind?: 'programme' }> = []
  const refused: string[] = []
  for (const org of orgs) {
    const room = SPECS_MCP_LIMITS.projects - projects.length
    if (room <= 0) break
    try {
      const page = await inOrg(deps, ctx, org, 'list_projects', (tx) => listViewableProjects(tx, ctx.principal.userId, org.role, { limit: room }, { programmes: true }))
      for (const p of page.items) projects.push({ organisation: org.slug, id: p.project.id, key: p.project.key, name: p.project.name, myRole: p.myRole, ...(p.project.kind === 'programme' ? { kind: p.project.kind } : {}) })
    } catch (err) {
      // an organisation whose gate refuses is left out of a search of all of them, and the answer says why
      if (!(err instanceof OrgRefused) || input.organisation !== undefined) throw err
      refused.push(err.message)
    }
  }
  const text =
    projects.length === 0
      ? 'You can view no spec projects here.'
      : [`${projects.length} project${projects.length === 1 ? '' : 's'}:`, ...projects.map((p) => `- **${p.key}** ${p.name} (${p.kind ? 'programme, ' : ''}${p.organisation}, ${p.myRole})`)].join('\n')
  return { result: { projects }, text: [text, ...(refused.length > 0 ? ['', 'Left out:', ...refused.map((why) => `- ${why}`)] : [])].join('\n') }
})
