/**
 * `list_spec_documents` (HND-01 step 4): a project's live specs (most recently changed first), or one, with their
 * documents (id, kind, revision, whether approved, last change), so an agent can pick the one to read.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { McpToolFailure } from '../errors.ts'
import { specDocumentsOf } from '../reads.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, findOne, findSpec, findVisibleProject, inOrg, organisationsOf, requireScope } from './lookup.ts'


export const listSpecDocumentsTool = defineSpecsTool('list_spec_documents', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'list_spec_documents', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const specs = await inOrg(deps, ctx, found.org, 'list_spec_documents', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: found.hit.id })
    let specId: string | null = null
    if (input.spec !== undefined) {
      const spec = await findSpec(tx, found.hit.id, input.spec)
      if (!spec) throw new McpToolFailure('not_found', `The project ${found.hit.key} has no spec ${input.spec}.`)
      specId = spec.id
    }
    return specDocumentsOf(tx, found.hit.id, specId, SPECS_MCP_LIMITS.specs)
  })
  const result = {
    specs: specs.map((s) => ({
      spec: { slug: s.spec.slug, title: s.spec.title, type: s.spec.type },
      documents: s.documents.map((d) => ({ id: d.id, kind: d.kind, revision: d.revision, approved: d.approved, updatedAt: d.updatedAt.toISOString() })),
    })),
  }
  const lines = result.specs.map((s) => `- **${s.spec.slug}** ${s.spec.title}: ${s.documents.map((d) => `${d.kind} (\`${d.id}\`${d.approved ? ', approved' : ''})`).join(', ') || 'no documents'}`)
  const text = lines.length === 0 ? `The project ${found.hit.key} has no specs.` : [`Specs of ${found.hit.key}:`, ...lines].join('\n')
  return { result, text }
})
