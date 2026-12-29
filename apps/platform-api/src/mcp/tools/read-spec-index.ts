/**
 * `read_spec_index` (DOC-7): the specification of a project as people read it: the folders in order, what belongs in each, and the
 * specs and documents in them with their numbers; with `headings`, the headings of each document. An agent reads it before it writes
 * a new spec, to find the one that covers the matter already and the folder a new one goes in.
 *
 * The person's `document.read` applies. Somebody with a part of the project reads their part, without numbers. While the kill switch
 * `specs.folders` is off the tool is not listed, and a call says so.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { agentIndex, indexLine } from '../../specs/folders/for-agent.ts'
import { FOLDERS_FLAG, headingsOf } from '../../specs/folders/service.ts'
import { McpToolFailure } from '../errors.ts'
import { countFeatures } from '../project-documents.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, findOne, findVisibleProject, inOrg, noteScope, organisationsOf, PART_ONLY, requireScope, seesPart } from './lookup.ts'

export const FOLDERS_OFF = 'The folders of the specification are turned off for now in this organisation: list_spec_documents lists the specs.'

export const isFolderTool = (name: string): boolean => name === 'read_spec_index' || name === 'propose_structure'
export const folderToolsOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean => deps.app.flags.isEnabled(FOLDERS_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

export const readSpecIndexTool = defineSpecsTool('read_spec_index', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => folderToolsOn(deps, ctx, o.id))
  if (orgs.length === 0) throw new McpToolFailure('feature_disabled', FOLDERS_OFF, { flag: FOLDERS_FLAG })
  const { org, hit } = await findOne(deps, ctx, orgs, 'read_spec_index', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  noteScope(ctx, org, hit.id)
  const read = await inOrg(deps, ctx, org, 'read_spec_index', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: hit.id })
    const partial = await seesPart(tx, ctx, hit.id)
    const index = await agentIndex(tx, hit.id, partial, input.folder?.toLowerCase() ?? null)
    if (!index) throw new McpToolFailure('not_found', `The folder ${input.folder} is not in the project ${hit.key}. Call read_spec_index without folder for the folders that are there.`)
    const documents = input.headings ? index.parts.flatMap((p) => p.documents.filter((d) => d.kind !== 'contract').map((d) => d.id)).slice(0, SPECS_MCP_LIMITS.indexHeadingDocuments) : []
    const headings = documents.length > 0 ? new Map((await headingsOf(tx, hit.id, documents)).documents.map((d) => [d.documentId, d])) : null
    const features = input.folder === undefined ? await countFeatures(tx, hit.id) : 0
    return { index, headings, partial, features }
  })
  const { index, headings, partial, features } = read
  const shown = new Set(index.parts.slice(0, SPECS_MCP_LIMITS.indexParts).map((p) => p.id))
  const moreParts = index.parts.length - shown.size
  const parts = index.parts.filter((p) => shown.has(p.id)).map((p) => ({
    ...p,
    documents: p.documents.slice(0, 40).map((d) => {
      const h = headings?.get(d.id)
      return { ...d, ...(h ? { headings: h.headings.map(({ level, text }) => ({ level, text })), ...(h.more > 0 ? { more: h.more } : {}) } : {}) }
    }),
  }))
  const byId = new Map(parts.map((p) => [p.id, p]))
  const lines: string[] = []
  let isLoose = false
  for (const row of index.rows) {
    if ('folder' in row) {
      lines.push(`${indexLine(row)} [folder ${row.folder.id}]`)
      continue
    }
    const part = byId.get(row.part.id)
    if (!part) continue
    if (part.folder === null && !isLoose) {
      isLoose = true
      lines.push('In no folder:')
    }
    lines.push(`${indexLine(row)} [${part.documents.map((d) => `${d.kind} ${d.id}`).join(', ')}]`)
    for (const d of part.documents) {
      if (!d.headings) continue
      if (part.kind === 'spec') lines.push(`    ${d.kind}:`)
      for (const h of d.headings) lines.push(`    ${'#'.repeat(h.level)} ${h.text.replace(/\s+/g, ' ')}`)
      if (d.more) lines.push(`    … and ${d.more} more headings`)
    }
  }
  const text = [
    lines.length === 0 ? `The project ${hit.key} has no folders, specs or documents yet.` : `The index of ${hit.key}${input.folder ? ' (one folder)' : ''}:`,
    ...lines,
    ...(moreParts > 0 ? [`… and ${moreParts} more specs and documents: ask for one folder.`] : []),
    ...(index.folders.length === 0 && index.parts.length > 0 ? ['The specification has no folders yet.'] : []),
    ...(features > 0 ? [`${features === 1 ? 'One feature document says' : `${features} feature documents say`} what the product does today: list_spec_documents with kind feature names ${features === 1 ? 'it' : 'them'}.`] : []),
    ...(partial ? [PART_ONLY] : []),
  ].join('\n')
  return { result: { numbered: !partial, folders: index.folders, parts, moreParts } as never, text }
})
