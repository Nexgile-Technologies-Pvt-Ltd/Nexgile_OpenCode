/**
 * OLD-5: a sample of the rules of an old system, graded by experts, and how sure it makes the team (docs/specs/rule-checks.md).
 *
 * - **Drawing** (`createSample`, who may edit the project's documents): the server draws by a seed of its own (draw.ts). One sample
 *   of a system is graded at a time; another draw is another sample, and both are kept.
 * - **Grading** (`nextRule`, `gradeRule`): only who was asked and may suggest, as for the checks of single rules (RUL-3), and only the
 *   rule they were given. An answer is about the words of the draw. While the rule still has them, it does in the project what the answer
 *   to a check does: it confirms the rule, or its correction waits as a suggestion, or an open point says that the code is wrong
 *   (`answerCheck`, in transactions of its own after the grade is kept).
 * - The figure is of the sample only. A rule that is corrected because of a grade does not change it: the next sample shows it.
 *
 * Event: `specs.rule_sample.changed`. Kill switches: `specs.rule_samples`, and those of the checks.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { RULE_SAMPLE_LIMITS, type AnsweredRuleCheck, type AnswerRuleCheckBody, type CreateRuleSampleBody, type GradedRule, type GradeRuleBody, type RuleGrade, type RuleSample, type RuleSampleNext, type RuleSampleRefusal, type RuleSampleView, type UpdateRuleSampleBody } from '@nexgile/platform-client'
import type { z } from 'zod'
import type { Principal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { idsOfBoth } from '../../http/meanwhile.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import type { SpecsEventContext } from '../activity.ts'
import { allowedSpecsActions, findLiveProject, heldActionsOn, projectPeople, type SpecsProjectRef } from '../authz.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { readSystem, repositoriesOf } from '../old-system/store.ts'
import { checkableRules, wordingKey } from '../rule-certainty.ts'
import { rightRule } from '../rule-checks/correction.ts'
import { answerCheck, type RuleChecksEnv } from '../rule-checks/service.ts'
import { ask, checksOfRules, mayAnswer } from '../rule-checks/store.ts'
import type { SpecsChangeActor } from '../store.ts'
import { drawFrom, newSeed, rulesToDraw } from './draw.ts'
import { said } from './events.ts'
import { notifyAsked } from './notify.ts'
import { rulesJson, sampleHeads, sampleJson, sampleNow, type SampleNow, type SampleViewer } from './read.ts'
import { uuidArray } from '../work-items/rules.ts'
import { hold, insertSample, lockDraws, readSample, sampleRules, samplesOf, setGraders, writeCheckOf, writeGrade, writeStanding, type SampleRow, type SampleRuleRow } from './store.ts'
import { lookAgain, nextPlace, nobodyKnows, type GradeNow } from './turn.ts'

const L = RULE_SAMPLE_LIMITS

export interface RuleSamplesEnv {
  db: Db
  now: () => number
  events: SpecsEventContext
  notifier: SpecsNotifier
  checks: RuleChecksEnv
  /** What a draw follows from; tests give their own. */
  seed?: () => string
}

export const refused = (reason: RuleSampleRefusal, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const isOver = () => refused('sample_ended', 'This sample is not graded any more.')

/** The live project with what the reader may do in it. */
export async function placeOf(tx: OrgTx, projectId: string, userId: string): Promise<{ project: SpecsProjectRef; viewer: SampleViewer }> {
  const project = await findLiveProject(tx, projectId)
  if (!project) throw new ApiError('not_found')
  const { allowed } = await allowedSpecsActions(tx, { userId }, project)
  const mayDraw = allowed.includes('document.edit')
  const seesAll = mayDraw || (await heldActionsOn(tx, { userId }, project)).includes('document.edit')
  return { project, viewer: { userId, mayDraw, seesAll, mayGrade: allowed.includes('document.suggest') } }
}

export async function sampleOf(tx: OrgTx, projectId: string, id: string, opts: { lock?: boolean } = {}): Promise<SampleRow> {
  const sample = await readSample(tx, projectId, id, opts)
  if (!sample) throw new ApiError('not_found')
  return sample
}

/** The repositories of an old system of the project. */
export async function repositoriesOfSystem(tx: OrgTx, projectId: string, systemId: string): Promise<string[]> {
  if (!(await readSystem(tx, systemId, { projectId }))) throw new ApiError('not_found')
  return (await repositoriesOf(tx, systemId)).map((r) => r.id)
}

export async function samplesView(tx: OrgTx, projectId: string, userId: string, query: { system: string; sample?: string | undefined }, at: Date): Promise<RuleSampleView> {
  const { project, viewer } = await placeOf(tx, projectId, userId)
  const samples = await samplesOf(tx, projectId, await repositoriesOfSystem(tx, projectId, query.system), L.samples)
  const shown = query.sample === undefined ? samples[0] : samples.find((s) => s.id === query.sample)
  if (query.sample !== undefined && !shown) throw new ApiError('not_found')
  return {
    samples: await sampleHeads(tx, samples),
    sample: shown ? await sampleJson(tx, project, await sampleNow(tx, shown), viewer, at) : null,
    allowed: [...(viewer.mayDraw ? (['draw'] as const) : []), ...(viewer.mayGrade ? (['grade'] as const) : [])],
  }
}

/** 422 unless each of them may suggest in the project, as a grader has to. */
async function requireGraders(tx: OrgTx, project: SpecsProjectRef, personIds: readonly string[]): Promise<void> {
  const people = await projectPeople(tx, project)
  const at = personIds.findIndex((id) => !mayAnswer(people.get(id)))
  if (at >= 0) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.personIds.${at}`, message: 'must be a person who may suggest in this project' }] })
}

export async function createSample(tx: OrgTx, env: RuleSamplesEnv, actor: SpecsChangeActor, projectId: string, body: z.output<typeof CreateRuleSampleBody>): Promise<RuleSample> {
  const at = new Date(env.now())
  const { project, viewer } = await placeOf(tx, projectId, actor.userId)
  await lockDraws(tx, projectId)
  const repositoryIds = await repositoriesOfSystem(tx, projectId, body.systemId)
  await requireGraders(tx, project, body.personIds)
  const rules = await rulesToDraw(tx, projectId, repositoryIds, at)
  if (rules.length === 0) throw refused('no_rules', 'There are no business rules with code yet. Write the documents first.')
  const open = (await samplesOf(tx, projectId, repositoryIds, L.samples)).filter((s) => s.endedBecause === null)
  for (const { id } of open) {
    if (body.instead !== id) throw refused('sample_open', 'A sample of this system is graded already.', { sampleId: id })
    await endSample(tx, env, actor, await sampleOf(tx, projectId, id, { lock: true }), at)
  }
  const seed = (env.seed ?? newSeed)()
  const { layers, rules: drawn, first, population } = drawFrom(rules, body.goal, seed)
  const id = Bun.randomUUIDv7()
  const number = await insertSample(tx, { id, projectId, repositoryIds, seed, goal: body.goal, population, drawn: drawn.length, first, size: first, createdBy: actor.userId, createdAt: at }, layers, drawn)
  const asked = await setGraders(tx, { id, projectId }, [...new Set(body.personIds)], actor.userId, at)
  await said(tx, env.events, actor, { id, projectId, number }, 'drawn', { rules: first, people: asked.length })
  const sample = await sampleOf(tx, projectId, id)
  await notifyAsked(tx, env, sample, body.systemId, actor.userId, asked)
  return sampleJson(tx, project, await sampleNow(tx, sample), viewer, at)
}

async function endSample(tx: OrgTx, env: RuleSamplesEnv, actor: SpecsChangeActor, sample: SampleRow, at: Date): Promise<void> {
  if (sample.endedBecause !== null) return
  await writeStanding(tx, { ...sample, endedBecause: 'person', endedBy: actor.userId }, at)
  await said(tx, env.events, actor, sample, 'ended')
}

/** Another list of who grades, or the end. What was graded stays. */
export async function updateSample(tx: OrgTx, env: RuleSamplesEnv, actor: SpecsChangeActor, projectId: string, sampleId: string, body: UpdateRuleSampleBody): Promise<RuleSample> {
  const at = new Date(env.now())
  const { project, viewer } = await placeOf(tx, projectId, actor.userId)
  const sample = await sampleOf(tx, projectId, sampleId, { lock: true })
  if (body.end) await endSample(tx, env, actor, sample, at)
  else if (body.personIds) {
    if (sample.endedBecause !== null) throw isOver()
    const before = new Set((await sampleNow(tx, sample)).graders.map((g) => g.userId))
    const wanted = new Set(idsOfBoth('personIds', [...before], body.personIds, body.was?.personIds, { max: L.people }))
    await requireGraders(tx, project, body.personIds.filter((one) => wanted.has(one.toLowerCase())))
    const asked = await setGraders(tx, sample, [...wanted], actor.userId, at)
    if (asked.length > 0 || [...before].some((id) => !wanted.has(id))) await said(tx, env.events, actor, sample, 'people', { people: wanted.size })
    const systemId = await systemOf(tx, sample)
    if (systemId) await notifyAsked(tx, env, sample, systemId, actor.userId, asked)
    // whom nobody asks any more may have been the only one who could know the rules that are left
    await standAgain(tx, env, actor, sample, at)
  }
  return sampleJson(tx, project, await sampleNow(tx, await sampleOf(tx, projectId, sampleId)), viewer, at)
}

/** The old system that a sample is about now: the first one that has a repository of it. */
export async function systemOf(tx: OrgTx, sample: Pick<SampleRow, 'projectId' | 'repositoryIds'>): Promise<string | null> {
  const [row] = await tx.named('specs.rule_samples.system')<{ id: string }>`
    select system_id as id from old_system_repositories where org_id = ${tx.orgId} and project_id = ${sample.projectId} and repository_id = any(${uuidArray(sample.repositoryIds)}::uuid[]) order by system_id limit 1`
  return row?.id ?? null
}

/** Whether the sample is enough now; the caller holds its row. `before`: {@link lookAgain}. */
export async function standAgain(tx: OrgTx, env: Pick<RuleSamplesEnv, 'events'>, actor: SpecsChangeActor, sample: SampleRow, at: Date, before?: number): Promise<SampleNow> {
  const now = await sampleNow(tx, sample)
  const { size, ended } = lookAgain(sample, now.places, now.sizes, now.graders, before)
  if (size === sample.size && ended === null) return now
  const next: SampleRow = { ...sample, size, endedBecause: ended, endedAt: ended === null ? null : at }
  await writeStanding(tx, next, at)
  if (ended !== null) await said(tx, env.events, actor, sample, ended)
  return { ...now, sample: next }
}

// ── grading ─────────────────────────────────────────────────────────────────

/** Gives the person their next rule, and keeps it from everybody else for a while. The caller holds the sample's row. */
async function giveNext(tx: OrgTx, now: SampleNow, userId: string, at: Date): Promise<{ id: string | null; waits: RuleSampleNext['waits'] }> {
  if (now.sample.endedBecause !== null) return { id: null, waits: 'none' }
  const { place, waits } = nextPlace(now.places, now.sample.size, userId, now.graders, at)
  await hold(tx, now.sample.id, userId, place ? { ruleId: place.id, until: new Date(at.getTime() + L.heldMinutes * 60_000) } : null)
  return { id: place?.id ?? null, waits }
}

const isAsked = (now: SampleNow, userId: string) => now.graders.some((g) => g.userId === userId)

async function nextJson(tx: OrgTx, project: SpecsProjectRef, now: SampleNow, viewer: SampleViewer, { id, waits }: Awaited<ReturnType<typeof giveNext>>, at: Date): Promise<RuleSampleNext> {
  return { sample: await sampleJson(tx, project, now, viewer, at), next: id === null ? null : ((await rulesJson(tx, project.id, now, [id], { ...viewer, seesAll: false }, at))[0] ?? null), waits }
}

export async function nextRule(tx: OrgTx, env: RuleSamplesEnv, actor: SpecsChangeActor, projectId: string, sampleId: string): Promise<RuleSampleNext> {
  const { project, viewer } = await placeOf(tx, projectId, actor.userId)
  const now = await sampleNow(tx, await sampleOf(tx, projectId, sampleId, { lock: true }))
  if (!isAsked(now, actor.userId)) throw new ApiError('forbidden')
  const at = new Date(env.now())
  return nextJson(tx, project, now, viewer, await giveNext(tx, now, actor.userId, at), at)
}

type Grade = z.output<typeof GradeRuleBody>

interface Kept {
  gradeId: string
  /** Whether the person says something else than before. */
  isNew: boolean
  rule: SampleRuleRow
  createdBy: string | null
  /** The check of the rule that what the person said before became. */
  checkId: string | null
}

/** Keeps an answer beside those of others. The same one again changes nothing. */
async function keep(tx: OrgTx, sample: SampleRow, ruleId: string, body: Grade, userId: string, grades: readonly GradeNow[], at: Date): Promise<Kept> {
  const rule = (await sampleRules(tx, sample.id, [ruleId])).get(ruleId)!
  const right = 'right' in body ? rightRule(body.right, rule) : null
  if (right !== null && wordingKey(right) === rule.textKey) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.right', message: 'says what the rule says already' }] })
  const mine = grades.find((g) => g.userId === userId)
  if (mine && mine.answer === body.answer && mine.right === right) return { gradeId: mine.id, isNew: false, rule, createdBy: sample.createdBy, checkId: mine.checkId }
  if (sample.endedBecause !== null) throw isOver()
  // who did not know and does now comes after those who said something meanwhile
  const nth = mine && mine.answer !== 'unknown' ? mine.nth : Math.max(0, ...grades.filter((g) => g !== mine).map((g) => g.nth)) + 1
  const gradeId = Bun.randomUUIDv7()
  await writeGrade(tx, sample, { id: gradeId, sampleRuleId: ruleId, userId, nth, answer: body.answer, right, checkId: mine?.checkId ?? null, at }, mine?.id ?? null)
  return { gradeId, isNew: true, rule, createdBy: sample.createdBy, checkId: mine?.checkId ?? null }
}

export async function gradeRule(env: RuleSamplesEnv, principal: Principal, actor: SpecsChangeActor, orgId: string, projectId: string, sampleId: string, ruleId: string, body: Grade): Promise<GradedRule> {
  const run = <T>(name: string, fn: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, fn, { userId: actor.userId, name })
  const { kept, next } = await run('specs.rule_samples.grade', async (tx) => {
    const at = new Date(env.now())
    const { viewer } = await placeOf(tx, projectId, actor.userId)
    const sample = await sampleOf(tx, projectId, sampleId, { lock: true })
    const now = await sampleNow(tx, sample)
    if (!viewer.mayGrade || !isAsked(now, actor.userId)) throw new ApiError('forbidden')
    const place = now.places.find((p) => p.id === ruleId)
    if (!place) throw new ApiError('not_found')
    const isGiven = now.graders.some((g) => g.userId === actor.userId && g.ruleId === ruleId)
    if (!isGiven && !place.grades.some((g) => g.userId === actor.userId)) throw refused('rule_not_given', 'This is not the rule that you were given.')
    const kept = await keep(tx, sample, ruleId, body, actor.userId, place.grades, at)
    if (!kept.isNew) return { kept, next: await giveNext(tx, now, actor.userId, at) }
    await said(tx, env.events, actor, sample, 'graded', { place: place.place, answer: body.answer })
    return { kept, next: await giveNext(tx, await standAgain(tx, env, actor, sample, at), actor.userId, at) }
  })
  const done = await takeEffect(env, principal, actor, orgId, projectId, kept, body)
  return run('specs.rule_samples.graded', async (tx) => {
    const { project, viewer } = await placeOf(tx, projectId, actor.userId)
    const now = await sampleNow(tx, await sampleOf(tx, projectId, sampleId))
    const place = body.answer === 'unknown' ? now.places.find((p) => p.id === ruleId) : undefined
    return { ...(await nextJson(tx, project, now, viewer, next, new Date(env.now()))), ...done, ...(place && nobodyKnows(place, now.graders) ? { nobodyKnows: true } : {}) }
  })
}

const NOTHING: Pick<GradedRule, 'effect' | 'point'> = { effect: 'none', point: null }
/** The rule was changed, or the person's rights were, since the grade was kept: it stands, and does nothing there. */
export const isOutrun = (err: unknown): boolean => err instanceof ApiError && ['conflict', 'forbidden', 'not_found'].includes(err.code)

/** A grade as an answer to a check of the rule. */
export function answerOf(grade: RuleGrade, right: string | null, text: string): AnswerRuleCheckBody {
  if (grade === 'right') return { answer: 'right', text }
  if (grade === 'unknown') return { answer: 'unknown' }
  return { answer: 'wrong', text, ...(right === null ? {} : { right }), ...(grade === 'handbook' ? { codeWrong: true } : {}) }
}

/** What an answer did at its rule. */
export function effectOf(grade: RuleGrade, { check, confirmed }: Pick<AnsweredRuleCheck, 'check' | 'confirmed'>): Pick<GradedRule, 'effect' | 'point'> {
  const point = check.openPoint
  if (grade === 'unknown') return NOTHING
  if (grade === 'handbook' && point !== null) return { effect: 'point', point }
  return { effect: confirmed && grade === 'right' ? 'confirmed' : check.suggestion?.status === 'pending' ? 'suggested' : 'marked', point }
}


/** What a grade does in the project, while the rule has the words that were graded: the same as the answer to a check of it. */
async function takeEffect(env: RuleSamplesEnv, principal: Principal, actor: SpecsChangeActor, orgId: string, projectId: string, { gradeId, rule, createdBy, checkId: before }: Kept, body: Grade): Promise<Pick<GradedRule, 'effect' | 'point'>> {
  const { ruleId, documentId } = rule
  if (ruleId === null || documentId === null) return NOTHING
  const checkId = await env.db.withOrg(
    orgId,
    async (tx) => {
      const at = new Date(env.now())
      if (!(await syncFeatureRules(tx, documentId, at))) return null
      const now = (await checkableRules(tx, projectId, [documentId])).find((r) => r.id === ruleId)
      if (now?.textKey !== rule.textKey) return null
      const checks = await checksOfRules(tx, [ruleId])
      const mine = checks.find((c) => c.expertId === actor.userId)
      // what the agent proposes instead waits for an answer of its own (RUL-7); who does not know takes back only what they said here
      if (mine?.proposal || (body.answer === 'unknown' && (before === null || mine?.id !== before))) return null
      await ask(tx, [{ ruleId, personId: actor.userId, needed: Math.max(1, ...checks.map((c) => c.needed)), evidenceKey: now.evidenceKey }], { sentBy: createdBy ?? actor.userId }, at)
      const check = (await checksOfRules(tx, [ruleId])).find((c) => c.expertId === actor.userId)!
      await writeCheckOf(tx, gradeId, check.id)
      return check.id
    },
    { userId: actor.userId, name: 'specs.rule_samples.check' },
  )
  if (checkId === null) return NOTHING
  try {
    return effectOf(body.answer, await answerCheck(env.checks, principal, actor, orgId, projectId, checkId, answerOf(body.answer, 'right' in body ? body.right : null, rule.text)))
  } catch (err) {
    if (isOutrun(err)) return NOTHING
    throw err
  }
}
