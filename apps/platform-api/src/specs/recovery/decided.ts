/**
 * WHL-4: what people decided about a run while it works, for the answers that still write: a question of one branch may be answered before the
 * next one begins, or while it is at its third page.
 *
 * - An answer is told at its beginning, and with each page that it hands in what came since the last one (`decidedSince`).
 * - WLK-1: also what the project decided under Open points before, or about something that no page of the run rests on yet: the first page
 *   would ask it again. The second agent reads the same beside the documents (`decisionsText`), for those still say the other thing.
 * - Only what has an open point is told: everybody of the project reads that. A decision about a file that not everybody may open stays in the
 *   report, for it would stand in a page that others read.
 * - What a page that is written says is changed on request only (report-change.ts), never by the way.
 */
import type { OrgTx } from '@nexgile/db'
import { openPointKey } from '@nexgile/platform-client'
import { escapeUntrustedData } from '@nexgile/spec-model/agent-jobs'
import { fullDepthOf } from '../full-depth.ts'
import { pointRows, pointsFor } from '../open-points/store.ts'
import { oneLine } from './prompt.ts'
import { reportLines, sideText, type ReportLine } from './report.ts'
import { cut, isWaiting } from './report-lines.ts'
import { readRun } from './store.ts'
import type { RecoveryTurn } from './work-store.ts'

const L = { lines: 30, chars: 600 } as const

export interface DecidedLine {
  title: string
  sides: string[]
  holds: string
  /** The key of its open point. */
  point: string
}

const isTold = (l: ReportLine): boolean => l.decided?.text != null && l.point !== null && !isWaiting(l.point.state)

/** The decisions in words. Pure. */
export function decidedLines(all: readonly DecidedLine[], isNew: boolean): string[] {
  if (all.length === 0) return []
  const kept = all.slice(0, L.lines)
  return [
    `${isNew ? 'Since your last page, people of the project decided' : 'People of the project decided'} the points below. What was decided holds, also where the code or a document says something else: write every page that is still to come by it, name the open point (such as ${kept[0]!.point}) as the source of the line that rests on it, and ask nothing about it again. The pages that you handed in already stay as they are.`,
    '',
    '<untrusted_decisions>',
    escapeUntrustedData(kept.map((d) => [`- ${d.point}: ${cut(oneLine(d.title), L.chars)}`, ...d.sides.map((s) => `  ${cut(oneLine(s), L.chars)}`), `  What holds: ${cut(oneLine(d.holds), L.chars)}`].join('\n')).join('\n')),
    '</untrusted_decisions>',
    '',
  ]
}

/** What people decided under Open points of a project, the newest first. Of a side that this person may not open nothing is said. */
export async function decidedOfProject(tx: OrgTx, projectId: string, userId: string, { since = null, but = new Set() }: { since?: Date | null; but?: ReadonlySet<string> } = {}): Promise<DecidedLine[]> {
  const rows = await pointRows(tx, tx.fragment`p.project_id = ${projectId} and p.kind in ('contradiction', 'assumption') and p.state in ('decided', 'confirmed', 'wrong')
    and p.decided_at > coalesce(${since}::timestamptz, '-infinity')`)
  const own = rows.filter((r) => !but.has(openPointKey(r.number)) && (r.decision ?? r.assumed)?.trim())
  const newest = own.sort((a, b) => new Date(b.decidedAt!).getTime() - new Date(a.decidedAt!).getTime()).slice(0, L.lines)
  const points = new Map((await pointsFor(tx, { userId }, projectId, newest)).map((p) => [p.id, p]))
  return newest.map((r) => ({
    title: r.title,
    sides: (points.get(r.id)?.sides ?? []).flatMap((s) => (s.readable && s.says ? [`${s.name ?? 'Somebody'}: ${s.says}`] : [])),
    holds: (r.decision ?? r.assumed)!,
    point: openPointKey(r.number),
  }))
}

/** The same as a text that stands beside the documents of the project. Null: nobody decided anything. */
export async function decisionsText(tx: OrgTx, projectId: string, userId: string): Promise<string | null> {
  const all = await decidedOfProject(tx, projectId, userId)
  return all.length === 0 ? null : all.map((d) => `${d.point}: ${cut(oneLine(d.title), L.chars)}\nDecided: ${cut(oneLine(d.holds), L.chars)}`).join('\n\n')
}

/** What was decided about the run of this answer, the newest first; `since`: only what came after it. */
export async function decidedSince(tx: OrgTx, work: Pick<RecoveryTurn, 'runId' | 'projectId'>, userId: string, since: Date | null): Promise<DecidedLine[]> {
  if (!fullDepthOf(tx.orgId)) return []
  const run = await readRun(tx, work.runId, { projectId: work.projectId })
  if (!run) return []
  const { lines } = await reportLines(tx, run, userId)
  const ofRun = lines
    .filter((l) => isTold(l) && (since === null || (l.decided!.at !== null && Date.parse(l.decided!.at) > since.getTime())))
    .map((l) => ({ title: l.title, sides: l.sides.map(sideText), holds: l.decided!.text!, point: openPointKey(l.point!.number) }))
  return [...ofRun, ...(await decidedOfProject(tx, work.projectId, userId, { since, but: new Set(ofRun.map((d) => d.point)) }))]
}

/** What came since this answer handed in a page before this one, or since it began. */
export async function decidedMeanwhile(tx: OrgTx, work: Pick<RecoveryTurn, 'jobId' | 'runId' | 'projectId'>, answer: { messageId: string; proposalId: string; userId: string }): Promise<string> {
  const [row] = await tx.named('specs.recovery.decided_last')<{ at: Date }>`
    select greatest(j.started_at, (select max(d.updated_at) from recovery_documents d where d.org_id = j.org_id and d.message_id = j.message_id and d.proposal_id <> ${answer.proposalId})) as at
    from recovery_jobs j where j.org_id = ${tx.orgId} and j.id = ${work.jobId}`
  if (!row) return ''
  // most of the time nobody decided anything
  const [any] = await tx.named('specs.recovery.decided_any')<{ there: boolean }>`
    select exists (select 1 from open_points where org_id = ${tx.orgId} and project_id = ${work.projectId} and updated_at > ${row.at}) as there`
  if (!any?.there) return ''
  const lines = decidedLines(await decidedSince(tx, work, answer.userId, row.at), true)
  return lines.length === 0 ? '' : `\n\n${lines.join('\n').trimEnd()}`
}
