/**
 * How complete the features of a project are and what is open on them (EAS-1, DPH-6): the one place that adds up what `facts.ts` keeps
 * beside each page, for the list of features and everything else that says these numbers.
 *
 * Every number is one query over the project, on rows that the caller may read: the texts are not read. Whoever calls caught the facts up
 * first (`catchUpDocumentFacts`).
 */
import type { OrgTx } from '@nexgile/db'
import { FEATURE_NUMBERS_LIMITS, type FeatureNumbers, type FeaturesNumbers, type FeatureWorkState, type PageDepth, type ProjectDepth } from '@nexgile/platform-client'
import { specFinished, type FinishItemStatus } from '@nexgile/spec-model/features'
import { addDepths, depthOf, depthState, treeDepths, type CaseCounts } from '@nexgile/spec-model/page-depth'
import { allFindings, openFindingCounts } from '../comment-kinds.ts'
import { linkedSpecs, type LinkedSpecRow } from '../feature-tree.ts'
import { casesFor } from '../requirement-cases/list.ts'
import { ownerOf } from '../source-changes/rows.ts'

interface FeatureRow {
  id: string
  name: string | null
  title: string
  parentId: string | null
  requirements: number | null
  criteria: number | null
  cases: CaseCounts | null
  letters: string | null
  sentence: string | null
  isMine: boolean
}

interface CodeRow {
  documentId: string
  paths: string[]
  count: number
}

const BEGUN: ReadonlySet<FinishItemStatus> = new Set<FinishItemStatus>(['in_progress', 'in_review', 'done'])

/** How far the work on a feature is, from its changes and whether code is named for it. Pure. */
export function workOf(changes: ReadonlyArray<Pick<LinkedSpecRow, 'workflow' | 'statuses'>>, hasCode: boolean): { work: FeatureWorkState; isBuilt: boolean } {
  const open = changes.filter((c) => !specFinished(c.workflow, c.statuses.map((status) => ({ status }))))
  const isBuilt = hasCode || open.length < changes.length
  if (open.some((c) => c.statuses.some((status) => BEGUN.has(status)))) return { work: 'doing', isBuilt }
  return { work: open.length > 0 ? 'planned' : isBuilt ? 'built' : 'not_built', isBuilt }
}

const liveFeature = (tx: OrgTx, projectId: string) =>
  tx.fragment`d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.spec_id is null and d.kind = 'feature' and d.deleted_at is null and d.retired_at is null`

/** The code that is named for each feature: at its rules (a place that turned out wrong, or is gone, is none) and as links in its text. */
async function codeOf(tx: OrgTx, projectId: string): Promise<Map<string, CodeRow>> {
  const rows = await tx.named('specs.depth.code')<CodeRow>`
    with features as materialized (select d.id from spec_documents d where ${liveFeature(tx, projectId)}),
    named as (
      select s.document_id, x.path from requirement_sources s
      join requirement_source_code x on x.org_id = s.org_id and x.source_id = s.id and x.state not in ('wrong', 'gone')
      where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and s.document_id in (select id from features) and s.kind = 'code' and s.removed_at is null
        and s.activated_at is not null and s.anchor_gone_at is null
      union
      select l.document_id, l.target_path from spec_document_links l
      where l.org_id = ${tx.orgId} and l.document_id in (select id from features) and l.kind = 'code' and l.target_path is not null and l.status <> 'missing'
    )
    select document_id as "documentId", count(*)::int as count, (array_agg(path order by path))[1:${FEATURE_NUMBERS_LIMITS.paths}] as paths from named group by document_id`
  return new Map(rows.map((r) => [r.documentId, r]))
}

/** The features that a test case checks: one of their rules, or a criterion of a change of them. */
async function testedFeatures(tx: OrgTx, projectId: string): Promise<Set<string>> {
  const rows = await tx.named('specs.depth.tested')<{ id: string }>`
    select r.document_id as id from test_case_rules t
      join test_cases c on c.org_id = t.org_id and c.id = t.case_id and c.deleted_at is null
      join feature_rules r on r.org_id = t.org_id and r.id = t.rule_id and r.gone_at is null
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.status = 'accepted'
    union
    select l.document_id from spec_feature_links l
      join specs s on s.org_id = l.org_id and s.id = l.spec_id and s.deleted_at is null
      join test_case_criteria t on t.org_id = l.org_id and t.spec_id = l.spec_id
      join test_cases c on c.org_id = t.org_id and c.id = t.case_id and c.deleted_at is null
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId}`
  return new Set(rows.map((r) => r.id))
}

interface PageRow {
  id: string
  requirements: number | null
  criteria: number | null
  cases: CaseCounts | null
}

/** How complete each page with cases is that `tx` may read, by its id: the live features, and the requirements of the changes. */
export async function pageDepths(tx: OrgTx, projectId: string, kinds: ReadonlyArray<'requirements' | 'feature'> = ['requirements', 'feature']): Promise<Map<string, PageDepth>> {
  const { cases } = await casesFor(tx, projectId)
  const caseIds = cases.map((c) => c.id)
  const rows = await tx.named('specs.depth.pages')<PageRow>`
    select d.id, d.requirement_count as requirements, d.criterion_count as criteria, d.case_counts as cases
    from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind in ('requirements', 'feature') and d.kind = any(${`{${kinds.join(',')}}`}::text[]) and d.deleted_at is null and d.retired_at is null
      and (d.spec_id is null or exists (select 1 from specs s where s.org_id = d.org_id and s.id = d.spec_id and s.deleted_at is null))`
  return new Map(
    rows.map((r) => {
      const depth = depthOf({ requirements: r.requirements ?? 0, criteria: r.criteria ?? 0, cases: r.cases ?? {} }, caseIds)
      return [r.id, { ...depth, state: depthState(depth) }]
    }),
  )
}

/** All live features together that `tx` may read, as the top of the Features page has them. */
export async function featuresTotal(tx: OrgTx, projectId: string): Promise<ProjectDepth> {
  const depths = await pageDepths(tx, projectId, ['feature'])
  return { features: depths.size, ...addDepths(depths.values()) }
}

/** The numbers of every live feature of the project that `tx` may read. `tests`: the reader may read the project's test cases. */
export async function featureNumbers(tx: OrgTx, projectId: string, reader: { userId: string; tests: boolean }): Promise<FeaturesNumbers> {
  const { cases } = await casesFor(tx, projectId)
  const caseIds = cases.map((c) => c.id)
  const rows = await tx.named('specs.depth.features')<FeatureRow>`
    select d.id, d.name, d.title, d.parent_id as "parentId", d.requirement_count as requirements, d.criterion_count as criteria, d.case_counts as cases,
      d.id_letters as letters, d.opening_sentence as sentence, coalesce(${ownerOf(tx)} = ${reader.userId}::uuid, false) as "isMine"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where ${liveFeature(tx, projectId)} order by d.id`
  const live = new Set(rows.map((r) => r.id))
  const flags = new Map((await openFindingCounts(tx, projectId)).documents.map((d) => [d.documentId, allFindings(d.counts)]))
  const changes = Map.groupBy(await linkedSpecs(tx, projectId), (s) => s.documentId)
  const code = await codeOf(tx, projectId)
  const tested = reader.tests ? await testedFeatures(tx, projectId) : null
  const items = rows.map((r): FeatureNumbers => {
    const depth = depthOf({ requirements: r.requirements ?? 0, criteria: r.criteria ?? 0, cases: r.cases ?? {} }, caseIds)
    const named = code.get(r.id)
    return {
      id: r.id,
      name: r.name ?? '',
      title: r.title,
      parentId: r.parentId !== null && live.has(r.parentId) ? r.parentId : null,
      letters: r.letters,
      sentence: r.sentence,
      depth: { ...depth, state: depthState(depth) },
      flags: flags.get(r.id) ?? 0,
      ...workOf(changes.get(r.id) ?? [], named !== undefined),
      hasTests: tested && tested.has(r.id),
      isMine: r.isMine,
      code: { paths: named?.paths ?? [], count: named?.count ?? 0 },
    }
  })
  const complete = [...treeDepths(items).values()].filter((d) => d.state === 'complete').length
  return { items, total: { features: items.length, complete, ...addDepths(items.map((i) => i.depth)), flags: items.reduce((n, i) => n + i.flags, 0) } }
}
