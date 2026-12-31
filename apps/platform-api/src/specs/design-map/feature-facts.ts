/**
 * DGN-4: what says where the features of a project live (feature-places.ts works it out), and where one person put them (`feature_map_places`,
 * migration 0643). Read in the transaction of the person: a feature that they may not read is not there.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { parseItemMention } from '@nexgile/spec-editor/mentions'
import { linkFilePathSql, linkFileRepositorySql } from '../design-docs/link-repository.ts'
import { withHashJoins } from '../hash-joins.ts'
import type { Place } from './build.ts'
import type { FeatureEvidence, PlaceOfFeature, SaidBox } from './feature-places.ts'
import { repositoryNames } from './read.ts'

export interface FeatureFacts extends FeatureEvidence {
  parentId: string | null
  said: SaidRow | null
}

export interface SaidRow {
  lives: SaidBox[]
  notHere: SaidBox[]
  version: number
  by: string | null
  at: Date
}

/** Whether the document `d` is a live feature of the project, or the one with this id. */
const isLive = (tx: OrgTx, projectId: string, only: string | null): SqlFragment => tx.fragment`
  d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id is null and d.kind = 'feature' and d.deleted_at is null and d.retired_at is null and (${only}::uuid is null or d.id = ${only}::uuid)`

/**
 * Their ids, for `= any(…)`: found once. As a table to join with, PostgreSQL goes through all of them again for each row while it knows no numbers about
 * the project yet, for instance right after an import: a second instead of twenty milliseconds.
 */
const liveFeatureIds = (tx: OrgTx, projectId: string, only: string | null = null): SqlFragment => tx.fragment`array(select d.id from spec_documents d where ${isLive(tx, projectId, only)})`

/**
 * The designs of each feature: its own (MAP-4), and those of the changes that are linked to it. Whether one is on the map, and with it whether it counts, is
 * for the map to say. Rows of `feature_id` and `document_id`.
 */
const designsOf = (tx: OrgTx, projectId: string): SqlFragment => tx.fragment`
  select d.design_feature_id as feature_id, d.id as document_id from spec_documents d
  where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.design_feature_id is not null and d.deleted_at is null and d.retired_at is null
  union
  select l.document_id, d.id from spec_feature_links l join specs s on s.org_id = l.org_id and s.id = l.spec_id and s.deleted_at is null
    join spec_documents d on d.org_id = l.org_id and d.spec_id = l.spec_id and d.kind = 'design' and d.deleted_at is null and d.size_bytes > 0
  where l.org_id = ${tx.orgId} and l.project_id = ${projectId}`

/** Lines that a feature names, where they are now: at its requirements, and as links in its page and in its designs. */
export interface CodeOfFeature {
  featureId: string
  repositoryId: string | null
  /** As it was written, for a repository that is not connected. */
  repository: string | null
  path: string
  lineFrom: number | null
  lineTo: number | null
  commit: string | null
  routine: string | null
}

/**
 * The code of the requirements of `features` (an array of ids), and what their pages and `designs` (rows of `feature_id` and `document_id`) link. Both have these
 * columns, and who names the place (`named_by`): page, design, or change for the design of one. A place that turned out wrong, or is gone, is none.
 */
const sourceCodeSql = (tx: OrgTx, projectId: string, features: SqlFragment): SqlFragment => tx.fragment`
  select s.document_id as feature_id, x.repository_id::text as repository_id, x.repository, coalesce(x.now_path, x.path) as path,
    coalesce(x.now_line_from, x.line_from) as line_from, coalesce(x.now_line_to, x.line_to) as line_to, coalesce(x.now_commit_sha, x.commit_sha) as commit_sha, x.routine, 'page' as named_by
  from requirement_sources s join requirement_source_code x on x.org_id = s.org_id and x.project_id = ${projectId} and x.source_id = s.id and x.state not in ('wrong', 'gone')
  where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.document_id = any(${features}) and s.kind = 'code' and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null`

const linkedCodeSql = (tx: OrgTx, features: SqlFragment, designs: SqlFragment): SqlFragment => tx.fragment`
  select p.feature_id, ${linkFileRepositorySql(tx)}::text as repository_id, l.link_repository as repository, ${linkFilePathSql(tx)} as path, l.line_from, l.line_to, null as commit_sha, null as routine, case when d.id = p.feature_id then 'page' when d.spec_id is not null then 'change' else 'design' end as named_by
  from (select f.id as feature_id, f.id as document_id from unnest(${features}) f(id) union select g.feature_id, g.document_id from (${designs}) g) p
    join spec_document_links l on l.org_id = ${tx.orgId} and l.document_id = p.document_id and l.kind = 'code' and l.target_path is not null and l.status <> 'missing'
    join spec_documents d on d.org_id = l.org_id and d.id = l.document_id`

/** The lines of these features, each once, in the order of their files. */
export async function codeOfFeatures(tx: OrgTx, projectId: string, featureIds: readonly string[], designs: ReadonlyMap<string, readonly string[]>): Promise<CodeOfFeature[]> {
  if (featureIds.length === 0) return []
  const ids = tx.fragment`array(select v::uuid from jsonb_array_elements_text((${{ v: [...featureIds] }}::jsonb) -> 'v') as v)`
  const pairs = featureIds.flatMap((feature) => (designs.get(feature) ?? []).map((design) => ({ feature, design })))
  const named = tx.fragment`select x.feature as feature_id, x.design as document_id from jsonb_to_recordset((${{ pairs }}::jsonb) -> 'pairs') as x(feature uuid, design uuid)`
  const rowsOf = (from: SqlFragment) => tx.fragment`
    select distinct c.feature_id as "featureId", c.repository_id as "repositoryId", c.repository, c.path, c.line_from as "lineFrom", c.line_to as "lineTo", c.commit_sha as commit, c.routine
    from (${from}) c where c.path <> ''`
  const said = await withHashJoins(tx, () => tx.named('specs.map_features.lines')<CodeOfFeature>`${rowsOf(sourceCodeSql(tx, projectId, ids))}`)
  const linked = await tx.named('specs.map_features.linked_lines')<CodeOfFeature>`${rowsOf(linkedCodeSql(tx, ids, named))}`
  const inOrder = (a: string | number | null, b: string | number | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1)
  return [...said, ...linked].sort((a, b) => inOrder(a.repository, b.repository) || inOrder(a.path, b.path) || inOrder(a.lineFrom, b.lineFrom) || inOrder(a.lineTo, b.lineTo))
}

interface FileOfFeature extends Pick<CodeOfFeature, 'featureId' | 'repositoryId' | 'repository' | 'path'>, Pick<PlaceOfFeature, 'times' | 'inPage' | 'inChange'> {}

/** A file that a requirement and a page or a design name is one. */
function eachFileOnce(files: readonly FileOfFeature[]): FileOfFeature[] {
  const found = new Map<string, FileOfFeature>()
  for (const f of files) {
    const key = JSON.stringify([f.featureId, f.repositoryId, f.repository, f.path])
    const at = found.get(key)
    found.set(key, at ? { ...at, times: at.times + f.times, inPage: at.inPage || f.inPage, inChange: at.inChange || f.inChange } : f)
  }
  return [...found.values()]
}

/**
 * Every live feature with what says where it lives; `only`: that one. `onMap`: the designs that the map has, for the design of a
 * finished change that its feature took in counts no more.
 */
export async function readFeatureFacts(tx: OrgTx, projectId: string, onMap: ReadonlySet<string>, only: string | null = null): Promise<FeatureFacts[]> {
  const live = liveFeatureIds(tx, projectId, only)
  const rows = await tx.named('specs.map_features.features')<{ id: string; parentId: string | null; lives: SaidBox[] | null; notHere: SaidBox[] | null; version: number | null; by: string | null; at: Date | null }>`
    select d.id, d.parent_id as "parentId", p.lives, p.not_here as "notHere", p.version, nullif(left(u.display_name, 200), '') as by, p.said_at as at
    from spec_documents d left join feature_map_places p on p.org_id = d.org_id and p.document_id = d.id left join users u on u.id = p.said_by
    where ${isLive(tx, projectId, only)} order by d.id`
  if (rows.length === 0) return []
  const designs = Map.groupBy(
    (await tx.named('specs.map_features.designs')<{ feature: string; id: string }>`select g.feature_id as feature, g.document_id as id from (${designsOf(tx, projectId)}) g where g.feature_id = any(${live}) order by g.document_id`).filter((d) => onMap.has(d.id)),
    (d) => d.feature,
  )
  const named = tx.fragment`select x.feature as feature_id, x.id as document_id from jsonb_to_recordset((${{ pairs: [...designs.values()].flat() }}::jsonb) -> 'pairs') as x(feature uuid, id uuid)`
  const filesIn = (from: SqlFragment) => tx.fragment`
    select c.feature_id as "featureId", c.repository_id as "repositoryId", c.repository, c.path, count(*)::int as times, bool_or(c.named_by = 'page') as "inPage", bool_or(c.named_by = 'change') as "inChange"
    from (${from}) c where c.path <> '' group by c.feature_id, c.repository_id, c.repository, c.path`
  const said = await withHashJoins(tx, () => tx.named('specs.map_features.files')<FileOfFeature>`${filesIn(sourceCodeSql(tx, projectId, live))}`)
  const linkedFiles = await tx.named('specs.map_features.linked_files')<FileOfFeature>`${filesIn(linkedCodeSql(tx, live, named))}`
  const links = await tx.named('specs.map_features.links')<{ featureId: string; href: string; target: string | null }>`
    select distinct l.document_id as "featureId", l.href, l.target_document_id as target from spec_document_links l
    where l.org_id = ${tx.orgId} and l.document_id = any(${live}) and ((l.kind = 'document' and l.target_document_id is not null) or l.href like '%/design/components/%')`
  // the newest run that has a page of the feature
  const read = await tx.named('specs.map_features.read')<{ featureId: string; places: Array<{ repositoryId: string | null; repository: string; path: string; files: number; alsoRead?: boolean }> }>`
    select distinct on (r.document_id) r.document_id as "featureId", r.places from recovery_features r
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.document_id = any(${live}) order by r.document_id, r.created_at desc, r.id desc`
  const nameOf = await repositoryNames(tx, projectId)
  const place = (p: { repositoryId: string | null; repository: string | null; path: string }): Place => ({ repository: nameOf(p.repositoryId) ?? p.repository, path: p.path.replace(/\/+$/, '') })
  const filesOf = Map.groupBy(eachFileOnce([...said, ...linkedFiles]), (f) => f.featureId)
  const linksOf = Map.groupBy(links, (l) => l.featureId)
  const readOf = new Map(read.map((r) => [r.featureId, r.places]))
  return rows.map(({ id, parentId, lives, notHere, version, by, at }): FeatureFacts => {
    const own = (filesOf.get(id) ?? []).map((f): PlaceOfFeature => ({ ...place(f), files: 1, times: f.times, inPage: f.inPage, inChange: f.inChange }))
    return {
      id,
      parentId,
      // what a run read says nothing any more once the page names its own lines: these are followed when the code moves
      code: own.length > 0 ? own : (readOf.get(id) ?? []).filter((p) => p.alsoRead !== true).map((p) => ({ ...place(p), files: Math.max(p.files, 1), times: 1, inPage: true, inChange: false })),
      designs: (designs.get(id) ?? []).map((d) => d.id),
      linked: (linksOf.get(id) ?? []).flatMap((l): FeatureEvidence['linked'][number][] => {
        if (l.target !== null) return [{ documentId: l.target }]
        const mention = parseItemMention(l.href)
        return mention?.kind === 'component' ? [{ component: mention.ref }] : []
      }),
      said: version === null ? null : { lives: lives!, notHere: notHere!, version, by, at: at! },
    }
  })
}

/** Keeps what a person said about a feature; false when somebody else said something since `version`. */
export async function writeSaid(tx: OrgTx, at: { projectId: string; documentId: string; userId: string; now: Date }, said: { lives: readonly SaidBox[]; notHere: readonly SaidBox[] }, version: number): Promise<boolean> {
  const { lives, notHere } = said
  const rows =
    version === 0
      ? await tx.named('specs.map_features.say_first')<{ version: number }>`
          insert into feature_map_places (document_id, org_id, project_id, lives, not_here, version, said_by, said_at, created_at)
          values (${at.documentId}, ${tx.orgId}, ${at.projectId}, (${{ v: [...lives] }}::jsonb) -> 'v', (${{ v: [...notHere] }}::jsonb) -> 'v', 1, ${at.userId}, ${at.now}, ${at.now})
          on conflict (document_id) do nothing returning version`
      : await tx.named('specs.map_features.say')<{ version: number }>`
          update feature_map_places set lives = (${{ v: [...lives] }}::jsonb) -> 'v', not_here = (${{ v: [...notHere] }}::jsonb) -> 'v', version = version + 1, said_by = ${at.userId}, said_at = ${at.now}
          where org_id = ${tx.orgId} and document_id = ${at.documentId} and version = ${version} returning version`
  return rows.length === 1
}

/**
 * SPJ-1: the copy of a project keeps where people put its features (`copies`: the old id, the new one), when it has designs too: a box is known again by
 * its names. The person who copies is the one who says it there: those who said it need not see the copy.
 */
export async function copySaid(tx: OrgTx, projectId: string, copies: ReadonlyMap<string, string>, userId: string | null, now: Date): Promise<void> {
  if (copies.size === 0) return
  await tx.named('specs.map_features.copy')`
    insert into feature_map_places (document_id, org_id, project_id, lives, not_here, version, said_by, said_at, created_at)
    select r.id, p.org_id, ${projectId}, p.lives, p.not_here, 1, ${userId}, ${now}, ${now}
    from jsonb_to_recordset((${{ v: [...copies].map(([of, id]) => ({ of, id })) }}::jsonb) -> 'v') as r("of" uuid, id uuid) join feature_map_places p on p.org_id = ${tx.orgId} and p.document_id = r."of"
    where exists (select 1 from spec_documents d where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'system_design' and d.deleted_at is null)`
}
