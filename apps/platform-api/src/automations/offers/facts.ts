/**
 * SWI-1: what happened in a project that an automation could have helped with (`Happened`), and how often such things happen there: from
 * the rows that are there anyway, so an offer needs no event of its own and a project from before is read as well as a new one.
 *
 * - Requirements that were changed after their design was written: the texts' own times. A design with nothing in it but the hints it started
 *   with is none.
 * - The pace of the design: the saved edits of the last weeks, put together as the automation does it (`runsOfEdits`: ten quiet minutes, at
 *   most one run an hour for each page).
 * - The pace of the comparison: the chances of `chances.ts`. Of the feedback: the messages.
 */
import type { OrgTx } from '@nexgile/db'
import type { AutomationOfferId } from '@nexgile/platform-client'
import { REQUIREMENTS_AND_DESIGN_IN_STEP_ENTRY } from '@nexgile/spec-model/automations/recommended/requirements-and-design-in-step'
import { hasWrittenDesign, isUnwritten } from '../../specs/feature-designs/store.ts'
import { DEBOUNCE_MIN_GAP_MS } from '../triggers/queue.ts'
import { MOMENT_DAYS, type Happened, type MergeChance } from './moments.ts'

const DAY_MS = 86_400_000
/** Changed requirements that are looked at until one has a written design. */
const REQUIREMENTS_READ = 20
/** Of the activity of a project, the newest rows; a busy one has more, and its pace is that of the days they reach back. */
const ACTIVITY_READ = 20_000
/** The days a pace is worked out from, and the days that must be there. */
export const PACE_DAYS = 28
export const PACE_FROM_DAYS = 7
const TITLE = 400

interface ChangedRequirement {
  id: string
  projectId: string
  specId: string | null
  title: string
  at: Date
  designTitle: string
  designMarkdown: string
}

async function changedRequirement(tx: OrgTx, projectId: string, now: number): Promise<Happened['requirement']> {
  const rows = await tx.named('automations.offer_requirements')<ChangedRequirement>`
    select d.id, d.project_id as "projectId", d.spec_id as "specId", left(coalesce(s.title, d.title), ${TITLE}) as title, d.text_changed_at as at, x.title as "designTitle",
      case when d.kind = 'feature' then x.markdown else '' end as "designMarkdown"
    from spec_documents d
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    join spec_documents x on x.org_id = d.org_id and x.deleted_at is null and x.retired_at is null
      and ((d.kind in ('requirements', 'bugfix') and x.spec_id = d.spec_id and x.kind = 'design') or (d.kind = 'feature' and x.design_feature_id = d.id and x.kind = 'system_design'))
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind in ('requirements', 'bugfix', 'feature') and d.deleted_at is null and d.retired_at is null
      and (d.spec_id is null or s.deleted_at is null) and d.text_changed_at > coalesce(x.behind_since, x.text_changed_at, x.created_at) and d.text_changed_at > ${new Date(now - MOMENT_DAYS * DAY_MS)}
    order by d.text_changed_at desc, d.id limit ${REQUIREMENTS_READ}`
  for (const r of rows) {
    const isWritten = r.specId ? await hasWrittenDesign(tx, r.specId) : !(await isUnwritten(tx, { projectId: r.projectId, scope: 'feature', title: r.designTitle, markdown: r.designMarkdown }))
    if (isWritten) return { at: r.at, documentId: r.id, title: r.title }
  }
  return null
}

async function lastMerge(tx: OrgTx, projectId: string): Promise<MergeChance | null> {
  const [row] = await tx.named('automations.offer_merge')<MergeChance>`
    select c.at, r.id as "repositoryId", left(r.full_name, 400) as repository, c.facts->>'commit' as commit, c.facts->>'before' as before, c.facts->>'deliveryId' as "deliveryId", (c.facts->>'documents')::int as documents
    from automation_chances c
    join spec_project_repositories p on p.org_id = c.org_id and p.project_id = c.project_id and p.git_repository_id::text = c.facts->>'repositoryId'
    join repositories r on r.org_id = p.org_id and r.id = p.git_repository_id and r.removed_at is null
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.line = 'compare'
    order by c.at desc, c.ref desc limit 1`
  return row ?? null
}

async function feedbackFacts(tx: OrgTx, projectId: string): Promise<Happened['feedback']> {
  const [row] = await tx.named('automations.offer_feedback')<{ count: number; themed: number; at: Date | null }>`
    select count(*)::int as count, count(theme_id)::int as themed, max(created_at) as at from feedback_items where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row ?? { count: 0, themed: 0, at: null }
}

export async function whatHappened(tx: OrgTx, projectId: string, wanted: ReadonlySet<AutomationOfferId>, now: number, isConnected: () => Promise<boolean>): Promise<Happened> {
  return {
    merge: wanted.has('compare') ? await lastMerge(tx, projectId) : null,
    isConnected: wanted.has('compare') && (await isConnected()),
    requirement: wanted.has('design') ? await changedRequirement(tx, projectId, now) : null,
    feedback: wanted.has('sort') ? await feedbackFacts(tx, projectId) : { count: 0, themed: 0, at: null },
  }
}

// ---- how often ----

/** The runs that a page's edits start: each after `quietMs` without another edit, and at most one in `gapMs`. `times` in their order. Pure. */
export function runsOfEdits(times: readonly number[], quietMs: number, gapMs: number = DEBOUNCE_MIN_GAP_MS): number[] {
  const runs: number[] = []
  /** The last edit that no run has seen yet. */
  let open: number | null = null
  const settle = (until: number) => {
    while (open !== null) {
      const at = Math.max(open + quietMs, (runs.at(-1) ?? Number.NEGATIVE_INFINITY) + gapMs)
      if (at > until) return
      runs.push(at)
      open = null
    }
  }
  for (const t of times) {
    settle(t)
    open = t
  }
  settle(Number.POSITIVE_INFINITY)
  return runs
}

const DESIGN_TRIGGER = REQUIREMENTS_AND_DESIGN_IN_STEP_ENTRY.trigger as unknown as { kinds: readonly string[]; quietMinutes: number }

/** When something happened that the automation works on, and since when that is known. */
export interface Pace {
  at: number[]
  since: number
}

export async function paceOf(tx: OrgTx, line: AutomationOfferId, projectId: string, now: number): Promise<Pace & { documents: number }> {
  const from = new Date(now - PACE_DAYS * DAY_MS)
  if (line === 'sort') {
    const rows = await tx.named('automations.pace_feedback')<{ at: Date; first: Date }>`
      select created_at as at, (select min(created_at) from feedback_items where org_id = ${tx.orgId} and project_id = ${projectId}) as first
      from feedback_items where org_id = ${tx.orgId} and project_id = ${projectId} and created_at >= ${from} order by created_at limit 20000`
    return { at: rows.map((r) => r.at.getTime()), since: Math.max(from.getTime(), rows[0]?.first.getTime() ?? now), documents: 0 }
  }
  if (line === 'compare') {
    const rows = await tx.named('automations.pace_pushes')<{ at: Date; documents: number; first: Date }>`
      select at, (facts->>'documents')::int as documents, (select min(at) from automation_chances where org_id = ${tx.orgId} and project_id = ${projectId} and line = 'compare') as first
      from automation_chances where org_id = ${tx.orgId} and project_id = ${projectId} and line = 'compare' and at >= ${from} order by at limit 20000`
    return {
      at: rows.map((r) => r.at.getTime()),
      since: Math.max(from.getTime(), rows[0]?.first.getTime() ?? now),
      documents: rows.length === 0 ? 0 : rows.reduce((n, r) => n + r.documents, 0) / rows.length,
    }
  }
  // the pages are looked up by the ids of the edits: compared as text, every edit would be held against every page
  const [edits] = await tx.named('automations.pace_edits')<{ edits: Array<{ d: string; t: number }>; reaches: number | null; made: Date }>`
    with last as materialized (select object_id, verb, at from spec_activity where org_id = ${tx.orgId} and project_id = ${projectId} order by id desc limit ${ACTIVITY_READ}),
      edits as materialized (select object_id::uuid as id, at from last where verb = 'specs.document.changed' and at >= ${from}),
      pages as materialized (
        select id from spec_documents where org_id = ${tx.orgId} and id = any(array(select distinct id from edits)) and kind = any(${`{${DESIGN_TRIGGER.kinds.join(',')}}`}::text[]))
    select coalesce((select jsonb_agg(jsonb_build_object('d', e.id, 't', floor(extract(epoch from e.at) * 1000)) order by e.at) from edits e where e.id in (select id from pages)), '[]'::jsonb) as edits,
      case when (select count(*) from last) = ${ACTIVITY_READ} then (select floor(extract(epoch from min(at)) * 1000)::float8 from last) end as reaches,
      (select created_at from spec_projects where org_id = ${tx.orgId} and id = ${projectId}) as made`
  const ofPage = Map.groupBy(edits?.edits ?? [], (e) => e.d)
  const at = [...ofPage.values()].flatMap((page) => runsOfEdits(page.map((e) => Number(e.t)), DESIGN_TRIGGER.quietMinutes * 60_000)).sort((a, b) => a - b)
  return { at, since: Math.max(from.getTime(), edits?.reaches ?? 0, edits?.made.getTime() ?? now), documents: 0 }
}

/** Runs in thirty days at the project's pace; null while there are not enough days to say it. Pure. */
export function perMonth(pace: Pace, now: number): number | null {
  const days = (now - pace.since) / DAY_MS
  return days < PACE_FROM_DAYS ? null : (pace.at.length / Math.min(days, PACE_DAYS)) * 30
}
