/**
 * OLD-4: what a person says of differences between the code and the old files, up to 100 at once (docs/specs/old-specs.md).
 *
 * - **The code is right**: the old file is out of date. The decision shows at its statement, on the page of the file.
 * - **The handbook is right**: the code is to be changed, so a bug is filed (where the person may file one).
 * - **Ask the expert**: a rule goes into the person's queue of rules to check (RUL-6). For anything else they get an open point.
 *
 * A difference that has an open point which waits is decided there, with everything that a decision there does; the row in
 * `old_spec_decisions` says so for every later comparison (known.ts). All or nothing: a refusal writes nothing. What somebody else
 * decided meanwhile stands, and is answered as `others`.
 */
import type { OrgTx } from '@nexgile/db'
import { OPEN_POINT_LIMITS, type AnsweredToo, type DecideOldSpecDifferencesBody, type OldSpecDecided, type OldSpecDecisionRefusal, type OldSpecDifference, type OldSpecOutcome, type OpenPointState } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { createTestBug } from '../../testing/bugs.ts'
import { pointsLike } from '../open-points/alike.ts'
import { answerAlike, holdPoints, likePoint } from '../open-points/answer-alike.ts'
import { cutBug, mayFileBugs, placeLine, plain, projectAddress } from '../open-points/behaviour.ts'
import { createPoint, dayOf, decidePoint, updatePoint, type OpenPointsEnv } from '../open-points/service.ts'
import { holdPages, readPoint, sideRowsOf, sourceName } from '../open-points/store.ts'
import { rulesOfNow } from '../rule-certainty.ts'
import { projectOf, requireRuleChecks, sendRules, type RuleChecksEnv } from '../rule-checks/service.ts'
import { lockSending, mayAnswer, release } from '../rule-checks/store.ts'
import { projectPeople } from '../authz.ts'
import { peopleOf, restrictedAmong } from '../restricted/files.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { differencesOf, shown, sidesOfDifference, type Difference } from './differences.ts'
import { said } from './events.ts'
import { isSameDifference, isSettledThere, isWaiting, type Sides } from './known.ts'
import { readPlan, type PlanRow } from './store.ts'
import { queueWork } from './work.ts'

export interface DecideEnv {
  points: OpenPointsEnv
  checks: RuleChecksEnv
}

/** Days that an expert has for a question that is no rule. */
const EXPERT_DAYS = 14
const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('')

const refusal = (reason: OldSpecDecisionRefusal, message: string, differences: readonly string[]) =>
  new ApiError(reason === 'difference_hidden' ? 'forbidden' : 'conflict', message, { details: { reason, differences: [...differences] } })

/** What was said of a difference that is decided: here, or at its open point. */
function outcomeOf(d: Difference): OldSpecOutcome {
  if (d.decision && d.decision.outcome !== 'expert') return d.decision.outcome
  return d.point?.followsOld ? 'handbook' : 'code'
}

type Seen = Difference & { shown: OldSpecDifference }

export async function decideDifferences(tx: OrgTx, env: DecideEnv, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, planId: string, body: DecideOldSpecDifferencesBody): Promise<OldSpecDecided> {
  const plan = await readPlan(tx, planId, { projectId, lock: true })
  if (!plan) throw new ApiError('not_found')
  const ids = [...new Set(body.differences.map((id) => id.toLowerCase()))]
  const { all } = await differencesOf(tx, plan, new Date(ctx.now()))
  const byId = new Map(all.map((d) => [d.id, d]))
  const gone = ids.filter((id) => !byId.has(id))
  if (gone.length > 0) throw refusal('difference_gone', 'Some of these differences are not there any more. Load the list again.', gone)
  const asked = ids.map((id) => byId.get(id)!)
  const details = new Map((await shown(tx, projectId, asked)).map((d) => [d.id, d]))
  const seen = asked.map((d): Seen => ({ ...d, shown: details.get(d.id)! }))
  const hidden = seen.filter((d) => d.shown.handbook?.hidden)
  if (hidden.length > 0) throw refusal('difference_hidden', 'You cannot open the document that says some of these.', hidden.map((d) => d.id))

  const who = { tx, env, ctx, actor, plan }
  if (body.outcome === 'open') {
    const back = seen.filter((d) => d.state !== 'open' || d.decision !== null)
    let rows = await holdAll(tx, plan, back, false)
    for (const d of back) {
      await takeBack(who, d, saidOf(rows, d))
      rows = rows.filter((r) => !isSameDifference(r, d))
    }
    if (back.length > 0) await said(tx, ctx, actor, plan, 'taken_back', { differences: back.length })
    await queueWork(tx, plan.id)
    return { decided: ids, others: [] }
  }

  const { outcome } = body
  const isThere = (d: Seen) => (outcome === 'expert' ? d.state === 'asked' && d.decision?.expertId === body.personId : d.state === 'decided' && outcomeOf(d) === outcome)
  const others = seen.filter((d) => d.state === 'decided' && !isThere(d))
  const left = seen.filter((d) => d.state !== 'decided' && !isThere(d))
  const changed = left.filter((d) => d.shown.today.changed)
  if (changed.length > 0) throw refusal('rule_changed', 'Some of these rules have other words by now. Continue the comparison, then decide.', changed.map((d) => d.id))
  if (outcome === 'handbook') refuseTwoWords(left)
  const rows = await holdAll(tx, plan, left, outcome === 'expert', 'points' in body ? body.points?.map((p) => p.number) : [])
  if (outcome === 'expert') await askExpert(who, left, rows, body.personId)
  else {
    const reason = await enforceText(tx, body.reason.trim(), OPEN_POINT_LIMITS.reasonChars)
    const [first] = left
    if (body.points?.length) {
      if (left.length !== 1 || !first) throw new ApiError('conflict', 'Somebody decided this meanwhile; the other points were not decided.', { details: { reason: 'alike_changed', points: body.points.map((p) => p.number) } })
      await decideWithPoints(who, first, rows, outcome, reason, body.points)
    } else for (const d of left) await decideOne(who, d, rows, outcome, reason)
  }
  if (left.length > 0) {
    await said(tx, ctx, actor, plan, 'decided', { differences: left.length, outcome })
    // a point that is decided makes room for one that waits
    await queueWork(tx, plan.id)
  }
  return { decided: ids.filter((id) => !others.some((o) => o.id === id)), others: others.map((o) => o.id) }
}

/** Two old files, or two chapters, say different things about one rule: a person has to say which of them is right. */
function refuseTwoWords(differences: readonly Seen[]): void {
  const about = Map.groupBy(differences.filter((d) => d.nowSide === 'said' && d.oldKeys.length > 0), (d) => d.nowKeys.toSorted().join(' '))
  const several = [...about.values()].filter((list) => list.some((d) => !isSameDifference(d, list[0]!))).flat()
  if (several.length > 0) throw refusal('statements_differ', 'Some of these are about the same rule and say different things. Only one of them can be right: choose one.', several.map((d) => d.id))
}

interface Who {
  tx: OrgTx
  env: DecideEnv
  ctx: SpecsContext
  actor: SpecsChangeActor
  plan: PlanRow
}

/** A difference, and with it the open points about the same sentence that the person chose too (open-points/answer-alike.ts). */
async function decideWithPoints(who: Who, d: Seen, rows: readonly SaidRow[], outcome: 'code' | 'handbook', reason: string, points: AnsweredToo): Promise<void> {
  const { tx, env, actor, plan } = who
  await holdPoints(tx, plan.projectId, [...(d.point ? [d.point.number] : []), ...points.map((p) => p.number)])
  const point = d.point && (await readPoint(tx, plan.projectId, d.point.number))
  const own = point ? await likePoint(tx, { userId: actor.userId }, point) : []
  const like = [...own, ...(await pointsLike(tx, plan.projectId, d.point?.id ?? null, sidesOfDifference(d))).filter((l) => own.every((o) => o.row.id !== l.row.id))]
  const { text, bugId } = await decideOne(who, d, rows, outcome, reason)
  const says = outcome === 'code' ? 'stays' : 'right'
  await answerAlike([tx, env.points, { userId: actor.userId }, actor], plan.projectId, like, points, { says: () => says, text, reason, bugId })
}

/** Answers what holds from now on, and the bug that says so. `rows` are from before the first of them: what is written here asks no expert. */
async function decideOne(who: Who, d: Seen, rows: readonly SaidRow[], outcome: 'code' | 'handbook', reason: string): Promise<{ text: string; bugId: string | null }> {
  const { tx, env, actor, plan } = who
  const isRight = outcome === 'handbook'
  const old = isRight ? await oldWords(tx, plan, d) : ''
  // one that was decided a moment ago can have settled the point of this one too
  const now = d.point && (await pointNow(tx, d.point.id))
  const point = d.point && now && isWaiting(now.state) ? { ...d.point, updatedAt: now.updatedAt } : null
  let bugId: string | null = null
  if (point?.kind === 'behaviour') {
    // whole: what is shown of a long rule is cut
    const rule = (await rulesOfNow(tx, [d.ruleId!])).get(d.ruleId!)?.text ?? ''
    const seen = { rule, reason, updatedAt: point.updatedAt }
    const decided = await decidePoint(tx, env.points, { userId: actor.userId }, actor, plan.projectId, point.number, isRight ? { outcome: 'fix', right: old, ...seen } : { outcome: 'keep', ...seen })
    bugId = isRight ? (decided.point.fix?.bug?.id ?? null) : null
  } else {
    if (point) {
      const sides = await sideRowsOf(tx, [point.id])
      const side = isRight ? sides.find((s) => s.kind === 'knowledge' && s.sentences.some((k) => d.oldKeys.includes(k))) : sides.find((s) => sourceName(s) === `document ${d.documentId}`)
      await decidePoint(tx, env.points, { userId: actor.userId }, actor, plan.projectId, point.number, { outcome: 'decided', ...(side ? { sideId: side.id } : {}), decision: isRight ? old : cut(d.shown.today.text ?? '', OPEN_POINT_LIMITS.decisionChars), reason, updatedAt: point.updatedAt })
    }
    if (isRight) bugId = await fileBug(who, d, reason)
  }
  await endQuestions(who, d, saidOf(rows, d), 'It was decided meanwhile.')
  await write(who, d, { outcome, reason, pointId: point?.id ?? null, bugId, expertId: null })
  return { text: isRight ? old : cut(d.shown.today.text ?? '', OPEN_POINT_LIMITS.decisionChars), bugId }
}

/** Everybody of the project reads a decision and a bug, and a bug can go to a tracker outside: do they all read these files? */
const isRestricted = async (tx: OrgTx, plan: PlanRow, fileIds: readonly string[]): Promise<boolean> => fileIds.length > 0 && (await restrictedAmong(tx, plan.projectId, await peopleOf(tx, plan.projectId), fileIds)).length > 0

/** What the old file says, as everybody of the project may read it. */
async function oldWords(tx: OrgTx, plan: PlanRow, d: Seen): Promise<string> {
  return (await isRestricted(tx, plan, d.fileIds)) ? 'What the old document says. Not everybody of the project may read it: who may finds its words in Old specs.' : cut(d.shown.handbook?.quote ?? '', OPEN_POINT_LIMITS.decisionChars)
}

/**
 * Everything that this can decide, held before the first of it: the pages, of the points, of the questions to experts and of the rules that an
 * expert is asked about, then the points in the order of their numbers, with `others` that are answered too. Whoever writes a page or answers for one of its rules has the page first
 * too (`holdPages`), and whoever decides several points at once takes them in the same order (`holdPoints`). Before all of it comes the lock of
 * those who send rules to people, as in `sendRules`. Gives all that was said before.
 */
async function holdAll(tx: OrgTx, plan: PlanRow, differences: readonly Seen[], isForExpert: boolean, others: readonly number[] = []): Promise<KeptRow[]> {
  const rows = await decisionsOf(tx, plan)
  const points = [...others, ...differences.flatMap((d) => [...(d.point ? [d.point.number] : []), ...questionsOf(d, saidOf(rows, d)).values()])]
  const pages = isForExpert ? differences.flatMap((d) => (d.shown.today.ruleId !== null && d.documentId ? [d.documentId] : [])) : []
  if (pages.length > 0) {
    await lockSending(tx)
    await holdPages(tx, plan.projectId, { points, pages })
  }
  if (points.length > 0) await holdPoints(tx, plan.projectId, points)
  return rows
}

/** The open point as it is at this moment, held until this is done. Its page is held already (`holdAll`). */
async function pointNow(tx: OrgTx, id: string): Promise<{ state: OpenPointState; ownerId: string | null; updatedAt: string } | null> {
  const [row] = await tx.named('specs.old_specs.point_now')<{ state: OpenPointState; ownerId: string | null; updatedAt: Date }>`
    select state, owner_user_id as "ownerId", updated_at as "updatedAt" from open_points where org_id = ${tx.orgId} and id = ${id} for no key update`
  return row ? { ...row, updatedAt: row.updatedAt.toISOString() } : null
}

interface Written {
  outcome: OldSpecOutcome
  reason: string | null
  pointId: string | null
  bugId: string | null
  expertId: string | null
  at?: Date
}

async function write({ tx, ctx, actor, plan }: Who, d: Seen, w: Written): Promise<void> {
  const text = d.shown.today.text
  await tx.named('specs.old_specs.decision_insert')`
    insert into old_spec_decisions (id, org_id, project_id, kind, outcome, reason, old_keys, now_keys, now_side, now_text, rule_id, document_id, point_id, bug_id, expert_user_id, decided_by, decided_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${plan.projectId}, ${d.kind}, ${w.outcome}, ${w.reason}, ${textArray([...d.oldKeys])}::text[], ${textArray([...d.nowKeys])}::text[], ${d.nowSide}, ${text ? cut(text, 4_000) : null},
      ${d.shown.today.ruleId}::uuid, ${d.shown.today.document?.id ?? null}::uuid, ${w.pointId}::uuid, ${w.bugId}::uuid, ${w.expertId}::uuid, ${actor.userId}, ${w.at ?? new Date(ctx.now())})`
  // nobody needs an open point about it any more
  await tx.named('specs.old_specs.no_point_needed')`
    update old_spec_findings set point_state = 'refused', point_error = 'decided' where org_id = ${tx.orgId} and same_id = ${d.id} and point_state = 'waiting'`
}

/** What is to be changed in the code. Null when the person may file no bug, or the project has as many as it may. */
async function fileBug({ tx, env, actor, plan }: Who, d: Seen, reason: string): Promise<string | null> {
  if (!(await mayFileBugs(tx, env.points, actor.userId, plan.projectId))) return null
  const { today, handbook } = d.shown
  const link = `[Old specs](${await projectAddress(tx, plan.projectId)}/old-specs/${plan.id}?kind=${d.kind}&state=decided)`
  const old = handbook && !(await isRestricted(tx, plan, d.fileIds)) ? handbook : null
  const from = old?.files[0]
  const place = from ? [from.name, from.headingPath.at(-1), from.page === null ? null : `page ${from.page}`].filter((x) => x).join(', ') : ''
  const text = cutBug(
    old?.quote ? `The code should do what the handbook says: ${old.quote}` : d.kind === 'only_code' ? `The code should not do this, no handbook has it: ${today.text ?? ''}` : `The code should do what an old document says: ${today.text ?? d.shown.title ?? ''}`,
    [
      `Decided in ${link}: the old handbook is right, and the code is not.`,
      '',
      '## What the code does today',
      '',
      today.text ? plain(today.text) : today.side === 'none' ? 'Nobody found it in the code.' : 'It does something else.',
      '',
      ...today.places.map((p) => placeLine({ repository: p.repository, path: p.path, lineFrom: p.from, lineTo: p.to, commit: p.commit, url: p.url })),
      '',
      '## What the handbook says',
      '',
      handbook === null ? 'Nothing: no old document speaks of it.' : old ? `${plain(old.quote ?? '')}${place ? ` (${plain(place)})` : ''}` : 'Not everybody of the project may read the document. Who may finds its words at the link above.',
      '',
      '## Why',
      '',
      plain(reason),
    ],
  )
  try {
    return (await createTestBug(tx, env.points.bugs!.env(), actor, plan.projectId, text, { sourceRef: `old-specs:${d.id}`, ownWords: true })).id
  } catch (err) {
    // found before anything of the bug was written
    if (err instanceof ApiError && err.code === 'limit_reached') return null
    throw err
  }
}

async function askExpert(who: Who, differences: readonly Seen[], before: readonly SaidRow[], personId: string): Promise<void> {
  const { tx, env, actor, plan } = who
  if (differences.length === 0) return
  const project = await projectOf(tx, plan.projectId)
  if (!mayAnswer((await projectPeople(tx, project)).get(personId))) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.personId', message: 'must be a person who may suggest in this project' }] })
  const rules = differences.filter((d) => d.shown.today.ruleId !== null)
  const other = differences.filter((d) => d.shown.today.ruleId === null)
  if (other.length > 0) {
    const restricted = new Set((await restrictedAmong(tx, plan.projectId, await peopleOf(tx, plan.projectId), other.flatMap((d) => d.fileIds))).map((f) => f.id))
    const closed = other.filter((d) => d.fileIds.some((f) => restricted.has(f)))
    if (closed.length > 0) throw refusal('expert_reads_not', 'Not everybody of the project may read the document that says some of these, so nobody can be asked about them here.', closed.map((d) => d.id))
  }
  if (rules.length > 0) {
    requireRuleChecks(env.checks, tx.orgId, actor.userId)
    const areas = [...Map.groupBy(rules, (d) => d.documentId!)].map(([documentId, list]) => ({ documentId, personIds: [personId], ruleIds: [...new Set(list.map((d) => d.ruleId!))] }))
    const from = env.checks.now()
    await sendRules(tx, env.checks, actor, plan.projectId, { areas, states: [], needed: 1 })
    const waiting = new Map((await tx.named('specs.old_specs.asked')<{ id: string; at: Date }>`
      select rule_id as id, sent_at as at from rule_checks where org_id = ${tx.orgId} and expert_user_id = ${personId} and state = 'waiting' and rule_id = any(${uuidArray(rules.map((d) => d.ruleId!))}::uuid[])`).map((r) => [r.id, r.at]))
    const known = rules.filter((d) => !waiting.has(d.ruleId!))
    if (known.length > 0) throw refusal('rule_answered', 'Some of these rules have an answer already, so this person is not asked about them again. Say who is right, or ask somebody else.', known.map((d) => d.id))
    for (const d of rules) {
      const at = waiting.get(d.ruleId!)!
      // the time of the asking says which one goes when this is taken back: one that was there before stays
      await write(who, d, { outcome: 'expert', reason: null, pointId: null, bugId: null, expertId: personId, ...(at.getTime() >= from ? { at } : {}) })
    }
  }
  let rows = before
  for (const d of other) {
    const point = await questionTo(who, d, saidOf(rows, d), personId)
    await write(who, d, { outcome: 'expert', reason: null, pointId: point.id, bugId: null, expertId: personId })
    // a later one of them can be the same difference: one question is enough
    rows = [{ oldKeys: d.oldKeys, nowKeys: d.nowKeys, nowSide: d.nowSide, outcome: 'expert', expertId: personId, pointId: point.id, pointNumber: point.number }, ...rows]
  }
}

/** The open point that waits for the expert: the one of the difference, or a question of its own. */
async function questionTo({ tx, env, actor, plan }: Who, d: Seen, rows: readonly SaidRow[], personId: string): Promise<{ id: string; number: number }> {
  const [reader, dueOn] = [{ userId: actor.userId }, dayOf(env.points.now() + EXPERT_DAYS * 86_400_000)]
  // asked of somebody else instead: the same point
  for (const [id, number] of [...(d.point ? [[d.point.id, d.point.number] as const] : []), ...questionsOf(d, rows)]) {
    const now = await pointNow(tx, id)
    if (!now || !isWaiting(now.state)) continue
    const to = { ownerId: personId, dueOn, updatedAt: now.updatedAt }
    if (now.state === 'proposed') await decidePoint(tx, env.points, reader, actor, plan.projectId, number, { outcome: 'accepted', ...to })
    else await updatePoint(tx, env.points, reader, actor, plan.projectId, number, to)
    return { id, number }
  }
  const { handbook, today } = d.shown
  const from = handbook?.files[0]
  const quote = handbook?.quote ?? today.text ?? ''
  const point = await createPoint(tx, env.points, reader, actor, await projectOf(tx, plan.projectId), {
    body: {
      kind: 'assumption',
      title: cut(`Does this still hold? ${quote}`, OPEN_POINT_LIMITS.titleChars),
      note: cut([`An old document says so${from ? ` (${from.name}${from.page === null ? '' : `, page ${from.page}`})` : ''}, and ${today.side === 'code' ? 'the code decides it in another way' : 'neither the code nor a document of today has it'}.`, ...today.places.map((p) => `${p.path}, lines ${p.from} to ${p.to}`)].join('\n'), OPEN_POINT_LIMITS.noteChars),
      ownerId: personId,
      dueOn,
      sides: [],
      // it is asked anew, whatever was said of the same words before
      evenIfThere: true,
    },
    links: [],
    state: 'open',
  })
  return { id: point.id, number: point.number }
}

interface SaidRow extends Sides {
  outcome: OldSpecOutcome
  expertId: string | null
  pointId: string | null
  pointNumber: number | null
}

interface KeptRow extends SaidRow {
  id: string
}

/** All that was said of the plan's project, the newest first. Read once for all that a person decides together: a project can have thousands. */
async function decisionsOf(tx: OrgTx, plan: PlanRow): Promise<KeptRow[]> {
  return tx.named('specs.old_specs.decisions_like')<KeptRow>`
    select x.id, x.outcome, x.old_keys as "oldKeys", x.now_keys as "nowKeys", x.now_side as "nowSide", x.expert_user_id as "expertId", p.id as "pointId", p.number as "pointNumber"
    from old_spec_decisions x left join open_points p on p.org_id = x.org_id and p.id = x.point_id
    where x.org_id = ${tx.orgId} and x.project_id = ${plan.projectId} order by x.decided_at desc, x.id desc`
}

/** All that was said of the difference, the newest first: of an expert who was asked before somebody else said something too. */
const saidOf = <R extends SaidRow>(rows: readonly R[], d: Seen): R[] => rows.filter((r) => isSameDifference(r, d))

/** The questions that were made for experts, without the open point of the difference itself. */
const questionsOf = (d: Seen, rows: readonly SaidRow[]): Map<string, number> =>
  new Map(rows.flatMap((r) => (r.outcome === 'expert' && r.pointId !== null && r.pointNumber !== null && r.pointId !== d.point?.id ? [[r.pointId, r.pointNumber] as const] : [])))

/** Nobody needs an answer to them any more. */
async function endQuestions({ tx, env, actor, plan }: Who, d: Seen, rows: readonly SaidRow[], reason: string): Promise<void> {
  for (const [id, number] of questionsOf(d, rows)) {
    const now = await pointNow(tx, id)
    if (now && isWaiting(now.state)) await decidePoint(tx, env.points, { userId: actor.userId }, actor, plan.projectId, number, { outcome: 'dismissed', reason, updatedAt: now.updatedAt })
  }
}

/** The difference waits again: what was said of it goes, an open point that was decided for it is opened, and an expert who did not answer yet is not asked any more. */
async function takeBack(who: Who, d: Seen, rows: readonly KeptRow[]): Promise<void> {
  const { tx, env, ctx, actor, plan } = who
  const reader = { userId: actor.userId }
  const settled = d.point && isSettledThere(d, d.point) ? d.point : null
  const now = settled && (await pointNow(tx, settled.id))
  // one that was taken back a moment ago can have opened the point of this one too
  if (settled && now && !isWaiting(now.state)) await decidePoint(tx, env.points, reader, actor, plan.projectId, settled.number, { outcome: 'reopened', reason: 'The decision was taken back.', updatedAt: now.updatedAt })
  // all that were asked, also who was asked before somebody else was, or before a person decided it
  await endQuestions(who, d, rows, 'The question was taken back.')
  // the point of the difference itself waits without the expert, unless somebody else has it by now
  const left = d.point && (await pointNow(tx, d.point.id))
  if (d.point && left && isWaiting(left.state) && left.ownerId !== null && rows.some((r) => r.pointId === d.point!.id && r.expertId === left.ownerId))
    await updatePoint(tx, env.points, reader, actor, plan.projectId, d.point.number, { ownerId: null, dueOn: null, updatedAt: left.updatedAt })
  const mine = uuidArray(rows.map((r) => r.id))
  const checks = await tx.named('specs.old_specs.asked_with_it')<{ id: string }>`
    select c.id from old_spec_decisions x join rule_checks c on c.org_id = x.org_id and c.rule_id = x.rule_id and c.expert_user_id = x.expert_user_id and c.sent_by is not distinct from x.decided_by and c.sent_at = x.decided_at
    where x.org_id = ${tx.orgId} and x.id = any(${mine}::uuid[]) and x.outcome = 'expert' and c.state = 'waiting' order by c.id`
  if (checks.length > 0) await release(tx, plan.projectId, { checkIds: checks.map((c) => c.id) }, new Date(ctx.now()))
  await tx.named('specs.old_specs.decisions_delete')`delete from old_spec_decisions where org_id = ${tx.orgId} and id = any(${mine}::uuid[])`
  await tx.named('specs.old_specs.point_needed')`
    update old_spec_findings set point_state = 'waiting', point_error = null where org_id = ${tx.orgId} and same_id = ${d.id} and point_state = 'refused' and point_error = 'decided'`
}
