/**
 * The marked cases of a step `classify` (FLW-6, docs/agents/scores.md#are-the-scores-right): people say which class is right, and `measure.ts` lets a
 * Runtime say how sure its model is of each one. What a score is worth comes out of both in `@nexgile/agent-spec/scores`, in the browser.
 *
 * Whoever marks a case does not see what the model said about it before: a mark that follows the model measures nothing. The model never gets
 * the marks.
 */
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_CLASS_LIMITS as L, type StudioClassCase, type StudioClassCases, type StudioClassCasesNew, type StudioClassCaseText, type StudioClassDelete, type StudioClassList, type StudioClassMark, type StudioClassTake,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../notifications/email-data.ts'
import { placesOf } from '../judges/measure-view.ts'
import type { Writer } from '../judges/library.ts'
import { openProject, type StudioEnv } from '../projects/service.ts'
import { person } from '../projects/store.ts'
import type { Seen } from '../tests/store.ts'
import { measurementJson } from './measure-view.ts'
import * as db from './store.ts'

export interface ClassEnv extends StudioEnv {
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
}

export const CASE_ABOUT_LABEL = 'studio-class-case-about'
export const CASE_LABEL = 'studio-class-case'
export const CASE_REASONS_LABEL = 'studio-class-reasons'

/** What the list shows of a case. */
interface About {
  excerpt: string
  characters: number
}
/** By the id of the case. */
export type Reasons = Record<string, string>

export const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })
const noCase = () => new ApiError('not_found', 'This step has no such case.')

export function record<A extends AuditAction>(env: Pick<StudioEnv, 'audit'>, tx: OrgTx, by: Writer, action: A, projectId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target: { type: 'studio_project', id: projectId }, outcome: 'success', ...by.meta, details }, tx)
}

export async function seal(env: Pick<ClassEnv, 'encryptForOrg'>, tx: OrgTx, label: string, id: string, value: unknown): Promise<Uint8Array> {
  return packEncrypted(await env.encryptForOrg(tx, { label, id }, JSON.stringify(value)))
}
export async function unseal<T>(env: Pick<ClassEnv, 'decryptForOrg'>, tx: OrgTx, label: string, id: string, value: Uint8Array): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await env.decryptForOrg(tx, { label, id }, unpackEncrypted(new Uint8Array(value))))) as T
}

const KEPT_PAGE = 100
/**
 * A new branch gets the cases of the one that it is made from (BLD-8), with the classes that people marked. With `seen`, what each of the two knows, a
 * branch that is there gets those that are new to it, as long as their step has room for them, and what somebody marked of the others (BLD-9).
 */
export async function copyCases(env: Pick<ClassEnv, 'encryptForOrg' | 'decryptForOrg'>, tx: OrgTx, from: string, to: string, seen: { target: Seen; source: Seen } | null = null): Promise<void> {
  if (seen) await db.bringMarks(tx, from, to, seen)
  const taken = new Map<string, { count: number; bytes: number }>()
  for (let after: string | null = null; ; ) {
    const page: db.KeptCase[] = await db.keptCases(tx, from, after, KEPT_PAGE, seen && { to, seen: seen.target })
    for (const row of page) {
      if (seen) {
        const at = { projectId: to, workflow: row.workflow, step: row.step }
        const step = `${at.workflow}/${at.step}`
        const has = taken.get(step) ?? (await db.takenByCases(tx, at))
        taken.set(step, has)
        if (has.count >= L.cases || has.bytes + row.bytes > L.caseBytes) continue
        has.count++
        has.bytes += row.bytes
      }
      const id = Bun.randomUUIDv7()
      const [about, content] = [await unseal<unknown>(env, tx, CASE_ABOUT_LABEL, row.id, row.about), await unseal<unknown>(env, tx, CASE_LABEL, row.id, row.content)]
      await db.insertKept(tx, to, { ...row, id, about: await seal(env, tx, CASE_ABOUT_LABEL, id, about), content: await seal(env, tx, CASE_LABEL, id, content) })
    }
    if (page.length < KEPT_PAGE) return
    after = page.at(-1)!.id
  }
}

const textOf = (of: unknown): string => (typeof of === 'string' ? of : JSON.stringify(of))
/** Of data the list shows the values alone: `{"subject": "Chairs"}` is "Chairs". */
const wordsOf = (of: unknown): string => (of === null || typeof of !== 'object' ? String(of ?? '') : Object.values(of).map(wordsOf).filter(Boolean).join(' · '))
const aboutOf = (of: unknown): About => ({ excerpt: [...wordsOf(of).slice(0, 4 * L.excerpt).replaceAll(/\s+/g, ' ').trim()].slice(0, L.excerpt).join(''), characters: [...textOf(of)].length })

async function caseJson(env: ClassEnv, tx: OrgTx, results: db.Results | null, row: db.CaseRow): Promise<StudioClassCase> {
  const { excerpt, characters } = await unseal<About>(env, tx, CASE_ABOUT_LABEL, row.id, row.about)
  const asked = row.class !== null && results !== null && Object.hasOwn(results, row.id)
  const [chosen = null, score = null] = (asked && results[row.id]) || []
  return { id: row.id, characters, excerpt, class: row.class, markedBy: person(row.markedBy, row.markedByName), markedAt: row.markedAt?.toISOString() ?? null, said: asked ? { class: chosen, score } : null }
}

export async function listSteps(tx: OrgTx, projectId: string): Promise<StudioClassList> {
  await openProject(tx, projectId)
  return { steps: (await db.listSteps(tx, projectId)).map(({ measuredOf, measuredAt, ...row }) => ({ ...row, measured: measuredOf && measuredAt ? { of: measuredOf, at: measuredAt.toISOString() } : null })) }
}

export async function getCases(env: ClassEnv, tx: OrgTx, at: db.At): Promise<StudioClassCases> {
  await openProject(tx, at.projectId)
  const last = await db.lastMeasurement(tx, at)
  const results = last?.results ? last : await db.lastMeasurement(tx, at, 'results')
  return {
    cases: await Promise.all((await db.listCases(tx, at)).map((row) => caseJson(env, tx, results?.results ?? null, row))), limit: L.cases,
    measurement: last && (await measurementJson(env, tx, last)), results: results && (await measurementJson(env, tx, results)), places: await placesOf(env, tx, 'classify'),
  }
}

export async function getCase(env: ClassEnv, tx: OrgTx, at: db.At, id: string): Promise<StudioClassCaseText> {
  await openProject(tx, at.projectId)
  const row = await db.findCase(tx, at, id)
  if (!row) throw noCase()
  const last = await db.lastMeasurement(tx, at, 'results')
  const [stored] = await db.contentsOf(tx, at, id)
  const one = await caseJson(env, tx, last?.results ?? null, row)
  const sealed = one.said ? await db.reasonsOf(tx, last!.id) : null
  return { case: one, of: await unseal(env, tx, CASE_LABEL, id, stored!.content), reason: sealed ? ((await unseal<Reasons>(env, tx, CASE_REASONS_LABEL, last!.id, sealed))[id] ?? null) : null }
}

/** Room for what comes, or a sentence that says how much there is. */
function checkRoom(taken: { count: number; bytes: number }, count: number, bytes: number): void {
  if (taken.count + count > L.cases) throw new ApiError('limit_reached', `A step can have at most ${L.cases} cases, and this one has ${taken.count}. Delete some of them.`, { details: { limit: 'studio_class_cases', max: L.cases } })
  if (taken.bytes + bytes > L.caseBytes) throw new ApiError('limit_reached', `The cases of a step can have ${L.caseBytes / 1024 / 1024} MB together. Shorten them, or delete some.`, { details: { limit: 'studio_class_case_bytes', max: L.caseBytes } })
}

export async function addCases(env: ClassEnv, tx: OrgTx, by: Writer, at: db.At, { cases }: z.output<typeof StudioClassCasesNew>): Promise<StudioClassCases> {
  await openProject(tx, at.projectId)
  const texts = cases.map(({ of }) => textOf(of))
  const empty = cases.findIndex(({ of }) => wordsOf(of).trim() === '')
  if (empty >= 0) throw new ApiError('validation_failed', `Case ${empty + 1} is empty.`, { details: [{ path: `cases.${empty}.of`, message: 'is empty' }] })
  const long = texts.findIndex((text) => text.length > L.caseChars)
  if (long >= 0) throw new ApiError('validation_failed', `Case ${long + 1} has more than ${L.caseChars} characters.`, { details: [{ path: `cases.${long}.of`, message: `has more than ${L.caseChars} characters` }] })
  const bytes = texts.map((text) => Buffer.byteLength(text))
  await db.holdStep(tx, at)
  checkRoom(await db.takenByCases(tx, at), cases.length, bytes.reduce((sum, one) => sum + one, 0))
  const now = new Date(env.now())
  for (const [index, { of, class: right }] of cases.entries()) {
    const id = Bun.randomUUIDv7()
    await db.insertCase(tx, at, { id, bytes: bytes[index]!, class: right, userId: by.userId, at: now, about: await seal(env, tx, CASE_ABOUT_LABEL, id, aboutOf(of)), content: await seal(env, tx, CASE_LABEL, id, of) })
  }
  await record(env, tx, by, 'studio.classes.cases_added', at.projectId, { workflow: at.workflow, step: at.step, cases: cases.length, marked: cases.filter((one) => one.class !== null).length })
  return getCases(env, tx, at)
}

export async function markCase(env: ClassEnv, tx: OrgTx, by: Writer, at: db.At, id: string, { class: to, was }: z.output<typeof StudioClassMark>): Promise<StudioClassCaseText> {
  await openProject(tx, at.projectId)
  await db.holdStep(tx, at)
  const row = await db.findCase(tx, at, id)
  if (!row) throw noCase()
  if (row.class !== to) {
    if (row.class !== was) throw conflict('newer_mark', 'Somebody else has marked this case meanwhile.', { class: row.class })
    await db.markCase(tx, at, id, to === null ? null : { class: to, userId: by.userId, at: new Date(env.now()) })
    await record(env, tx, by, 'studio.classes.case_marked', at.projectId, { workflow: at.workflow, step: at.step, caseId: id, marked: to !== null })
  }
  return getCase(env, tx, at, id)
}

export async function deleteCases(env: ClassEnv, tx: OrgTx, by: Writer, at: db.At, { cases }: z.output<typeof StudioClassDelete>): Promise<StudioClassCases> {
  await openProject(tx, at.projectId)
  await db.holdStep(tx, at)
  const gone = await db.deleteCases(tx, at, cases)
  if (gone > 0) await record(env, tx, by, 'studio.classes.cases_deleted', at.projectId, { workflow: at.workflow, step: at.step, cases: gone })
  return getCases(env, tx, at)
}

/** The step was renamed, or another one decides the same now: everything goes along with it. */
export async function takeCases(env: ClassEnv, tx: OrgTx, by: Writer, at: db.At, from: z.output<typeof StudioClassTake>): Promise<StudioClassCases> {
  await openProject(tx, at.projectId)
  const theirs = { projectId: at.projectId, ...from }
  if (from.workflow === at.workflow && from.step === at.step) throw new ApiError('validation_failed', 'These are the cases of this step.', { details: [{ path: 'step', message: 'is this step' }] })
  // always in the same order, so that two people who do it the other way round wait for each other and not for ever
  for (const one of [at, theirs].sort((a, b) => (`${a.workflow} ${a.step}` < `${b.workflow} ${b.step}` ? -1 : 1))) await db.holdStep(tx, one)
  if (await db.isMeasured(tx, theirs)) throw conflict('measuring', 'A Runtime looks at these cases now. Wait for the result, or stop it.')
  const { count, bytes } = await db.takenByCases(tx, theirs)
  if (count === 0) throw new ApiError('not_found', 'That step has no cases.')
  checkRoom(await db.takenByCases(tx, at), count, bytes)
  const cases = await db.moveCases(tx, theirs, at)
  await record(env, tx, by, 'studio.classes.cases_moved', at.projectId, { workflow: at.workflow, step: at.step, fromWorkflow: from.workflow, fromStep: from.step, cases })
  return getCases(env, tx, at)
}
