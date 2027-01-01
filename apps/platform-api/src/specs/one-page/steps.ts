/**
 * DPH-7: the first steps of a project (HLP-1, `first-steps.ts`) where a feature has one page: a page with requirements is the first
 * requirement, its design is a design, and it leads to the next step itself. The pages of a pair do not lead anywhere: until a person joins
 * the two, the spec does.
 */
import type { OrgTx } from '@nexgile/db'
import type { ProjectFirstSteps } from '@nexgile/platform-client'
import { factsBehind } from '../document-facts.ts'
import { pairsOf } from './pairs.ts'
import { stagesOf } from './work.ts'

type Next = ProjectFirstSteps['next']

export interface PageSteps {
  requirement: boolean
  design: boolean
  /** The next places, one of each. */
  toWrite: Next['requirement']
  toDesign: Next['design']
  toSplit: Next['workItems']
  /** Documents whose facts are behind their text. */
  behind: number
}

export async function pageSteps(tx: OrgTx, projectId: string): Promise<PageSteps> {
  const pages = await tx.named('specs.one_page.steps')<{ id: string; name: string; title: string; isFree: boolean; isWritten: boolean; behind: number }>`
    select d.id, d.name, left(d.title, 200) as title, d.lock = 'none' as "isFree", coalesce(d.requirement_count, 0) > 0 as "isWritten", (${factsBehind(tx)})::int as behind
    from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'feature' and d.spec_id is null and d.deleted_at is null and d.retired_at is null
    order by d.updated_at desc, d.id`
  if (pages.length === 0) return { requirement: false, design: false, toWrite: null, toDesign: null, toSplit: null, behind: 0 }
  // a question of its own: joined to the pages, a plan that is kept for any project reads all designs again for each page (1.7 s with 1,000 of both)
  const designs = await tx.named('specs.one_page.step_designs')<{ id: string; isWritten: boolean; behind: number }>`
    select d.design_feature_id as id, coalesce(d.is_written, false) as "isWritten", (${factsBehind(tx)})::int as behind from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'system_design' and d.design_feature_id is not null and d.deleted_at is null and d.retired_at is null`
  const designOf = new Map(designs.map((d) => [d.id, d]))
  const rows = pages.map((r) => ({ ...r, isDesigned: designOf.get(r.id)?.isWritten ?? false, behind: r.behind + (designOf.get(r.id)?.behind ?? 0) }))
  const steps: PageSteps = { requirement: rows.some((r) => r.isWritten), design: rows.some((r) => r.isDesigned), toWrite: null, toDesign: null, toSplit: null, behind: rows.reduce((n, r) => n + r.behind, 0) }
  const paired = new Set((await pairsOf(tx, projectId)).map((p) => p.featureId))
  const stages = await stagesOf(tx, projectId, rows)
  const drafts = rows.filter((r) => stages.get(r.id)?.isDraft && !paired.has(r.id))
  const page = (r: (typeof rows)[number] | undefined) => (r ? { slug: r.name, title: r.title, isFeature: true as const } : null)
  const toWrite = page(drafts.find((r) => !r.isWritten))
  const planned = drafts.filter((r) => r.isWritten && !stages.get(r.id)!.hasWork)
  const toSplit = page(planned.find((r) => r.isDesigned) ?? planned[0])
  return {
    ...steps,
    toWrite: toWrite && { ...toWrite, begins: 'requirements' },
    toDesign: page(drafts.find((r) => r.isWritten && !r.isDesigned)),
    toSplit: toSplit && { ...toSplit, hasTasks: false },
  }
}
