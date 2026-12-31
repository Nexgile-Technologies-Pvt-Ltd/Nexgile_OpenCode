/**
 * `list_spec_documents` (HND-01 step 4): a project's live specs (most recently changed first), or one, with their
 * documents (id, kind, revision, whether approved, last change), so an agent can pick the one to read.
 *
 * GRN-4.1: the text also gives the address of a document's page (`…/s/<spec>/<kind>`), with one of the list's own as an
 * example, so an agent that links a document (a review's Conflict comment) copies it rather than building one: models
 * wrote a document id, a host of their own or `//o/…` instead. The project's own documents have pages too: a review
 * that found two documents apart said that these have no address.
 *
 * QAL: after the specs come the project's own documents (features in the order of their tree, product, steering and
 * system design documents), which skills and prompts always sent the agent here for. A page at a time: 500 specs and 400
 * features are more than a model reads at once. `kind` and `query` narrow both; `total` counts what they leave.
 *
 * DPH-6: each page of requirements says how complete it is (`depth`): its requirements and criteria, and its cases without an answer, so an
 * agent finds the page that needs it most without reading them all. The numbers are the ones of the page's own bar and of the tree.
 *
 * BIG-1: `under` names the features below one, on every level: the list of documents of a question says of a large tree only how many there are.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import type { PageDepth } from '@nexgile/platform-client'
import { countFresh } from '../../specs/depth/fresh.ts'
import { pageDepths } from '../../specs/depth/numbers.ts'
import { fullDepthOn } from '../../specs/full-depth.ts'
import { casesSentence } from '../../specs/requirement-cases/note.ts'
import { McpToolFailure } from '../errors.ts'
import { projectDocumentsNamed } from '../project-documents.ts'
import { countSpecsNamed, projectDocumentsOf, specDocumentsOf } from '../reads.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, documentUrl, findOne, findSpec, findVisibleProject, inOrg, organisationsOf, PART_ONLY, projectUrl, requireScope, seesPart } from './lookup.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const listSpecDocumentsTool = defineSpecsTool('list_spec_documents', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'list_spec_documents', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const offset = Number(input.cursor ?? 0)
  const limit = input.limit ?? SPECS_MCP_LIMITS.documentsPageDefault
  const words = (input.query ?? '').toLowerCase().split(/\s+/).filter((w) => w !== '')
  const page = await inOrg(deps, ctx, found.org, 'list_spec_documents', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: found.hit.id })
    let specId: string | null = null
    if (input.spec !== undefined) {
      const spec = await findSpec(tx, found.hit.id, input.spec)
      if (!spec) throw new McpToolFailure('not_found', `The project ${found.hit.key} has no spec ${input.spec}.`)
      specId = spec.id
    }
    let underId: string | null = null
    if (input.under !== undefined) {
      underId = UUID.test(input.under) ? input.under.toLowerCase() : ((await projectDocumentsNamed(tx, found.hit.id, 'feature', input.under.toLowerCase()))[0]?.id ?? null)
      const known = underId !== null && (await projectDocumentsOf(tx, found.hit.id, { kind: 'feature' })).some((d) => d.id === underId)
      if (!known) throw new McpToolFailure('not_found', `The project ${found.hit.key} has no feature ${input.under}.`)
    }
    const filter = { specId, kind: underId === null ? input.kind : 'feature', words, underId }
    // no spec is below a feature
    const count = underId === null ? await countSpecsNamed(tx, found.hit.id, filter) : 0
    const specs = offset < count ? await specDocumentsOf(tx, found.hit.id, filter, { offset, limit }) : []
    const documents = specId === null ? await projectDocumentsOf(tx, found.hit.id, filter) : []
    const from = Math.max(0, offset - count)
    return { specs, documents: documents.slice(from, from + limit - specs.length), total: { specs: count, documents: documents.length }, isPart: await seesPart(tx, ctx, found.hit.id) }
  })
  const { specs, total } = page
  const isCounted = specs.some((s) => s.documents.some((d) => d.kind === 'requirements')) || page.documents.some((d) => d.kind === 'feature')
  const depths: ReadonlyMap<string, PageDepth> =
    isCounted && fullDepthOn(deps.app.flags, found.org.id, ctx.principal.userId)
      ? await countFresh(deps.app.db, { orgId: found.org.id, projectId: found.hit.id, userId: ctx.principal.userId, name: 'mcp.list_spec_documents.depth' }, (tx) => pageDepths(tx, found.hit.id))
      : new Map()
  const depthOf = (id: string) => {
    const depth = depths.get(id)
    return depth ? { depth } : {}
  }
  const said = (depth: PageDepth | undefined) => (depth === undefined ? '' : `, ${depth.requirements === 0 ? 'no requirement yet' : casesSentence(depth)}`)
  const end = offset + specs.length + page.documents.length
  const all = total.specs + total.documents
  const nextCursor = specs.length + page.documents.length > 0 && end < all ? String(end) : null
  const result = {
    specs: specs.map((s) => ({
      spec: { slug: s.spec.slug, title: s.spec.title, type: s.spec.type },
      documents: s.documents.map((d) => ({ id: d.id, kind: d.kind, ...(d.name !== null ? { name: d.name } : {}), revision: d.revision, approved: d.approved, updatedAt: d.updatedAt.toISOString(), ...depthOf(d.id) })),
    })),
    documents: page.documents.map(({ parentId, updatedAt, ...d }) => ({ ...d, parent: parentId, updatedAt: updatedAt.toISOString(), ...depthOf(d.id) })),
    total,
    nextCursor,
  }
  const lines = result.specs.map((s) => `- **${s.spec.slug}** ${s.spec.title}: ${s.documents.map((d) => `${d.kind}${d.name ? ` ${d.name}` : ''} (\`${d.id}\`${d.approved ? ', approved' : ''}${said(d.depth)})`).join(', ') || 'no documents'}`)
  const own = result.documents.map((d) => `- ${d.kind} **${d.name}** ${d.title} (\`${d.id}\`${d.approved ? ', approved' : ''}${d.parent ? `, under \`${d.parent}\`` : ''}${said(d.depth)})`)
  const first = result.specs.find((s) => s.documents.length > 0)
  // DSI-1: an API contract's page has its file name too
  const example = first?.documents[0]
  const contracts = result.specs.some((s) => s.documents.some((d) => d.kind === 'contract')) ? ' (an API contract: `/s/<spec>/contract/<file name>`)' : ''
  const base = projectUrl(deps, found.org.slug, found.hit.key)
  const ofProject = "A document of the project itself has its own page: `/product/<name>` (product and steering), `/features/<name>` or `/design/<name>`"
  const link = first && example
    ? `Link a document with its page's address, \`${base}/s/<spec>/<kind>\`${contracts}; for example \`${documentUrl(deps, found.org.slug, found.hit.key, first.spec.slug, example.kind, example.id, example.name)}\`. ${ofProject} in place of \`/s/<spec>/<kind>\`.`
    : own.length > 0
      ? `${ofProject} after \`${base}\`.`
      : null
  const narrowed = input.kind !== undefined || words.length > 0
  const text = [
    ...(all === 0 ? [input.under !== undefined && words.length === 0 ? `No feature is below ${input.under}.` : narrowed ? `The project ${found.hit.key} has no such spec or document.` : `The project ${found.hit.key} has no specs.`] : []),
    ...(all > 0 && lines.length + own.length === 0 ? ['Nothing more to show.'] : []),
    ...(lines.length > 0 ? [`Specs of ${found.hit.key}:`, ...lines] : []),
    ...(own.length > 0 ? [...(lines.length > 0 ? [''] : []), `Documents of ${found.hit.key} itself:`, ...own] : []),
    ...(nextCursor !== null ? ['', `This is ${offset + 1} to ${end} of ${all}: ${total.specs} ${total.specs === 1 ? 'spec' : 'specs'} and ${total.documents} ${total.documents === 1 ? 'document' : 'documents'} of the project itself. Call again with cursor ${nextCursor} for more, or narrow it with kind, under or query.`] : []),
    ...(page.isPart ? ['', PART_ONLY] : []),
    ...(link ? ['', link] : []),
  ].join('\n')
  return { result, text }
})
