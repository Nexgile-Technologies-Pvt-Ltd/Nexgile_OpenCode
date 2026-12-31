/**
 * EAS-6: a sample of rules as a table for experts without an account, and the table that comes back (docs/specs/rule-checks.md, "Verdicts in
 * Excel").
 *
 * - **Bringing one** (`bringFile`) reads it and changes nothing. The page shows what each row means and what becomes of it (look.ts); whoever
 *   brought it says who filled it in and what unclear rows mean (`decideFile`).
 * - **Taking over** (`takeFile`): the verdicts count for the sample at once and all together, as answers of the expert, by the same rules
 *   as an answer on the page (turn.ts). What they do in the documents follows (effects.ts). Only what was seen is taken over: when the rules, or
 *   what others say of them, changed meanwhile, it is refused and the page shows the file again.
 * - **Taking back** (`takeFileBack`): the sample is as it was, and open again when the file had finished it.
 * - Verdicts for a sample that has ended do not count for its figure; at the rules they do the same as any other.
 *
 * Who draws samples does all of this: whoever sees the verdicts of others may see them here. The table to fill in is for everybody who
 * may grade. Event: `specs.rule_sample.changed` (`file_taken`, `file_taken_back`, `reopened`).
 */
import type { OrgTx } from '@nexgile/db'
import { RULE_SAMPLE_FILE_LIMITS, type DecideVerdictFileBody, type VerdictFile, type VerdictFileHead, type VerdictFileView, type VerdictRowShow } from '@nexgile/platform-client'
import { expertKey, verdictOfCell } from '@nexgile/spec-model/verdict-words'
import type { z } from 'zod'
import type { Principal } from '../../../http/context.ts'
import { ApiError } from '../../../http/errors.ts'
import { openPointsOn } from '../../open-points/service.ts'
import { raisesPoints } from '../../rule-checks/code-wrong.ts'
import type { SpecsChangeActor } from '../../store.ts'
import { uuidArray } from '../../work-items/rules.ts'
import { said } from '../events.ts'
import { sampleNow } from '../read.ts'
import { placeOf, refused, sampleOf, standAgain, systemOf, type RuleSamplesEnv } from '../service.ts'
import { lockDraws, sampleRules, samplesOf, writeStanding, type SampleRow } from '../store.ts'
import { gradesOf } from '../turn.ts'
import { HOLD_MS, queueRest, REQUEST_MS, workFor, type Worker } from './effects.ts'
import { fileJson, headsJson, isToTake, lookAt, ofNoRule, rightOf, viewJson, type Can, type SeenFile } from './look.ts'
import { placeRows } from './place.ts'
import { readVerdictFile, VerdictFileRefused, type FileRead } from './read-file.ts'
import { handbookOf } from './send.ts'
import {
  countLateGrades, countToWrite, deleteFile, filesOf, holdFile, insertFile, insertRows, readFileRow, rowsOf, takeGradesBack, unreadTwin, writeDecisions, writeExpert, writeOutsideGrades, writeSame, writeTaken, writeTakenBack, type FileRecord, type NewOutsideGrade, type RowRecord,
} from './store.ts'

const L = RULE_SAMPLE_FILE_LIMITS
export interface Place {
  orgId: string
  projectId: string
  sampleId: string
}
export interface Page {
  show: VerdictRowShow
  cursor?: number | undefined
  limit: number
}
const FIRST_PAGE: Page = { show: 'all', limit: L.page }

const canOf = (env: RuleSamplesEnv, orgId: string, userId: string): Can => ({ asks: openPointsOn(env.checks.openPoints, orgId, userId), raises: raisesPoints(env.checks.openPoints, orgId, userId) })
const seenOf = async (tx: OrgTx, env: RuleSamplesEnv, userId: string, sample: SampleRow, file: FileRecord): Promise<SeenFile> => lookAt(tx, sample, file, await rowsOf(tx, file.id), canOf(env, tx.orgId, userId), new Date(env.now()))

async function fileOf(tx: OrgTx, sampleId: string, fileId: string, opts: { lock?: boolean } = {}): Promise<FileRecord> {
  const file = await readFileRow(tx, sampleId, fileId, opts)
  if (!file) throw new ApiError('not_found')
  return file
}
/** The file while nobody has taken it over; the caller holds it. */
function requireRead(file: FileRecord): void {
  if (file.state !== 'read') throw refused('file_state', file.state === 'taken' ? 'This file is taken over already.' : 'This file was taken back. Bring it again.', { state: file.state })
}

export async function listFiles(tx: OrgTx, projectId: string, sampleId: string): Promise<VerdictFileHead[]> {
  const sample = await sampleOf(tx, projectId, sampleId)
  return headsJson(tx, await filesOf(tx, sample.id))
}

export async function viewFile(tx: OrgTx, env: RuleSamplesEnv, userId: string, projectId: string, sampleId: string, fileId: string, page: Page): Promise<VerdictFileView> {
  const sample = await sampleOf(tx, projectId, sampleId)
  return viewJson(tx, await seenOf(tx, env, userId, sample, await fileOf(tx, sample.id, fileId)), page, new Date(env.now()))
}

// ── bringing one ────────────────────────────────────────────────────────────

function read(bytes: Uint8Array): FileRead {
  try {
    return readVerdictFile(bytes)
  } catch (err) {
    if (err instanceof VerdictFileRefused) throw new ApiError('validation_failed', undefined, { details: { reason: err.fault } })
    throw err
  }
}

/** The samples of the project, among others than this one, that have rules with these ids. */
async function otherSamples(tx: OrgTx, sample: SampleRow, ruleIds: readonly string[]): Promise<Map<string, { id: string; number: number }>> {
  if (ruleIds.length === 0) return new Map()
  const rows = await tx.named('specs.verdict_files.other_samples')<{ ruleId: string; id: string; number: number }>`
    select r.id as "ruleId", s.id, s.number from rule_sample_rules r join rule_samples s on s.org_id = r.org_id and s.id = r.sample_id
    where r.org_id = ${tx.orgId} and r.id = any(${uuidArray(ruleIds)}::uuid[]) and r.sample_id <> ${sample.id} and s.project_id = ${sample.projectId}`
  return new Map(rows.map((r) => [r.ruleId, { id: r.id, number: r.number }]))
}

/** Reads a table with verdicts, before any transaction, and keeps what it says. The same file twice from one person is one file while nobody took it over. */
export async function bringFile(env: RuleSamplesEnv, actor: SpecsChangeActor, { orgId, projectId, sampleId }: Place, about: { name: string; expert?: string | undefined }, bytes: Uint8Array): Promise<VerdictFileView> {
  const { expert: named, rows } = read(bytes)
  const sha256 = new Bun.CryptoHasher('sha256').update(bytes).digest('hex')
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const at = new Date(env.now())
      const sample = await sampleOf(tx, projectId, sampleId, { lock: true })
      const twin = await unreadTwin(tx, sample.id, sha256, actor.userId)
      if (twin) {
        if (about.expert !== undefined) await writeExpert(tx, twin, about.expert, at)
        return viewFile(tx, env, actor.userId, projectId, sampleId, twin, FIRST_PAGE)
      }
      if ((await filesOf(tx, sample.id)).length >= L.files) throw refused('file_many', `At most ${L.files} files of one sample are kept. Delete those that you did not take over.`)
      const keys = rows.flatMap((r) => r.ruleId ?? [])
      const elsewhere = await otherSamples(tx, sample, keys)
      const [other] = elsewhere.values()
      const drawn = await sampleRules(tx, sample.id, (await sampleNow(tx, sample)).places.map((p) => p.id))
      if (other && !keys.some((k) => drawn.has(k))) throw new ApiError('validation_failed', undefined, { details: { reason: 'other_sample', sampleId: other.id, sample: other.number, systemId: await systemOf(tx, await sampleOf(tx, projectId, other.id)) } })
      const expert = about.expert ?? named
      const placed = placeRows(rows, [...drawn.values()], { expert, ofOthers: new Set(elsewhere.keys()), handbook: await handbookOf(tx, projectId, [...drawn.values()], at, null) })
      const file = { id: Bun.randomUUIDv7(), projectId, sampleId: sample.id, name: about.name, expert, doubled: placed.doubled }
      await insertFile(tx, { ...file, sha256, by: actor.userId, at })
      await insertRows(tx, file, placed.rows)
      return viewFile(tx, env, actor.userId, projectId, sampleId, file.id, FIRST_PAGE)
    },
    { userId: actor.userId, name: 'specs.verdict_files.bring' },
  )
}

/** Who filled the file in, and what single rows mean. Of two verdicts of one person the one that is chosen holds. */
export async function decideFile(tx: OrgTx, env: RuleSamplesEnv, actor: SpecsChangeActor, projectId: string, sampleId: string, fileId: string, body: z.output<typeof DecideVerdictFileBody>): Promise<VerdictFile> {
  const at = new Date(env.now())
  const sample = await sampleOf(tx, projectId, sampleId)
  const file = await fileOf(tx, sample.id, fileId, { lock: true })
  requireRead(file)
  if (body.expert !== undefined) await writeExpert(tx, file.id, body.expert, at)
  if (body.rows) {
    const { rows } = await seenOf(tx, env, actor.userId, sample, { ...file, expert: body.expert ?? file.expert })
    const byId = new Map(rows.map((r) => [r.row.id, r]))
    const changed = new Map<string, Pick<RowRecord, 'id' | 'answer' | 'decided' | 'leftOut'>>()
    const nowOf = (id: string) => changed.get(id) ?? byId.get(id)!.row
    for (const [i, { id, answer, leftOut }] of body.rows.entries()) {
      const seen = byId.get(id)
      const invalid = (message: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.rows.${i}`, message }] })
      if (!seen) throw invalid('must be a row of this file')
      const next = { ...nowOf(id), id }
      if (leftOut !== undefined) next.leftOut = leftOut
      if (answer !== undefined) {
        if (seen.problem === null || ofNoRule(seen.problem)) throw invalid('is a row that says clearly what it means')
        next.answer = answer ?? verdictOfCell(seen.row.said)
        next.decided = answer !== null
        if (answer !== null) next.leftOut = false
      }
      changed.set(id, next)
      if (seen.problem !== 'two_verdicts' || !next.decided || next.leftOut) continue
      const key = expertKey(seen.expert ?? '')
      for (const other of rows) {
        if (other === seen || other.row.sampleRuleId !== seen.row.sampleRuleId || expertKey(other.expert ?? '') !== key || other.row.answer === null) continue
        changed.set(other.row.id, { ...nowOf(other.row.id), id: other.row.id, leftOut: true })
      }
    }
    await writeDecisions(tx, [...changed.values()])
  }
  return fileJson(tx, await seenOf(tx, env, actor.userId, sample, await fileOf(tx, sample.id, fileId)), at)
}

/** A file that does not count, not yet or no longer, with every name in it. */
export async function dropFile(tx: OrgTx, projectId: string, sampleId: string, fileId: string): Promise<void> {
  const sample = await sampleOf(tx, projectId, sampleId)
  const file = await fileOf(tx, sample.id, fileId, { lock: true })
  if (file.state === 'taken') throw refused('file_state', 'The verdicts of this file count. Take it back first.', { state: file.state })
  if (file.state === 'taken_back' && (await countToWrite(tx, file)) > 0) throw refused('file_busy', 'The verdicts of this file are still being taken back. Try again in a minute.')
  await deleteFile(tx, file.id)
}

// ── taking over, and back ───────────────────────────────────────────────────

/** The verdicts of a file as answers of its experts, in the order in which people came to each rule. */
function gradesToWrite(seen: SeenFile, places: Awaited<ReturnType<typeof sampleNow>>['places']): NewOutsideGrade[] {
  const byRule = new Map(places.map((p) => [p.id, p]))
  const last = new Map<string, number>()
  return seen.rows.filter(isToTake).map(({ row, expert }) => {
    const there = byRule.get(row.sampleRuleId!)?.grades ?? []
    const mine = there.find((g) => g.expert !== null && expertKey(g.expert) === expertKey(expert!))
    // who did not know and does now comes after those who said something meanwhile, as on the page
    const isBefore = mine !== undefined && mine.answer !== 'unknown'
    const nth = isBefore ? mine.nth : (last.get(row.sampleRuleId!) ?? Math.max(0, ...there.filter((g) => g !== mine).map((g) => g.nth))) + 1
    if (!isBefore) last.set(row.sampleRuleId!, nth)
    return { id: Bun.randomUUIDv7(), rowId: row.id, sampleRuleId: row.sampleRuleId!, expert: expert!, nth, answer: row.answer!, right: rightOf(row), sure: row.sure, remark: row.remark, checkId: mine?.checkId ?? null }
  })
}

const graded = (now: Awaited<ReturnType<typeof sampleNow>>) => gradesOf(now.places, now.sizes).reduce((n, l) => n + l.graded, 0)

export async function takeFile(env: RuleSamplesEnv, principal: Principal, actor: SpecsChangeActor, { orgId, projectId, sampleId }: Place, fileId: string, seenBefore: string): Promise<VerdictFile> {
  const worker: Worker = { env, principal, actor, orgId }
  const run = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, fn, { userId: actor.userId, name })
  const file = await run('specs.verdict_files.take', async (tx) => {
    const at = new Date(env.now())
    const sample = await sampleOf(tx, projectId, sampleId, { lock: true })
    const file = await fileOf(tx, sample.id, fileId, { lock: true })
    requireRead(file)
    const seen = await seenOf(tx, env, actor.userId, sample, file)
    if (seen.seen !== seenBefore) throw refused('file_changed', 'What this file would change is no longer what you saw. Look at it again.')
    if (seen.needsExpert) throw refused('file_expert', 'Say who filled this file in.')
    const now = await sampleNow(tx, sample)
    const grades = gradesToWrite(seen, now.places)
    if (grades.length === 0) throw refused('file_nothing', 'This file has no verdict to take over.')
    const isLate = sample.endedBecause !== null
    await writeOutsideGrades(tx, file, grades, isLate, at)
    await writeSame(tx, seen.rows.filter((r) => r.state === 'same').map((r) => r.row.id))
    await writeTaken(tx, file, actor.userId, sample, new Date(at.getTime() + HOLD_MS), at)
    await said(tx, env.events, actor, sample, 'file_taken', { rules: new Set(grades.map((g) => g.sampleRuleId)).size, file: file.number })
    if (!isLate) await standAgain(tx, env, actor, sample, at, graded(now))
    await queueRest(tx, file, 'take', new Date(at.getTime() + HOLD_MS))
    return fileOf(tx, sample.id, fileId)
  })
  await workFor(worker, file, REQUEST_MS)
  return run('specs.verdict_files.taken_view', (tx) => fileNow(tx, env, actor.userId, projectId, sampleId, fileId))
}

const fileNow = async (tx: OrgTx, env: RuleSamplesEnv, userId: string, projectId: string, sampleId: string, fileId: string): Promise<VerdictFile> =>
  fileJson(tx, await seenOf(tx, env, userId, await sampleOf(tx, projectId, sampleId), await fileOf(tx, sampleId, fileId)), new Date(env.now()))

/** The sample is graded again when only this file had finished it, and nobody drew another one since. */
async function reopen(tx: OrgTx, env: RuleSamplesEnv, actor: SpecsChangeActor, sample: SampleRow, file: FileRecord, at: Date): Promise<void> {
  const before = file.sampleWas
  if (sample.endedBecause !== null && (sample.endedBecause === 'person' || !before?.isOpen)) return
  const now = await sampleNow(tx, sample)
  const touched = now.places.reduce((n, p) => (p.grades.length > 0 || now.graders.some((g) => g.ruleId === p.id) ? Math.max(n, p.place) : n), 0)
  // as it was; more is asked for only where somebody was already
  const size = Math.min(sample.size, Math.max(before?.size ?? sample.first, touched))
  if (sample.endedBecause === null) {
    if (size !== sample.size) await writeStanding(tx, { ...sample, size }, at)
    return
  }
  const isNewer = (await samplesOf(tx, sample.projectId, sample.repositoryIds, 100)).some((s) => s.number > sample.number && s.endedBecause === null)
  if (isNewer) return writeStanding(tx, { ...sample, size, endedBecause: 'person', endedBy: actor.userId }, at)
  const open: SampleRow = { ...sample, size, endedBecause: null, endedAt: null, endedBy: null }
  await writeStanding(tx, open, at)
  await countLateGrades(tx, sample.id)
  await said(tx, env.events, actor, sample, 'reopened')
  // what others answered meanwhile may be enough without this file
  await standAgain(tx, env, actor, open, at, 0)
}

export async function takeFileBack(env: RuleSamplesEnv, principal: Principal, actor: SpecsChangeActor, { orgId, projectId, sampleId }: Place, fileId: string): Promise<VerdictFile> {
  const worker: Worker = { env, principal, actor, orgId }
  const run = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, fn, { userId: actor.userId, name })
  const file = await run('specs.verdict_files.take_back', async (tx) => {
    const at = new Date(env.now())
    // before the sample, as whoever draws one takes them
    await lockDraws(tx, projectId)
    const sample = await sampleOf(tx, projectId, sampleId, { lock: true })
    const file = await fileOf(tx, sample.id, fileId, { lock: true })
    if (file.state !== 'taken') throw refused('file_state', file.state === 'read' ? 'This file is not taken over.' : 'This file is taken back already.', { state: file.state })
    if (!(await holdFile(tx, file.id, new Date(at.getTime() + HOLD_MS), at))) throw refused('file_busy', 'The verdicts of this file are being written right now. Try again in a minute.')
    const rules = (await rowsOf(tx, file.id)).filter((r) => r.gradeId !== null).length
    await takeGradesBack(tx, file, at)
    await writeTakenBack(tx, file, actor.userId, new Date(at.getTime() + HOLD_MS), at)
    await said(tx, env.events, actor, sample, 'file_taken_back', { rules, file: file.number })
    await reopen(tx, env, actor, sample, file, at)
    await queueRest(tx, file, 'back', new Date(at.getTime() + HOLD_MS))
    return fileOf(tx, sample.id, fileId)
  })
  await workFor(worker, file, REQUEST_MS)
  return run('specs.verdict_files.back_view', (tx) => fileNow(tx, env, actor.userId, projectId, sampleId, fileId))
}
