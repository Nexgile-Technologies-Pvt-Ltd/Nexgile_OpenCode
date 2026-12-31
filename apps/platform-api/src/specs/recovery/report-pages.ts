/**
 * WHL-5: the pages that a long run wrote, with what is in them, for the numbers of its report: a page that a person took over counts as it is
 * in the project now, one that waits as the agent wrote it, and one that was deleted since does not count.
 */
import type { OrgTx } from '@nexgile/db'
import { parseEarsStatement } from '@nexgile/spec-model'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { casedRequirementsOf } from '@nexgile/spec-model/cased-requirements'
import { unwrittenSections } from '@nexgile/spec-model/feature-template'
import { projectWritingStandard } from '../templates.ts'
import type { RunRow } from './store.ts'
import type { RecoveryDocumentKind } from './work-store.ts'

export interface ReportPage {
  id: string
  areaId: string
  kind: RecoveryDocumentKind
  name: string
  title: string
  messageId: string
  proposalId: string
  documentId: string | null
  /** It was taken over, and deleted since. */
  isGone: boolean
  /** Keys of the open points that the agent's page rests on (`OP-12`). */
  points: string[]
  counts: PageCounts
}

export interface PageCounts {
  requirements: number
  criteria: number
  /** Of the criteria: what happens when something goes wrong, or a limit is reached. */
  edges: number
  /** Headings with nothing below them. */
  unwritten: number
}

/** What is in a text, by its text: a report is read many times, and hardly any of its pages is another one then. */
const KNOWN = new Map<string, PageCounts>()
const KNOWN_MAX = 5_000

export function countsOf(markdown: string, kind: RecoveryDocumentKind, language: SpecLanguage): PageCounts {
  const key = `${kind}:${language}:${markdown.length}:${Bun.hash(markdown)}`
  const known = KNOWN.get(key)
  if (known) return known
  const requirements = casedRequirementsOf(markdown, kind)
  const criteria = requirements.flatMap((r) => r.criteria)
  const counts: PageCounts = {
    requirements: requirements.length,
    criteria: criteria.length,
    edges: criteria.filter((c) => parseEarsStatement(c.text, language)?.pattern === 'unwanted').length,
    unwritten: kind === 'feature' ? unwrittenSections(markdown).length : 0,
  }
  if (KNOWN.size >= KNOWN_MAX) KNOWN.delete(KNOWN.keys().next().value!)
  KNOWN.set(key, counts)
  return counts
}

export async function pagesOfReport(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId'>): Promise<ReportPage[]> {
  const rows = await tx.named('specs.recovery.report_pages')<Omit<ReportPage, 'counts'> & { markdown: string | null }>`
    select d.id, d.area_id as "areaId", d.kind, coalesce(s.name, d.name) as name, coalesce(s.title, d.title) as title, d.message_id as "messageId", d.proposal_id as "proposalId", d.document_id as "documentId",
      d.document_id is not null and s.id is null as "isGone", case when d.document_id is null then p.proposal ->> 'markdown' else s.markdown end as markdown,
      case when d.document_id is null and jsonb_typeof(p.proposal -> 'sources') = 'array' then array(select x ->> 'point' from jsonb_array_elements(p.proposal -> 'sources') x where x ? 'point') else '{}' end as points
    from recovery_documents d
      left join spec_documents s on s.org_id = d.org_id and s.id = d.document_id and s.deleted_at is null
      left join spec_agent_chat_messages m on m.org_id = d.org_id and m.id = d.message_id
      left join lateral (select x as proposal from jsonb_array_elements(case when jsonb_typeof(m.proposals) = 'array' then m.proposals else '[]'::jsonb end) x where x ->> 'id' = d.proposal_id limit 1) p on d.document_id is null
    where d.org_id = ${tx.orgId} and d.run_id = ${run.id} order by d.created_at, d.id`
  if (rows.length === 0) return []
  const { language } = await projectWritingStandard(tx, run.projectId)
  return rows.map(({ markdown, ...page }) => ({ ...page, counts: page.isGone || !markdown ? { requirements: 0, criteria: 0, edges: 0, unwritten: 0 } : countsOf(markdown, page.kind, language) }))
}

/** #2420: the flags that a run raised on pages of runs before, with these pages. */
export interface FlaggedEarlier {
  pages: ReportPage[]
  /** The comments, by their ids. */
  threads: ReadonlySet<string>
}

const NOTHING: PageCounts = { requirements: 0, criteria: 0, edges: 0, unwritten: 0 }

/** Read by the comments that came since the run began, since each knows the flag that it was made of (`raised_from`), and the flag its run. */
export async function flaggedEarlier(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId' | 'createdAt'>): Promise<FlaggedEarlier | undefined> {
  const rows = await tx.named('specs.recovery.flagged_earlier')<Omit<ReportPage, 'counts' | 'isGone' | 'points'> & { threadId: string }>`
    with raised as (
      select t.id, t.document_id, case when t.raised_from ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}:[^:]+:[0-9]{1,6}$' then string_to_array(t.raised_from, ':') end as at
      from spec_comment_threads t
      where t.org_id = ${tx.orgId} and t.project_id = ${run.projectId} and t.flag is not null and t.raised_from is not null and t.created_at >= ${run.createdAt}
        and not exists (select 1 from recovery_documents w where w.org_id = t.org_id and w.run_id = ${run.id} and w.document_id = t.document_id)
    )
    select r.id as "threadId", d.id, d.area_id as "areaId", d.kind, s.name, s.title, d.message_id as "messageId", d.proposal_id as "proposalId", d.document_id as "documentId"
    from raised r
      join recovery_documents d on d.org_id = ${tx.orgId} and d.document_id = r.document_id and d.message_id = r.at[1]::uuid and d.proposal_id = r.at[2]
      join spec_documents s on s.org_id = d.org_id and s.id = d.document_id and s.deleted_at is null
      join spec_agent_chat_messages m on m.org_id = d.org_id and m.id = d.message_id and jsonb_typeof(m.proposals) = 'array'
      cross join lateral jsonb_array_elements(m.proposals) x
    where r.at is not null and x ->> 'id' = d.proposal_id and x -> 'flags' -> (r.at[3]::int) ->> 'run' = ${run.id} order by d.created_at, d.id, r.id`
  if (rows.length === 0) return undefined
  const pages = [...new Map(rows.map(({ threadId: _, ...page }) => [page.documentId, { ...page, isGone: false, points: [], counts: NOTHING }])).values()]
  return { pages, threads: new Set(rows.map((r) => r.threadId)) }
}
