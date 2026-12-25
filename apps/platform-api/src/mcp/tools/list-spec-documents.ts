/**
 * `list_spec_documents` (HND-01 step 4): a project's live specs (most recently changed first), or one, with their
 * documents (id, kind, revision, whether approved, last change), so an agent can pick the one to read.
 *
 * GRN-4.1: the text also gives the address of a document's page (`…/s/<spec>/<kind>`), with one of the list's own as an
 * example, so an agent that links a document (a review's Conflict comment) copies it rather than building one: models
 * wrote a document id, a host of their own or `//o/…` instead. The project's own documents have pages too: a review
 * that found two documents apart said that these have no address.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { McpToolFailure } from '../errors.ts'
import { specDocumentsOf } from '../reads.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, documentUrl, findOne, findSpec, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'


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
      documents: s.documents.map((d) => ({ id: d.id, kind: d.kind, ...(d.name !== null ? { name: d.name } : {}), revision: d.revision, approved: d.approved, updatedAt: d.updatedAt.toISOString() })),
    })),
  }
  const lines = result.specs.map((s) => `- **${s.spec.slug}** ${s.spec.title}: ${s.documents.map((d) => `${d.kind}${d.name ? ` ${d.name}` : ''} (\`${d.id}\`${d.approved ? ', approved' : ''})`).join(', ') || 'no documents'}`)
  const first = result.specs.find((s) => s.documents.length > 0)
  // DSI-1: an API contract's page has its file name too
  const example = first?.documents[0]
  const contracts = result.specs.some((s) => s.documents.some((d) => d.kind === 'contract')) ? ' (an API contract: `/s/<spec>/contract/<file name>`)' : ''
  const page = first && example
    ? `Link a document with its page's address, \`${projectUrl(deps, found.org.slug, found.hit.key)}/s/<spec>/<kind>\`${contracts}; for example \`${documentUrl(deps, found.org.slug, found.hit.key, first.spec.slug, example.kind, example.id, example.name)}\`. A document of the project itself has its own page: \`/product/<name>\` (product and steering), \`/features/<name>\` or \`/design/<name>\` in place of \`/s/<spec>/<kind>\`.`
    : null
  const text = lines.length === 0 ? `The project ${found.hit.key} has no specs.` : [`Specs of ${found.hit.key}:`, ...lines, ...(page ? ['', page] : [])].join('\n')
  return { result, text }
})
