/**
 * EAS-6: what verdicts from a table do at their rules once they are taken over, and how it is taken back (docs/specs/rule-checks.md, "Verdicts
 * in Excel").
 *
 * - The verdicts count from the moment they are taken over (files.ts). What they do in the documents follows feature by feature, in
 *   transactions of its own: "right" for many rules at once, everything else as an answer to a check of the rule (`answerCheck`), in the name of
 *   the expert, for whom whoever took the file over vouches.
 * - Every row says when it is done, and doing one twice is doing it once: a program that is killed in between goes on where it was. The request
 *   that took the file over works for a few seconds; a job (`FINISH_JOB`) does what is left, and what a server that stopped left behind.
 * - **Taking back**: the rule has the verdict again that the same expert gave before in a file that still counts, or none. What somebody decided
 *   because of a verdict since stays: a correction that was accepted, an open point with a decision.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { RuleGradeEffect } from '@nexgile/platform-client'
import { expertKey } from '@nexgile/spec-model/verdict-words'
import type { Principal } from '../../../http/context.ts'
import { RetryJobAt, type JobRegistry } from '../../../jobs/registry.ts'
import { documentActionsOf } from '../../authz.ts'
import { syncFeatureRules } from '../../feature-rules.ts'
import { commentPoint, decidePoint } from '../../open-points/service.ts'
import { holdPages } from '../../open-points/store.ts'
import { checkableRules } from '../../rule-certainty.ts'
import { unlessRefused } from '../../rule-checks/code-wrong.ts'
import { answerCheck, takeSuggestionBack } from '../../rule-checks/service.ts'
import { settleRule, verdictOf } from '../../rule-checks/settle.ts'
import { askOutside, checksById, checksOfRules, lockChecks, lockRule, lockRules, type CheckRow, type LockedRule } from '../../rule-checks/store.ts'
import { takeConfirmationBack, writeConfirmation } from '../../rule-confirmations.ts'
import type { SpecsChangeActor } from '../../store.ts'
import { answerOf, effectOf, isOutrun, type RuleSamplesEnv } from '../service.ts'
import { countToWrite, holdFile, holdOn, isHeldUntil, readFileRow, rowsToTakeBack, rowsToWrite, verdictBefore, writeCheckOfRow, writeChecksOfGrades, writeDone, type FileRecord, type RowDone, type RowToWrite } from './store.ts'

export const FINISH_JOB = 'specs.verdict_files.finish'
/** So long nobody else writes what a file does; longer than a server needs for one verdict. */
export const HOLD_MS = 60_000
const HOLD_AGAIN_MS = 15_000
/** A request works for so long; the rest is the job's. */
export const REQUEST_MS = 8_000
const JOB_MS = 20 * 60_000

export interface Worker {
  env: RuleSamplesEnv
  principal: Principal
  /** Who took the file over, or takes it back. */
  actor: SpecsChangeActor
  orgId: string
  /** The file, held until then by this worker; each of its transactions makes sure of that first. */
  holds?: { fileId: string; until: Date }
}

/** This server stood still for so long that somebody else has the file by now, maybe to take it back: what is left of it is theirs. */
class HeldByAnother extends Error {
  override readonly name = 'HeldByAnother'
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the verdicts of a file are queued in the transaction that takes them over only')
    },
  }),
)

/** Queues what is left of a file: at once, or for after a server that stopped in the middle. */
export async function queueRest(tx: OrgTx, file: Pick<FileRecord, 'id' | 'sampleId' | 'projectId'>, way: 'take' | 'back', runAt: Date, isNow = false): Promise<void> {
  await IN_TX.enqueue({ kind: FINISH_JOB, payload: { projectId: file.projectId, sampleId: file.sampleId, fileId: file.id }, dedupeKey: `specs.verdict_files:${file.id}:${way}${isNow ? ':now' : ''}`, runAt, maxAttempts: 20 }, tx)
}

const inOrg = <T>({ env, orgId, actor, holds }: Worker, name: string, fn: (tx: OrgTx) => Promise<T>) =>
  env.db.withOrg(
    orgId,
    async (tx) => {
      if (holds && !(await isHeldUntil(tx, holds.fileId, holds.until))) throw new HeldByAnother('Another server writes what the verdicts of this file do.')
      return fn(tx)
    },
    { userId: actor.userId, name: `specs.verdict_files.${name}` },
  )
const nowOf = (w: Worker) => new Date(w.env.now())

/** Where an expert said it, for whoever reads a suggestion or an open point that comes of it. */
const sourceOf = (row: Pick<RowToWrite, 'expert' | 'row' | 'sheet' | 'remark'>, fileName: string): string => `${row.expert} says so in ${fileName}, row ${row.row}${row.remark ? `: “${row.remark}”` : '.'}`

/** Writes what the verdicts of a file do, or takes it back, until all is done or the time is over. The caller holds the file. Answers whether all is done. */
async function workOff(worker: Worker & Required<Pick<Worker, 'holds'>>, file: FileRecord, until: number): Promise<boolean> {
  let heldAt = worker.env.now()
  const goesOn = async () => {
    const now = worker.env.now()
    if (now >= until) return false
    if (now - heldAt >= HOLD_AGAIN_MS) {
      const longer = new Date(now + HOLD_MS)
      await inOrg(worker, 'hold_on', (tx) => holdOn(tx, file.id, longer))
      worker.holds.until = longer
      heldAt = now
    }
    return true
  }
  const isBack = file.state === 'taken_back'
  const rows = await inOrg(worker, 'rows', (tx) => (isBack ? rowsToTakeBack(tx, file.id) : rowsToWrite(tx, file.id)))
  if (isBack) {
    for (const row of rows) {
      if (!(await goesOn())) return false
      await takeRowBack(worker, file, row)
    }
    return true
  }
  for (const [documentId, here] of Map.groupBy(rows, (r) => r.documentId)) {
    if (!(await goesOn())) return false
    const done = documentId === null ? new Set<string>() : await confirmAtOnce(worker, file, documentId, here)
    for (const row of here) {
      if (done.has(row.id)) continue
      if (!(await goesOn())) return false
      await writeRow(worker, file, row)
    }
  }
  return true
}

/** Works on a file that the caller holds until `file.busyUntil`, and lets it go. What is left is queued, or with whoever has the file by now. */
export async function workFor(by: Worker, file: FileRecord, milliseconds: number): Promise<boolean> {
  const worker = { ...by, holds: { fileId: file.id, until: file.busyUntil! } }
  try {
    const isDone = await workOff(worker, file, worker.env.now() + milliseconds)
    await inOrg(worker, 'let_go', async (tx) => {
      await holdFile(tx, file.id, null, nowOf(worker))
      if (!isDone) await queueRest(tx, file, file.state === 'taken_back' ? 'back' : 'take', nowOf(worker), true)
    })
    return isDone
  } catch (err) {
    if (err instanceof HeldByAnother) return false
    throw err
  }
}

// ── writing ─────────────────────────────────────────────────────────────────

/**
 * The verdicts "right" of one feature in one transaction, where nobody contradicts them and the same expert has said nothing of the rule before.
 * Answers the rows that are done; the others go one by one.
 */
async function confirmAtOnce(worker: Worker, file: FileRecord, documentId: string, all: readonly RowToWrite[]): Promise<Set<string>> {
  const rows = all.filter((r) => r.answer === 'right' && r.ruleId !== null && r.checkId === null)
  if (rows.length === 0) return new Set()
  const { env, principal, actor } = worker
  return inOrg(worker, 'confirm', async (tx) => {
    const at = nowOf(worker)
    const access = await documentActionsOf(tx, principal, documentId)
    if (!access?.actions.has('specs.document.suggest') || !(await syncFeatureRules(tx, documentId, at))) return new Set()
    await tx.named('specs.rule_checks.lock_document')`select 1 from spec_documents where org_id = ${tx.orgId} and id = ${documentId} for no key update`
    const locked = new Map((await lockRules(tx, rows.map((r) => r.ruleId!))).map((r) => [r.id, r]))
    const texts = new Map((await checkableRules(tx, file.projectId, [documentId])).map((r) => [r.id, r]))
    const checks = Map.groupBy(await checksOfRules(tx, [...locked.keys()]), (c) => c.ruleId)
    const made: Array<{ id: string; ruleId: string; name: string; key: string; needed: number; evidenceKey: string }> = []
    const done: Array<RowDone & { ruleId: string }> = []
    const confirmed = new Set<string>()
    const gradeOf = new Map(rows.map((r) => [r.id, r.gradeId]))
    const toConfirm: Array<{ ruleId: string; expert: string }> = []
    for (const row of rows) {
      const rule = locked.get(row.ruleId!)
      const text = texts.get(row.ruleId!)
      const there = checks.get(row.ruleId!) ?? []
      const key = expertKey(row.expert)
      if (!rule || rule.gone || rule.textKey !== row.textKey || text?.textKey !== row.textKey || there.some((c) => c.expertKey === key)) continue
      const needed = Math.max(1, ...there.map((c) => c.needed))
      const own = { ...NEW_CHECK, id: Bun.randomUUIDv7(), documentId, ruleId: rule.id, expertKey: key, expertName: row.expert, state: 'confirmed' as const, needed, wording: rule.text, wordingKey: rule.textKey, evidenceKey: text.evidenceKey }
      const verdict = verdictOf(rule, [...there, own])
      if (verdict.wrong.length > 0) continue
      checks.set(rule.id, [...there, own])
      made.push({ id: own.id, ruleId: rule.id, name: row.expert, key, needed, evidenceKey: text.evidenceKey })
      if (rule.confirmedKey !== rule.textKey && verdict.enough) {
        toConfirm.push({ ruleId: rule.id, expert: row.expert })
        rule.confirmedKey = rule.textKey
      }
      if (rule.confirmedKey === rule.textKey) confirmed.add(rule.id)
      done.push({ id: row.id, effect: 'marked', checkId: own.id, point: null, madePoint: false, ruleId: rule.id })
    }
    if (done.length === 0) return new Set()
    // sent one behind the other without waiting for each answer: a feature may have hundreds
    for (let i = 0; i < toConfirm.length; i += 50) {
      await Promise.all(toConfirm.slice(i, i + 50).map(({ ruleId, expert }) => writeConfirmation(tx, env.events, { id: documentId, projectId: file.projectId }, ruleId, actor.userId, actor, at, expert)))
    }
    await tx.named('specs.verdict_files.checks')`
      with made as (
        insert into rule_checks (id, org_id, project_id, document_id, rule_id, expert_name, expert_key, brought_by, state, needed, wording, wording_key, evidence_key, sent_by, sent_at, answered_at, created_at, updated_at)
        select w.id, r.org_id, r.project_id, r.document_id, r.id, w.name, w.key, ${actor.userId}, 'confirmed', w.needed, r.text, r.text_key, w."evidenceKey", ${actor.userId}, ${at}, ${at}, ${at}, ${at}
        from jsonb_to_recordset((${{ v: made }}::jsonb) -> 'v') as w(id uuid, "ruleId" uuid, name text, key text, needed smallint, "evidenceKey" text)
        join feature_rules r on r.org_id = ${tx.orgId} and r.id = w."ruleId"
        returning id, project_id, wording)
      insert into rule_check_answers (id, org_id, project_id, check_id, state, wording, answered_by, answered_at)
      select gen_random_uuid(), ${tx.orgId}, project_id, id, 'confirmed', wording, ${actor.userId}, ${at} from made`
    await writeDone(tx, done.map(({ ruleId, ...d }) => ({ ...d, effect: confirmed.has(ruleId) ? 'confirmed' : 'marked' })))
    await writeChecksOfGrades(tx, done.map((d) => ({ id: gradeOf.get(d.id)!, checkId: d.checkId })))
    return new Set(done.map((d) => d.id))
  })
}

/** What a check has that was made just now, beside what the caller says. */
const NEW_CHECK: Pick<CheckRow, 'expertId' | 'broughtBy' | 'rightText' | 'rightKey' | 'codeWrong' | 'suggestionId' | 'suggestionStatus' | 'landedAt' | 'openPointId' | 'openPoint' | 'openPointWaits' | 'sentBy' | 'sentByName' | 'sentAt' | 'passedBy' | 'passedByName' | 'answeredAt' | 'proposal'> = {
  expertId: null,
  broughtBy: null,
  rightText: null,
  rightKey: null,
  codeWrong: null,
  suggestionId: null,
  suggestionStatus: null,
  landedAt: null,
  openPointId: null,
  openPoint: null,
  openPointWaits: false,
  sentBy: null,
  sentByName: null,
  sentAt: new Date(0),
  passedBy: null,
  passedByName: null,
  answeredAt: null,
  proposal: null,
}

/** One verdict as an answer to the check that its expert has of the rule. */
async function writeRow(worker: Worker, file: FileRecord, row: RowToWrite): Promise<void> {
  const { env } = worker
  const nothing = (checkId: string | null) => inOrg(worker, 'nothing', (tx) => writeDone(tx, [{ id: row.id, effect: 'none', checkId, point: null, madePoint: false }]))
  const asked = await inOrg(worker, 'ask', async (tx) => {
    const { ruleId, documentId } = row
    const at = nowOf(worker)
    if (ruleId === null || documentId === null || !(await syncFeatureRules(tx, documentId, at))) return null
    const now = (await checkableRules(tx, file.projectId, [documentId])).find((r) => r.id === ruleId)
    if (now?.textKey !== row.textKey) return null
    await lockRule(tx, ruleId)
    const checks = await checksOfRules(tx, [ruleId])
    const key = expertKey(row.expert)
    const mine = checks.find((c) => c.expertKey === key)
    // who does not know takes back what they said before, and says nothing new
    if (row.answer === 'unknown' && !mine) return null
    const checkId = await askOutside(tx, ruleId, { key, name: row.expert }, worker.actor.userId, Math.max(1, ...checks.map((c) => c.needed)), now.evidenceKey, at)
    await writeCheckOfRow(tx, row, checkId)
    return { checkId, isNew: mine === undefined || mine.answeredAt === null, pointBefore: mine?.openPoint ?? null }
  })
  if (!asked) return void (await nothing(null))
  const { checkId, isNew, pointBefore } = asked
  try {
    const answered = await answerCheck(env.checks, worker.principal, worker.actor, worker.orgId, file.projectId, checkId, answerOf(row.answer, row.right, row.text), sourceOf(row, file.name))
    const { effect, point } = effectOf(row.answer, answered)
    await inOrg(worker, 'done', async (tx) => writeDone(tx, [{ id: row.id, effect, checkId, point, madePoint: point !== null && point !== pointBefore && (await isMadeBy(tx, file, point)) }]))
  } catch (err) {
    if (!isOutrun(err)) throw err
    if (isNew) await inOrg(worker, 'unasked', (tx) => tx.named('specs.verdict_files.unasked')`delete from rule_checks where org_id = ${tx.orgId} and id = ${checkId} and answered_at is null and expert_key is not null`)
    await nothing(isNew ? null : checkId)
  }
}

/** Whether the open point is there because somebody took this file over: not one that others had opened before. */
async function isMadeBy(tx: OrgTx, file: FileRecord, number: number): Promise<boolean> {
  const [point] = await tx.named('specs.verdict_files.point')<{ one: number }>`
    select 1 as one from open_points where org_id = ${tx.orgId} and project_id = ${file.projectId} and number = ${number} and created_by = ${file.takenBy}::uuid and created_at >= ${file.takenAt}`
  return point !== undefined
}

// ── taking back ─────────────────────────────────────────────────────────────

async function takeRowBack(worker: Worker, file: FileRecord, row: RowToWrite): Promise<void> {
  const { env, actor, orgId } = worker
  const checkId = row.checkId!
  const is = (effect: 'taken_back' | RuleGradeEffect, check: string | null) => inOrg(worker, 'row_back', (tx) => writeDone(tx, [{ id: row.id, effect, checkId: check, point: row.point, madePoint: row.madePoint }]))
  const [check, before] = await inOrg(worker, 'before', async (tx) => [(await checksById(tx, [checkId])).get(checkId), await verdictBefore(tx, checkId, file.id)] as const)
  if (!check) return void (await is('taken_back', null))
  // what somebody decided because of it is theirs
  const effect = row.effect === null || row.effect === 'same' || row.effect === 'taken_back' ? 'none' : row.effect
  const isAccepted = check.suggestionStatus === 'accepted' || check.landedAt !== null
  const isDecided = row.madePoint && check.openPointId !== null && !check.openPointWaits && !(await isDismissed(worker, check.openPointId))
  if (before) {
    try {
      await inOrg(worker, 'vouch', (tx) => tx.named('specs.verdict_files.vouch')`update rule_checks set brought_by = ${actor.userId} where org_id = ${tx.orgId} and id = ${checkId}`)
      await answerCheck(env.checks, worker.principal, actor, orgId, file.projectId, checkId, answerOf(before.answer, before.right, before.text), sourceOf(before, before.fileName))
      return void (await is('taken_back', null))
    } catch (err) {
      if (!isOutrun(err)) throw err
    }
  }
  if (isAccepted || isDecided) return void (await is(effect === 'none' ? 'marked' : effect, null))
  if (check.suggestionId !== null && check.suggestionStatus === 'pending') await takeSuggestionBack(env.checks, actor, orgId, check.suggestionId, true)
  if (check.openPointId !== null && check.openPointWaits) await letGoOfPoint(worker, file, row, check)
  await inOrg(worker, 'remove', async (tx) => {
    await tx.named('specs.rule_checks.lock_document')`select 1 from spec_documents where org_id = ${tx.orgId} and id = ${check.documentId} for no key update`
    const rule = await lockRule(tx, check.ruleId)
    const mine = (await lockChecks(tx, check.ruleId)).find((c) => c.id === checkId)
    await tx.named('specs.verdict_files.remove')`delete from rule_checks where org_id = ${tx.orgId} and id = ${checkId} and expert_key is not null`
    if (rule && mine) await standWithout(tx, worker, rule, mine)
    await writeDone(tx, [{ id: row.id, effect: 'taken_back', checkId: null, point: row.point, madePoint: row.madePoint }])
  })
}

async function isDismissed(worker: Worker, pointId: string): Promise<boolean> {
  return inOrg(worker, 'point_state', async (tx) => {
    const [point] = await tx.named('specs.verdict_files.point_state')<{ state: string }>`select state from open_points where org_id = ${tx.orgId} and id = ${pointId}`
    return point === undefined || point.state === 'dismissed'
  })
}

/** What the answers that are left say of the rule: `gone` is not among them any more. */
async function standWithout(tx: OrgTx, { env, actor }: Worker, rule: LockedRule, gone: CheckRow): Promise<void> {
  const at = new Date(env.now())
  const doc = { id: rule.documentId, projectId: rule.projectId }
  const wasConfirmed = rule.confirmedKey === rule.textKey
  const isTheirs = rule.confirmedExpert !== null && expertKey(rule.confirmedExpert) === gone.expertKey
  if (rule.confirmedKey !== null && isTheirs) await takeConfirmationBack(tx, env.events, doc, rule.id, actor, at)
  // the rule was confirmed until this verdict spoke against it, or was confirmed by it: the others may still say so
  const isOpenByIt = !wasConfirmed && rule.unconfirmedAt !== null && rule.unconfirmedAt.getTime() === gone.answeredAt?.getTime()
  if (rule.gone || !((wasConfirmed && isTheirs) || isOpenByIt)) return
  const [other] = verdictOf({ ...rule, confirmedKey: null, confirmedBy: null, confirmedExpert: null }, await checksOfRules(tx, [rule.id])).right.filter((c) => c.expertId !== null || c.broughtBy !== null)
  if (!other) return
  const expert = other.expertKey === null ? undefined : { key: other.expertKey, name: other.expertName! }
  await settleRule(tx, env.events, { ...rule, confirmedKey: null, confirmedBy: null, confirmedExpert: null }, { personId: (other.expertId ?? other.broughtBy)!, expert, actor: null }, at)
}

/** The open point that a verdict made is dismissed, unless others say something of it, too. Any other one hears that the verdict is no longer there. */
async function letGoOfPoint(worker: Worker, file: FileRecord, row: RowToWrite, check: CheckRow): Promise<void> {
  const { env, actor } = worker
  const reader = { userId: actor.userId }
  const said = `${row.expert}'s verdict in ${file.name}, row ${row.row}, was taken back.`
  await unlessRefused(() =>
    inOrg(worker, 'point_back', async (tx) => {
      // the page, then its rule, then the point: as whoever answers for the rule does
      await holdPages(tx, file.projectId, { points: [check.openPoint!], pages: [check.documentId] })
      const others = (await checksOfRules(tx, [check.ruleId])).filter((c) => c.id !== check.id)
      const rule = await lockRule(tx, check.ruleId)
      const stays = !row.madePoint || (check.codeWrong === true ? others.some((c) => c.openPointId === check.openPointId) : rule !== null && verdictOf(rule, others).disagree)
      const [point] = await tx.named('specs.verdict_files.point_seen')<{ updatedAt: Date }>`select updated_at as "updatedAt" from open_points where org_id = ${tx.orgId} and id = ${check.openPointId} for no key update`
      if (!point) return
      if (stays) await commentPoint(tx, env.checks.openPoints, reader, actor, file.projectId, check.openPoint!, said)
      else await decidePoint(tx, env.checks.openPoints, reader, actor, file.projectId, check.openPoint!, { outcome: 'dismissed', reason: said, updatedAt: point.updatedAt.toISOString() })
    }),
  )
}

// ── the job ─────────────────────────────────────────────────────────────────

const text = (payload: Record<string, unknown>, key: string): string => {
  const value = payload[key]
  if (typeof value !== 'string') throw new Error(`${FINISH_JOB}: the payload has no ${key}`)
  return value
}

/** The rest of what a file does, in the name of whoever took it over, or back. */
export async function finishFile(env: RuleSamplesEnv, orgId: string, sampleId: string, fileId: string): Promise<void> {
  const now = new Date(env.now())
  const held = await env.db.withOrg(
    orgId,
    async (tx) => {
      const file = await readFileRow(tx, sampleId, fileId, { lock: true })
      if (!file || file.state === 'read' || (await countToWrite(tx, file)) === 0) return null
      const until = new Date(now.getTime() + HOLD_MS)
      return (await holdFile(tx, fileId, until, now)) ? { file: { ...file, busyUntil: until } } : { busyUntil: file.busyUntil! }
    },
    { name: 'specs.verdict_files.job' },
  )
  if (!held) return
  if (held.busyUntil) throw new RetryJobAt(held.busyUntil, 'somebody is writing what the verdicts do')
  const { file } = held
  const userId = file.state === 'taken_back' ? file.takenBackBy : file.takenBy
  if (userId === null) return void (await env.db.withOrg(orgId, (tx) => leaveAsItIs(tx, file), { name: 'specs.verdict_files.left' }))
  const worker: Worker = { env, principal: { kind: 'user', userId, sessionId: '' } as Principal, actor: { source: 'person', userId }, orgId }
  await workFor(worker, file, JOB_MS)
}

/** The account of whoever took the file over is gone: what is not written yet is never written. */
async function leaveAsItIs(tx: OrgTx, file: FileRecord): Promise<void> {
  const rows = file.state === 'taken_back' ? await rowsToTakeBack(tx, file.id) : await rowsToWrite(tx, file.id)
  await writeDone(tx, rows.map((r) => ({ id: r.id, effect: r.effect === null || r.effect === 'taken_back' ? 'none' : r.effect, checkId: null, point: r.point, madePoint: r.madePoint })))
  await holdFile(tx, file.id, null, new Date())
}

/** main.ts: registers the job. */
export function registerVerdictFileJobs(registry: JobRegistry, env: () => RuleSamplesEnv): void {
  const id = '00000000-0000-7000-8000-000000000001'
  registry.register(FINISH_JOB, {
    samplePayload: { projectId: id, sampleId: id, fileId: id },
    maxAttempts: 20,
    handler: async (payload, ctx) => {
      if (!ctx.orgId) throw new Error(`${FINISH_JOB}: a job without an organisation`)
      await finishFile(env(), ctx.orgId, text(payload, 'sampleId'), text(payload, 'fileId'))
    },
  })
}
