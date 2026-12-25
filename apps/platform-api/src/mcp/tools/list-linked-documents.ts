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
 *
 * RUL-1.2: with `paths`, each document names the rules whose evidence lies in the files (`rules`, from
 * specs/rule-evidence/touched.ts; never the code itself), so that nobody has to find them. A document with evidence and
 * no link that covers the files is listed too, after the others. None while `specs.rule_evidence` is off. At most 100
 * rules per document (`ruleCount` counts them all) and 10 places in the code per rule.
 *
 * RPO-14: with `branch`, a release branch that was pushed to, the documents that describe a release of that branch answer
 * for the paths they link or have rules on (`release` names it), and the documents about the project as it is today answer
 * for the other paths only. Another branch, or while `specs.release_fixes` or `specs.code_releases` is off: these alone.
 */
import { SPECS_MCP_LIMITS, type SpecsMcpToolOutput } from '@nexgile/platform-client/mcp-tools'
import { allCodeLinks, linkCovers, linksCovering, normaliseRepoPath, type CoveringLink } from '../../specs/design-docs/linking.ts'
import { releaseBranchSwitches } from '../../specs/release-fixes/index.ts'
import { branchesOfReleases } from '../../specs/release-fixes/watched.ts'
import { evidenceTouching, type TouchedEvidence } from '../../specs/rule-evidence/touched.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { canSee, documentNamesOf, documentUrl, findOne, findVisibleProject, inOrg, organisationsOf, requireScope } from './lookup.ts'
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

type DocumentOut = SpecsMcpToolOutput<'list_linked_documents'>['documents'][number]
type RuleOut = DocumentOut['rules'][number]
/** What says which document a link or a piece of evidence is of. */
type InDocument = Pick<CoveringLink, 'documentId' | 'kind' | 'title' | 'specSlug' | 'specTitle' | 'releaseId'>

/** What makes two links one entry: written differently to the same place (`../../src/a.ts` and `/src/a.ts`), in one repository. */
const entryKey = (l: CoveringLink) => `${l.repository?.toLowerCase() ?? ''}//${l.target}#${l.lineFrom ?? ''}-${l.lineTo ?? ''}`

const placeOf = (l: CoveringLink): Pick<LinkOut, 'target' | 'repository'> => ({ target: l.target || '.', ...(l.repository ? { repository: l.repository } : {}) })

/** The given paths as links and evidence keep them, each once; ones that are not paths are left out. Pure. */
const normalised = (paths: readonly string[]): string[] => [...new Set(paths.map((p) => normaliseRepoPath(p)).filter((p): p is string => p !== null))]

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
  const given = normalised(paths)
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

/** The rules that evidence is of, by document, each once with its places in the code; `ruleCount` counts those past the limit too. Pure. */
export function groupRules(evidence: readonly TouchedEvidence[]): Map<string, { of: InDocument; rules: RuleOut[]; ruleCount: number }> {
  const docs = new Map<string, { of: InDocument; rules: Map<string, RuleOut> }>()
  for (const e of evidence) {
    let doc = docs.get(e.documentId)
    if (!doc) docs.set(e.documentId, (doc = { of: e, rules: new Map() }))
    let rule = doc.rules.get(e.anchor)
    if (!rule) doc.rules.set(e.anchor, (rule = { id: e.anchor, text: cut(e.anchorText, SPECS_MCP_LIMITS.linkingRuleChars), code: [] }))
    if (rule.code.length >= SPECS_MCP_LIMITS.linkingCodePerRule) continue
    const now = e.nowPath !== null && e.nowFrom !== null && e.nowTo !== null ? { path: e.nowPath, from: e.nowFrom, to: e.nowTo } : null
    rule.code.push({ repository: e.repository, path: e.path, from: e.lineFrom, to: e.lineTo, state: e.state, commit: e.commit, now })
  }
  return new Map([...docs].map(([id, d]) => [id, { of: d.of, rules: [...d.rules.values()].slice(0, SPECS_MCP_LIMITS.linkingRulesPerDocument), ruleCount: d.rules.size }]))
}

/**
 * RPO-14: of the documents of a release branch's releases and those of the default branch, which answer for which path: a
 * path that one of the former speaks of is theirs, any other the latter's. Pure.
 */
export function ofReleaseFirst(links: readonly CoveringLink[], evidence: readonly TouchedEvidence[], paths: readonly string[]): { release: Part; today: Part } {
  const given = normalised(paths)
  const restsOn = (e: TouchedEvidence, p: string) => e.path === p || e.nowPath === p
  const own = { links: links.filter((l) => l.releaseId !== null), evidence: evidence.filter((e) => e.releaseId !== null) }
  const theirs = new Set(given.filter((p) => own.links.some((l) => linkCovers(l.target, p) !== null) || own.evidence.some((e) => restsOn(e, p))))
  const rest = given.filter((p) => !theirs.has(p))
  return {
    release: { ...own, paths: [...theirs] },
    today: { links: links.filter((l) => l.releaseId === null), evidence: evidence.filter((e) => e.releaseId === null && rest.some((p) => restsOn(e, p))), paths: rest },
  }
}

interface Part {
  links: CoveringLink[]
  evidence: TouchedEvidence[]
  paths: string[]
}

/** What the answer's text says of a document's rules: their ids, and which of them a push changed. */
function rulesLine(d: DocumentOut): string {
  if (d.rules.length === 0) return ''
  const names = d.rules.map((r) => `${r.id}${r.code.some((c) => c.state === 'changed') ? ' (code changed)' : r.code.some((c) => c.state === 'gone') ? ' (code gone)' : ''}`)
  const more = d.ruleCount - d.rules.length
  return `${d.links.length > 0 ? '; ' : ''}rules on these lines: ${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}

/** At most `max` UTF-16 units, as the schema counts them, without half an emoji at the end. */
const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…` : text)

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
    const releases = new Map<string, string>()
    const on = releaseBranchSwitches(deps.app)
    if (input.branch !== undefined && input.paths !== undefined && on.watched(found.org.id) && on.releases(found.org.id)) {
      const branches = await branchesOfReleases(tx, project.id, repository ? new Set([repository.id]) : undefined)
      for (const b of branches) if (b.branch === input.branch) for (const r of b.releases) releases.set(r.id, r.name)
    }
    const releaseIds = [...releases.keys()]
    const links =
      input.paths === undefined
        ? await allCodeLinks(tx, { projectId: project.id, repositoryId, limit: ALL_LINKS_READ })
        : await linksCovering(tx, { projectId: project.id, repositoryId, paths: input.paths, releaseIds })
    const evidence =
      input.paths !== undefined && deps.app.flags.isEnabled('specs.rule_evidence', { orgId: found.org.id, userId: ctx.principal.userId })
        ? await evidenceTouching(tx, { projectId: project.id, repositoryId, paths: normalised(input.paths), releaseIds })
        : []
    // documents the person may read (every project role reads the project's documents; a check per document keeps it so)
    const readable = new Set<string>()
    for (const id of new Set([...links, ...evidence].map((l) => l.documentId))) {
      if (await canSee(deps, tx, ctx.actor, 'document.read', { projectId: project.id, documentId: id })) readable.add(id)
    }
    const names = await documentNamesOf(tx, [...readable])
    return { repository, releases, names, links: links.filter((l) => readable.has(l.documentId)), evidence: evidence.filter((e) => readable.has(e.documentId)) }
  })
  let grouped: ReturnType<typeof groupCovering>
  if (input.paths === undefined) grouped = { ...groupAll(out.links), unlinkedPaths: [] }
  else {
    const { release, today } = ofReleaseFirst(out.links, out.evidence, input.paths)
    const [first, then] = [groupCovering(release.links, release.paths), groupCovering(today.links, today.paths)]
    grouped = { documents: [...first.documents, ...then.documents], unlinkedPaths: [...first.unlinkedPaths, ...then.unlinkedPaths], truncated: first.truncated || then.truncated }
    out.evidence = [...release.evidence, ...today.evidence]
  }
  const byRule = groupRules(out.evidence)
  const linked = new Set(grouped.documents.map((d) => d.link.documentId))
  const byRuleOnly = [...byRule].flatMap(([id, { of }]) => (linked.has(id) ? [] : [{ link: of, links: [] as LinkOut[] }]))
  const all = [...grouped.documents, ...byRuleOnly]
  const documents = all.slice(0, SPECS_MCP_LIMITS.linkingDocuments).map(({ link, links }: { link: InDocument; links: LinkOut[] }): DocumentOut => ({
    id: link.documentId,
    kind: link.kind,
    title: link.title,
    spec: link.specSlug ? { slug: link.specSlug, title: link.specTitle ?? link.specSlug } : null,
    ...(link.releaseId && out.releases.has(link.releaseId) ? { release: cut(out.releases.get(link.releaseId)!, 200) } : {}),
    url: documentUrl(deps, found.org.slug, project.key, link.specSlug, link.kind, link.documentId, out.names.get(link.documentId)),
    links,
    rules: byRule.get(link.documentId)?.rules ?? [],
    ruleCount: byRule.get(link.documentId)?.ruleCount ?? 0,
  }))
  // a path a rule rests on is no path that no document speaks of
  const ruled = new Set(out.evidence.flatMap((e) => (e.nowPath === null ? [e.path] : [e.path, e.nowPath])))
  const unlinkedPaths = grouped.unlinkedPaths.filter((p) => !ruled.has(p))
  const result = {
    project: { id: project.id, key: project.key, name: project.name },
    repository: out.repository ? { id: out.repository.id, fullName: out.repository.fullName } : null,
    documents,
    unlinkedPaths,
    truncated: grouped.truncated || all.length > documents.length,
  }
  const lines = documents.map((d) => `- ${d.kind} "${d.title.length > 80 ? `${d.title.slice(0, 79)}…` : d.title}"${d.spec ? ` of ${d.spec.slug}` : ''} (${d.id})${d.release ? ` about ${d.release}` : ''}: ${d.links.map((l) => `${l.repository ? `${l.repository}//` : ''}${l.target}${l.match === 'folder' ? '/' : ''}`).join(', ')}${rulesLine(d)}`)
  const unlinked = unlinkedPaths.length
  // RPO-14: which code the documents describe, for the words of a comment
  const about = input.branch !== undefined && documents.some((d) => !d.release) ? `\n\n${documents.some((d) => d.release) ? 'The documents without a release' : 'These documents'} describe the default branch, not ${input.branch}: say so in a comment on one.` : ''
  const count = `${documents.length}${result.truncated ? '+' : ''} document${documents.length === 1 ? '' : 's'} of ${project.key}`
  const text =
    input.paths === undefined
      ? documents.length === 0
        ? `No document of ${project.key} has code links${out.repository ? ` into ${out.repository.fullName}` : ''}.`
        : `${count} ${documents.length === 1 ? 'has' : 'have'} code links:\n${lines.join('\n')}`
      : documents.length === 0
        ? `No document of ${project.key} links ${input.paths.length === 1 ? 'this file' : 'these files'}.`
        : `${count} ${documents.length === 1 ? 'links' : 'link'} these files:\n${lines.join('\n')}${unlinked > 0 ? `\n\n${unlinked} of the paths no document links (unlinkedPaths).` : ''}${about}`
  return { result, text }
})
