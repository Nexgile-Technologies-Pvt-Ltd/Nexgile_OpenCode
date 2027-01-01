/**
 * "Does it judge as people do?" (QUA-1, docs/agents/judges.md#does-it-judge-as-people-do): the answers that people mark, and how a mark is
 * compared with what the judge said. `measure.ts` lets a Runtime ask the judge.
 *
 * Whoever marks an answer does not see what the judge said to it before: a mark that follows the judge measures nothing. The judge never gets
 * the marks. The answers that come with a ready judge have their marks from whoever wrote them, and nobody changes those.
 */
import { markedAnswers, type MarkedAnswer } from '@nexgile/agent-spec/judge-answers'
import { agreementOf, agreesWithPerson } from '@nexgile/agent-spec/judges'
import type { JudgeScale, ReadyJudgeId } from '@nexgile/agent-spec/schema'
import type { StudioLinkJudged } from '@nexgile/agent-spec/studio-link'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_JUDGE_LIMITS as L, type StudioJudgeAnswer, type StudioJudgeAnswers, type StudioJudgeAnswersNew, type StudioJudgeAnswerText, type StudioJudgeCounts, type StudioJudgeMark } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import type { StudioEnv } from '../projects/service.ts'
import { person } from '../projects/store.ts'
import { countsOf, countsOfReady, readyOf } from './file.ts'
import { conflict, noJudge, ofId, openJudge, record, type Writer } from './library.ts'
import { lastOf, placesOf } from './measure-view.ts'
import * as db from './store.ts'

export interface JudgeEnv extends StudioEnv {
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
}

export const ANSWER_ABOUT_LABEL = 'studio-judge-answer-about'
export const ANSWER_LABEL = 'studio-judge-answer'
export const REASONS_LABEL = 'studio-judge-reasons'

/** What the list shows of an answer. */
interface About {
  name: string
  excerpt: string
  characters: number
}
/** The texts of an answer, as the judge gets them. */
export interface Texts {
  text: string
  input?: string
  told?: string
  read?: string
  known?: string
  facts?: string
  talk?: string
  calls?: string
  searches?: string
}
/** By the id of the answer: what the judge said each time. */
export type Reasons = Record<string, string[]>

export async function seal(env: Pick<JudgeEnv, 'encryptForOrg'>, tx: OrgTx, label: string, id: string, value: unknown): Promise<Uint8Array> {
  return packEncrypted(await env.encryptForOrg(tx, { label, id }, JSON.stringify(value)))
}
export async function unseal<T>(env: Pick<JudgeEnv, 'decryptForOrg'>, tx: OrgTx, label: string, id: string, value: Uint8Array): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await env.decryptForOrg(tx, { label, id }, unpackEncrypted(new Uint8Array(value))))) as T
}

const aboutOf = (name: string, text: string): About => ({ name, excerpt: [...text.slice(0, 4 * L.excerpt).replaceAll(/\s+/g, ' ').trim()].slice(0, L.excerpt).join(''), characters: [...text].length })

/** The answers of the program for a ready judge, with the marks for this version of it: two versions can count in another way. */
const readyAnswers = (of: db.Of, version: number): MarkedAnswer[] => (of.ready === null ? [] : markedAnswers(of.ready as ReadyJudgeId, version))
const textsOf = ({ answer, input, told, read, known, seen }: MarkedAnswer): Texts => ({ text: answer, input, told, read, known, ...seen })

/** How a judge counts, as far as a comparison needs it. */
const scaleOf = ({ kind, most }: StudioJudgeCounts): JudgeScale => (kind === 'points' || kind === 'levels' ? ({ [kind]: Array.from({ length: most }, String) } as unknown as JudgeScale) : (kind as 'yes_no' | 'percent'))

/** With more than one time, the middle one is what the judge says. Of those without a result, nothing is said. */
export function saidOf(results: ReadonlyArray<number | null>): number | null {
  const some = results.filter((one) => one !== null).sort((a, b) => a - b)
  return some.length === 0 ? null : some[Math.floor((some.length - 1) / 2)]!
}

function judgedOf(counts: StudioJudgeCounts, results: db.Results | null, id: string, mark: number | null): StudioJudgeAnswer['judged'] {
  if (mark === null || !results || !Object.hasOwn(results, id)) return null
  const result = saidOf(results[id]!)
  return { result, agrees: result !== null && agreesWithPerson(scaleOf(counts), counts.goodFrom, mark, result) }
}

async function answerOf(env: JudgeEnv, tx: OrgTx, counts: StudioJudgeCounts, results: db.Results | null, row: db.AnswerRow): Promise<StudioJudgeAnswer> {
  const { name, excerpt, characters } = await unseal<About>(env, tx, ANSWER_ABOUT_LABEL, row.id, row.about)
  const isOld = row.mark !== null && row.markedOn !== db.scaleKey(counts)
  const mark = isOld ? null : row.mark
  return {
    id: row.id, name, isReady: false, characters, excerpt, mark, markIsOld: isOld,
    markedBy: person(row.markedBy, row.markedByName), markedAt: row.markedAt?.toISOString() ?? null, judged: judgedOf(counts, results, row.id, mark),
  }
}
const readyAnswer = (counts: StudioJudgeCounts, results: db.Results | null, { id, answer, mark }: MarkedAnswer): StudioJudgeAnswer => ({
  id, isReady: true, ...aboutOf(id, answer), mark, markIsOld: false, markedBy: null, markedAt: null, judged: judgedOf(counts, results, id, mark),
})

/** The judge and how it counts. A program looks the same way every time, so nobody compares it with people. */
export async function measured(tx: OrgTx, id: string): Promise<{ of: db.Of; version: number; name: string; counts: StudioJudgeCounts; file: Awaited<ReturnType<typeof openJudge>>['file'] }> {
  const { row, name, version, file } = await openJudge(tx, id)
  const counts = row ? { kind: row.kind, least: row.least, most: row.most, goodFrom: row.goodFrom } : countsOf(readyOf(id)!.judge)
  if (counts.kind === 'program' || file.code) throw new ApiError('validation_failed', 'A program judges here. It says the same every time, so there is nothing to compare with people.', { details: { reason: 'program' } })
  return { of: ofId(id), version, name, counts, file }
}

export async function listAnswers(env: JudgeEnv, tx: OrgTx, id: string): Promise<StudioJudgeAnswers> {
  const { of, version, counts } = await measured(tx, id)
  const results = (await db.lastMeasurement(tx, of, version, 'results'))?.results ?? null
  const own = await Promise.all((await db.listAnswers(tx, of)).map((row) => answerOf(env, tx, counts, results, row)))
  return { answers: [...own, ...readyAnswers(of, version).map((one) => readyAnswer(counts, results, one))], limit: L.answers, measurement: await lastOf(env, tx, of, version), places: await placesOf(env, tx) }
}

const noAnswer = () => new ApiError('not_found', 'This judge has no such answer.')

export async function getAnswer(env: JudgeEnv, tx: OrgTx, id: string, answerId: string): Promise<StudioJudgeAnswerText> {
  const { of, version, counts } = await measured(tx, id)
  const last = await db.lastMeasurement(tx, of, version, 'results')
  const ready = readyAnswers(of, version).find((one) => one.id === answerId)
  const row = ready || !/^[0-9a-f-]{36}$/.test(answerId) ? null : await db.findAnswer(tx, of, answerId)
  if (!ready && !row) throw noAnswer()
  const answer = ready ? readyAnswer(counts, last?.results ?? null, ready) : await answerOf(env, tx, counts, last?.results ?? null, row!)
  const { text, input = null, told = null, read = null, known = null, facts = null, talk = null, calls = null, searches = null } = ready ? textsOf(ready) : await textsAt(env, tx, of, answerId)
  return { answer, text, input, told, read, known, facts, talk, calls, searches, said: answer.judged ? await saidTo(env, tx, last!, answerId) : [] }
}

async function textsAt(env: JudgeEnv, tx: OrgTx, of: db.Of, answerId: string): Promise<Texts> {
  const [row] = await db.contentsOf(tx, of, answerId, null)
  return unseal<Texts>(env, tx, ANSWER_LABEL, answerId, row!.content)
}

async function saidTo(env: JudgeEnv, tx: OrgTx, { id, results }: db.MeasurementRow, answerId: string): Promise<StudioJudgeAnswerText['said']> {
  const sealed = await db.reasonsOf(tx, id)
  const reasons = sealed ? ((await unseal<Reasons>(env, tx, REASONS_LABEL, id, sealed))[answerId] ?? []) : []
  return results![answerId]!.map((result, index) => ({ result, reason: reasons[index] ?? '' }))
}

export async function addAnswers(env: JudgeEnv, tx: OrgTx, by: Writer, id: string, { answers }: z.output<typeof StudioJudgeAnswersNew>): Promise<StudioJudgeAnswers> {
  const { of } = await measured(tx, id)
  if (of.judgeId !== null && !(await db.lockJudge(tx, of.judgeId, 'use'))) throw noJudge()
  await db.holdAnswers(tx, of)
  const taken = await db.takenByAnswers(tx, of)
  if (taken.count + answers.length > L.answers) throw new ApiError('limit_reached', `A judge can have at most ${L.answers} answers, and this one has ${taken.count}. Delete some of them.`, { details: { limit: 'studio_judge_answers', max: L.answers } })
  const texts = answers.map(({ name: _, ...content }): { content: Texts; bytes: number } => ({ content, bytes: Buffer.byteLength(JSON.stringify(content)) }))
  if (taken.bytes + texts.reduce((sum, { bytes }) => sum + bytes, 0) > L.answerBytes) {
    throw new ApiError('limit_reached', `The answers of a judge can have ${L.answerBytes / 1024 / 1024} MB together. Shorten them, or delete some.`, { details: { limit: 'studio_judge_answer_bytes', max: L.answerBytes } })
  }
  const at = new Date(env.now())
  for (const [index, { content, bytes }] of texts.entries()) {
    const answerId = Bun.randomUUIDv7()
    await db.insertAnswer(tx, of, {
      id: answerId, bytes, userId: by.userId, at,
      about: await seal(env, tx, ANSWER_ABOUT_LABEL, answerId, aboutOf(answers[index]!.name, content.text)), content: await seal(env, tx, ANSWER_LABEL, answerId, content),
    })
  }
  await record(env, tx, by, 'studio.judge.answers_added', id, { answers: answers.length })
  return listAnswers(env, tx, id)
}

export async function markAnswer(env: JudgeEnv, tx: OrgTx, by: Writer, id: string, answerId: string, { mark, was, version: seen }: z.output<typeof StudioJudgeMark>): Promise<StudioJudgeAnswerText> {
  const { of, version, counts } = await measured(tx, id)
  await db.holdAnswers(tx, of)
  const row = await db.findAnswer(tx, of, answerId)
  if (!row) throw noAnswer()
  const on = db.scaleKey(counts)
  // the person saw the scale of an older version, and it is another one now
  if (seen !== version && (await scaleAt(tx, of, seen)) !== on) throw conflict('newer_version', 'This judge counts in another way now. Look at its scale, and mark the answer again.', { currentVersion: version })
  if (mark !== null && (mark < counts.least || mark > counts.most)) throw new ApiError('validation_failed', `On this scale, a mark is a number from ${counts.least} to ${counts.most}.`, { details: [{ path: 'mark', message: `is not from ${counts.least} to ${counts.most}` }] })
  const now = row.markedOn === on ? row.mark : null
  if (now !== mark) {
    if (now !== was) throw conflict('newer_mark', 'Somebody else has marked this answer meanwhile.', { mark: now })
    await db.markAnswer(tx, of, answerId, mark === null ? null : { mark, on, userId: by.userId, at: new Date(env.now()) })
    await countAgain(tx, of)
    await record(env, tx, by, 'studio.judge.answer_marked', id, { answerId, marked: mark !== null })
  }
  return getAnswer(env, tx, id, answerId)
}

const scaleAt = async (tx: OrgTx, of: db.Of, version: number): Promise<string | null> => {
  const counts = of.judgeId === null ? null : (await db.countsOfVersions(tx, of.judgeId)).find((one) => one.version === version)
  return counts ? db.scaleKey(counts) : null
}

export async function deleteAnswer(env: JudgeEnv, tx: OrgTx, by: Writer, id: string, answerId: string): Promise<void> {
  const { of } = await measured(tx, id)
  await db.holdAnswers(tx, of)
  if (!(await db.deleteAnswer(tx, of, answerId))) throw noAnswer()
  await countAgain(tx, of)
  await record(env, tx, by, 'studio.judge.answer_deleted', id, { answerId })
}

// ── comparing ────────────────────────────────────────────────────────────────

/** Every answer: its id and its mark on the scale of this version, or null without one. */
export async function marksOn(tx: OrgTx, of: db.Of, version: number, counts: StudioJudgeCounts): Promise<Map<string, number | null>> {
  const own = (await db.listAnswers(tx, of)).map(({ id, mark, markedOn }) => [id, markedOn === db.scaleKey(counts) ? mark : null] as const)
  return new Map([...own, ...readyAnswers(of, version).map(({ id, mark }) => [id, mark] as const)])
}

export function compare(counts: StudioJudgeCounts, marks: ReadonlyMap<string, number | null>, results: db.Results): { compared: number; agreed: number } {
  const pairs = [...marks].flatMap(([id, person]) => (person !== null && Object.hasOwn(results, id) ? [{ person, judge: saidOf(results[id]!) }] : []))
  return agreementOf(scaleOf(counts), counts.goodFrom, pairs)
}

/** Somebody gave another mark, or an answer is gone: the numbers of every measurement follow. */
async function countAgain(tx: OrgTx, of: db.Of): Promise<void> {
  const countsAt = await countsByVersion(tx, of)
  for (const { id, version, results } of await db.resultsOf(tx, of)) {
    const counts = countsAt(version)
    if (counts) await db.setAgreement(tx, id, compare(counts, await marksOn(tx, of, version, counts), results))
  }
}

/** How each version of a judge counts, or null when a version is not kept any more. */
export async function countsByVersion(tx: OrgTx, of: db.Of): Promise<(version: number) => StudioJudgeCounts | null> {
  if (of.judgeId === null) return (version) => countsOfReady(of.ready, version)
  const versions = await db.countsOfVersions(tx, of.judgeId)
  return (version) => versions.find((one) => one.version === version) ?? null
}

/** What the judge gets: the answers that have a mark, and never the mark. */
export async function answersToJudge(env: JudgeEnv, tx: OrgTx, of: db.Of, version: number, counts: StudioJudgeCounts): Promise<Array<{ id: string } & Texts>> {
  const own = await Promise.all((await db.contentsOf(tx, of, null, db.scaleKey(counts))).map(async ({ id, content }) => ({ id, ...(await unseal<Texts>(env, tx, ANSWER_LABEL, id, content)) })))
  return [...own, ...readyAnswers(of, version).map((one) => ({ id: one.id, ...textsOf(one) }))]
}

/** What the judge said, apart: the numbers, and the reasons, which can quote an answer. */
export const splitSaid = ({ answers }: StudioLinkJudged): { results: db.Results; reasons: Reasons } => ({
  results: Object.fromEntries(answers.map(({ id, said }) => [id, said.map(({ result }) => result)])),
  reasons: Object.fromEntries(answers.map(({ id, said }) => [id, said.map(({ reason }) => reason)])),
})

