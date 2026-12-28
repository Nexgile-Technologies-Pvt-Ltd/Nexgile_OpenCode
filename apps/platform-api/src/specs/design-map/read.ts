/**
 * MAP-1: what the map is made of, read from the project's design documents as they are now: their texts, the registry of their
 * blocks, their stored links with what the last look at the code found, and the oddities that are not to be touched. Nothing of
 * the map itself is stored, so it cannot be behind its documents.
 *
 * Left out are a retired document, and one that describes a past release (RPO-10): the map shows the product as it is.
 */
import type { OrgTx } from '@nexgile/db'
import type { DesignBlockDetails, DesignScopeName } from '@nexgile/platform-client'
import { DESIGN_MAP_LIMITS, DESIGN_REGISTRY_LIMITS } from '@nexgile/platform-client'
import { parseItemMention } from '@nexgile/spec-editor/mentions'
import { decisionFieldsOf } from '@nexgile/spec-model/project-docs'
import { documentRepositorySql, linkFilePathSql, linkFileRepositorySql } from '../design-docs/link-repository.ts'
import { specsTakenIn } from '../feature-designs/store.ts'
import { placesAround, warnedOf } from '../open-points/warned.ts'
import type { MapBlock, MapDocument, MapInput, MapLink, MapPoint } from './build.ts'
import { designFactsOf, type DesignFacts } from './facts.ts'

/** Characters of a document's text that are read: the parts and links stand further up. */
const TEXT_CHARS = 200_000
const NO_FACTS: DesignFacts = { line: null, relations: [], parts: [] }

export interface MapOptions {
  /** `specs.integration_sheets`: whether the sheets of outside systems are answered. */
  integrations: boolean
  /** `specs.oddities`. */
  oddities: boolean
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

/** The live designs of the project, the oldest first, without those of features that the product no longer has; then those of its specs that say something. */
async function documentsOf(tx: OrgTx, projectId: string): Promise<DocumentRow[]> {
  return tx.named('specs.design_map.documents')<DocumentRow>`
    select d.id, left(d.title, 200) as title, d.design_scope as scope, d.name, s.id as "specId", s.slug as spec, left(coalesce(s.title, f.title), 200) as feature, d.created_at as "createdAt",
           case when d.design_scope in ('overview', 'service', 'module', 'decision') then left(d.markdown, ${TEXT_CHARS}) end as text,
           ${documentRepositorySql(tx)} as "repositoryId"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    left join spec_documents f on f.org_id = d.org_id and f.id = d.design_feature_id and f.deleted_at is null
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and d.retired_at is null and d.code_release_id is null and f.retired_at is null
      and (d.kind = 'system_design' or (d.kind = 'design' and s.id is not null and s.deleted_at is null and d.size_bytes > 0))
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

const linksOf = (tx: OrgTx, documents: readonly string[]) =>
  tx.named('specs.design_map.links')<LinkRow>`
    select l.document_id as "documentId", l.href, l.kind, l.target_document_id as "targetDocumentId", ${linkFilePathSql(tx)} as path,
           ${linkFileRepositorySql(tx)} as "repositoryId", l.link_repository as repository, l.status, l.checked_at as "checkedAt"
    from spec_document_links l join spec_documents d on d.org_id = l.org_id and d.id = l.document_id
    where l.org_id = ${tx.orgId} and l.document_id = any(array(select v::uuid from jsonb_array_elements_text((${{ v: [...documents] }}::jsonb) -> 'v') as v))
      and (l.kind = 'document' or (l.kind = 'code' and l.target_path is not null and d.design_scope in ('service', 'module')) or l.href like '%/design/components/%')
    order by l.document_id, l.position`

const pointsOf = async (tx: OrgTx, projectId: string): Promise<MapPoint[]> => {
  const places = Map.groupBy(await placesAround(tx, projectId), (p) => p.pointId)
  if (places.size === 0) return []
  // an oddity of another project in the same repository is its own project's to show
  const points = (await warnedOf(tx, { ids: [...places.keys()], ruleIds: [] })).filter((p) => p.projectId === projectId)
  return points.map((p) => ({
    pointId: p.id,
    number: p.number,
    title: p.title.slice(0, 400),
    why: (p.reason ?? p.note)?.slice(0, 1000) ?? null,
    // decided, but nobody knows yet what becomes of it
    verdict: p.verdict === 'unknown' ? null : p.verdict,
    by: p.createdByName?.slice(0, 200) ?? null,
    at: p.createdAt,
    places: places.get(p.id)!.map(({ repository, path }) => ({ repository, path })),
  }))
}

export async function readMap(tx: OrgTx, projectId: string, options: MapOptions): Promise<MapInput> {
  const all = await documentsOf(tx, projectId)
  // MAP-4: a finished change stands in the lasting design of its feature
  const takenIn = all.some((d) => d.scope === 'feature') ? await specsTakenIn(tx, projectId) : new Set()
  const rows = all.filter((d) => d.specId === null || !takenIn.has(d.specId))
  if (rows.length === 0) return { documents: [], blocks: [], links: [], points: options.oddities ? await pointsOf(tx, projectId) : [] }
  const ids = rows.map((r) => r.id)
  const blocks = await blocksOf(tx, projectId, ids, options.integrations)
  const links = await linksOf(tx, ids)
  const repositories = await tx.named('specs.design_map.repositories')<{ id: string; name: string }>`
    select c.id, r.full_name as name from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId}`
  const nameOf = new Map(repositories.map((r) => [r.id, r.name]))
  const repositoryName = (id: string | null) => (id === null ? null : (nameOf.get(id) ?? null))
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
    points: options.oddities ? await pointsOf(tx, projectId) : [],
  }
}
