/**
 * What must be true before something comes from one step of the way into the next one (BLD-9, docs/agents/ways.md): the tests of what comes, what judges say about it, and who says yes.
 * It is asked before a person brings it, before a yes counts, and once more when a merge arrives that somebody made at the Git host (promotions/arrive.ts).
 *
 * A yes comes from somebody who may release the project. Whoever asks and may release it has said yes with it. One yes can count for everything that is asked for:
 * that the branch is protected, that a second person looks at it, and that it is one of the people whom the step names.
 */
import type { OrgTx } from '@nexgile/db'
import { STUDIO_PROMOTION_LIMITS as L, type StudioPerson, type StudioPromotionNeeds, type StudioPromotionStep, type StudioPromotionTests, type StudioPromotionYes, type StudioTestReport } from '@nexgile/platform-client'
import { mayReleaseProject } from '../branches/check.ts'
import { findBranch } from '../branches/store.ts'
import { person } from '../projects/store.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { testsOfVersion } from '../releases/service.ts'
import { approversByName } from '../releases/store.ts'
import { listValues, stepOf, wayOf, type StepRow, type ValuePlace } from './store.ts'

/** A branch, also one that is gone. */
export interface Of {
  id: string
  name: string
  isMain: boolean
}
/** What is known of a branch by its name now, or by the one that it had when it is gone for good. */
export async function placeOf(tx: OrgTx, mainId: string, id: string, name: string): Promise<Of & { isThere: boolean }> {
  const branch = await findBranch(tx, id)
  return { id, name: branch?.name ?? name, isMain: id === mainId, isThere: branch !== null && branch.deletedAt === null }
}

/** From which step to which one. `next`: the only one that asks for something; `skips`: a step lies between them, so it does not go; `back`: from a later one; `same`: no other step. */
export interface Passage {
  way: { id: string; name: string }
  from: StepRow
  to: StepRow
  kind: 'next' | 'skips' | 'back' | 'same'
  /** The step from which something comes into `to`. Null: into the first one everything comes. */
  before: StepRow | null
}

export async function passageOf(tx: OrgTx, mainId: string, source: Of, target: Of): Promise<Passage | null> {
  const { way } = await wayOf(tx, mainId)
  if (!way) return null
  const [from, to] = [stepOf(way.steps, source), stepOf(way.steps, target)]
  return {
    way: { id: way.id, name: way.name }, from: way.steps[from]!, to: way.steps[to]!, before: way.steps[to - 1] ?? null,
    kind: from === to ? 'same' : to < from ? 'back' : to === from + 1 ? 'next' : 'skips',
  }
}

/** The values of the step into which it goes, which stay as they are there. None between two branches of the same step. */
export async function valuesToKeep(tx: OrgTx, mainId: string, source: Of, target: Of): Promise<ValuePlace[]> {
  const passage = await passageOf(tx, mainId, source, target)
  return passage && passage.kind !== 'same' ? listValues(tx, mainId) : []
}

export function testsJson(report: StudioTestReport | null): StudioPromotionTests {
  if (!report) return { state: 'none', cases: 0, notPassed: 0, at: null }
  const { result, reasons, counts, notPassed, testedAt } = report
  return { state: result === 'failed' ? 'failed' : reasons.length > 0 ? 'old' : 'passed', cases: counts.cases + (counts.rows ?? 0), notPassed: notPassed.length, at: testedAt }
}

/** The judge that said the least of what it can say. A report that proves nothing any more says nothing here either. */
function judged(report: StudioTestReport | null, least: number): NonNullable<StudioPromotionStep['judge']> {
  const isOld = testsJson(report).state === 'old'
  const all = (isOld ? [] : (report?.judges ?? [])).flatMap(({ title, average }) => (average === null ? [] : [{ title, average }])).sort((a, b) => a.average - b.average)
  const worst = all[0] ?? null
  return { least, average: worst?.average ?? null, title: worst?.title ?? null, ok: worst !== null && worst.average >= least }
}

/** Something that wants into a branch. */
export interface Wanting {
  mainId: string
  /** `isThere`: nobody deleted it since. Of a branch that is gone no report of tests is left. */
  source: Of & { version: number; isThere: boolean }
  target: Of & { isProtected: boolean }
  /** Those who said yes, whoever asked for it first. */
  sayers: ReadonlyArray<string | null>
  /** Whoever asked for it. */
  askedBy: string | null
  /** Whose words come. Null: somebody nobody knows any more. */
  writers: () => Promise<ReadonlyArray<string | null>>
  /** Somebody else pushed to its pull request, so no yes from before counts. */
  isChanged: boolean
}

export interface Judged {
  needs: StudioPromotionNeeds
  passage: Passage | null
  /** What is not true yet and no yes makes true. */
  missing: Array<'tests' | 'judge'>
  /** Somebody who said yes, when nothing is missing. */
  letInBy: string | null
  /** Those whose yes it waits for, by name. Nobody while it waits for no yes. */
  who: () => Promise<Array<{ id: string; name: string | null }>>
  /** Whether a yes of this person, who may release the project, would make something true that is not. */
  helps: (userId: string) => boolean
}

/** `report`: the one of the version that comes, when the caller has read it. */
export async function conditionsOf(env: Pick<ReleaseEnv, 'now'>, tx: OrgTx, w: Wanting, report?: StudioTestReport | null): Promise<Judged> {
  const passage = await passageOf(tx, w.mainId, w.source, w.target)
  const asks = passage?.kind === 'next' ? passage.to.needs : null
  const read = async (): Promise<StudioTestReport | null> => (report === undefined ? (report = w.source.isThere ? await testsOfVersion(env, tx, w.source.id, w.source.version) : null) : report)
  const tests = asks?.tests ? { ok: testsJson(await read()).state === 'passed' } : null
  const judge = asks && asks.judge !== null ? judged(await read(), asks.judge) : null

  const yes: string[] = []
  for (const id of new Set(w.sayers)) if (id !== null && (await mayReleaseProject(tx, w.target.id, id))) yes.push(id)
  const writers = asks?.second ? new Set(await w.writers()) : null
  // nobody knows whether whoever asked for it wrote what somebody unknown has written
  const isSecond = (id: string): boolean => writers !== null && !writers.has(id) && !(writers.has(null) && id === w.askedBy)
  const second = writers && { ok: yes.some(isSecond) }
  const named = asks && asks.people.length > 0 ? { ok: yes.some((id) => asks.people.includes(id)), title: asks.title } : null

  const because: StudioPromotionYes[] = [
    ...(w.target.isProtected && (w.isChanged || yes.length === 0) ? (['protected'] as const) : []), ...(w.target.isProtected && w.isChanged ? (['changed_there'] as const) : []),
    ...(second && !second.ok ? (['second'] as const) : []), ...(named && !named.ok ? (['people'] as const) : []),
  ]
  const everybody = async (): Promise<Array<{ id: string; name: string | null }>> => {
    if (because.length === 0) return []
    const all = await approversByName(tx, w.target.id, [], null, false, 1_000)
    return because.includes('people') ? all.filter(({ id }) => asks!.people.includes(id)) : because.includes('second') ? all.filter(({ id }) => isSecond(id)) : all
  }
  const whoMay = async (): Promise<{ who: StudioPerson[]; more: number }> => {
    const fits = await everybody()
    return { who: fits.slice(0, L.people).map(({ id, name }) => person(id, name)!), more: Math.max(0, fits.length - L.people) }
  }
  const missing = [...(tests && !tests.ok ? (['tests'] as const) : []), ...(judge && !judge.ok ? (['judge'] as const) : [])]
  const step: StudioPromotionStep | null = passage && passage.kind !== 'same' ? {
    way: passage.way, from: { id: passage.from.id, name: passage.from.name }, to: { id: passage.to.id, name: passage.to.name }, kind: passage.kind, before: passage.before && { id: passage.before.id, name: passage.before.name },
    tests, judge, second, people: named,
  } : null
  return {
    passage, missing, needs: { yes: because.length === 0 ? null : { because, title: because.includes('people') ? asks!.title : null, ...(await whoMay()) }, step },
    who: everybody,
    letInBy: because.length === 0 && missing.length === 0 && passage?.kind !== 'skips' ? (yes[0] ?? null) : null,
    // a yes of a second person, or of somebody whom the step names, is also the yes that a protected branch wants: while one of these is missing, the yes of anybody else changes nothing
    helps: (userId) => (because.includes('second') && isSecond(userId)) || (because.includes('people') && asks!.people.includes(userId)) || (!because.includes('second') && !because.includes('people')),
  }
}
