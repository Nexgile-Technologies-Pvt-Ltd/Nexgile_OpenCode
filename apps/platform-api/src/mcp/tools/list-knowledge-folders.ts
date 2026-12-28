/**
 * `list_knowledge_folders` (KB-2): the knowledge folders of a project (or of the organisation's own files without
 * `project`), parents first, each with its id and path, and the files and notes (at most 200, by name) with the
 * folder each is in, so an agent can propose a reorganisation (`propose_move` with `knowledgeFile` or
 * `knowledgeFolder`). A project's list says how many files of the organisation count there too, so that an agent does not
 * take a project without files of its own for one without knowledge. The person's `knowledge.read` applies, as in the web app: a project without it is not found.
 * KNW-2: a page that has others below it is told with its folder (`pageId`), and is listed where it stands, not in itself.
 * While the kill switch `specs.knowledge` is off, nothing is found. Names are people's text: the tool's description
 * tells the client to treat them as data.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { knowledgeActionsAt } from '../../knowledge/authz.ts'
import { listFolders } from '../../knowledge/folders.ts'
import { countsIn } from '../../knowledge/shared/rule.ts'
import { McpToolFailure } from '../errors.ts'
import { workProjectOf } from '../work-project.ts'
import { defineSpecsTool } from './define.ts'
import { findOne, findVisibleProject, inOrg, noteScope, organisationsOf, requireScope } from './lookup.ts'

/** One line of text. */
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

export const listKnowledgeFoldersTool = defineSpecsTool('list_knowledge_folders', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const on = (orgId: string) => deps.app.flags.isEnabled('specs.knowledge', { orgId, userId: ctx.principal.userId })
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => on(o.id))
  const where = input.project === undefined ? 'The organisation' : `The project ${input.project}`
  let place: { org: (typeof orgs)[number]; project: { id: string; key: string; name: string } | null }
  if (input.project !== undefined) {
    const ref = input.project
    const found = await findOne(deps, ctx, orgs, 'list_knowledge_folders', where, (tx) => findVisibleProject(deps, tx, ctx.actor, ref))
    place = { org: found.org, project: found.hit }
  } else {
    if (orgs.length !== 1) throw new McpToolFailure('invalid_input', orgs.length === 0 ? 'No organisation of yours has knowledge files turned on.' : 'organisation: give the organisation (you belong to more than one), or a project.')
    place = { org: orgs[0]!, project: null }
  }
  const projectId = place.project?.id ?? null
  noteScope(ctx, place.org, projectId)
  const listed = await inOrg(deps, ctx, place.org, 'list_knowledge_folders', async (tx) => {
    if (!(await knowledgeActionsAt(tx, ctx.principal.userId, projectId))?.has('knowledge.read')) return null
    // SRC-8: of the organisation's files, an agent that works in a project is told of those that count there
    const inProject = projectId === null ? await workProjectOf(tx, ctx) : null
    const folders = await listFolders(tx, projectId, inProject)
    const files = await tx.named('mcp.list_knowledge_folders.files')<{ id: string; name: string; folderId: string | null }>`
      select f.id, f.name, f.folder_id as "folderId" from knowledge_files f
      where f.org_id = ${tx.orgId} and f.project_id is not distinct from ${projectId}::uuid and f.status <> 'deleted' and ${countsIn(tx, inProject)}
      order by f.name, f.id limit ${SPECS_MCP_LIMITS.knowledgeFolderFiles + 1}`
    const [beside] = projectId === null
      ? [{ n: 0 }]
      : await tx.named('mcp.list_knowledge_folders.organisation')<{ n: number }>`
          select count(*)::int as n from knowledge_files f where f.org_id = ${tx.orgId} and f.project_id is null and f.status <> 'deleted' and ${countsIn(tx, projectId)}`
    return { folders, files, organisationFiles: beside?.n ?? 0 }
  })
  if (!listed) throw new McpToolFailure('not_found', `${where} was not found, or you cannot open its knowledge files.`)
  const byId = new Map(listed.folders.map((f) => [f.id, f]))
  const pathOf = (id: string): string[] => {
    const path: string[] = []
    const seen = new Set<string>()
    for (let at = byId.get(id); at && !seen.has(at.id); at = at.parentId ? byId.get(at.parentId) : undefined) {
      seen.add(at.id)
      path.unshift(at.name)
    }
    return path
  }
  // the page itself is not one of those below it
  const folders = listed.folders.map((f) => ({ id: f.id, name: f.name, parentId: f.parentId, ...(f.pageId ? { pageId: f.pageId } : {}), path: pathOf(f.id), fileCount: f.fileCount - (f.pageId ? 1 : 0), folderCount: f.folderCount }))
  const files = listed.files.slice(0, SPECS_MCP_LIMITS.knowledgeFolderFiles).map((f) => {
    const own = f.folderId === null ? undefined : byId.get(f.folderId)
    return own?.pageId === f.id ? { ...f, folderId: own.parentId } : f
  })
  const moreFiles = listed.files.length > SPECS_MCP_LIMITS.knowledgeFolderFiles
  const { organisationFiles } = listed
  const result = { project: place.project, folders, files, moreFiles, organisationFiles }
  const of = place.project ? place.project.key : `the organisation ${place.org.slug}`
  const folderLines = folders.map((f) => `${'  '.repeat(f.path.length - 1)}- **${flat(f.name)}** (folder ${f.id}${f.pageId ? `, with the page ${f.pageId}` : ''}; ${f.fileCount} file${f.fileCount === 1 ? '' : 's'}, ${f.folderCount} folder${f.folderCount === 1 ? '' : 's'})`)
  const fileLines = files.map((f) => `- ${flat(f.name)} (file ${f.id})${f.folderId && byId.has(f.folderId) ? ` in ${flat(pathOf(f.folderId).join(' / '))}` : ''}`)
  const text = [
    folders.length > 0 ? `Knowledge folders of ${of}:\n${folderLines.join('\n')}` : `${of} has no knowledge folders yet.`,
    files.length > 0 ? `Files and notes${moreFiles ? ` (the first ${files.length} by name)` : ''}:\n${fileLines.join('\n')}` : place.project ? 'No knowledge files or notes of its own.' : 'No knowledge files or notes.',
    ...(organisationFiles > 0 ? [`${organisationFiles === 1 ? '1 file of the organisation counts' : `${organisationFiles} files of the organisation count`} in ${of} too: call list_knowledge_folders without project to list ${organisationFiles === 1 ? 'it' : 'them'}.`] : []),
  ].join('\n\n')
  return { result, text }
})
