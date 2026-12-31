/**
 * MAP-1: what the map is made of, read from the project's design documents as they are now: their texts, the registry of their
 * blocks, their stored links with what the last look at the code found, and the oddities that are not to be touched. Nothing of
 * the map itself is stored, so it cannot be behind its documents.
 *
 * Left out are a retired document, and one that describes a past release (RPO-10): the map shows the product as it is.
 */
import type { OrgTx } from '@nexgile/db'
import type { DesignBlockDetails, DesignMapDocument, DesignMapWaiting, DesignScopeName } from '@nexgile/platform-client'
import { DESIGN_MAP_LIMITS, DESIGN_REGISTRY_LIMITS } from '@nexgile/platform-client'
import { parseItemMention } from '@nexgile/spec-editor/mentions'
import { decisionFieldsOf } from '@nexgile/spec-model/project-docs'
import { waitsSql } from '../../drift/differences/store.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'
import { documentRepositorySql, linkFilePathSql, linkFileRepositorySql } from '../design-docs/link-repository.ts'
import { specsTakenIn } from '../feature-designs/store.ts'
import { placesAround, warnedOf } from '../open-points/warned.ts'
import { HIDDEN_REPOSITORY, type CodeHost, type MapBlock, type MapDocument, type MapInput, type MapLink, type MapPoint, type PointPlace } from './build.ts'
import { designFactsOf, type DesignFacts } from './facts.ts'

/** Characters of a document's text that are read: the parts and links stand further up. */
const TEXT_CHARS = 200_000
const NO_FACTS: DesignFacts = { line: null, relations: [], parts: [] }

export interface MapOptions {
  /** `specs.integration_sheets`: whether the sheets of outside systems are answered. */
  integrations: boolean
  /** False while `specs.oddities` is off. */
  oddities: false | MarkOptions
}

export interface MarkOptions {
  /** `specs.drift_differences`: whether a mark names the difference that waits at its lines. */
  differences: boolean
  now: Date
}

interface DocumentRow {
  id: string
  title: string
  scope: DesignScopeName | null
  name: string | null
  specId: string | null
  spec: string | null
  feature: string | null
  createdAt: Date
  text: string | null
  repositoryId: string | null
}

/** The design of a new change whose facts nobody worked out yet (document-facts.ts, some minutes at most) is its headings alone when it is as short as this. */
const HEADINGS_BYTES = 700

/** The live designs of the project, the oldest first, without those of features that the product no longer has; then those of its specs that say something: a new change has a design with its headings alone, and nobody wrote in it. */
async function documentsOf(tx: OrgTx, projectId: string): Promise<DocumentRow[]> {
  return tx.named('specs.design_map.documents')<DocumentRow>`
    with features as materialized (
      select f.id, f.title, f.retired_at from spec_documents f where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.kind = 'feature' and f.deleted_at is null)
    select d.id, left(d.title, 200) as title, d.design_scope as scope, d.name, s.id as "specId", s.slug as spec, left(coalesce(s.title, f.title), 200) as feature, d.created_at as "createdAt",
           case when d.design_scope in ('overview', 'service', 'module', 'decision') then left(d.markdown, ${TEXT_CHARS}) end as text,
           ${documentRepositorySql(tx)} as "repositoryId"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    left join features f on f.id = d.design_feature_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and d.retired_at is null and d.code_release_id is null and f.retired_at is null
      and (d.kind = 'system_design' or (d.kind = 'design' and s.id is not null and s.deleted_at is null and d.size_bytes > 0 and not (d.revision = 1 and case when d.is_written is null then d.size_bytes < ${HEADINGS_BYTES} else not d.is_written end)))
    order by (d.spec_id is not null), d.created_at, d.id
    limit ${2 * DESIGN_MAP_LIMITS.entries}`
}

const blocksOf = (tx: OrgTx, projectId: string, documents: readonly string[], integrations: boolean) =>
  tx.named('specs.design_map.blocks')<{ documentId: string; name: string; position: number; details: DesignBlockDetails }>`
    select c.document_id as "documentId", c.name, c.position, c.details
    from spec_design_components c
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.kind = any(${integrations ? ['component', 'integration'] : ['component']}::text[])
      and c.document_id = any(array(select v::uuid from jsonb_array_elements_text((${{ v: [...documents] }}::jsonb) -> 'v') as v))
    order by c.document_id, c.position
    limit ${DESIGN_REGISTRY_LIMITS.entries}`

interface LinkRow {
  documentId: string
  href: string
  kind: 'code' | 'document' | 'external'
  targetDocumentId: string | null
  path: string | null
  repositoryId: string | null
  /** The repository a link names, also one the project is not connected to. */
  repository: string | null
  status: string
  checkedAt: Date | null
}

/** The documents are read once: PostgreSQL went through all of them again for each link while its statistics did not know rows that were just written. */
const linksOf = (tx: OrgTx, documents: readonly string[]) =>
  tx.named('specs.design_map.links')<LinkRow>`
    with asked as materialized (select v::uuid as id from jsonb_array_elements_text((${{ v: [...documents] }}::jsonb) -> 'v') as v),
    documents as materialized (
      select d.id, d.org_id, d.project_id, d.kind, d.repository_id, d.design_scope from spec_documents d where d.org_id = ${tx.orgId} and d.id = any(array(select id from asked)))
    select l.document_id as "documentId", l.href, l.kind, l.target_document_id as "targetDocumentId", ${linkFilePathSql(tx)} as path,
           ${linkFileRepositorySql(tx)} as "repositoryId", l.link_repository as repository, l.status, l.checked_at as "checkedAt"
    from spec_document_links l join documents d on d.id = l.document_id
    where l.org_id = ${tx.orgId} and l.document_id = any(array(select id from asked))
      and (l.kind = 'document' or (l.kind = 'code' and l.target_path is not null and d.design_scope in ('service', 'module')) or l.href like '%/design/components/%')
    order by l.document_id, l.position`

/** Where the code of the project's repositories is opened, by their names in small letters. A guest reads no repository, so there is none for them. */
async function hostsOf(tx: OrgTx, projectId: string): Promise<Map<string, CodeHost>> {
  const rows = await tx.named('specs.design_map.hosts')<CodeHost & { name: string }>`
    select lower(r.full_name) as name, r.provider, ${repositoryUrlSql(tx)} as "htmlUrl", r.default_branch as branch
    from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} order by c.id`
  // two hosts can have a repository of one name: nobody can say then which of them a text means
  const names = Map.groupBy(rows, (r) => r.name)
  return new Map([...names].flatMap(([name, all]) => (all.length === 1 ? [[name, { provider: all[0]!.provider, htmlUrl: all[0]!.htmlUrl, branch: all[0]!.branch }] as const] : [])))
}

/**
 * What the paths of a design and those of an oddity are compared by: a repository's name now, also after its host gave it another one. By
 * its id, or by the id of the project's connection to it.
 * A guest may not read it, and gets its place holder (`HIDDEN_REPOSITORY`), so a mark stands at the same piece for them.
 */
export async function repositoryNames(tx: OrgTx, projectId: string): Promise<(id: string | null) => string | null> {
  const rows = await tx.named('specs.design_map.repositories')<{ id: string; git: string; name: string | null }>`
    select c.id, c.git_repository_id as git, r.full_name as name from spec_project_repositories c left join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId}`
  const names = new Map(rows.flatMap((r) => [r.id, r.git].map((id) => [id, r.name ?? `${HIDDEN_REPOSITORY}${r.git}`] as const)))
  return (id) => (id === null ? null : (names.get(id) ?? null))
}

/** For each point, the difference that waits for an answer at the same lines of code: the oldest of several. */
async function differencesAt(tx: OrgTx, projectId: string, points: ReadonlyArray<{ id: string; places: readonly PointPlace[] }>): Promise<Map<string, number>> {
  const at = points.flatMap(({ id, places }) => places.flatMap((p) => (p.repositoryId === null || p.isGone ? [] : [{ id, repository: p.repositoryId, path: p.path, from: p.lineFrom, to: p.lineTo }])))
  if (at.length === 0) return new Map()
  const rows = await tx.named('specs.design_map.differences')<{ id: string; number: number }>`
    select a.id, min(d.number)::int as number
    from jsonb_to_recordset((${{ at }}::jsonb) -> 'at') as a(id uuid, repository uuid, path text, "from" int, "to" int)
      join drift_difference_places o on o.org_id = ${tx.orgId} and o.project_id = ${projectId} and o.kind = 'code' and o.repository_id = a.repository and o.path = a.path and o.gone_at is null
        and (a."from" is null or o.line_from is null or (o.line_from <= a."to" and o.line_to >= a."from"))
      join drift_differences d on d.org_id = o.org_id and d.id = o.difference_id and ${waitsSql(tx, projectId)}
    group by a.id`
  return new Map(rows.map((r) => [r.id, r.number]))
}

/** What somebody has to look at again: a day that is over goes before code that is gone, which its answer covers too. */
const questionOf = (p: { verdict: string | null; dueOn: string | null }, places: readonly PointPlace[], now: Date): MapPoint['question'] =>
  p.verdict === 'keep' && p.dueOn !== null && p.dueOn < now.toISOString().slice(0, 10) ? 'date_over' : places.length > 0 && places.every((at) => at.isGone) ? 'code_gone' : null

/** What is not to be touched: every oddity that somebody accepted, but for what is to be fixed. */
export const pointsOf = async (tx: OrgTx, projectId: string, options: MarkOptions): Promise<MapPoint[]> => {
  const places = Map.groupBy(await placesAround(tx, projectId), (p) => p.pointId)
  const documents = Map.groupBy(await tx.named('specs.design_map.marked_documents')<{ pointId: string; documentId: string }>`
    select l.point_id as "pointId", l.document_id as "documentId"
    from open_points p join open_point_links l on l.org_id = p.org_id and l.point_id = p.id join spec_documents d on d.org_id = l.org_id and d.id = l.document_id
    where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.kind = 'oddity' and p.state in ('open', 'decided') and d.kind in ('system_design', 'design')`, (l) => l.pointId)
  if (places.size === 0 && documents.size === 0) return []
  // an oddity of another project in the same repository is its own project's to show
  const warned = (await warnedOf(tx, { ids: [...places.keys(), ...documents.keys()], ruleIds: [] })).filter((p) => p.projectId === projectId && p.verdict !== 'fix')
  const repositoryName = await repositoryNames(tx, projectId)
  const points = warned.map((p) => ({
    ...p,
    places: (places.get(p.id) ?? []).slice(0, DESIGN_MAP_LIMITS.markPlaces).map(({ pointId: _, gitRepositoryId: repositoryId, repository, ...at }): PointPlace => ({ repositoryId, repository: repositoryName(repositoryId) ?? repository, ...at })),
  }))
  const differences = options.differences ? await differencesAt(tx, projectId, points) : new Map<string, number>()
  return points.map((p) => ({
    pointId: p.id,
    number: p.number,
    title: p.title.slice(0, 400),
    why: (p.reason ?? p.note)?.slice(0, 1000) ?? null,
    verdict: p.verdict === 'keep' ? 'keep' : null,
    by: p.createdByName?.slice(0, 200) ?? null,
    at: p.createdAt,
    until: p.verdict === 'keep' ? p.dueOn : null,
    question: questionOf(p, p.places, options.now),
    difference: differences.get(p.id) ?? null,
    places: p.places,
    documents: (documents.get(p.id) ?? []).map((l) => l.documentId),
  }))
}

export async function readMap(tx: OrgTx, projectId: string, options: MapOptions): Promise<MapInput> {
  const all = await documentsOf(tx, projectId)
  // MAP-4: a finished change stands in the lasting design of its feature
  const takenIn = all.some((d) => d.scope === 'feature') ? await specsTakenIn(tx, projectId) : new Set()
  const rows = all.filter((d) => d.specId === null || !takenIn.has(d.specId))
  if (rows.length === 0) return { documents: [], blocks: [], links: [], points: options.oddities ? await pointsOf(tx, projectId, options.oddities) : [] }
  const ids = rows.map((r) => r.id)
  const blocks = await blocksOf(tx, projectId, ids, options.integrations)
  const links = await linksOf(tx, ids)
  const repositoryName = await repositoryNames(tx, projectId)
  return {
    documents: rows.map(({ text, repositoryId, specId: _, ...d }): MapDocument => ({
      ...d,
      facts: text === null || d.scope === 'decision' ? NO_FACTS : designFactsOf(text),
      ...(d.scope === 'decision' && text !== null ? decisionFieldsOf(text) : { status: null, date: null }),
      repository: repositoryName(repositoryId),
    })),
    blocks: blocks.flatMap((b): MapBlock[] => (b.details.kind === 'model' ? [] : [{ ...b, details: b.details }])),
    links: links.map((l): MapLink => {
      const mention = l.kind === 'document' ? null : parseItemMention(l.href)
      return {
        documentId: l.documentId,
        href: l.href,
        targetDocumentId: l.targetDocumentId,
        component: mention?.kind === 'component' ? mention.ref : null,
        code: l.kind === 'code' && l.path !== null ? { repository: repositoryName(l.repositoryId) ?? l.repository, path: l.path.replace(/\/+$/, ''), status: l.status === 'ok' ? 'ok' : l.status === 'missing' ? 'missing' : 'unchecked', checkedAt: l.checkedAt } : null,
      }
    }),
    points: options.oddities ? await pointsOf(tx, projectId, options.oddities) : [],
    hosts: await hostsOf(tx, projectId),
  }
}

/** Which of these texts have suggestions that wait, in the order they came in: a map without a box can have all of its boxes there. */
export async function waitingIn(tx: OrgTx, documents: readonly DesignMapDocument[]): Promise<DesignMapWaiting[]> {
  if (documents.length === 0) return []
  const rows = await tx.named('specs.design_map.waiting')<{ documentId: string; suggestionId: string; count: number }>`
    select g.document_id as "documentId", (array_agg(g.id order by g.created_at, g.id))[1] as "suggestionId", count(*)::int as count
    from spec_suggestions g
    where g.org_id = ${tx.orgId} and g.status = 'pending' and g.document_id = any(array(select v::uuid from jsonb_array_elements_text((${{ v: documents.map((d) => d.id) }}::jsonb) -> 'v') as v))
    group by g.document_id`
  const found = new Map(rows.map(({ documentId, ...r }) => [documentId, r]))
  return documents.flatMap((document) => (found.has(document.id) ? [{ document, ...found.get(document.id)! }] : []))
}
