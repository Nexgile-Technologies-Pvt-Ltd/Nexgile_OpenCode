/**
 * DFT-6: the list **Code and documents** (docs/specs/drift-checks.md, "The list"): a project's differences in short lines, with the numbers
 * of its filters, when a check looked at the code last, and the answers for several whose changes wait for a review.
 *
 * What a reader may not see is left out as on the page of one difference (view.ts): the code of a repository that they cannot open, and a
 * document outside their parts, stand there without what they say; the commit of the last check only for who may see the code.
 */
import type { OrgTx } from '@nexgile/db'
import { DIFFERENCE_LIMITS, type DifferenceDocument, type DifferenceGroup, type DifferenceLine, type DifferenceOverview, type DifferenceOverviewQuery, type DifferencePlaceKind, type DifferencesAtWork } from '@nexgile/platform-client'
import { DETECT_CODE_DRIFT_ENTRY } from '@nexgile/spec-model/automations/recommended/detect-code-drift'
import type { z } from 'zod'
import { startOfUtcMonth } from '../../automations/rules.ts'
import { defaultHasNoPrice } from '../../modules/ai-settings/model-words.ts'
import { pointDocuments } from '../../specs/open-points/store.ts'
import { commitPage } from '../../specs/repo-sync/host-pages.ts'
import { unreadJson, unreadRepositories } from '../../specs/repo-sync/unread.ts'
import { pendingDocuments } from '../../specs/suggestions.ts'
import { reportOf } from './changes.ts'
import { repositoriesOf } from './repositories.ts'
import { RIGHT_FOR } from './rights.ts'
import { countDifferences, itemsOf, listDifferences, placesOf, readRows, waitingOf, type PlaceRow } from './store.ts'
import { namesOf, type DifferenceReader } from './view.ts'
import { DIFFERENCE_CHANGES_KIND } from './work.ts'

const L = DIFFERENCE_LIMITS
/** What the changes for one design cost until the organisation has some of its own: a question, two passages and an answer of a few lines. */
const USD_PER_DESIGN = 0.03
/** The last answers whose cost is looked at. */
const COSTS_READ = 20

/** What a difference is about. One with a requirement among its sides is about that, whatever else is. */
export const groupOf = (sides: readonly DifferencePlaceKind[]): DifferenceGroup => (sides.includes('requirement') ? 'requirements' : sides.includes('code') ? 'designs' : 'documents')

const shown = ({ id, kind, name, title, specSlug, specTitle }: z.input<typeof DifferenceDocument>): z.input<typeof DifferenceDocument> => ({ id, kind, name, title, specSlug, specTitle })
const iso = (d: Date) => new Date(d).toISOString()
/** The words of a place in a line of the list: those of a rule are a whole sentence and more, which the difference itself has. */
const HEADING_CHARS = 200
const inShort = (words: string | null) => (words === null || words.length <= HEADING_CHARS ? words : `${words.slice(0, HEADING_CHARS - 1).trimEnd()}…`)

type Line = z.input<typeof DifferenceLine>
type Reader = Pick<DifferenceReader, 'actions' | 'me' | 'repositories' | 'isForParts' | 'isGuest'>

/** A page of the list, in short lines. */
async function linesOf(tx: OrgTx, projectId: string, query: z.output<typeof DifferenceOverviewQuery>, reader: Reader): Promise<{ items: Line[]; nextCursor: string | null; matching?: number }> {
  // any month: a link to one stays right for as long as the differences are kept
  const month = query.foundIn === undefined ? null : new Date(`${query.foundIn}-01T00:00:00.000Z`)
  const { rows, nextCursor, matching } = await listDifferences(
    tx,
    projectId,
    { state: query.show === 'mine' ? 'waiting' : query.show, ...(query.show === 'mine' ? { mine: 'true' as const } : {}), limit: query.limit, cursor: query.cursor, ...(month ? { found: { from: month, to: startOfUtcMonth(month, 1) } } : {}), ...(query.q === undefined ? {} : { search: { words: query.q, repositories: reader.repositories } }) },
    reader.me,
  )
  const ids = rows.map((r) => r.id)
  const places = await placesOf(tx, ids)
  const documents = await pointDocuments(tx, [...places.values()].flat().flatMap((p) => p.documentId ?? []))
  const names = await namesOf(tx, rows.flatMap((r) => [r.responsibleId, r.askedId, r.decidedBy]))
  const items = await itemsOf(tx, rows.flatMap((r) => r.workItemId ?? []))
  const waiting = await waitingOf(tx, projectId, ids, reader.me)
  const person = (userId: string | null) => ({ userId, name: userId ? (names.get(userId) ?? null) : null })
  const mayOpen = (id: string | null) => reader.repositories === null || (id !== null && reader.repositories.has(id.toLowerCase()))
  const sideFor = (p: PlaceRow): Line['sides'][number] => {
    if (p.kind === 'code') return { kind: p.kind, readable: mayOpen(p.repositoryId), value: mayOpen(p.repositoryId) ? p.value : null, document: null, anchor: null, heading: null }
    const d = p.documentId ? documents.get(p.documentId) : undefined
    return { kind: p.kind, readable: true, value: p.value, document: d ? shown(d) : null, anchor: p.anchor, heading: inShort(p.anchorText) }
  }
  return {
    nextCursor,
    ...(matching === null ? {} : { matching }),
    items: rows.map((r) => {
      const own = places.get(r.id) ?? []
      const left = own.map((p) => p.kind)
      // sides that are in no row the reader sees: outside their parts, the code for a guest, or of a document that was deleted for good
      const missing = r.sides.filter((kind) => {
        const i = left.indexOf(kind)
        if (i >= 0) left.splice(i, 1)
        return i < 0
      })
      const asked = r.state === 'asked' && r.askedId ? r.askedId : r.responsibleId
      return {
        number: r.number,
        version: r.version,
        question: r.question,
        state: r.state,
        group: groupOf(r.sides),
        waitsForMe: waiting.get(r.id)?.mine ?? false,
        beforeMerge: r.beforeMerge,
        since: iso(r.since),
        sides: [...own.map(sideFor), ...missing.map((kind) => ({ kind, readable: !reader.isForParts && !reader.isGuest, value: null, document: null, anchor: null, heading: null }))].slice(0, L.places),
        opinion: r.opinionSide,
        asked: asked ? person(asked) : null,
        pullRequest: r.prNumber,
        problem: r.state === 'open' || r.state === 'asked' ? r.changesProblem : null,
        decided: r.decidedAt ? { by: person(r.decidedBy), at: iso(r.decidedAt) } : null,
        ended: r.endedAt ? { at: iso(r.endedAt), why: r.endedWhy! } : null,
        itemKey: r.workItemId ? (items.get(r.workItemId)?.key ?? null) : null,
      }
    }),
  }
}

/**
 * The last check that looked at the code of the project: a run of the automation **Detect code drift** (or of one that follows its skill),
 * also one that found no page linked to what was pushed, or the check of a pull request. What a check found while it still runs, or whose
 * run is not kept any more, says it too.
 */
async function lastCheck(tx: OrgTx, projectId: string, mayOpen: (repositoryId: string | null) => boolean): Promise<z.input<typeof DifferenceOverview>['checked']> {
  const [last] = await tx.named('drift.differences.last_check')<{ at: Date; commit: string | null; repositoryId: string | null; pullRequest: number | null }>`
    select * from (
      (select coalesce(r.finished_at, r.created_at) as at, case when r.trigger_summary->>'commit' ~ '^([0-9a-f]{40}|[0-9a-f]{64})$' then r.trigger_summary->>'commit' end as commit,
          r.trigger_summary->>'repositoryId' as "repositoryId", null::int as "pullRequest"
        from automation_runs r join automations a on a.org_id = r.org_id and a.id = r.automation_id
        where r.org_id = ${tx.orgId} and a.project_id = ${projectId} and (a.recommended_id = ${DETECT_CODE_DRIFT_ENTRY.id} or a.action->>'skill' = ${DETECT_CODE_DRIFT_ENTRY.skill!})
          and (r.status = 'succeeded' or (r.status = 'skipped' and r.skipped_reason = 'no_linked_documents'))
        order by coalesce(r.finished_at, r.created_at) desc limit 1)
      union all
      (select c.completed_at, c.head_sha, c.repository_id::text, c.pr_number from drift_checks c join agent_jobs j on j.org_id = c.org_id and j.id = c.job_id and j.status = 'succeeded'
        where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.completed_at is not null order by c.completed_at desc limit 1)
      union all
      (select f.found_at, f.commit_sha, f.repository_id::text, f.pr_number from drift_difference_findings f
        where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.found_by in ('automation', 'pull_request') order by f.found_at desc limit 1)) x
    order by at desc limit 1`
  if (!last) return null
  const isSeen = mayOpen(last.repositoryId)
  const repo = isSeen && last.repositoryId ? (await repositoriesOf(tx, projectId, [last.repositoryId])).get(last.repositoryId) : undefined
  return { at: iso(last.at), commit: isSeen ? last.commit : null, commitUrl: repo && last.commit ? commitPage(repo, last.commit) : null, repository: repo?.fullName ?? null, pullRequest: isSeen ? last.pullRequest : null }
}

/** The answers for several whose changes the agent writes, or somebody has to look at, the newest first. */
async function atWork(tx: OrgTx, projectId: string): Promise<z.input<typeof DifferencesAtWork>[]> {
  const jobs = await tx.named('drift.differences.at_work')<{ jobId: string; userId: string | null; name: string | null; at: Date; isFinished: boolean; report: Record<string, unknown>; differences: number; suggestions: number }>`
    select j.id as "jobId", j.requested_by as "userId", (select left(u.display_name, 200) from users u where u.id = j.requested_by) as name, j.created_at as at, j.finished_at is not null as "isFinished", j.result as report, d.differences, s.pending as suggestions
    from agent_jobs j
      cross join lateral (select count(*)::int as differences from drift_differences d where d.org_id = j.org_id and d.changes_job_id = j.id and d.state in ('text_wrong', 'code_wrong', 'gone')) d
      cross join lateral (select count(*)::int as pending from spec_suggestions s where s.org_id = j.org_id and s.project_id = j.project_id and s.status = 'pending' and s.source = 'agent' and s.source_ref->>'agentRunId' = j.id::text) s
    where j.org_id = ${tx.orgId} and j.project_id = ${projectId} and j.kind = ${DIFFERENCE_CHANGES_KIND} and j.result->>'together' = 'true' and d.differences > 0 and (j.finished_at is null or s.pending > 0)
    order by j.created_at desc limit ${L.atWork}`
  const out: z.input<typeof DifferencesAtWork>[] = []
  for (const { jobId, userId, name, at, isFinished, report, differences, suggestions } of jobs) {
    const { documents, total } = suggestions > 0 ? await pendingDocuments(tx, projectId, { job: jobId, limit: 1 }) : { documents: [], total: 0 }
    const [first] = documents
    const others = isFinished ? await othersOf(tx, report) : []
    out.push({ jobId, by: { userId, name }, at: iso(at), status: isFinished ? 'waiting' : 'writing', differences, suggestions, documents: total, first: first ? shown({ ...first, id: first.documentId, specTitle: first.specName }) : null, others: others.slice(0, L.others), moreOthers: Math.max(0, others.length - L.others) })
  }
  return out
}

/** Requirements and test cases that say the old thing too, and that the job left for a person. A document that the reader may not see is left out. */
async function othersOf(tx: OrgTx, result: Record<string, unknown>): Promise<z.input<typeof DifferencesAtWork>['others']> {
  const { left = [], tests = [] } = reportOf(result)
  const requirements = left.filter((l) => l.isRequirement)
  const open = tests.filter((t) => !t.taken)
  const numbers = new Map([...(await readRows(tx, [...requirements, ...open].flatMap((o) => o.differences)))].map(([id, row]) => [id, row.number]))
  const documents = await pointDocuments(tx, requirements.map((l) => l.documentId))
  const numberOf = (differences: readonly string[]) => differences.flatMap((id) => numbers.get(id) ?? [])[0]
  return [
    ...requirements.flatMap((l) => {
      const d = documents.get(l.documentId)
      const number = numberOf(l.differences)
      return d && number ? [{ number, document: shown(d), test: null }] : []
    }),
    ...open.flatMap((t) => {
      const number = numberOf(t.differences)
      return number ? [{ number, document: null, test: t.key }] : []
    }),
  ]
}

/** What the changes for one design cost about: what the organisation's last answers did. 0 where nobody entered a price for the model. */
async function costPerDesign(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('drift.differences.cost_per_design')<{ usd: number | null }>`
    select (sum(x.usd) / nullif(sum(x.differences), 0))::float8 as usd from (
      select j.cost_usd as usd, jsonb_array_length(j.result->'differences') as differences from agent_jobs j
      where j.org_id = ${tx.orgId} and j.kind = ${DIFFERENCE_CHANGES_KIND} and j.status = 'succeeded' and j.cost_usd > 0 and jsonb_typeof(j.result->'differences') = 'array'
      order by j.finished_at desc limit ${COSTS_READ}) x`
  return row?.usd ?? ((await defaultHasNoPrice(tx)) ? 0 : USD_PER_DESIGN)
}

/** Whether the reader answers several together: not with a role on a part of the project, nor as a guest, who do not see every side. */
export const mayTogether = (reader: Pick<Reader, 'actions' | 'isForParts' | 'isGuest'>, answer: 'text_wrong' | 'code_wrong'): boolean =>
  !reader.isForParts && !reader.isGuest && RIGHT_FOR[answer].some((a) => reader.actions.has(a))

export async function differenceOverview(tx: OrgTx, projectId: string, query: z.output<typeof DifferenceOverviewQuery>, reader: Reader): Promise<z.input<typeof DifferenceOverview>> {
  const { mine, waiting, decided, codeWrong, textWrong, gone } = await countDifferences(tx, projectId, reader.me)
  return {
    ...(await linesOf(tx, projectId, query, reader)),
    counts: { mine, waiting, decided, gone },
    toPutRight: { code: codeWrong, documents: textWrong },
    checked: await lastCheck(tx, projectId, (id) => reader.repositories === null || (id !== null && reader.repositories.has(id.toLowerCase()))),
    unread: (await unreadRepositories(tx, projectId)).filter((r) => reader.repositories === null || reader.repositories.has(r.id.toLowerCase())).slice(0, L.unread).map((r) => ({ repository: r.fullName, provider: r.provider, ...unreadJson(r)! })),
    atWork: await atWork(tx, projectId),
    may: { changeDesigns: mayTogether(reader, 'text_wrong'), makeItems: mayTogether(reader, 'code_wrong') },
    costPerDesignUsd: await costPerDesign(tx),
  }
}
