/**
 * RUL-6: where the code of a feature is, for a second look at it: which of the project's repositories to read, and which
 * files and folders of it. An agent job reads one repository, so the one that most of the feature's rules were read from
 * is taken, then the one most of its code links are in; what lies in another one is named as not read.
 *
 * The files are those the rules rest on, where they are now, and what the feature's code links name. A feature without
 * either has the code links of its design documents. Without any the agent looks for the code by the feature's name.
 */
import type { OrgTx } from '@nexgile/db'
import { PROJECT_REPOSITORIES_MAX } from '@nexgile/platform-client'
import { connectedRepositories, readingSplit } from '../agent-jobs/project-repositories.ts'
import { exclusionsOf, readProject, type ProjectLinks } from '../design-docs/coverage.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import { linkedFrom } from '../feature-connected.ts'
import { arrangeFeatures, liveFeatures } from '../feature-tree.ts'
import { RULES } from '../rule-certainty.ts'

/** Lines of code that a rule of the feature rests on, where they are now. */
export interface RuleLines {
  ruleId: string
  /** The project's connection; null for a repository that is not connected (any more). */
  repositoryId: string | null
  repository: string
  path: string
  from: number
  to: number
  text: string | null
}

/** The lines of code of the rules in a feature's text (its rows read up to the text by the caller). Those a push took away are left out. */
export async function linesOfRules(tx: OrgTx, documentId: string): Promise<RuleLines[]> {
  return tx.named('specs.second_look.lines')<RuleLines>`
    select r.id as "ruleId", x.repository_id as "repositoryId", x.repository, coalesce(x.now_path, x.path) as path, coalesce(x.now_line_from, x.line_from) as "from", coalesce(x.now_line_to, x.line_to) as "to",
           coalesce(x.now_lines, x.lines) as text
    from (${RULES(tx, tx.fragment`f.document_id = ${documentId}`)}) r
      join requirement_sources s on s.org_id = ${tx.orgId} and s.document_id = r.document_id and s.anchor = r.anchor and s.kind = 'code' and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null
      join requirement_source_code x on x.org_id = s.org_id and x.source_id = s.id and x.state in ('unchecked', 'checked', 'changed')
    order by r.position, s.created_at, s.id`
}

/** What is known of the code of one feature. */
export interface FeatureCode {
  /** The project's repositories that an agent job can read, in the order they are preferred for it. */
  repositories: ProjectRepository[]
  /** How much of the feature is in each repository, by the connection's id. */
  weight: ReadonlyMap<string, number>
  paths: ReadonlyMap<string, ReadonlySet<string>>
  exportPaths: ProjectLinks['exportPaths']
}

/** A link between them never weighs as much as a line of evidence. */
const EVIDENCE_WEIGHT = 1_000

/** `openOnDemand`: also repositories that the agent workspace opens when they are needed (RPO-5.1). */
export async function codeOfFeature(tx: OrgTx, projectId: string, documentId: string, openOnDemand: boolean): Promise<FeatureCode> {
  const project = await readProject(tx, projectId, PROJECT_REPOSITORIES_MAX)
  const { main, reading } = readingSplit(await connectedRepositories(tx, projectId))
  const order = new Map([...main, ...(openOnDemand ? reading : [])].map((r, i) => [r.id, i]))
  const place = (r: ProjectRepository) => order.get(r.gitRepositoryId)!
  const repositories = project.repositories.filter((r) => !r.removed && order.has(r.gitRepositoryId)).sort((a, b) => place(a) - place(b))

  const weight = new Map<string, number>()
  const paths = new Map<string, Set<string>>()
  const add = (repositoryId: string | null, path: string, by: number) => {
    if (repositoryId === null) return
    weight.set(repositoryId, (weight.get(repositoryId) ?? 0) + by)
    if (path !== '') paths.set(repositoryId, (paths.get(repositoryId) ?? new Set()).add(path))
  }
  for (const l of await linesOfRules(tx, documentId)) add(l.repositoryId, l.path, EVIDENCE_WEIGHT)
  for (const l of project.links) if (l.documentId === documentId) add(l.repositoryId, l.targetPath, 1)
  if (weight.size === 0) {
    const designs = await designsOf(tx, projectId, documentId)
    for (const l of project.links) if (designs.has(l.documentId)) add(l.repositoryId, l.targetPath, 1)
  }
  return { repositories, weight, paths, exportPaths: project.exportPaths }
}

/** The system design documents that the feature links to, that link to it, or that have its name (`billing-design`). */
async function designsOf(tx: OrgTx, projectId: string, documentId: string): Promise<Set<string>> {
  const [feature] = await tx.named('specs.second_look.feature')<{ name: string | null; projectKey: string }>`
    select d.name, p.key as "projectKey" from spec_documents d join spec_projects p on p.org_id = d.org_id and p.id = d.project_id where d.org_id = ${tx.orgId} and d.id = ${documentId}`
  if (!feature) return new Set()
  const rows = await tx.named('specs.second_look.designs')<{ id: string }>`
    select d.id from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'system_design' and d.spec_id is null and d.deleted_at is null
      and (d.name = ${`${feature.name}-design`} or exists (select 1 from spec_document_links l where l.org_id = d.org_id and l.document_id = ${documentId} and l.target_document_id = d.id))`
  return new Set([...rows, ...(await linkedFrom(tx, projectId, feature.projectKey, feature.name))].map((d) => d.id))
}

/** The repository to read among those that `mayRead`, and the others that hold code of the feature. */
export function repositoryToRead(code: FeatureCode, mayRead: (r: ProjectRepository) => boolean): { repository: ProjectRepository; others: ProjectRepository[] } | null {
  const readable = code.repositories.filter(mayRead)
  const heaviest = readable.reduce<ProjectRepository | null>((a, r) => ((code.weight.get(r.id) ?? 0) > (a ? (code.weight.get(a.id) ?? 0) : 0) ? r : a), null)
  // the code of the feature is known, and it is where this person may not look: another repository would say nothing of it
  if (!heaviest && code.repositories.some((r) => code.weight.has(r.id))) return null
  const repository = heaviest ?? readable[0]
  return repository ? { repository, others: code.repositories.filter((r) => r.id !== repository.id && code.weight.has(r.id)) } : null
}

/** What the prompt says of the repository: the files and folders of the feature, and where documents are. */
export function placesIn(code: FeatureCode, repository: ProjectRepository): { files: string[]; folders: string[]; documents: string[] } {
  const all = [...(code.paths.get(repository.id) ?? [])].sort()
  // a link does not say which of the two it names; a name with an ending is a file's
  const isFile = (path: string) => /[^/]\.[^/.]+$/.test(path)
  const { folders, files } = exclusionsOf({ exportPaths: code.exportPaths }, repository)
  return { files: all.filter(isFile), folders: all.filter((p) => !isFile(p)), documents: [...folders.map((f) => `${f}/`), ...[...files].sort()] }
}

/** The titles around a feature in the project's tree: those above it, and those that have rules of their own beside and below it. */
export async function titlesAround(tx: OrgTx, projectId: string, documentId: string): Promise<{ above: string[]; others: string[] }> {
  const features = arrangeFeatures(await liveFeatures(tx, projectId))
  const byId = new Map(features.map((f) => [f.id, f]))
  const own = byId.get(documentId)
  if (!own) return { above: [], others: [] }
  const above: string[] = []
  for (let up = own.treeParentId; up !== null && above.length < features.length; up = byId.get(up)?.treeParentId ?? null) above.unshift(byId.get(up)!.title)
  return { above, others: features.filter((f) => f.id !== documentId && (f.treeParentId === own.treeParentId || f.treeParentId === documentId)).map((f) => f.title) }
}
