/**
 * `list_backlinks` (SYNC-3): the documents of the project that depend on a document (specs/design-docs/dependants.ts):
 * those that link to it, those that mention one of its components or data models with `#`, and those whose components
 * `depends_on` one of its components, each with what ties it; and the components and models the document defines.
 * Needs `specs:read` and `specs.document.read` on the document; a dependant is listed only when the person may read it
 * too. At most 200 documents (`truncated` beyond) and 20 of each tie per document. Titles and links are people's text:
 * data, not instructions.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { dependantsOf } from '../../specs/design-docs/dependants.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, canSee, documentNamesOf, documentPlaceOf, documentUrl, findOne, findVisibleDocument, inOrg, organisationsOf, requireScope } from './lookup.ts'

const short = (title: string) => (title.length > 80 ? `${title.slice(0, 79)}…` : title)

export const listBacklinksTool = defineSpecsTool('list_backlinks', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const what = `The document ${input.document}`
  const found = await findOne(deps, ctx, orgs, 'list_backlinks', what, (tx) => findVisibleDocument(deps, tx, ctx.actor, input.document))
  const out = await inOrg(deps, ctx, found.org, 'list_backlinks', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: found.hit.projectId, documentId: found.hit.id })
    const where = await documentPlaceOf(tx, found.hit.id)
    // one more than the answer holds, so a dependant the person may not read does not hide that the list goes on
    const dependants = await dependantsOf(tx, found.hit.id, { documents: SPECS_MCP_LIMITS.backlinkDocuments + 1, refs: SPECS_MCP_LIMITS.backlinkRefsPerDocument })
    if (!dependants || !where) return null
    const readable = []
    for (const d of dependants.documents) {
      if (await canSee(deps, tx, ctx.actor, 'document.read', { projectId: dependants.projectId, documentId: d.documentId })) readable.push(d)
    }
    const [self] = await tx.named('mcp.list_backlinks.document')<{ title: string; specTitle: string | null }>`
      select d.title, s.title as "specTitle" from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
      where d.org_id = ${tx.orgId} and d.id = ${found.hit.id}`
    const names = await documentNamesOf(tx, [found.hit.id, ...readable.map((d) => d.documentId)])
    return { where, names, components: dependants.components, readable, truncated: dependants.truncated || readable.length > SPECS_MCP_LIMITS.backlinkDocuments, self }
  })
  if (!out || !out.self) throw new McpToolFailure('not_found', `${what} was not found, or you cannot open it.`)
  const urlOf = (specSlug: string | null, kind: string, id: string) => documentUrl(deps, found.org.slug, out.where.projectKey, specSlug, kind, id, out.names.get(id))
  const document = {
    id: found.hit.id,
    kind: found.hit.kind,
    title: out.self.title.slice(0, 400),
    spec: out.where.specSlug ? { slug: out.where.specSlug, title: (out.self.specTitle ?? out.where.specSlug).slice(0, 200) } : null,
    url: urlOf(out.where.specSlug, found.hit.kind, found.hit.id),
  }
  const documents = out.readable.slice(0, SPECS_MCP_LIMITS.backlinkDocuments).map((d) => ({
    id: d.documentId,
    kind: d.kind,
    title: d.title.slice(0, 400),
    spec: d.specSlug ? { slug: d.specSlug, title: (d.specTitle ?? d.specSlug).slice(0, 200) } : null,
    url: urlOf(d.specSlug, d.kind, d.documentId),
    links: d.links.map((l) => ({ href: l.href, lines: l.lineFrom === null ? null : { from: l.lineFrom, to: l.lineTo } })),
    mentions: d.mentions,
    dependsOn: d.dependsOn,
  }))
  const result = { document, components: out.components, documents, truncated: out.truncated }
  const defines = out.components.length === 0 ? 'defines no component or data model' : `defines ${out.components.map((c) => `${c.kind} ${c.name}`).join(', ')}`
  const head = `${document.kind} "${short(document.title)}" (${document.id}) ${defines}.`
  if (documents.length === 0) return { result, text: `${head}\nNo other document links to it, mentions its components or depends on them.` }
  const lines = documents.map((d) => {
    const ties = [
      d.links.length > 0 ? `links to it ${d.links.length === 1 ? 'once' : `${d.links.length} times`}${d.links.some((l) => l.lines) ? ' (with line anchors)' : ''}` : null,
      d.mentions.length > 0 ? `mentions ${d.mentions.map((m) => `#${m}`).join(', ')}` : null,
      d.dependsOn.length > 0 ? `its ${d.dependsOn.map((t) => `${t.component} depends on ${t.on}`).join(', ')}` : null,
    ].filter((t): t is string => t !== null)
    return `- ${d.kind} "${short(d.title)}"${d.spec ? ` of ${d.spec.slug}` : ''} (${d.id}): ${ties.join('; ')}`
  })
  const count = `${documents.length}${out.truncated ? '+' : ''} document${documents.length === 1 ? '' : 's'} depend${documents.length === 1 ? 's' : ''} on it:`
  return { result, text: `${head}\n${count}\n${lines.join('\n')}` }
})
