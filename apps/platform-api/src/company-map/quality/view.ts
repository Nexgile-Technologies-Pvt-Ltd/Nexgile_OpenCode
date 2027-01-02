/**
 * PRV-2 (#2477): the page Quality for somebody, and what they do there (docs/cloud/company-map-quality.md). Each function runs in the transaction of whoever calls it. A question whose sources are not
 * all open for them is not there for them: not in a list, not in a count, not in a measurement and not in an error.
 */
import type { OrgTx } from '@nexgile/db'
import {
  MAP_QUALITY_LIMITS as L, type MapKnown, type MapKnownNew, type MapMeasure, type MapQuality, type MapQuestion, type MapQuestionAdd, type MapQuestionChange, type MapVerdictWhy,
} from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditEventInput } from '../../audit/sink.ts'
import { pageById } from '../../data-connections/pages.ts'
import { ApiError } from '../../http/errors.ts'
import { chatConnection } from '../../modules/ai-settings/cowork.ts'
import { askerOf, mayApprove, mayWrite, openSources, type OpenSources, type Viewer } from '../access.ts'
import { facesOfKeys } from '../sources/store.ts'
import { countProposals, markOf, readHead } from '../store.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import type { QualityEnv } from './env.ts'
import { gateView, joins } from './gate.ts'
import { lockGate, readGate } from './gate-store.ts'
import * as store from './store.ts'
import { enqueue, mayMeasure } from './order.ts'
import { endsByPerson } from './work.ts'

/** A signed-in person who looks: what they may ask at this moment. */
export interface Looking { viewer: Viewer & { userId: string }; open: OpenSources }
export type Audit = Pick<AuditEventInput<AuditAction>, 'ip' | 'userAgent' | 'requestId'>

export const lookingFor = async (tx: OrgTx, viewer: Viewer & { userId: string }): Promise<Looking> => ({ viewer, open: await openSources(tx, viewer) })
const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message }] })
export const notThere = () => new ApiError('not_found', 'There is no such question.')

const record = <A extends AuditAction>(env: QualityEnv, tx: OrgTx, { viewer }: Looking, audit: Audit, action: A, id: string, details: AuditDetailsOf<A>): Promise<void> =>
  env.audit.record({ orgId: tx.orgId, actor: { type: 'user', id: viewer.userId }, action, target: { type: action === 'company_map.measure_started' ? 'company_map_measure' : 'company_map_question', id }, outcome: 'success', ...audit, details }, tx)

// ── reading ──────────────────────────────────────────────────────────────────

async function questionsJson(tx: OrgTx, { viewer }: Looking, rows: readonly store.QuestionRow[]): Promise<MapQuestion[]> {
  const faces = new Map((await facesOfKeys(tx, askerOf(viewer), [...new Set(rows.flatMap(({ needs }) => needs))])).map(({ key, name }) => [key, name]))
  return rows.map(({ id, question, known, page, needs, revision, addedBy, changedAt, last }) => ({
    id, question, known: known.kind === 'page' ? ({ kind: 'page', page } satisfies MapKnown) : known, sources: needs.map((key) => ({ key, name: faces.get(key) ?? null })), revision, addedBy, changedAt: changedAt.toISOString(),
    last: last && { verdict: last.verdict, isWarned: last.isWarned, why: last.why as MapVerdictWhy | null, at: last.at, isOld: last.revision !== revision, hasAnswer: last.hasPlan, isWorse: last.isWorse },
  }))
}
export async function questionView(tx: OrgTx, looking: Looking, id: string): Promise<MapQuestion> {
  const row = await store.questionById(tx, id, looking.open)
  if (!row) throw notThere()
  return (await questionsJson(tx, looking, [row]))[0]!
}
export async function questionsView(tx: OrgTx, looking: Looking, page: store.QuestionsPage): Promise<{ items: MapQuestion[]; next: store.QuestionRow | null }> {
  const found = await store.pageOfQuestions(tx, looking.open, { ...page, limit: page.limit + 1 })
  const rows = found.slice(0, page.limit)
  return { items: await questionsJson(tx, looking, rows), next: found.length > page.limit ? rows.at(-1)! : null }
}

async function measureJson(tx: OrgTx, { viewer, open }: Looking, { id, why, state, ended, version, versionAt, model, person, createdAt, endedAt, tries, heldBy, nextTryAt }: store.MeasureRow): Promise<MapMeasure> {
  const { questions, done, again, usd } = await store.progressOf(tx, id, open)
  const mayStop = state === 'waiting' && mayWrite(viewer) && (mayApprove(viewer) || (await readGate(tx))?.measureId !== id)
  return { id, why, state, ended, version: version === null ? null : markOf(open, { version, at: versionAt! }), model, person, at: createdAt.toISOString(), endedAt: endedAt?.toISOString() ?? null, triesAgainAt: state === 'waiting' && tries > 0 && heldBy === null ? nextTryAt!.toISOString() : null, questions, done, again, usd, mayStop }
}

export async function qualityView(env: QualityEnv, tx: OrgTx, looking: Looking): Promise<MapQuality> {
  const { viewer, open } = looking
  const counts = await store.countQuestions(tx, open)
  const proposals = await countProposals(tx, viewer, open)
  const [running, last] = [await store.newestMeasure(tx, open, 'waiting'), await store.newestMeasure(tx, open, 'ended')]
  const model = (await chatConnection(tx, undefined, { userId: viewer.userId }))?.model ?? null
  const { questions } = counts
  const gate = await readGate(tx)
  const waits = !mayMeasure(viewer.standing) ? 'right' : !env.isOn(tx.orgId) ? 'off' : questions === 0 ? 'question' : model === null && counts.withPlan === 0 ? 'model' : null
  return {
    may: { write: mayWrite(viewer), measure: waits === null }, waits, model, questions, proposals,
    counts: {
      answers: { right: counts.answersRight, of: counts.answers }, refusals: { right: counts.refusalsRight, of: counts.refusals }, wrong: counts.wrong, warned: counts.warned, open: counts.open, failed: counts.failed,
      notMeasured: counts.notMeasured,
    },
    last: last && (await measureJson(tx, looking, last)), running: running && (await measureJson(tx, looking, running)), gate: await gateView(tx, looking, gate), notMeasured: gate?.notMeasured ?? null,
  }
}

// ── questions ────────────────────────────────────────────────────────────────

/** What somebody wrote, as it is kept. They name only sources that they may ask, and a kept answer that is open for them. */
async function textOf(tx: OrgTx, { viewer, open }: Looking, { question, known, sources }: { question: string; known: MapKnownNew; sources: readonly string[] }): Promise<store.QuestionText> {
  const needs = new Set(sources)
  if (!open.all) for (const key of needs) if (!open.keys.has(key)) throw noSource(key)
  const there = new Set((await facesOfKeys(tx, askerOf(viewer), [...needs])).map(({ key }) => key))
  for (const key of needs) if (!there.has(key)) throw noSource(key)
  let pageId: string | null = null
  if (known.kind === 'page') {
    const page = await pageById(tx, known.page, { ...askerOf(viewer), map: open })
    // measured with itself the map would always be right
    if (page && page.connection === null) throw invalid('known.page', 'This answer was worked out with the company map, so it cannot show whether the map is right. Choose one that somebody worked out without it.')
    const key = page?.connection ? await store.keyOfConnection(tx, page.connection.id) : null
    if (!page || key === null) throw invalid('known.page', 'There is no such kept answer.')
    pageId = page.id
    needs.add(key)
  }
  // whoever may not ask the source must not see its number. Where nobody can know an answer there is no number to see
  if (known.kind !== 'none' && needs.size === 0) throw invalid('sources', 'Say which sources an answer needs. Only people who may ask all of them see the question and its known answer.')
  return { question, known: known.kind === 'page' ? { kind: 'page' } : (known as store.KeptKnown), pageId, needs: [...needs].sort() }
}
const noSource = (key: string) => invalid('sources', `There is no source "${key}" that you can ask.`)

export async function addQuestion(env: QualityEnv, tx: OrgTx, looking: Looking, { id, ...sent }: MapQuestionAdd & { sources: string[] }, audit: Audit): Promise<void> {
  const text = await textOf(tx, looking, sent)
  await store.lockQuestions(tx)
  if (await store.isThere(tx, id)) {
    // the same one sent twice is there once
    const before = await store.questionById(tx, id, looking.open)
    if (before && before.addedBy?.id === looking.viewer.userId && before.question === text.question && before.revision === 1) return
    throw conflict('id_taken', 'Another question has this id.')
  }
  if ((await store.countAll(tx)) >= L.questions) throw new ApiError('limit_reached', `There can be at most ${L.questions} questions with known answers. Take out some that nobody needs.`, { details: { limit: 'company_map_questions', max: L.questions } })
  await store.insertQuestion(tx, { ...text, id, by: looking.viewer.userId, at: new Date(env.now()) })
  await record(env, tx, looking, audit, 'company_map.question_added', id, { known: text.known.kind, sources: [...text.needs] })
}
export async function changeQuestion(env: QualityEnv, tx: OrgTx, looking: Looking, id: string, { seen, ...sent }: MapQuestionChange & { sources: string[] }, audit: Audit): Promise<void> {
  const before = await store.questionById(tx, id, looking.open, { lock: true })
  if (!before) throw notThere()
  if (before.revision !== seen) throw conflict('changed', 'Somebody changed this question a moment ago. Look at it again, then change it.')
  const text = await textOf(tx, looking, sent)
  await store.updateQuestion(tx, id, { ...text, at: new Date(env.now()) })
  await record(env, tx, looking, audit, 'company_map.question_changed', id, { known: text.known.kind, sources: [...text.needs] })
}
export async function removeQuestion(env: QualityEnv, tx: OrgTx, looking: Looking, id: string, audit: Audit): Promise<void> {
  if (!(await store.questionById(tx, id, looking.open, { lock: true }))) throw notThere()
  await store.deleteQuestion(tx, id)
  await record(env, tx, looking, audit, 'company_map.question_removed', id, {})
}

// ── measuring ────────────────────────────────────────────────────────────────

/** Asks all questions that this person sees. One that asks some of them goes on already: that one. */
export async function startMeasure(env: QualityEnv, tx: OrgTx, looking: Looking, { id, timeZone }: { id: string; timeZone: string }, audit: Audit): Promise<MapMeasure> {
  const { viewer, open } = looking
  const same = await store.measureById(tx, id)
  if (same && same.person?.id !== viewer.userId) throw conflict('id_taken', 'Another measurement has this id.')
  const before = same ?? (await store.newestMeasure(tx, open, 'waiting'))
  if (before) return measureJson(tx, looking, before)
  const { waits, model } = await qualityView(env, tx, looking)
  // their own role lets them write and not ask
  if (waits === 'right') throw new ApiError('forbidden')
  if (waits === 'question') throw conflict('question', 'Write down a question with its right answer first.')
  if (waits === 'model') throw conflict('model', 'No model is connected, and no question was counted before, so there is nothing to measure.')
  if (waits !== null) throw conflict('off', 'Databases are switched off for this organisation.')
  const [head, at] = [await readHead(tx), new Date(env.now())]
  await lockGate(tx)
  const isNew = await store.insertMeasure(tx, { id, why: 'person', personId: viewer.userId, version: head.versionAt === null ? null : { number: head.version, at: head.versionAt }, model, timeZone, at })
  if (!isNew) {
    // the same person in another tab, at the same moment
    const other = await store.waitingOf(tx, viewer.userId)
    if (other) return measureJson(tx, looking, other)
    throw conflict('id_taken', 'Another measurement has this id.')
  }
  await store.insertMeasured(tx, id, open, { onlyCounted: model === null })
  await joins(env, tx, looking, { id, model })
  await enqueue(env, tx, id, at)
  await record(env, tx, looking, audit, 'company_map.measure_started', id, { model: model?.slice(0, 200) ?? null, questions: (await store.progressOf(tx, id, open)).questions })
  return measureJson(tx, looking, (await store.measureById(tx, id))!)
}
/** Whoever sees a question of it may stop it. What was found stays. One that decides whether something new counts only somebody who may approve: what nobody measured counts. */
export async function stopMeasure(env: QualityEnv, tx: OrgTx, looking: Looking, id: string): Promise<MapMeasure> {
  const { viewer, open } = looking
  const row = await store.measureById(tx, id, { lock: true })
  if (!row || (row.person?.id !== viewer.userId && (await store.progressOf(tx, id, open)).questions === 0)) throw new ApiError('not_found', 'There is no such measurement.')
  if (row.state === 'waiting') {
    if (!mayApprove(viewer) && (await readGate(tx))?.measureId === id) throw new AuthzRefusal('company_map.approve', 'decides', 'forbidden', { message: 'This measurement decides whether something new counts. Only somebody who may approve can stop it.' })
    await endsByPerson(env, tx, id)
  }
  return measureJson(tx, looking, (await store.measureById(tx, id))!)
}
