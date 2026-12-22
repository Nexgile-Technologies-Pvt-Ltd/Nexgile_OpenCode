/**
 * `list_linked_documents` (SYNC-1.1): the documents of a project whose code links point at the given files, or at folders
 * the files are in, from the links SPC-09 stores (specs/design-docs/linking.ts; the database only, no GitHub call). Per
 * document: the links that matched (`file` or `folder`), their line anchor and last checked status, and the given paths
 * each covers; then the given paths no listed document links (`unlinkedPaths`).
 *
 * With `repository` (its id or `owner/name`, connected to the project), only links that point into it count (RPO-1: the
 * repository the link names, else a system design document's own or the project's first connected one), so a path of
 * another repository with the same name does not match. A link that names its repository comes with it (`repository`). Needs `specs:read` and a role on the project (`project.view`), else the
 * project is not found; each document is listed only when the person may read it (`document.read`). A repository that
 * is not connected to the project answers `repository_not_connected`. At most 200 documents (`truncated` beyond), 50
 * links per document and 20 paths named per link (`pathCount` counts them all).
 *
 * SYNC-1.2: without `paths`, every document of the project with code links (into `repository` when given), each with
 * its links (`match: 'link'`, no paths), for the first run of Detect code drift.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { allCodeLinks, linkCovers, linksCovering, normaliseRepoPath, type CoveringLink } from '../../specs/design-docs/linking.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { canSee, documentUrl, findOne, findVisibleProject, inOrg, organisationsOf, requireScope } from './lookup.ts'
import { findVisibleRepository } from './repositories.ts'

interface LinkOut {
  target: string
  /** RPO-1: the repository the link names; left out for a link into the document's own repository. */
  repository?: string
  match: 'file' | 'folder' | 'link'
  lines: { from: number; to: number | null } | null
  status: CoveringLink['status']
  paths: string[]
  pathCount: number
}

/** What makes two links one entry: written differently to the same place (`../../src/a.ts` and `/src/a.ts`), in one repository. */
const entryKey = (l: CoveringLink) => `${l.repository?.toLowerCase() ?? ''}//${l.target}#${l.lineFrom ?? ''}-${l.lineTo ?? ''}`

const placeOf = (l: CoveringLink): Pick<LinkOut, 'target' | 'repository'> => ({ target: l.target, ...(l.repository ? { repository: l.repository } : {}) })

/**
 * The paths each link covers, grouped by document in the links' order: at most `documents` documents, `links` links
 * each and `pathsPerLink` paths named per link; the given paths no listed link covers. Pure.
 */
export function groupCovering(
  links: readonly CoveringLink[],
  paths: readonly string[],
  limits: { documents: number; links: number; pathsPerLink: number } = {
    documents: SPECS_MCP_LIMITS.linkingDocuments,
    links: SPECS_MCP_LIMITS.linkingLinksPerDocument,
    pathsPerLink: SPECS_MCP_LIMITS.linkingPathsPerLink,
  },
): { documents: Array<{ link: CoveringLink; links: LinkOut[] }>; unlinkedPaths: string[]; truncated: boolean } {
  const given = [...new Set(paths.map((p) => normaliseRepoPath(p)).filter((p): p is string => p !== null))]
  const docs = new Map<string, { link: CoveringLink; links: LinkOut[]; seen: Set<string> }>()
  const covered = new Set<string>()
  let truncated = false
  for (const l of links) {
    const hits = given.filter((p) => linkCovers(l.target, p) !== null)
    if (hits.length === 0) continue
    // a path a document past the limit links is still linked
    for (const p of hits) covered.add(p)
    let doc = docs.get(l.documentId)
    if (!doc) {
      if (docs.size >= limits.documents) {
        truncated = true
        continue
      }
      doc = { link: l, links: [], seen: new Set() }
      docs.set(l.documentId, doc)
    }
    const key = entryKey(l)
    if (doc.seen.has(key) || doc.links.length >= limits.links) continue
    doc.seen.add(key)
    doc.links.push({
      ...placeOf(l),
      match: hits.includes(l.target) ? 'file' : 'folder',
      lines: l.lineFrom === null ? null : { from: l.lineFrom, to: l.lineTo },
      status: l.status,
      paths: hits.slice(0, limits.pathsPerLink),
      pathCount: hits.length,
    })
  }
  return { documents: [...docs.values()].map(({ link, links }) => ({ link, links })), unlinkedPaths: given.filter((p) => !covered.has(p)), truncated }
}

/**
 * SYNC-1.2: every code link grouped by document, as `groupCovering` groups them but with no paths (`match: 'link'`): at
 * most `documents` documents (`truncated` when more have links) and `links` links each. Pure.
 */
export function groupAll(
  links: readonly CoveringLink[],
  limits: { documents: number; links: number } = { documents: SPECS_MCP_LIMITS.linkingDocuments, links: SPECS_MCP_LIMITS.linkingLinksPerDocument },
): { documents: Array<{ link: CoveringLink; links: LinkOut[] }>; truncated: boolean } {
  const docs = new Map<string, { link: CoveringLink; links: LinkOut[]; seen: Set<string> }>()
  let truncated = false
  for (const l of links) {
    let doc = docs.get(l.documentId)
    if (!doc) {
      if (docs.size >= limits.documents) {
        truncated = true
        continue
      }
      doc = { link: l, links: [], seen: new Set() }
      docs.set(l.documentId, doc)
    }
    const key = entryKey(l)
    if (doc.seen.has(key) || doc.links.length >= limits.links) continue
    doc.seen.add(key)
    doc.links.push({ ...placeOf(l), match: 'link', lines: l.lineFrom === null ? null : { from: l.lineFrom, to: l.lineTo }, status: l.status, paths: [], pathCount: 0 })
  }
  return { documents: [...docs.values()].map(({ link, links }) => ({ link, links })), truncated }
}

/** The most links read without paths: enough for every listed document's links, and one more document to know it is cut. */
const ALL_LINKS_READ = (SPECS_MCP_LIMITS.linkingDocuments + 1) * SPECS_MCP_LIMITS.linkingLinksPerDocument

export const listLinkedDocumentsTool = defineSpecsTool('list_linked_documents', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = await organisationsOf(deps, ctx, input.organisation)
  const found = await findOne(deps, ctx, orgs, 'list_linked_documents', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const project = found.hit
  const out = await inOrg(deps, ctx, found.org, 'list_linked_documents', async (tx) => {
    let repository: { id: string; fullName: string; connectionId: string } | null = null
    if (input.repository !== undefined) {
      const repo = await findVisibleRepository(deps, tx, ctx.actor, input.repository, project.id)
      if (!repo) throw new McpToolFailure('repository_not_connected', `The repository ${input.repository} is not connected to ${project.key}: get_work_item lists the project's repositories.`)
      repository = { id: repo.id, fullName: repo.fullName, connectionId: repo.connectionId }
    }
    const repositoryId = repository?.connectionId ?? null
    const links =
      input.paths === undefined
        ? await allCodeLinks(tx, { projectId: project.id, repositoryId, limit: ALL_LINKS_READ })
        : await linksCovering(tx, { projectId: project.id, repositoryId, paths: input.paths })
    // documents the person may read (every project role reads the project's documents; a check per document keeps it so)
    const readable = new Set<string>()
    for (const id of new Set(links.map((l) => l.documentId))) {
      if (await canSee(deps, tx, ctx.actor, 'document.read', { projectId: project.id, documentId: id })) readable.add(id)
    }
    return { repository, links: links.filter((l) => readable.has(l.documentId)) }
  })
  const grouped = input.paths === undefined ? { ...groupAll(out.links), unlinkedPaths: [] } : groupCovering(out.links, input.paths)
  const documents = grouped.documents.map(({ link, links }) => ({
    id: link.documentId,
    kind: link.kind,
    title: link.title,
    spec: link.specSlug ? { slug: link.specSlug, title: link.specTitle ?? link.specSlug } : null,
    url: documentUrl(deps, found.org.slug, project.key, link.specSlug, link.kind),
    links,
  }))
  const result = {
    project: { id: project.id, key: project.key, name: project.name },
    repository: out.repository ? { id: out.repository.id, fullName: out.repository.fullName } : null,
    documents,
    unlinkedPaths: grouped.unlinkedPaths,
    truncated: grouped.truncated,
  }
  const lines = documents.map((d) => `- ${d.kind} "${d.title.length > 80 ? `${d.title.slice(0, 79)}…` : d.title}"${d.spec ? ` of ${d.spec.slug}` : ''} (${d.id}): ${d.links.map((l) => `${l.repository ? `${l.repository}//` : ''}${l.target}${l.match === 'folder' ? '/' : ''}`).join(', ')}`)
  const unlinked = grouped.unlinkedPaths.length
  const count = `${documents.length}${grouped.truncated ? '+' : ''} document${documents.length === 1 ? '' : 's'} of ${project.key}`
  const text =
    input.paths === undefined
      ? documents.length === 0
        ? `No document of ${project.key} has code links${out.repository ? ` into ${out.repository.fullName}` : ''}.`
        : `${count} ${documents.length === 1 ? 'has' : 'have'} code links:\n${lines.join('\n')}`
      : documents.length === 0
        ? `No document of ${project.key} links ${input.paths.length === 1 ? 'this file' : 'these files'}.`
        : `${count} link these files:\n${lines.join('\n')}${unlinked > 0 ? `\n\n${unlinked} of the paths no document links (unlinkedPaths).` : ''}`
  return { result, text }
})
