/**
 * WHL-5: what a person does with a line of the report of a long run (docs/specs/recovery-runs.md#the-report).
 *
 * - **Decide** and **Ask** make an open point of a line, or go on with the one that it has, so the decision stands at the pages it is about, in the
 *   list of open points and in the report, and is one thing in all three. What is decided at the open point stands here too.
 * - Everybody of the project reads an open point. A line from a file that not everybody may open becomes none: its decision is kept at the
 *   line, for whoever sees the line, and nobody can be asked about it here.
 * - A person says what holds. Nothing here changes a page that somebody took over: the agent suggests that on its own request (report-change.ts), and
 *   what it suggested because of a decision goes with that decision. The answer to a flag of a page that waits goes into its text at once (report-waiting.ts).
 * - Who decides something that somebody else changed since is told so (409 `version_conflict`), with the line as it is now.
 */
import type { OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS, RECOVERY_REPORT_LIMITS, openPointKey, type AskReportLinesBody, type DecideOpenPointBody, type DecideReportLineBody, type OrderReportLineBody } from '@nexgile/platform-client'
import { scoreBetween, spread } from '@nexgile/spec-model/run-report-order'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { findLiveProject, type SpecsProjectRef } from '../authz.ts'
import { createPoint, dayOf, decidePoint, openPointsOn, updatePoint, type OpenPointsEnv } from '../open-points/service.ts'
import { readPoint, type OpenPointRow } from '../open-points/store.ts'
import { peopleOf, restrictedAmong } from '../restricted/files.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { cut, isWaiting } from './report-lines.ts'
import { lockReport, writeReportLine, writeScores } from './report-store.ts'
import { apart, standing } from './report-same.ts'
import { groupOf, hasLines, oneLineJson, reportLines, reportRefused, seenOf, sideText, stateOf, type ReportLine } from './report.ts'
import { reopenFlags, settleFlags, type Decided } from './report-waiting.ts'
import { RECOVERY_REPORT_ATTEMPTS, RECOVERY_REPORT_JOB, said } from './service.ts'
import { readRun, type RunRow } from './store.ts'
import { enqueueWith } from './work-store.ts'

const P = OPEN_POINT_LIMITS
const DAY_MS = 86_400_000
const DECIDED = 'Decided in the report of a long run.'
const NOT_ON_PAPER = 'The product does not do this. What the document says about it is out of date.'

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

interface Who {
  tx: OrgTx
  env: OpenPointsEnv
  ctx: SpecsContext
  actor: SpecsChangeActor
  run: RunRow
  project: SpecsProjectRef
}

/** The report's lines, held until this is done: nobody else decides, asks or orders in the project meanwhile. */
async function open(tx: OrgTx, env: OpenPointsEnv, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, runId: string): Promise<{ who: Who; lines: ReportLine[] }> {
  await lockReport(tx, projectId)
  const run = await readRun(tx, runId, { projectId })
  const project = await findLiveProject(tx, projectId)
  if (!run || !project) throw new ApiError('not_found')
  if (!hasLines(run)) throw reportRefused('report_not_ready', 'There is a report once the run has written something.', { state: run.state })
  return { who: { tx, env, ctx, actor, run, project }, lines: (await reportLines(tx, run, actor.userId)).lines }
}

const changed = async (tx: OrgTx, line: ReportLine) => new ApiError('version_conflict', 'Somebody else changed this line since you opened the report; nothing was changed.', { details: { current: await oneLineJson(tx, line) } })
const gone = () => reportRefused('report_line_gone', 'This line is not in the report any more. Load it again.')

/** The line as the person saw it. */
export async function lineSeen(tx: OrgTx, lines: readonly ReportLine[], id: string, seen: string): Promise<ReportLine> {
  const line = lines.find((l) => l.id === id)
  if (!line) throw gone()
  if (seenOf(line) !== seen) throw await changed(tx, line)
  return line
}

/** The open point as it is at this moment: one of these lines can have changed the point of another. */
async function pointNow({ tx, run }: Who, line: ReportLine): Promise<OpenPointRow | null> {
  return line.point ? readPoint(tx, run.projectId, line.point.number, { lock: true }) : null
}
const at = (p: OpenPointRow) => new Date(p.updatedAt).toISOString()

/** Whether everybody of the project may open what the line rests on. */
async function isOpenToAll({ tx, run }: Who, line: ReportLine): Promise<boolean> {
  return line.files.length === 0 || (await restrictedAmong(tx, run.projectId, await peopleOf(tx, run.projectId), line.files)).length === 0
}

const questionOf = (line: ReportLine) => cut(line.kind === 'only_on_paper' ? `Should the product do this? ${line.title}` : line.title, P.titleChars).replace(/\s+/g, ' ')

/** The open point of a line, made when it has none. */
async function pointFor(who: Who, line: ReportLine, to: { ownerId: string; dueOn: string } | null): Promise<OpenPointRow> {
  const { tx, env, actor, project } = who
  const now = await pointNow(who, line)
  if (now) return now
  const note = [...(line.title === questionOf(line) ? [] : [line.title]), ...line.sides.map(sideText), ...(line.page ? [`Page: ${line.page.title}`] : line.about ? [`Found in: ${line.about}`] : [])].join('\n')
  return createPoint(tx, env, { userId: actor.userId }, actor, project, {
    body: { kind: 'assumption', title: questionOf(line), sides: [], assumed: line.now, ...(note ? { note: cut(note, P.noteChars) } : {}), ...(to ?? {}), evenIfThere: true },
    links: line.documents.slice(0, P.links).map((documentId) => ({ documentId })),
    state: 'open',
    ...(to ? {} : { isDecidedNow: true }),
  })
}

/** What holds from now on, in words. */
function wordsOf(line: ReportLine, body: DecideReportLineBody): string | null {
  if (body.text !== undefined) return body.text
  if (body.optionId !== undefined) {
    const option = line.options.find((o) => o.id === body.optionId)
    if (!option) throw invalid('body.optionId', 'is not an answer to this question')
    return option.label
  }
  const saidBy = (...who: string[]) => line.sides.find((s) => who.includes(s.who))?.says ?? null
  if (body.choice === 'paper') return line.kind === 'only_on_paper' ? line.title : saidBy('file', 'ticket', 'page')
  if (body.choice === 'code') return saidBy('code') ?? (line.kind === 'only_on_paper' ? NOT_ON_PAPER : null)
  return null
}

function outcomeOf(line: ReportLine, point: OpenPointRow, body: DecideReportLineBody, text: string | null, reason: string): DecideOpenPointBody {
  const updatedAt = at(point)
  if (body.choice === 'nothing') return { outcome: 'dismissed', reason, updatedAt }
  if (text === null) throw invalid('body.text', 'say what holds: nobody wrote it down')
  const decision = cut(text, P.decisionChars)
  if (point.kind === 'contradiction') return { outcome: 'decided', decision, reason, updatedAt }
  // what was assumed holds, or something else does: then the requirements that rest on it have to be looked at
  const holds = point.assumed === null ? body.choice !== 'code' : point.assumed.trim() === decision.trim()
  return { outcome: holds ? 'confirmed' : 'wrong', decision, reason, updatedAt }
}

export async function decideLine(tx: OrgTx, env: OpenPointsEnv, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, runId: string, body: DecideReportLineBody): Promise<RunRow> {
  const { who, lines } = await open(tx, env, ctx, actor, projectId, runId)
  const { run } = who
  const line = await lineSeen(tx, lines, body.line, body.seen)
  if (!isHere(line)) throw reportRefused('report_line_elsewhere', 'This is decided where it stands, not in the report.', { does: line.does })
  const now = new Date(ctx.now())
  if (body.choice === 'open') {
    await takeBack(who, line, now)
    await said(tx, ctx, actor, run, 'report_taken_back')
    return run
  }
  const text = wordsOf(line, body)
  const decision = text === null || body.choice === 'nothing' ? null : await enforceText(tx, text, RECOVERY_REPORT_LIMITS.decisionChars)
  const why = body.why ? await enforceText(tx, body.why, RECOVERY_REPORT_LIMITS.whyChars) : null
  await withdrawLater(who, line, now)
  const own = { choice: body.choice, decision, why, decidedBy: actor.userId, decidedIn: run.id, decidedAt: now, askedAt: null, changeJobId: null }
  // an answer that keeps a sentence of a page that waits needs no open point: nothing rests on it, and it stays with the flag
  const isKept = line.does === 'waiting' && (body.choice === 'nothing' || line.options.some((o) => o.id === body.optionId && o.text?.is === 'keeps'))
  const hasPoint = line.point !== null || (!isKept && openPointsOn(env, tx.orgId, actor.userId) && (await isOpenToAll(who, line)))
  let source: number | null = null
  if (!hasPoint) {
    if (decision === null && body.choice !== 'nothing') throw invalid('body.text', 'say what holds: nobody wrote it down')
    await writeReportLine(tx, projectId, line, line.row, own, now)
  } else {
    let point = await pointFor(who, line, null)
    const reader = { userId: actor.userId }
    if (!isWaiting(point.state)) {
      // it is decided anew: the point's history has both
      await decidePoint(tx, env, reader, actor, projectId, point.number, { outcome: 'reopened', reason: why ?? 'Decided anew in the report of a long run.', updatedAt: at(point) })
      point = (await readPoint(tx, projectId, point.number))!
    }
    await decidePoint(tx, env, reader, actor, projectId, point.number, outcomeOf(line, point, body, decision, why ?? DECIDED))
    await writeReportLine(tx, projectId, line, line.row, { ...own, pointId: point.id }, now)
    source = decision === null ? null : point.number
  }
  if (line.waits) await intoPages(who, line, body, { text: decision, why, by: actor.userId, at: now.toISOString() }, source)
  await said(tx, ctx, actor, run, 'report_decided')
  return run
}

/** Whether the decision is made in the report: it is the only place for it, or the page that it is about waits to be taken over. */
const isHere = (line: Pick<ReportLine, 'does'>): boolean => line.does === 'decide' || line.does === 'waiting'

/** The answer to a flag goes into the pages that wait, with the decision as what the sentence rests on from now on. */
async function intoPages({ tx, run }: Who, line: ReportLine, body: DecideReportLineBody, d: Pick<Decided, 'text' | 'why' | 'by' | 'at'>, point: number | null): Promise<void> {
  const { at: flags, question, as } = line.waits!
  if (as !== null) await reopenFlags(tx, run.projectId, flags)
  const n = body.optionId === undefined ? null : Number(body.optionId)
  const isSettled = await settleFlags(tx, run.projectId, flags, question, { ...d, n, isNothing: body.choice === 'nothing' }, point === null ? {} : { add: (a) => ({ anchor: a.id, anchorText: a.text, point: openPointKey(point), decided: true }) })
  // somebody took the page over in this moment, or the agent wrote it again
  if (!isSettled) throw await changed(tx, line)
}

/** What the agent suggested on a page because of the decision of before, and nobody accepted, goes once this is stored (report-change.ts). */
async function withdrawLater({ tx, run }: Who, line: ReportLine, now: Date): Promise<void> {
  const jobId = line.row?.changeJobId
  if (jobId) await enqueueWith(tx, { kind: RECOVERY_REPORT_JOB, payload: { runId: run.id, withdraw: jobId }, dedupeKey: `specs-recovery-report-change:${jobId}`, runAt: now, maxAttempts: RECOVERY_REPORT_ATTEMPTS, seesThis: true })
}

/** The line waits again: a decision made here or at its open point goes, and nobody is asked any more. */
async function takeBack(who: Who, line: ReportLine, now: Date): Promise<void> {
  const { tx, env, actor, run } = who
  const state = stateOf(line)
  if (state === 'open') return
  if (line.isDerived) throw reportRefused('report_line_elsewhere', 'This was settled by a line that asks the same, so it is changed there.', { does: 'line' })
  const point = await pointNow(who, line)
  if (state === 'decided' && !point && line.row?.choice == null) throw reportRefused('report_line_elsewhere', 'This was decided in the chat of its area, so it is changed there.', { does: 'chat' })
  if (point) {
    const reader = { userId: actor.userId }
    if (!isWaiting(point.state)) await decidePoint(tx, env, reader, actor, run.projectId, point.number, { outcome: 'reopened', reason: 'The decision was taken back in the report of a long run.', updatedAt: at(point) })
    const open = (await readPoint(tx, run.projectId, point.number))!
    if (open.ownerId !== actor.userId) await updatePoint(tx, env, reader, actor, run.projectId, point.number, { ownerId: actor.userId, dueOn: null, updatedAt: at(open) })
  }
  await withdrawLater(who, line, now)
  // what the agent wrote there goes with its job
  if (line.waits?.as) await reopenFlags(tx, run.projectId, line.waits.at, line.point ? { drop: (s) => 'point' in s && s.point === openPointKey(line.point!.number) } : {})
  await writeReportLine(tx, run.projectId, line, line.row, { choice: null, decision: null, why: null, decidedBy: null, decidedIn: null, decidedAt: null, askedAt: null, changeJobId: null, ...(point ? { pointId: point.id } : {}) }, now)
}

/** Asks people of the project, each line with an open point of theirs. All or nothing. */
export async function askLines(tx: OrgTx, env: OpenPointsEnv, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, runId: string, { asks }: AskReportLinesBody): Promise<RunRow> {
  const { who, lines } = await open(tx, env, ctx, actor, projectId, runId)
  const now = new Date(ctx.now())
  const dueOn = dayOf(env.now() + RECOVERY_REPORT_LIMITS.askDays * DAY_MS)
  const reader = { userId: actor.userId }
  for (const [i, ask] of asks.entries()) {
    const line = await lineSeen(tx, lines, ask.line, ask.seen)
    if (!isHere(line)) throw reportRefused('report_line_elsewhere', 'This is decided where it stands, not in the report.', { does: line.does })
    if (stateOf(line) === 'decided') throw invalid(`body.asks.${i}.line`, 'is decided already')
    if (line.point === null && !(await isOpenToAll(who, line))) throw reportRefused('report_line_closed', 'Not everybody of the project may open the document that says this, so nobody can be asked about it here.', { line: line.id })
    const to = { ownerId: ask.personId, dueOn }
    const there = await pointNow(who, line)
    const point = there ?? (await pointFor(who, line, to))
    if (there?.state === 'proposed') await decidePoint(tx, env, reader, actor, projectId, there.number, { outcome: 'accepted', ...to, updatedAt: at(there) })
    else if (there && there.ownerId !== ask.personId) await updatePoint(tx, env, reader, actor, projectId, there.number, { ...to, updatedAt: at(there) })
    await writeReportLine(tx, projectId, line, line.row, { pointId: point.id, askedAt: now, choice: null, decision: null, why: null, decidedBy: null, decidedIn: null, decidedAt: null }, now)
  }
  await said(tx, ctx, actor, who.run, 'report_asked')
  return who.run
}

/** Gives a line another place among those of its group that wait, or says what it costs when it is wrong. */
export async function orderLine(tx: OrgTx, env: OpenPointsEnv, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, runId: string, body: OrderReportLineBody): Promise<RunRow> {
  const { who, lines } = await open(tx, env, ctx, actor, projectId, runId)
  const line = lines.find((l) => l.id === body.line)
  if (!line) throw gone()
  if ((line.row?.version ?? 0) !== body.version) throw await changed(tx, line)
  const now = new Date(ctx.now())
  if (body.apart) {
    if (line.main === null && line.others.length === 0) throw reportRefused('report_line_alone', 'No other line of the report asks the same as this one.')
    for (const { line: one, sameAs } of apart(line)) await writeReportLine(tx, projectId, one, one.row, { sameAs }, now, one === line)
    await said(tx, ctx, actor, who.run, 'report_ordered')
    return who.run
  }
  let { score } = line.weight
  let isMoved = line.row?.isMoved ?? false
  if (body.after !== undefined) {
    const others = standing(lines).filter((l) => l !== line && groupOf(l) === groupOf(line) && stateOf(l) === 'open')
    const place = body.after === null ? 0 : others.findIndex((l) => l.id === body.after) + 1
    if (body.after !== null && place === 0) throw invalid('body.after', 'is not another line of its group that waits')
    const between = scoreBetween(others[place - 1]?.weight.score ?? null, others[place]?.weight.score ?? null)
    if (between === null) {
      const all = [...others.slice(0, place), line, ...others.slice(place)]
      const scores = spread(all.length)
      await writeScores(tx, projectId, all.map((l, i) => ({ same: l.same, files: l.files, score: scores[i]! })), now)
      score = scores[place]!
    } else score = between
    isMoved = true
  }
  const says = body.costs !== undefined || body.reason !== undefined
  const reason = body.reason === undefined ? line.weight.reason : body.reason ? await enforceText(tx, body.reason, RECOVERY_REPORT_LIMITS.reasonChars) : null
  await writeReportLine(tx, projectId, line, line.row, { score, isMoved, ...(says ? { costs: body.costs ?? line.weight.costs, reason, weighedBy: 'person' } : {}) }, now, true)
  await said(tx, ctx, actor, who.run, 'report_ordered')
  return who.run
}
