/**
 * Many real cases become tests in one go (EVA-6, #2191): somebody chooses runs, a program makes a test of each in the background, a person looks at ten of them and asks, a second one looks at ten
 * and agrees, and then all go to Studio as one set. docs/agents/case-tests.md#many-at-once is the page.
 *
 * - Repeat: the number of a set comes from whoever asks, so the same request twice is one set. Studio knows each part again by the numbers in it.
 * - Restart: a set that was being made is made from the beginning, because nothing of it was written down before all was there. One on its way goes on where it was.
 * - Cancel: rejects with the reason of `signal`, and nothing was changed.
 */
import { STUDIO_LINK_LIMITS, type StudioLinkCaseSet } from '@nexgile/agent-spec/studio-link'
import { type JsonObject, NotNow } from '../contracts/index.ts'
import { addAreaEvent, readCaseKey, type StoredRunRecord } from '../record/index.ts'
import {
  type AreaTx, addCaseSet, addNotices, agreeInSet, agreeToCaseSet, askForCaseSet, asRuntime, type CaseSetRow, type CaseSetRunRow, changeCaseSet, dropCaseSet, findForSet, type FoundCandidate, getCaseSet, getCaseTest, getRun, isAway, keepCaseSet,
  leaveOutOfSet, type LeftOutOfSet, letCaseSetWait, listCaseSetRuns, listCaseSetsForStudio, listLooked, MOST_IN_SET, noteCaseSetLeaves, noteCaseSetSent, noteCaseSetWaits, noteLooked, notePartSent, putMadeCaseSet, putReplacedInSet, putSetBodies,
  renameCaseSet, returnCaseSet, type RunFinder, type SeenCaseTest, type SetRunSays, sha256, type TakenCaseSet, takeCaseSet,
} from '../store/index.ts'
import { type Body, openBody } from './body.ts'
import { type CaseTestDesk, type CaseTestDeskOptions, type CaseTestDone, LONGEST_WHY_BACK, type OpenCaseTest } from './desk.ts'
import { strictFinder } from './finder.ts'
import { classedOf, leftIn, lookedAtByRules, type Refused, scopeOf, titleOfCase, whenLookedAt } from './given-out.ts'
import { type CaseData } from './build.ts'
import { piecesIn, replacerOf, testFile } from './made-up-case.ts'
import { PackageTexts } from './package-texts.ts'
import { type Candidate, drawn, SET_PLANS, type SetPlan } from './plans.ts'
import { AS_IT_CAME, closeOne, makeSet, nameOfTest, noteOf, plainSaid, replacedInAll, type SetMakerOptions } from './set-maker.ts'
import { SharedValues } from './shared.ts'
import { replacedIn, resultOfStep } from './shown.ts'

/** So many tests of a set each of its two people looks at before it goes on, or all of them when there are fewer. */
export const LOOK_AT = 10
const SECOND = 1_000
const MINUTE = 60 * SECOND
/** For so long a set belongs to the program that makes it. It says again and again that it goes on. */
const LEASE_MS = MINUTE
/** After something broke, so often one time after the other. */
const PAUSES_MS = [5 * SECOND, 30 * SECOND, 2 * MINUTE, 10 * MINUTE, 60 * MINUTE] as const
const pauseAfter = (times: number): number => PAUSES_MS[Math.min(times, PAUSES_MS.length - 1)]!
/** While the area is stopped, or gives out no cases, it is looked at again after so long. */
const STOPPED_MS = 10 * SECOND
/** Studio said no. Then it is asked again after a while. */
const LATER_MS = 60 * MINUTE
/** For so long the program waits in the middle of a set for a database that is away. */
const AWAY_MS = 10 * MINUTE
const LAST_TRY = 3
/** One part on its way to Studio. */
const PART_BYTES = 2 * 1024 * 1024
/** So many runs the route is asked about at a time, whether its caller may read them. */
const MAY_READ_AT_ONCE = 2_000

export interface CaseSetDeskOptions extends CaseTestDeskOptions {
  tests: CaseTestDesk
  record: Pick<StoredRunRecord, 'each' | 'appendIn'>
  /** The number of this program, so that another one does not take what it works on. */
  program: string
  leaseMs?: number
  onError(error: unknown, at: { areaId: string; set: string; runId?: string }): void
  /** After a set is made, for the log. */
  onMade?(made: { set: string; tests: number; doubles: number; cannot: number; ms: number }, areaId: string): void
}

export interface RunsToMakeOf {
  finder: RunFinder
  runs?: readonly string[] | undefined
  /** Null: the one of which most of them are. */
  package: string | null
  /** For the plan `reasons`: for each run the first reason for which it got a low mark. */
  reasons?: ReadonlyMap<string, string> | undefined
}
/** Which of these runs the caller may read. */
export type MayRead = (runIds: readonly string[]) => Promise<ReadonlySet<string>>
export interface CaseSetLook {
  found: number
  /** Of so many a test can be made. */
  able: number
  leftOut: LeftOutOfSet
  packages: Array<{ package: string; able: number }>
  package: string | null
  /** So many each plan would take, if there were no limit. */
  plans: Record<SetPlan, number>
}
export interface NewCaseSetAsked {
  id: string
  name: string
  by: string
  /** What was chosen, in words that the page can say again. Never what somebody searched for in the texts. */
  chosen: JsonObject
  plan: SetPlan
  most: number
}
export type StartedCaseSet = { kind: 'started' | 'was_there'; set: CaseSetRow } | { kind: 'nothing' | 'taken' | 'off' }

/** Why something was not done with a set. `not_there`: this test is not in it any more. */
export type CaseSetProblem =
  | { problem: 'gone' | 'changed' | 'own' | 'off' | 'nothing_there' | 'nothing_left' | 'not_looked_at' }
  /** The person has not looked at enough of them. */
  | { problem: 'look_first'; look: ToLookAt }
  | { problem: 'not_usable'; message: string }
export type CaseSetDone = CaseTestDone

/** The tests that a person has to look at before they go on: those that a rule of the area names or in which names cannot be found, those they have opened, and others until there are ten. */
export interface ToLookAt {
  need: number
  done: number
  tests: string[]
  /** Those of them that they have opened. */
  seen: string[]
}
/** `mayRead`: the runs that this person may read. What a rule names has to be seen all the same, and then somebody else has to do it. */
export function toLookAt(rows: ReadonlyArray<Pick<CaseSetRunRow, 'run' | 'test' | 'asks'>>, looks: ReadonlyArray<{ person: string; test: string }>, person: string, mayRead: ReadonlySet<string>): ToLookAt {
  const all = rows.flatMap(({ run, test, asks }) => (test === null ? [] : [{ test, asks, isReadable: mayRead.has(run) }]))
  const own = new Set(looks.filter((one) => one.person === person).map(({ test }) => test))
  const others = new Set(looks.filter((one) => one.person !== person).map(({ test }) => test))
  const out = new Set(all.filter(({ asks, test }) => asks || own.has(test)).map(({ test }) => test))
  // the second person sees others than the first one
  for (const { test } of [...all.filter((one) => !others.has(one.test)), ...all].filter(({ isReadable }) => isReadable)) if (out.size < LOOK_AT) out.add(test)
  const tests = all.flatMap(({ test }) => (out.has(test) ? [test] : []))
  const seen = tests.filter((one) => own.has(one))
  return { need: tests.length, done: seen.length, tests, seen }
}

/** The number of a test in the list of its set in Studio: the first 16 digits of its own. */
export const rowIdOf = (test: string): string => test.replaceAll('-', '').slice(0, 16)

class NotMine extends Error {
  override readonly name = 'NotMine'
}
/** The set waits for something that somebody has to change, and begins again after a while. */
class Waits extends Error {
  constructor(readonly problem: string, readonly ms: number) {
    super(`The set waits: ${problem}.`)
  }
}

export class CaseSetDesk {
  private readonly wakes = new Map<string, Set<() => void>>()

  constructor(private readonly options: CaseSetDeskOptions) {}

  isOn(areaId: string): boolean {
    return this.options.isOn(areaId)
  }

  // --- Before it begins ---------------------------------------------------------------------------------------------------------------------------

  /** Of which runs tests can be made, and how many each plan would take. Nothing is written down. */
  async look(areaId: string, asked: RunsToMakeOf, mayRead: MayRead, signal: AbortSignal): Promise<CaseSetLook> {
    const { candidates, reasons, ...look } = await this.find(areaId, asked, mayRead, signal)
    return { ...look, plans: Object.fromEntries(SET_PLANS.map((plan) => [plan, drawn(plan, candidates, reasons).length])) as CaseSetLook['plans'] }
  }

  private async find(areaId: string, { reasons = new Map(), ...asked }: RunsToMakeOf, mayRead: MayRead, signal: AbortSignal): Promise<Omit<CaseSetLook, 'plans'> & { candidates: Candidate[]; reasons: ReadonlyMap<string, string> }> {
    const { store, releases } = this.options
    const found = await store.inArea(areaId, (tx) => findForSet(tx, asked), 'case_sets.find')
    const packages = new Map(await Promise.all([...new Set(found.candidates.map(({ releaseDigest }) => releaseDigest))].map(async (digest) => [digest, await releases.load(areaId, digest)] as const)))
    const closed = await store.inArea(areaId, async (tx) => this.options.classes?.closedRuns(tx, found.candidates.map(({ id }) => id)), 'case_sets.classed')
    const open = found.candidates.filter(({ id }) => !closed?.has(id))
    const there = open.filter(({ releaseDigest }) => packages.get(releaseDigest))
    const candidates: Candidate[] = []
    for (let at = 0; at < there.length; at += MAY_READ_AT_ONCE) {
      signal.throwIfAborted()
      const some = there.slice(at, at + MAY_READ_AT_ONCE)
      const readable = await mayRead(some.map(({ id }) => id))
      for (const one of some) if (readable.has(one.id)) candidates.push({ ...one, result: this.resultOf(one, packages) })
    }
    const [classed, noRelease, others] = [found.candidates.length - open.length, open.length - there.length, there.length - candidates.length]
    const leftOut: LeftOutOfSet = { ...found.leftOut, ...(classed > 0 && { classed }), ...(noRelease > 0 && { no_release: noRelease }), ...(others > 0 && { others_data: others }) }
    return { found: found.found, able: (found.packages.find((one) => one.package === found.package)?.able ?? 0) - classed - noRelease - others, leftOut, packages: found.packages, package: found.package, candidates, reasons }
  }
  private resultOf({ releaseDigest, workflow, endStep, state }: FoundCandidate, packages: ReadonlyMap<string, Awaited<ReturnType<CaseSetDeskOptions['releases']['load']>>>): string {
    return resultOfStep(packages.get(releaseDigest)!, workflow, endStep) ?? state
  }

  /** Draws the runs and begins. A program makes the tests of them in the background. It stands in the record of the area who took how many. */
  async make(areaId: string, asked: RunsToMakeOf, { id, name, by, chosen, plan, most }: NewCaseSetAsked, mayRead: MayRead, signal: AbortSignal): Promise<StartedCaseSet> {
    const { store, clock } = this.options
    if (!this.isOn(areaId)) return { kind: 'off' }
    const same = (set: CaseSetRow): StartedCaseSet => (set.madeBy === by ? { kind: 'was_there', set } : { kind: 'taken' })
    const there = await this.get(areaId, id)
    if (there) return same(there)
    const { candidates, reasons, package: name_, found, able, leftOut } = await this.find(areaId, asked, mayRead, signal)
    const runs = drawn(plan, candidates, reasons).slice(0, Math.min(most, MOST_IN_SET))
    if (runs.length === 0 || name_ === null) return { kind: 'nothing' }
    const { set, isNew } = await store.inArea(areaId, async (tx) => {
      const isNew = await addCaseSet(tx, { id, name, package: name_, madeBy: by, madeAt: clock.now(), chosen, plan, found, able, leftOut, runs })
      if (isNew) await addAreaEvent(tx, clock, { type: 'case_set.started', v: 1, actor: { kind: 'person', id: by }, details: { set: id, package: name_, plan, found, runs: runs.length } })
      return { set: (await getCaseSet(tx, id))!, isNew }
    }, 'case_sets.start')
    if (!isNew) return same(set)
    this.wake(areaId)
    return { kind: 'started', set }
  }

  // --- What somebody does with it -------------------------------------------------------------------------------------------------------------------

  get(areaId: string, id: string): Promise<CaseSetRow | null> {
    return this.options.store.inArea(areaId, (tx) => getCaseSet(tx, id), 'case_sets.get')
  }

  read(tx: AreaTx, id: string): Promise<CaseSetRow | null> {
    return getCaseSet(tx, id)
  }

  /** What this person has to look at before they go on, of the runs that they may read. */
  lookOf(areaId: string, id: string, person: string, mayRead: ReadonlySet<string>): Promise<ToLookAt> {
    return this.options.store.inArea(areaId, (tx) => lookOf(tx, id, person, mayRead), 'case_sets.looks')
  }
  /** Which of the runs whose tests are there this person may read. */
  private async readable(areaId: string, id: string, mayRead: MayRead): Promise<ReadonlySet<string>> {
    return mayRead((await this.options.store.inArea(areaId, (tx) => listCaseSetRuns(tx, id, { states: ['made'] }), 'case_sets.read')).map(({ run }) => run))
  }

  /** Why it came back after the second look. */
  async whyOf(areaId: string, id: string): Promise<{ test: string; text: string } | null> {
    const found = await this.options.store.inArea(areaId, async (tx) => {
      const set = await getCaseSet(tx, id)
      return set?.whyIn ? (await listCaseSetRuns(tx, id, { tests: [set.whyIn] }))[0] : null
    }, 'case_sets.why')
    const body = found && (await this.body(areaId, found))
    return body?.why ? { test: found!.test!, text: body.why } : null
  }

  /** One test of the set, as a person sees it. That they had it before them is written down. `why`: only when the set came back because of this one. */
  async open(areaId: string, id: string, test: string, { by }: { by: string | null }): Promise<(OpenCaseTest & { says: SetRunSays | null }) | null> {
    const { store, clock, tests } = this.options
    const [found, one] = await Promise.all([
      store.inArea(areaId, async (tx) => ({ set: await getCaseSet(tx, id), rows: await listCaseSetRuns(tx, id, { tests: [test] }) }), 'case_sets.test'), tests.open(areaId, test),
    ])
    const [row] = found.rows
    if (!found.set || !row || one?.row.setId !== id) return null
    if (by !== null && one.open !== null) await store.inArea(areaId, (tx) => noteLooked(tx, id, { test, by, at: clock.now() }), 'case_sets.looked')
    return { row: one.row, open: one.open && { ...one.open, why: found.set.whyIn === test ? one.open.why : null }, says: row.says }
  }

  rename(areaId: string, id: string, names: { name: string; was: string }): Promise<'done' | 'changed' | 'gone'> {
    return this.options.store.inArea(areaId, (tx) => renameCaseSet(tx, id, names), 'case_sets.rename')
  }

  /** Replaces something by hand, in every place of every test where it stands, by the same made-up value. */
  async replace(areaId: string, seen: SeenCaseTest, text: string, signal: AbortSignal): Promise<CaseSetDone | CaseSetProblem> {
    const { store, clock, releases, policyOf, meanings } = this.options
    const no = await this.notDraft(areaId, seen)
    if (no) return no
    const all = await this.bodies(areaId, seen.id, signal)
    const shared = new SharedValues(all.map(({ body }) => body.made.state))
    const packages = new Map(await Promise.all([...new Set(all.map(({ digest }) => digest))].map(async (digest) => {
      const pkg = await releases.load(areaId, digest)
      return [digest, pkg && { pkg, texts: new PackageTexts(pkg), find: strictFinder(await policyOf(areaId, { release: digest }), meanings) }] as const
    })))
    const now = new Map(all.map(({ test, body }) => [test, body]))
    const changed: Array<{ test: string; runId: string; body: Body }> = []
    for (const { test, runId, digest, place, body } of all) {
      const its = packages.get(digest)
      if (!its) return { problem: 'gone' }
      const replacer = replacerOf(its.pkg, body.made.state, its.find, { texts: its.texts, shared })
      const { value, isThere } = replacer.byHand(body.made.data, text)
      await new Promise((resolve) => void setImmediate(resolve))
      if (!isThere) continue
      const made = { ...body.made, data: value as unknown as CaseData, state: replacer.state }
      const written = testFile(nameOfTest(test), `${titleOfCase(its.pkg, made.shape.workflow)}, ${place}`, made, AS_IT_CAME)
      if (!written.ok) return { problem: 'not_usable', message: written.problem }
      const left = await whenLookedAt(async () => ({ left: await leftIn(its.texts, made, AS_IT_CAME, its.find, signal) }))
      if ('problem' in left) return left
      const next: Body = { ...body, made, file: written.text }
      now.set(test, next)
      changed.push({ test, runId, body: next })
    }
    if (changed.length === 0) return { problem: 'nothing_there' }
    const bodies = (await Promise.all(changed.map(async ({ test, runId, body }) => ({ test, body: await closeOne(this.options, areaId, { id: test, runId }, body) })))).flatMap(({ test, body }) => (body ? [{ test, body }] : []))
    const isDone = await store.inArea(areaId, async (tx) => {
      const at = clock.now()
      if (!(await changeCaseSet(tx, seen, at))) return false
      await putSetBodies(tx, seen.id, bodies, at)
      await putReplacedInSet(tx, seen.id, replacedInAll([...now.values()].map(({ made: { data, state } }) => ({ data, pieces: state.pieces }))))
      return true
    }, 'case_sets.replace')
    return isDone ? { id: seen.id, revision: seen.revision + 1 } : { problem: 'changed' }
  }

  /** Takes tests out of the set. Their runs stay in its list, and another set can have them. */
  async leaveOut(areaId: string, seen: SeenCaseTest, tests: readonly string[]): Promise<CaseSetDone | CaseSetProblem> {
    const { store, clock } = this.options
    const no = await this.notDraft(areaId, seen)
    if (no) return no
    return store.inArea(areaId, async (tx) => {
      const there = new Set((await listCaseSetRuns(tx, seen.id, { tests })).map(({ test }) => test))
      if (tests.some((one) => !there.has(one))) return { problem: 'nothing_there' }
      if (!(await changeCaseSet(tx, seen, clock.now()))) return { problem: 'changed' }
      await leaveOutOfSet(tx, seen.id, tests, 'by_person')
      return { id: seen.id, revision: seen.revision + 1 }
    }, 'case_sets.leave_out')
  }

  // --- The second look ------------------------------------------------------------------------------------------------------------------------------

  /** The first person has looked at enough of them, and somebody else has to look. */
  async ask(areaId: string, seen: SeenCaseTest, { by }: { by: string }, mayRead: MayRead, signal: AbortSignal): Promise<CaseSetDone | CaseSetProblem> {
    const { store, clock } = this.options
    if (!this.isOn(areaId)) return { problem: 'off' }
    const named = await whenLookedAt(() => this.inName(areaId, seen.id, signal))
    if ('problem' in named) return named
    const readable = await this.readable(areaId, seen.id, mayRead)
    return store.inArea(areaId, async (tx) => {
      const set = await getCaseSet(tx, seen.id)
      if (!set) return { problem: 'gone' }
      // the same request once more
      const isMine = (one: CaseSetRow | null): boolean => one?.state === 'asked' && one.askedBy === by && one.revision === seen.revision + 1
      if (isMine(set)) return { id: set.id, revision: set.revision }
      if (set.state !== 'draft' || set.revision !== seen.revision) return { problem: 'changed' }
      if (set.counts.made === 0) return { problem: 'nothing_left' }
      const look = await lookOf(tx, set.id, by, readable)
      if (look.done < look.need) return { problem: 'look_first', look }
      if (!(await askForCaseSet(tx, seen, { by, at: clock.now() }))) return isMine(await getCaseSet(tx, seen.id)) ? { id: set.id, revision: seen.revision + 1 } : { problem: 'changed' }
      await addAreaEvent(tx, clock, { type: 'case_set.asked', v: 1, actor: { kind: 'person', id: by }, details: { set: set.id, tests: set.counts.made, looked: look.done } })
      return { id: set.id, revision: seen.revision + 1 }
    }, 'case_sets.ask')
  }

  /** The name goes to Studio too, and somebody has typed it: whom or what it names stands in no list of made-up values. */
  private async inName(areaId: string, id: string, signal: AbortSignal): Promise<{ found: null } | { problem: 'not_usable'; message: string }> {
    const { store, policyOf, meanings } = this.options
    const found = await store.inArea(areaId, async (tx) => {
      const [set, [first]] = [await getCaseSet(tx, id), await listCaseSetRuns(tx, id, { states: ['made'], limit: 1 })]
      return set && first && { name: set.name, test: await getCaseTest(tx, first.test!) }
    }, 'case_sets.name')
    if (!found?.test) return { found: null }
    const { values } = await strictFinder(await policyOf(areaId, { release: found.test.releaseDigest }), meanings)({ name: found.name }, signal)
    const real = [...values.values()].filter(({ kind }) => kind !== 'birth_date').map((one) => one.real)
    return real.length === 0 ? { found: null } : { problem: 'not_usable', message: `The name of this set goes to Studio too, and “${real.join('”, “')}” can be of a real person. Give it another name first.` }
  }

  /** Somebody looked and does not agree, and says why. `test`: the one that they had before them. Whoever asked can take it back without a word. */
  async giveBack(areaId: string, seen: SeenCaseTest, { why, test, by }: { why: string; test: string | null; by: string }): Promise<CaseSetDone | CaseSetProblem> {
    const { store, clock } = this.options
    const found = await store.inArea(areaId, async (tx) => ({ set: await getCaseSet(tx, seen.id), rows: await listCaseSetRuns(tx, seen.id, { states: ['made'] }) }), 'case_sets.read')
    const { set, rows } = found
    if (!set) return { problem: 'gone' }
    if (set.state === 'draft' && set.returnedBy === by && set.revision === seen.revision + 1) return { id: set.id, revision: set.revision }
    if (set.state !== 'asked' || set.revision !== seen.revision) return { problem: 'changed' }
    if (why === '' && set.askedBy !== by) return { problem: 'not_usable', message: 'says what is not right yet' }
    if (why.length > LONGEST_WHY_BACK) return { problem: 'not_usable', message: `has more than ${LONGEST_WHY_BACK} characters` }
    const at = rows.find((row) => row.test === test) ?? rows[0]
    if (test !== null && at?.test !== test) return { problem: 'nothing_there' }
    const its = why === '' || !at ? null : await this.body(areaId, at)
    const closed = its && at && (await closeOne(this.options, areaId, { id: at.test!, runId: at.run }, { ...its, why }))
    const isDone = await store.inArea(areaId, async (tx) => {
      const now = clock.now()
      if (!(await returnCaseSet(tx, seen, { by, at: now, whyIn: closed ? at!.test : null }))) return false
      if (closed) await putSetBodies(tx, seen.id, [{ test: at!.test!, body: closed }], now)
      await addAreaEvent(tx, clock, { type: 'case_set.returned', v: 1, actor: { kind: 'person', id: by }, details: { set: seen.id } })
      return true
    }, 'case_sets.return')
    return isDone ? { id: seen.id, revision: seen.revision + 1 } : { problem: 'changed' }
  }

  /** The second yes, of somebody else who has looked at enough of them too. A program then looks at each one with the rules of now, and the record of its run gets it word for word before it leaves. */
  async agree(areaId: string, seen: SeenCaseTest, { by }: { by: string }, mayRead: MayRead): Promise<CaseSetDone | CaseSetProblem> {
    const { store, clock } = this.options
    if (!this.isOn(areaId)) return { problem: 'off' }
    const readable = await this.readable(areaId, seen.id, mayRead)
    const done = await store.inArea(areaId, async (tx): Promise<CaseSetDone | CaseSetProblem> => {
      const set = await getCaseSet(tx, seen.id)
      if (!set) return { problem: 'gone' }
      const isMine = (one: CaseSetRow | null): boolean => (one?.state === 'agreed' || one?.state === 'sent') && one.agreedBy === by && one.revision === seen.revision + 1
      if (isMine(set)) return { id: set.id, revision: set.revision }
      if (set.state !== 'asked' || set.revision !== seen.revision) return { problem: 'changed' }
      if (set.askedBy === by) return { problem: 'own' }
      if (set.counts.made === 0) return { problem: 'nothing_left' }
      const look = await lookOf(tx, set.id, by, readable)
      if (look.done < look.need) return { problem: 'look_first', look }
      if (!(await agreeToCaseSet(tx, seen, { by, at: clock.now() }))) return isMine(await getCaseSet(tx, seen.id)) ? { id: set.id, revision: seen.revision + 1 } : { problem: 'changed' }
      await addAreaEvent(tx, clock, { type: 'case_set.agreed', v: 1, actor: { kind: 'person', id: by }, details: { set: set.id, tests: set.counts.made, askedBy: set.askedBy!, looked: look.done } })
      return { id: set.id, revision: seen.revision + 1 }
    }, 'case_sets.agree')
    if (!('problem' in done)) this.wake(areaId)
    return done
  }

  /** Deletes a set that is not in Studio, with its tests. For each one to which two people had agreed already, the record of its run says that it was kept back. */
  async withdraw(areaId: string, seen: SeenCaseTest, { by }: { by: string }): Promise<CaseSetProblem | null> {
    const { store, record, clock } = this.options
    const actor = { kind: 'person', id: by } as const
    const meanwhile = new Error('Somebody else was faster')
    return store.inArea(areaId, async (tx): Promise<CaseSetProblem | null> => {
      const set = await getCaseSet(tx, seen.id)
      // the same request once more
      if (!set) return null
      if (set.state === 'sent' || set.revision !== seen.revision) return { problem: 'changed' }
      for (const { run, test, testState } of await listCaseSetRuns(tx, set.id, { states: ['made'] })) {
        if (testState !== 'agreed') continue
        const scope = await scopeOf(tx, run)
        if (scope) await record.appendIn(tx, { scope, eventKey: `case.kept_back:${test}`, actor, event: { type: 'case.kept_back', v: 1, test: test!, mayHaveLeft: set.triedAt !== null } })
      }
      if (!(await dropCaseSet(tx, seen))) throw meanwhile
      await addAreaEvent(tx, clock, { type: 'case_set.deleted', v: 1, actor, details: { set: set.id, state: set.state, tests: set.counts.made } })
      return null
    }, 'case_sets.withdraw').catch((error: unknown) => {
      if (error === meanwhile) return { problem: 'changed' }
      throw error
    })
  }

  // --- The work on them -----------------------------------------------------------------------------------------------------------------------------

  private wake(areaId: string): void {
    for (const wake of this.wakes.get(areaId) ?? []) wake()
  }
  /** Until somebody begins a set or agrees to one, or for so long. */
  waitFor(areaId: string, ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.resolve()
    return new Promise((resolve) => {
      const wakes = this.wakes.get(areaId) ?? new Set()
      this.wakes.set(areaId, wakes)
      const end = (): void => {
        clearTimeout(timer)
        wakes.delete(end)
        signal.removeEventListener('abort', end)
        resolve()
      }
      const timer = setTimeout(end, ms)
      wakes.add(end)
      signal.addEventListener('abort', end)
    })
  }

  /** Makes one set, or lets the tests of one go to which its second person has agreed. `nothing`: none waits here. Rejects with the reason of `signal`, and then the set waits for the next program. */
  async work(areaId: string, signal: AbortSignal): Promise<'worked' | 'nothing'> {
    const { store, clock, program, leaseMs = LEASE_MS } = this.options
    signal.throwIfAborted()
    const at = clock.now()
    const taken = await store.inArea(areaId, (tx) => takeCaseSet(tx, { program, at, until: new Date(at.getTime() + leaseMs) }), 'case_sets.take')
    if (!taken) return 'nothing'
    const wait = (problem: string | null, ms: number | null, isBroken: boolean): Promise<void> =>
      store.inArea(areaId, (tx) => letCaseSetWait(tx, taken.id, { program, problem, nextAt: ms === null ? null : new Date(clock.now().getTime() + ms), isBroken }), 'case_sets.wait')
    const lost = new AbortController()
    let read = 0
    // a database that is away for a moment is no sign that somebody else has it
    const beat = setInterval(() => {
      const until = new Date(clock.now().getTime() + leaseMs)
      void store.inArea(areaId, (tx) => keepCaseSet(tx, taken.id, { program, until, read }), 'case_sets.keep').then((isMine) => isMine || lost.abort(new NotMine('Another program has this set, or it is gone.')), () => {})
    }, Math.min(2 * SECOND, leaseMs / 4))
    const own = AbortSignal.any([signal, lost.signal])
    const again = this.patiently(areaId, own)
    try {
      await this.mayWork(areaId)
      if (taken.state === 'making') await this.makeIt(areaId, taken, { again, onRead: (count) => void (read = count) }, own)
      else await this.letGo(areaId, taken, again, own)
      return 'worked'
    } catch (error) {
      if (signal.aborted) {
        await wait(null, null, false).catch(() => {})
        throw error
      }
      if (lost.signal.aborted) return 'worked'
      if (error instanceof Waits) {
        await wait(error.problem, error.ms, false)
        return 'worked'
      }
      this.options.onError(error, { areaId, set: taken.id })
      const isAwayNow = isAway(error) || NotNow.is(error)
      await wait(isAwayNow ? 'away' : 'broken', isAwayNow ? MINUTE : pauseAfter(taken.tries), !isAwayNow)
      return 'worked'
    } finally {
      clearInterval(beat)
    }
  }

  private async mayWork(areaId: string): Promise<void> {
    if (!this.isOn(areaId)) throw new Waits('off', MINUTE)
    if (await this.options.stops.covering({ areaId })) throw new Waits('stopped', STOPPED_MS)
  }

  /** Does something again when the database, a server of the company or the finder of names was away, so that a set of hundreds of runs does not begin anew because of a moment. From time to time it looks whether somebody has stopped the area. */
  private patiently(areaId: string, signal: AbortSignal): <T>(work: () => Promise<T>) => Promise<T> {
    let lookedAt = performance.now()
    return async (work) => {
      const began = performance.now()
      for (let times = 1; ; times++) {
        signal.throwIfAborted()
        try {
          if (performance.now() - lookedAt > SECOND) {
            await this.mayWork(areaId)
            lookedAt = performance.now()
          }
          return await work()
        } catch (error) {
          if (!(isAway(error) || NotNow.is(error)) || performance.now() - began > AWAY_MS) throw error
          await new Promise<void>((resolve) => {
            const timer = setTimeout(done, Math.min(250 * 2 ** times, 5 * SECOND))
            signal.addEventListener('abort', done, { once: true })
            function done(): void {
              clearTimeout(timer)
              signal.removeEventListener('abort', done)
              resolve()
            }
          })
        }
      }
    }
  }

  private async makeIt(areaId: string, { id, madeBy, tries }: TakenCaseSet, { again, onRead }: { again: <T>(work: () => Promise<T>) => Promise<T>; onRead(count: number): void }, signal: AbortSignal): Promise<void> {
    const { store, clock, program, onError, onMade } = this.options
    const began = performance.now()
    // `openOnly` hides the cases with a class. Here they count: each of them stands in the list with the reason why no test is made of it
    const rows = await again(() => asRuntime(() => store.inArea(areaId, (tx) => listCaseSetRuns(tx, id), 'case_sets.runs')))
    const maker: SetMakerOptions = { ...this.options, onError: (error, at) => onError(error, { ...at, set: id }) }
    const made = await makeSet(maker, { areaId, runs: rows.map(({ run }) => run), isLastTry: tries >= LAST_TRY, onRead, again }, signal)
    const isMine = await again(() => asRuntime(() => store.inArea(areaId, async (tx) => {
      const at = clock.now()
      if (!(await putMadeCaseSet(tx, id, made, { program, at, by: madeBy }))) return false
      await addNotices(tx, { about: 'case_set', id }, 'over', [madeBy], at)
      return true
    }, 'case_sets.made')))
    const count = (state: CaseSetRunRow['state']): number => made.runs.filter((one) => one.state === state).length
    if (isMine) onMade?.({ set: id, tests: count('made'), doubles: count('double'), cannot: count('cannot') + count('left_out'), ms: Math.round(performance.now() - began) }, areaId)
  }

  /**
   * The case can have got a class since its test was made (GRD-3). Then the test leaves the set, and when two people had agreed to it, the record of its run says that it was kept back. What Studio
   * has stays there.
   */
  private async leaveOutClassed(areaId: string, id: string): Promise<void> {
    const { store, record } = this.options
    const made = await asRuntime(() => store.inArea(areaId, (tx) => listCaseSetRuns(tx, id, { states: ['made'] }), 'case_sets.classed'))
    const open = made.filter(({ testState }) => testState !== 'sent')
    const closed = await classedOf(this.options, areaId, open.map(({ run }) => run))
    const out = open.filter(({ run }) => closed.has(run))
    if (out.length === 0) return
    await asRuntime(() => store.inArea(areaId, async (tx) => {
      const set = await getCaseSet(tx, id)
      for (const { run, test, testState } of out) {
        const scope = testState === 'agreed' ? await scopeOf(tx, run) : null
        if (scope) await record.appendIn(tx, { scope, eventKey: `case.kept_back:${test}`, actor: { kind: 'system' }, event: { type: 'case.kept_back', v: 1, test: test!, mayHaveLeft: set?.triedAt != null } })
      }
      await leaveOutOfSet(tx, id, out.map(({ test }) => test!), 'classed')
    }, 'case_sets.leave_out'))
  }

  /** Both people have agreed. The rules can have become stricter since the tests were made, so each is looked at once more; and nothing leaves that does not stand in the record of its run. */
  private async letGo(areaId: string, { id }: TakenCaseSet, again: <T>(work: () => Promise<T>) => Promise<T>, signal: AbortSignal): Promise<void> {
    const { store, clock, record, program } = this.options
    await again(() => this.leaveOutClassed(areaId, id))
    const { set, rows } = await again(() => store.inArea(areaId, async (tx) => ({ set: await getCaseSet(tx, id), rows: await listCaseSetRuns(tx, id, { states: ['made'] }) }), 'case_sets.read'))
    if (!set?.agreedBy || !set.askedBy) return
    const [by, askedBy] = [set.agreedBy, set.askedBy]
    const meanwhile = new Error('Somebody else was faster')
    const open = rows.filter(({ testState }) => testState === 'asked').values()
    const one = async (row: CaseSetRunRow): Promise<void> => {
      const test = row.test!
      const body = await again(() => this.body(areaId, row))
      // its data was deleted a moment ago
      if (!body?.file) return
      const { file, made } = body
      const note = noteOf(made)
      const checked: { asks: unknown } | Refused | { problem: 'classed' | 'gone' } = await again(() => lookedAtByRules(this.options, areaId, { runId: row.run, id: test }, { file, ...(made.data.said && { said: plainSaid(made) }) }, signal))
      if ('problem' in checked) {
        const why = checked.problem
        if (why === 'refused' || why === 'classed') await again(() => store.inArea(areaId, (tx) => leaveOutOfSet(tx, id, [test], why), 'case_sets.refused'))
        return
      }
      await again(() => store.inArea(areaId, async (tx) => {
        const scope = await scopeOf(tx, row.run)
        if (!scope) return
        await record.appendIn(tx, {
          scope, eventKey: `case.given_out:${test}`, actor: { kind: 'person', id: by },
          event: { type: 'case.given_out', v: 1, test, askedBy, agreedBy: by, replaced: replacedIn(made.data as unknown as JsonObject, made.state.pieces), digest: sha256(new TextEncoder().encode(file)), file, ...(note !== null && { note }) },
        })
        if (!(await agreeInSet(tx, id, test, { program, by, at: clock.now() }))) throw meanwhile
      }, 'case_sets.give_out')).catch((error: unknown) => {
        if (error !== meanwhile) throw error
      })
    }
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (const row of open) await one(row)
    }))
    await again(() => store.inArea(areaId, (tx) => letCaseSetWait(tx, id, { program, problem: null, nextAt: null, isBroken: false }), 'case_sets.let_go'))
  }

  // --- The way to Studio ------------------------------------------------------------------------------------------------------------------------------

  /**
   * Gives Studio the sets to which two people have agreed, in parts. `post` sends one: null when Studio has it, or why it does not take it. It rejects when nobody knows, and then the set waits and
   * the same part goes again. `waits`: what waits now for a reason that is new.
   */
  async sendAll(post: (part: StudioLinkCaseSet) => Promise<string | null>): Promise<{ sent: string[]; waits: Array<{ id: string; problem: string }> }> {
    const { store, clock, stops } = this.options
    const sent: string[] = []
    const waits: Array<{ id: string; problem: string }> = []
    for (const { areaId, id } of await store.asAdministrator((tx) => listCaseSetsForStudio(tx, clock.now()), 'case_sets.due')) {
      const wait = async (problem: string, ms = LATER_MS): Promise<void> => {
        const isNew = await store.inArea(areaId, (tx) => noteCaseSetWaits(tx, id, { problem, nextAt: new Date(clock.now().getTime() + ms) }), 'case_sets.studio_waits')
        if (isNew) waits.push({ id, problem })
      }
      if (!this.isOn(areaId)) {
        await wait('off', MINUTE)
        continue
      }
      if (await stops.covering({ areaId })) {
        await wait('stopped', MINUTE)
        continue
      }
      let problem: string | null
      try {
        problem = await this.send(areaId, id, post)
      } catch (error) {
        await wait('away', MINUTE)
        throw error
      }
      if (problem !== null) await wait(problem)
      else if (await store.inArea(areaId, (tx) => noteCaseSetSent(tx, id, clock.now()), 'case_sets.sent')) sent.push(id)
    }
    return { sent, waits }
  }

  /** Null: Studio has all of it. */
  private async send(areaId: string, id: string, post: (part: StudioLinkCaseSet) => Promise<string | null>): Promise<string | null> {
    const { store, clock } = this.options
    await this.leaveOutClassed(areaId, id)
    const { set, rows } = await store.inArea(areaId, async (tx) => ({ set: await getCaseSet(tx, id), rows: await listCaseSetRuns(tx, id, { states: ['made'] }) }), 'case_sets.read')
    if (!set) return null
    // the data of all its cases is deleted
    if (rows.length === 0) return 'nothing_left'
    const head = { id, name: set.name, package: set.package, replaced: set.replaced, moved: set.moved, tests: rows.length }
    const open = rows.filter(({ testState }) => testState === 'agreed')
    let part: StudioLinkCaseSet['rows'] = []
    let [bytes, tests] = [0, [] as string[]]
    const go = async (isLast: boolean): Promise<string | null> => {
      if (!(await store.inArea(areaId, (tx) => noteCaseSetLeaves(tx, id, clock.now()), 'case_sets.leaves'))) return 'changed'
      const problem = await post({ ...head, rows: part, isLast })
      if (problem === null) await store.inArea(areaId, (tx) => notePartSent(tx, id, tests, clock.now()), 'case_sets.part_sent')
      ;[part, bytes, tests] = [[], 0, []]
      return problem
    }
    for (const row of open) {
      const body = await this.body(areaId, row)
      if (!body?.file) continue
      const { data, state: { pieces } } = body.made
      const one: StudioLinkCaseSet['rows'][number] = {
        id: rowIdOf(row.test!), version: row.version!, digest: body.digest, says: row.says ?? 'open', note: noteOf(body.made),
        made: [...new Set([...piecesIn(data).keys()].map((at) => pieces[at]!.made))].filter(({ length }) => length <= STUDIO_LINK_LIMITS.madeChars).slice(0, 2_000), test: body.file,
      }
      const size = Buffer.byteLength(JSON.stringify(one))
      if (part.length > 0 && (bytes + size > PART_BYTES || part.length >= STUDIO_LINK_LIMITS.setRows)) {
        const problem = await go(false)
        if (problem !== null) return problem
      }
      part.push(one)
      tests.push(row.test!)
      bytes += size
    }
    return go(true)
  }

  // --- What lies in the database -----------------------------------------------------------------------------------------------------------------------

  private async body(areaId: string, { run, test }: Pick<CaseSetRunRow, 'run' | 'test'>): Promise<(Body & { digest: string }) | null> {
    const { store, keys } = this.options
    const found = await store.inArea(areaId, async (tx) => {
      const [row, of] = [await getCaseTest(tx, test!), await getRun(tx, run)]
      return row?.body && of ? { row, key: await readCaseKey(keys, tx, { areaId, caseId: of.caseId }) } : null
    }, 'case_sets.body')
    const body = found && (await openBody(store, { areaId, runId: run }, test!, found.key, found.row.body))
    return body && { ...body, digest: found!.row.releaseDigest }
  }
  private async bodies(areaId: string, id: string, signal: AbortSignal): Promise<Array<{ test: string; runId: string; digest: string; place: number; body: Body }>> {
    const rows = await this.options.store.inArea(areaId, (tx) => listCaseSetRuns(tx, id, { states: ['made'] }), 'case_sets.read')
    const out: Array<{ test: string; runId: string; digest: string; place: number; body: Body }> = []
    for (const row of rows) {
      signal.throwIfAborted()
      const its = await this.body(areaId, row)
      if (!its) continue
      const { digest, ...body } = its
      out.push({ test: row.test!, runId: row.run, digest, place: row.place, body })
    }
    return out
  }

  /** Null: it is the draft that a person has before them. */
  private async notDraft(areaId: string, { id, revision }: SeenCaseTest): Promise<{ problem: 'gone' | 'changed' } | null> {
    const set = await this.get(areaId, id)
    if (!set) return { problem: 'gone' }
    return set.state === 'draft' && set.revision === revision ? null : { problem: 'changed' }
  }
}

async function lookOf(tx: AreaTx, id: string, person: string, mayRead: ReadonlySet<string>): Promise<ToLookAt> {
  return toLookAt(await listCaseSetRuns(tx, id, { states: ['made'] }), await listLooked(tx, id), person, mayRead)
}
