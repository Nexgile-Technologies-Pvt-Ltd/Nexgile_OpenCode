/**
 * `read_spec_document` (HND-01 step 4): a spec document's Markdown as SPC-02 keeps it (`spec_documents.markdown`:
 * accepted text only, a pending suggestion is a mark and not text, SPC-04), by id or by spec and kind, in pages of at
 * most 100,000 characters. Characters are JavaScript's (UTF-16 code units); a page never ends between the two halves
 * of a surrogate pair, so the pages joined are the document.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { getDocument } from '../../specs/reads.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, findOne, findVisibleDocument, findVisibleProject, findVisibleSpecDocument, inOrg, organisationsOf, requireScope } from './lookup.ts'

/** The page of `text` from `offset`, at most `limit` characters, never ending inside a surrogate pair. */
export function pageOf(text: string, offset: number, limit: number): { markdown: string; offset: number; total: number; truncated: boolean } {
  const total = text.length
  const start = Math.min(offset, total)
  let end = Math.min(start + limit, total)
  // a high surrogate as the page's last unit: its low half starts the next page instead
  if (end < total && end > start) {
    const last = text.charCodeAt(end - 1)
    if (last >= 0xd800 && last <= 0xdbff) end -= 1
  }
  return { markdown: text.slice(start, end), offset: start, total, truncated: end < total }
}

export const readSpecDocumentTool = defineSpecsTool('read_spec_document', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  let orgs = await organisationsOf(deps, ctx, input.organisation)
  let projectId: string | null = null
  if (input.document === undefined && input.project !== undefined) {
    const ref = input.project
    const project = await findOne(deps, ctx, orgs, 'read_spec_document', `The project ${ref}`, (tx) => findVisibleProject(deps, tx, ctx.actor, ref))
    orgs = [project.org]
    projectId = project.hit.id
  }
  const what = input.document !== undefined ? `The document ${input.document}` : `The ${input.kind} document of the spec ${input.spec}`
  const found = await findOne(deps, ctx, orgs, 'read_spec_document', what, (tx) =>
    input.document !== undefined
      ? findVisibleDocument(deps, tx, ctx.actor, input.document)
      : findVisibleSpecDocument(deps, tx, ctx.actor, input.spec as string, input.kind as string, projectId),
  )
  const doc = await inOrg(deps, ctx, found.org, 'read_spec_document', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: found.hit.projectId, documentId: found.hit.id })
    return getDocument(tx, found.hit.id)
  })
  if (!doc) throw new McpToolFailure('not_found', `${what} was not found, or you cannot open it.`)
  const page = pageOf(doc.markdown, input.offset ?? 0, input.limit ?? SPECS_MCP_LIMITS.documentPageChars)
  const result = { id: doc.id, kind: doc.kind, revision: doc.revision, ...page }
  const next = page.offset + page.markdown.length
  const text = page.truncated ? `${page.markdown}\n\n_(${page.total - next} more characters: call again with offset ${next}.)_` : page.markdown
  return { result, text: text || '(The document is empty.)' }
})
