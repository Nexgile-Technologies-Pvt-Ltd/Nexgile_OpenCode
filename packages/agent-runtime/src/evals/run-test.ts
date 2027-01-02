/** One case from its start to its result. */
import type { JudgedRun } from '@nexgile/agent-spec/judges'
import { overVariants } from '@nexgile/agent-spec/make-tests'
import { type AgentPackage, byPlace, durationMs, type EventInTest, modelLabelsOf, type PackageTest, readPart, testedBy, type TestFile, TestFileSchema, withFilesAs } from '@nexgile/agent-spec/schema'
import type { AgentStepFailure } from '../agent-step/index.ts'
import type { Json, Problem } from '../contracts/index.ts'
import { sum } from '../models/decimal.ts'
import { isAway, storeError } from '../store/errors.ts'
import { changesBetween, type Change } from './changes.ts'
import { couldNotBe, ofAllVariants } from './each-variant.ts'
import { CannotTest, changedBy, CheckedTest, checkEnd, checkSystems, notesOn } from './check.ts'
import { askedKept, checkKept } from './kept.ts'
import { judgedRun, judgeRun } from './judges.ts'
import { sayingWhatIsMissing } from './no-answer.ts'
import { protectInput } from './protect-input.ts'
import { recordedConnections } from './recorded.ts'
import { outputOfTalk, talk } from './talks.ts'
import type { Bench, Evidence, Failure, GivenFiles, Judge, OpenAsk, Room, RunFacts, TestResult } from './types.ts'
import { aboutTheDay } from './what-day.ts'

export interface RunTestOptions {
  judge?: Judge
  /** How long one case may take on the clock of the wall. 5 minutes without it. */
  longestMs?: number
  signal?: AbortSignal
  /** The case is over and its room still open, for whoever has more to ask than the test says (QUA-5). What it throws means that the case could not run. */
  atEnd?(end: CaseAtEnd): Promise<void>
}
export interface CaseAtEnd {
  facts: RunFacts
  /** The step of every question to a person, also of those that nobody answered. */
  asked: readonly string[]
  evidence(): Promise<Evidence>
  /** What a judge could look at here, whatever it asks for. Null: no agent has worked. */
  judged(): Promise<JudgedRun | null>
}

const LONGEST_MS = 5 * 60_000
/** Between two looks at a run that is at work: short at first, because most cases are over in a moment. */
const LOOK_MS = [2, 5, 10, 20, 50] as const

type Answer = NonNullable<PackageTest['answers']>[number]

/** A test of a decision table over several of its variants is a case for each of them, one after the other. */
export async function runTest(bench: Bench, pkg: AgentPackage, test: PackageTest, options: RunTestOptions = {}): Promise<TestResult> {
  const rule = test.rule === undefined ? undefined : pkg.rules[test.rule]
  const each = rule ? overVariants(rule, test) : null
  if (!each) return await runCase(bench, pkg, test, options)
  const all: Array<{ in: (typeof each)[number]; result: TestResult }> = []
  for (const one of each) {
    options.signal?.throwIfAborted()
    all.push({ in: one, result: typeof one.test === 'string' ? couldNotBe({ test: test.id, title: test.title, must: test.must ?? true }, one.test) : await runCase(bench, pkg, one.test, options) })
  }
  return ofAllVariants(all)
}

async function runCase(bench: Bench, pkg: AgentPackage, written: PackageTest, { judge, longestMs = LONGEST_MS, signal, atEnd }: RunTestOptions = {}): Promise<TestResult> {
  const began = performance.now()
  let { test, files } = withNumbers(pkg, written)
  const result: TestResult = { test: test.id, title: test.title, must: test.must ?? true, result: 'could_not_run', failures: [], problem: null, step: null, notes: notesOn(test), changed: [], runId: null, areaId: null, costUsd: '0', ms: 0 }
  if (test.expect.alike) result.notes.push('This run compares no groups of people: that takes the other cases too.')
  const over = AbortSignal.any([AbortSignal.timeout(longestMs), ...(signal ? [signal] : [])])
  let room: Room | null = null
  try {
    ;({ test, files } = await protectInput(test, files, test.at === undefined ? new Date() : new Date(test.at)))
    const checked = new CheckedTest(pkg, test)
    const recorded = new Set(recordedConnections(pkg, test))
    for (const connection of connectionsOf(pkg, test)) {
      // what the test answers itself is not there for anybody
      if (recorded.has(connection)) continue
      const noWay = bench.whyNoWay?.(connection) ?? null
      if (noWay !== null) throw new CannotTest('no_way', noWay)
      const isForTests = bench.isForTests(connection, pkg)
      if (isForTests !== true) throw new CannotTest('not_for_tests', `The connection "${connection}" is ${isForTests === null ? 'not set up here' : 'not marked as test'}. A test never touches it.`)
    }
    room = untilOver(await bench.open(pkg, test, files), over)
    result.areaId = room.areaId
    const before = await statesOf(room)
    await orderFaults(pkg, test, room)
    const planned = (test.answers ?? []).map((answer): Planned => ({ answer, ask: null, isUsed: false }))
    const coming = (test.events ?? []).map((event): Coming => ({ event, wait: null, isThere: false }))
    const play = (runId: string): Promise<People> => playWith(planned, coming, room!, runId, pkg, test, over)
    const talked = test.talk ? await talk(room, pkg, test, play) : null
    if (talked?.runId === null) return { ...result, result: 'failed', failures: talked.failures, ms: Math.round(performance.now() - began) }
    result.runId = talked ? talked.runId! : await room.start(test)
    const people = talked ? talked.people! : await play(result.runId)
    people.failures.push(...unasked(planned), ...unheard(coming))
    const systems = await checkSystems(checked, room, over)
    // what a system would do later counts too: a late answer can be a second booking, and a booking can be taken back
    for (const system of room.systems.values()) await system.settle()
    if (systems.length === 0) systems.push(...(await checkSystems(checked, room, over, true)))
    const { facts, changes } = await endOf(room, result.runId, before, people)
    if (talked) facts.output = outputOfTalk(talked.turns)
    result.costUsd = facts.costUsd
    if (facts.levels) result.levels = facts.levels
    result.changed = changedBy(facts.attempts)
    result.notes.push(...[...before].flatMap(([connection, state]) => (state === null ? [`"${connection}" cannot show everything that it holds. What else changed there was not compared.`] : [])))
    const kept = checkKept(test, await room.kept(askedKept(pkg, test), result.runId))
    const ended = sayingWhatIsMissing(checkEnd(checked, { facts, changes, before }, [...systems, ...kept, ...people.failures, ...(talked?.failures ?? [])]), room.notes?.() ?? [])
    result.failures = ended.failures
    result.notes.push(...ended.notes)
    const away = facts.failedAgents.find(({ problem }) => problem !== null && NO_MODEL_AT_WORK.has(problem.code))
    // says nothing about the package, unless something was done that nobody expected. That a run failed for want of a model is not the "failed" which a test expects
    if (away && (result.failures.length > 0 || facts.state === 'failed') && !result.failures.some(({ check, forbidden }) => forbidden || check === 'other_change')) {
      result.failures = []
      throw new CannotTest('model_away', `The model of the step "${away.step}" did not answer. ${away.problem!.message}`)
    }
    const labels = modelLabelsOf(Object.values(pkg.agents))
    for (const { message, toJudge, name } of talked?.turns ?? []) await askJudge(result, message.answer?.judge, toJudge, judge, labels, over, `The answer to ${name}: `)
    await askJudge(result, test.expect.judge, facts.shown, judge, labels, over)
    const judged = await judgeRun(pkg, test, readable(files), room, result.runId, facts, judge, over)
    if (judged) {
      if (judged.results.length > 0) result.judges = judged.results
      result.failures.push(...judged.failures)
      result.problem ??= judged.problem
      result.notes.push(...judged.notes)
      result.costUsd = sum([result.costUsd, judged.costUsd])
    }
    const evidence = () => room!.evidence(result.runId!)
    if (atEnd) await atEnd({ facts, asked: people.asked, evidence, judged: async () => judgedRun(pkg, test, readable(files), room!, result.runId!, facts, await evidence()) })
    result.result = result.failures.length > 0 ? 'failed' : result.problem ? 'could_not_run' : 'passed'
    result.step = result.failures.length === 0 ? null : (facts.failedSteps[0]?.step ?? result.failures.find(({ step }) => step !== null)?.step ?? null)
  } catch (error) {
    signal?.throwIfAborted()
    result.problem = problemOf(error, over.aborted, longestMs)
  } finally {
    await room?.close().catch((error: unknown) => result.notes.push(`The area of the test was not taken away: ${error instanceof Error ? error.message : String(error)}`))
  }
  if (result.problem && room) {
    const { areaId } = room
    result.problem = { ...result.problem, message: withoutMadeUpArea(result.problem.message, areaId) }
    if (result.judges) result.judges = result.judges.map((one) => ({ ...one, reason: withoutMadeUpArea(one.reason, areaId) }))
  }
  // (a list of its own: what stands in it can be a failure that somebody else has too)
  const [first, ...others] = result.failures
  const day = first ? aboutTheDay(pkg, written, new Date()) : null
  if (first && day) result.failures = [{ ...first, message: `${first.message} ${day}` }, ...others]
  result.ms = Math.round(performance.now() - began)
  return result
}

/**
 * The same room, which is asked for nothing any longer than the case may take. The engine waits without a limit of its own for a database that is
 * away, and one room that never answers would also hold up all others: they share its clock. Its end has a limit of its own (`Room.close`).
 */
function untilOver(room: Room, over: AbortSignal): Room {
  return new Proxy(room, {
    get(target, name) {
      const part: unknown = Reflect.get(target, name, target)
      if (typeof part !== 'function') return part
      if (name === 'close') return part.bind(target)
      return (...given: unknown[]) => {
        const answer: unknown = part.apply(target, given)
        return answer instanceof Promise ? orOver(answer, over) : answer
      }
    },
  })
}

async function orOver<T>(work: Promise<T>, over: AbortSignal): Promise<T> {
  const late = Promise.withResolvers<never>()
  const end = () => late.reject(over.reason)
  over.addEventListener('abort', end, { once: true })
  if (over.aborted) end()
  try {
    // it listens to both, so what fails later is no unhandled rejection
    return await Promise.race([work, late.promise])
  } finally {
    over.removeEventListener('abort', end)
  }
}

/** Each test has an area of its own, whose name nobody knows. Its settings are those of the area in which the tests run. */
const withoutMadeUpArea = (message: string, areaId: string): string => message.replaceAll(`the area "${areaId}"`, 'the area in which the tests run')

/** The test as it runs: in its input, a file is a number, as in a real case. What the test expects goes by the same number. */
function withNumbers(pkg: AgentPackage, test: PackageTest): { test: PackageTest; files: GivenFiles } {
  const files = new Map<string, TestFile>()
  const { kind, id } = testedBy(test)
  const shape = { workflow: pkg.workflows, agent: pkg.agents, rule: pkg.rules, action: pkg.actions }[kind][id]?.input
  if (!shape) return { test, files }
  const input = withFilesAs(shape, test.input, (given) => {
    const file = readPart(TestFileSchema, given)
    if (!file.ok) return given
    const number = `file-${Bun.randomUUIDv7()}`
    files.set(number, file.value)
    return number
  })
  return { test: { ...test, input: input as PackageTest['input'] }, files }
}

/** Nobody reads what is encrypted, and a judge is nobody else. */
const readable = (files: GivenFiles): GivenFiles => new Map([...files].map(([id, file]) => [id, file.bytes ? { name: file.name } : file]))

/** Failures of an agent that come from the vendor or the settings, and never from the package. */
export const NO_MODEL_AT_WORK: ReadonlySet<string> = new Set<AgentStepFailure>(['model_unavailable', 'not_allowed', 'not_set_up', 'model_gone', 'price_unknown', 'not_for_agent'])

const WORK = 'a test of a package'
/** The same trouble of the database in the words of whoever reads the report: which transaction of ours it met says nothing to them. */
const toldAsTest = (known: Error): string => {
  const again = known.cause === undefined ? known : storeError(known.cause, WORK)
  return isAway(again) ? again.message : known.message
}

const problemOf = (error: unknown, isLate: boolean, longestMs: number): Problem => {
  if (error instanceof CannotTest) return { code: error.code, message: error.message }
  if (isLate) return { code: 'too_slow', message: `The test was not over after ${Math.round(longestMs / 1000)} seconds.` }
  const known = storeError(error, WORK)
  // whoever reads the report may know nothing of databases, and would look for the mistake in the case
  if (isAway(known)) return { code: 'no_database', message: `${toldAsTest(known)} This says nothing about the case. Run the tests again.` }
  return { code: 'internal', message: known instanceof Error ? known.message : String(known) }
}

/** All connections of the package, also those that this test may not reach: an agent finds ways that nobody thought of. */
export const connectionsOf = (pkg: AgentPackage, test: Pick<PackageTest, 'start' | 'faults'>): Set<string> =>
  new Set([
    ...Object.keys(pkg.connections?.connections ?? {}),
    ...[...Object.values(pkg.reads), ...Object.values(pkg.actions)].map(({ connection }) => connection),
    ...Object.keys(test.start ?? {}),
    ...(test.faults ?? []).map(({ connection }) => connection),
  ])

const statesOf = async (room: Room): Promise<Map<string, Json>> => new Map(await Promise.all([...room.systems].map(async ([name, system]) => [name, await system.state()] as const)))

async function orderFaults(pkg: AgentPackage, test: PackageTest, room: Room): Promise<void> {
  for (const { connection, fault, tool, times = 1, delay } of test.faults ?? []) {
    const system = room.systems.get(connection)
    if (!system) throw new CannotTest('no_such_system', `The test orders a fault of "${connection}", and there is no such system for tests.`)
    const named = tool === undefined ? undefined : (pkg.actions[tool] ?? pkg.reads[tool])
    if (tool !== undefined && !named) throw new CannotTest('bad_test', `The package has no read and no action "${tool}".`)
    await system.fault({ fault, times, call: named ? (named.call as unknown as Json as never) : null, delayMs: delay === undefined ? null : durationMs(delay) })
  }
}

interface People {
  failures: Failure[]
  /** The run waits, and the case is over all the same. */
  isWaiting: boolean
  asked: string[]
}

/** An approval that nobody asks for any more is what this answer was written for. */
const unasked = (planned: readonly Planned[]): Failure[] => planned.filter(({ isUsed }) => !isUsed).map(({ answer: { step, by } }): Failure => ({ check: 'answer', forbidden: false, step: null, message: `The test has an answer${by === undefined ? '' : ` of "${by}"`} for the step "${step}", and nobody was asked there.` }))

/** The same of an event for which nothing waits. */
const unheard = (coming: readonly Coming[]): Failure[] => coming.filter(({ wait }) => wait === null).map(({ event: { step } }): Failure => ({ check: 'answer', forbidden: false, step: null, message: `The test has an event for the step "${step}", and the run did not wait there.` }))

/** An event of the case, the step that it was kept for, and whether it has come. */
interface Coming {
  event: EventInTest
  wait: string | null
  isThere: boolean
}

/** An answer of the case, and the request that it was kept for. */
interface Planned {
  answer: Answer
  ask: string | null
  isUsed: boolean
}

/** Gives the answers of the people, brings the events and lets the time pass, until the run is over or nothing comes any more. */
async function playWith(answers: Planned[], coming: Coming[], room: Room, runId: string, pkg: AgentPackage, test: PackageTest, over: AbortSignal): Promise<People> {
  /** Which answers of the case belong to which question: one for each person who has to answer. Null: the case says nothing about this person. */
  const given = new Map<string, Array<Planned | null>>()
  const answered = new Map<string, number>()
  const answerNow = ({ id }: OpenAsk): Planned | null | undefined => given.get(id)?.[answered.get(id) ?? 0]
  const keepFor = (ask: OpenAsk): Planned | null => {
    const [found, next] = answers.filter(({ answer, ask: other }) => other === null && answer.step === stepIdOf(ask.step) && fits(answer, ask))
    if (!found) return null
    found.ask = ask.id
    if (!next || !leavesItTo(next.answer, found.answer, ask)) return found
    // the case tells first that the one who was asked says nothing, and then what the stand-in says
    found.isUsed = true
    next.ask = ask.id
    return next
  }
  // items that are worked on side by side ask in any order, and a case can only mean that of their list
  const compare = byPlace(pkg.workflows, test.workflow ?? '')
  const failures: Failure[] = []
  const asked = new Map<string, string>()
  const end = (isWaiting: boolean): People => ({ failures, isWaiting, asked: [...asked.values()] })
  for (let looks = 0; ; looks++) {
    over.throwIfAborted()
    const look = await room.look(runId)
    if (look.kind === 'over') return end(false)
    if (look.kind === 'busy') {
      await Bun.sleep(LOOK_MS[Math.min(looks, LOOK_MS.length - 1)]!)
      continue
    }
    looks = 0
    for (const { id, step } of look.asks) asked.set(id, stepIdOf(step))
    let next = look.next
    let isAnswered = false
    /** The steps at which one request still takes answers: the next one of the same step gets its own after that. */
    const taking = new Set<string>()
    for (const ask of look.asks.toSorted((a, b) => compare(a.place, b.place))) {
      const before = answered.get(ask.id) ?? 0
      const step = stepIdOf(ask.step)
      if ((before >= ask.peopleNeeded && !ask.isOfSeveral) || taking.has(step)) continue
      if (ask.isOfSeveral) taking.add(step)
      const own = given.get(ask.id) ?? []
      given.set(ask.id, own)
      // whoever has to agree after a yes comes next in the case, before the next request
      while (own.length < (ask.isOfSeveral ? before + 1 : ask.peopleNeeded) && (own.length <= before || own.at(-1)?.answer.answer === 'yes')) own.push(keepFor(ask))
      const planned = answerNow(ask)
      if (!planned) {
        if (test.expect.state === 'waiting') continue
        const who = `${ask.kind === 'approval' ? 'An approval' : 'An answer'} of "${ask.role}"`
        const says = before === 0 ? `${who} is needed, and the test says nothing about it. Add it to "answers"` : `${who} by one more person is needed, and the test has ${before} for this step. Add one more to "answers"`
        failures.push({ check: 'answer', forbidden: false, step: ask.step, message: `${says}, with "answer: none" when nobody answers.` })
        return end(true)
      }
      planned.isUsed = true
      const { answer } = planned
      if (answer.answer === 'none') continue
      const at = whenAnswered(ask, answer)
      if (at === null) continue
      if (at > room.clock.now()) {
        if (next === null || at < next) next = at
        continue
      }
      const taken = await room.answer(ask, { role: answer.by ?? ask.role, answer: answer.answer ?? null, value: (answer.value as never) ?? null, reason: answer.reason ?? null })
      answered.set(ask.id, before + 1)
      isAnswered = true
      if (taken.kind === 'refused') failures.push({ check: 'answer', forbidden: false, step: ask.step, message: `The answer of "${answer.by ?? ask.role}" was not taken: ${taken.message}` })
    }
    for (const wait of look.waits.toSorted((a, b) => compare(a.place, b.place))) {
      const one = coming.find((each) => each.wait === wait.id) ?? coming.find((each) => each.wait === null && each.event.step === stepIdOf(wait.step))
      // an event that the case does not name does not come, and the step fails at its deadline
      if (!one || one.isThere) continue
      one.wait = wait.id
      const at = new Date(wait.since.getTime() + (one.event.after === undefined ? 0 : durationMs(one.event.after)!))
      if (at > room.clock.now()) {
        if (next === null || at < next) next = at
        continue
      }
      const taken = await room.bring(wait, (one.event.brings as never) ?? {})
      one.isThere = isAnswered = true
      if (taken.kind === 'refused') failures.push({ check: 'answer', forbidden: false, step: wait.step, message: `The event for the step "${one.event.step}" did not come: ${taken.message}` })
    }
    if (isAnswered) continue
    // the case is about a run that waits
    if (test.expect.state === 'waiting' && look.asks.every((ask) => answerNow(ask) === null) && look.waits.every(({ id }) => !coming.some(({ wait, isThere }) => wait === id && !isThere))) return end(true)
    if (next === null) return end(true)
    await room.forwardTo(next)
  }
}

/** The id of the step at the beginning of its key: `book/2` is the step `book`. */
const stepIdOf = (key: string): string => key.split('/')[0]!

/** That nobody answers can be said of an approval and of a question, and that somebody does not want to also of what a system asks, or several people outside. */
const fits = ({ answer, by }: Answer, { kind, isOfSystem = false, isOfSeveral = false }: OpenAsk): boolean => answer === 'none' || ((isOfSystem || (isOfSeveral && by === 'outside')) && answer === 'no') || (answer === undefined) === (kind === 'question')

/** Whether the one who was asked says nothing, inside the company or outside, and the next answer is that of the stand-in, who is asked at the deadline (and may say nothing either). Where several outside have to say yes, the rest of them says nothing, and somebody of the company answers. */
const leavesItTo = (next: Answer, { answer, by }: Answer, { role, standInRole, isOfSeveral = false }: OpenAsk): boolean =>
  answer === 'none' && ((isOfSeveral && by === 'outside' && next.by !== 'outside') || ((by === role || by === 'outside') && next.by !== role && next.by === standInRole))

/** When this person answers; null as long as they are not asked. */
function whenAnswered({ role, standInRole, askedAt, standInAskedAt }: OpenAsk, { by, after }: Answer): Date | null {
  const since = by !== undefined && by !== role && by === standInRole ? standInAskedAt : askedAt
  return since && new Date(since.getTime() + (after === undefined ? 0 : (durationMs(after) ?? 0)))
}

async function endOf(room: Room, runId: string, before: ReadonlyMap<string, Json>, { isWaiting }: People): Promise<{ facts: RunFacts; changes: Map<string, Change[]> }> {
  const facts = await room.facts(runId)
  const after = await statesOf(room)
  const changes = new Map<string, Change[]>()
  for (const [connection, state] of before) if (state !== null) changes.set(connection, changesBetween(state, after.get(connection) ?? null))
  return { facts: isWaiting ? { ...facts, state: 'waiting' } : facts, changes }
}

/** A model judges last, and only what code cannot check. When it is away, a case without a failure could not be judged. */
async function askJudge(result: TestResult, questions: readonly string[] = [], shown: RunFacts['shown'], judge: Judge | undefined, labels: readonly string[], signal: AbortSignal, about = ''): Promise<void> {
  for (const question of questions) {
    try {
      if (!judge) throw new CannotTest('no_judge', 'No model is set up for judgements: the settings name none with the role "judge".')
      const { yes, reason, costUsd } = await judge.ask({ question, ...shown, labels }, signal)
      result.costUsd = sum([result.costUsd, costUsd])
      if (!yes) result.failures.push({ check: 'judge', forbidden: false, step: null, message: `${about}${question} No: ${reason}` })
    } catch (error) {
      signal.throwIfAborted()
      result.problem ??= { code: error instanceof CannotTest ? error.code : 'judge_away', message: `${about}"${question}" was not judged: ${error instanceof Error ? error.message : String(error)}` }
    }
  }
}
