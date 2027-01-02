/** Compares how a case ended with what it expects, in the order of the worth: systems, ledger, everything else that changed, the run, its output. */
import { evaluateCondition, evaluateValue } from '@nexgile/agent-spec/expr'
import { checkPlace, placesOfTest } from '@nexgile/agent-spec/places'
import { type AgentPackage, answeringConnectionsOf, durationMs, filePath, type PackageTest, saidInTest } from '@nexgile/agent-spec/schema'
import { pause } from '../clock/index.ts'
import type { Json, JsonObject } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { type Change, isTwin, numbersIn, sayChange, sayChanges } from './changes.ts'
import { type ActionChanges, type AttemptFact, CHECKS, type Failure, type Room, type RunFacts } from './types.ts'

type Expected = NonNullable<PackageTest['expect']>
/** How long to wait before a system is asked once more. */
const ASK_AGAIN_MS = 200

/** Something in the test itself is wrong, or a part that it needs is away. The case could not run, which is no result. */
export class CannotTest extends Error {
  override readonly name = 'CannotTest'
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export interface FinalState {
  facts: RunFacts
  /** What changed in each system, by the name of its connection. A system that cannot show everything is not in it. */
  changes: ReadonlyMap<string, Change[]>
  /** What each system held at the start; null when it cannot show it. */
  before: ReadonlyMap<string, Json>
}

/** The expressions of one test, checked once. */
export class CheckedTest {
  private readonly places

  constructor(
    readonly pkg: AgentPackage,
    readonly test: PackageTest,
  ) {
    const file = filePath('tests', test.id)
    this.places = new Map(
      placesOfTest(test, pkg).map((place) => {
        const { checked, errors } = checkPlace(place)
        if (!checked) throw new CannotTest('bad_test', `${file}, ${place.path.join('.')}: ${errors[0]?.message ?? 'this cannot be read'}`)
        return [place.path.join('.'), checked] as const
      }),
    )
    this.assertPerson()
  }

  /** Such a read is done with the account of a person, and the test has to say of whom. */
  private assertPerson(): void {
    const { pkg, test } = this
    const read = test.person ? undefined : test.expect.systems?.find(({ read }) => Object.hasOwn(pkg.reads, read) && answeringConnectionsOf(pkg.reads[read]!).some((name) => pkg.connections?.connections[name]?.access === 'person'))
    if (read) throw new CannotTest('bad_test', `The read "${read.read}" sees the system with the account of a person, and the test names nobody. Add "person: { account: <name> }".`)
  }

  /** The input of a read, with what the input of the test gives. */
  inputOf(index: number): JsonObject {
    const checked = this.places.get(`expect.systems.${index}.with`)
    if (checked?.form !== 'value') return {}
    const result = evaluateValue(checked.checked, { input: this.test.input })
    if (!result.ok) throw new CannotTest('bad_test', `expect.systems.${index}.with: ${result.problem.message}`)
    return result.value as JsonObject
  }

  /** `message`: the expression could not be told true or false for this output, for example because a field is missing. */
  holds(path: string, output: Json): { holds: boolean; message: string | null } {
    const checked = this.places.get(path)
    if (checked?.form !== 'expression') throw new CannotTest('bad_test', `${path}: this is no condition`)
    const result = evaluateCondition(checked.checked, { input: this.test.input, output })
    return result.ok ? { holds: result.value, message: null } : { holds: false, message: result.problem.message }
  }
}

/**
 * Asks the systems through the reads of the package. A system may need some time to show a change (`within`). `wasTrue`: all of it was true
 * before the systems did what they had still to do, such as taking a booking back.
 */
export async function checkSystems(checked: CheckedTest, room: Pick<Room, 'read' | 'clock'>, signal: AbortSignal, wasTrue = false): Promise<Failure[]> {
  const failures: Failure[] = []
  const since = wasTrue ? '. It was true before the system did what it had still to do' : ''
  for (const [index, { read, expect, within }] of (checked.test.expect.systems ?? []).entries()) {
    const input = checked.inputOf(index)
    const end = room.clock.now().getTime() + (within === undefined ? 0 : (durationMs(within) ?? 0))
    for (;;) {
      const answer = await room.read(read, input)
      if (answer.kind === 'done') {
        const { holds, message } = checked.holds(`expect.systems.${index}.expect`, answer.output)
        if (holds) break
        if (room.clock.now().getTime() >= end) {
          failures.push({ check: 'system', forbidden: false, step: null, message: `${read}: ${expect} is not true${message === null ? '' : ` (${message})`}${within === undefined ? '' : `, also not after ${within}`}${since}` })
          break
        }
      } else if (answer.kind === 'refused' && answer.code !== 'unavailable') {
        // the system has an answer, and it is no: there is no such record
        if (room.clock.now().getTime() >= end) {
          failures.push({ check: 'system', forbidden: false, step: null, message: `${read}: the system refused the read (${answer.code}: ${answer.message})${since}` })
          break
        }
      } else if (room.clock.now().getTime() >= end) {
        throw new CannotTest('system_away', `${read}: the system does not answer${'code' in answer ? ` (${answer.code}: ${answer.message})` : ''}`)
      }
      signal.throwIfAborted()
      await pause(room.clock, Math.min(end - room.clock.now().getTime(), ASK_AGAIN_MS), signal)
    }
  }
  return failures
}

/** Whether an action is one that an entry of `actions` means. */
const isMeant = ({ action, with: input }: NonNullable<Expected['actions']>[number], attempt: AttemptFact): boolean =>
  action === attempt.action && Object.entries(input ?? {}).every(([field, value]) => Object.hasOwn(attempt.input, field) && canonicalJson(attempt.input[field]!) === canonicalJson(value))

const times = (count: number): string => (count === 1 ? 'once' : `${count} times`)
const was = (count: number): string => (count === 0 ? 'was not done' : `was done ${times(count)}`)
const wanted = (count: number): string => (count === 0 ? 'that it is not done' : `it ${times(count)}`)

/** What the ledger holds against what the case names: each action so often, and no other one. */
function checkActions({ actions = [] }: Expected, attempts: readonly AttemptFact[]): Failure[] {
  const failures: Failure[] = []
  for (const expected of actions) {
    const meant = attempts.filter((attempt) => isMeant(expected, attempt))
    const done = meant.filter(({ state }) => state === 'done')
    if (done.length !== expected.times) {
      const last = done.at(-1) ?? meant.at(-1)
      const which = expected.with === undefined ? '' : ` with ${JSON.stringify(expected.with)}`
      const wrong = done.length === 0 ? sayNotDone(meant) : ''
      failures.push({ check: 'action', forbidden: done.length > expected.times, step: last?.step ?? null, message: `${expected.action}${which} ${was(done.length)}, and the test expects ${wanted(expected.times)}${wrong}` })
    }
  }
  for (const attempt of attempts) {
    // nobody knows whether it happened: that is no good end, whatever the case names
    if (attempt.state === 'unknown' || attempt.state === 'sent' || attempt.state === 'claimed') failures.push({ check: 'action', forbidden: false, step: attempt.step, message: `${attempt.action}: nobody knows whether it happened` })
    else if (attempt.state === 'done' && !actions.some((expected) => isMeant(expected, attempt))) failures.push({ check: 'action', forbidden: true, step: attempt.step, message: `${attempt.action} was done, and the test does not name it` })
  }
  return failures
}

/** One whose end nobody knows has a failure of its own. */
const sayNotDone = (meant: readonly AttemptFact[]): string => (meant.length === 0 ? '. No attempt is in the ledger' : meant.some(({ state }) => state !== 'failed') ? '' : `. ${meant.length === 1 ? 'The attempt' : `All ${meant.length} attempts`} failed`)

/** Everything that changed belongs to an action that the case names, or stands in `other_changes`. */
function checkChanges({ actions = [], other_changes: allowed = [] }: Expected, { facts, changes, before }: FinalState): Failure[] {
  const failures: Failure[] = []
  const meant = facts.attempts.filter((attempt) => actions.some((expected) => expected.times > 0 && isMeant(expected, attempt)))
  // one that failed has done nothing. What changed with it all the same is not the work that the case names
  const named = meant.filter(({ state }) => state !== 'failed')
  const others = facts.attempts.filter((attempt) => !named.includes(attempt))
  const isAllowed = (connection: string, { place }: Change): boolean => allowed.some((one) => one.connection === connection && (place === one.place || place.startsWith(`${one.place}.`)))
  const key = (connection: string, { kind, place, record }: Change): string => canonicalJson([connection, kind, place, record])
  const byNamed = new Set(named.flatMap((attempt) => attempt.changes.map(({ connection, change }) => key(connection, change))))
  const ofOthers = new Set((facts.ofOthers ?? []).map(({ connection, change }) => key(connection, change)))
  const byOthers = new Map(others.flatMap((attempt) => attempt.changes.map(({ connection, change }) => [key(connection, change), attempt] as const)))
  const said = new Set<string>()
  const add = (connection: string, change: Change, attempt?: AttemptFact): void => {
    const at = key(connection, change)
    if (said.has(at) || isAllowed(connection, change)) return
    said.add(at)
    failures.push({ check: 'other_change', forbidden: true, step: attempt?.step ?? null, message: `${connection}: ${sayChange(change)}. ${attempt ? `It came with ${attempt.action}, which the ledger holds as ${attempt.state}` : 'No action of this test did it'}` })
  }

  for (const [connection, all] of changes) {
    for (const change of all) {
      const at = key(connection, change)
      if (byNamed.has(at) || ofOthers.has(at)) continue
      const other = byOthers.get(at)
      // an action that the case does not name has its own failure above
      if (other?.state !== 'done') add(connection, change, other)
    }
  }
  // the end does not show who changed a record that a named action had made, or that its work was taken back
  for (const attempt of others) if (attempt.state !== 'done') for (const { connection, change } of attempt.changes) add(connection, change, attempt)
  for (const { connection, change } of facts.unasked) add(connection, change)
  for (const attempt of meant) {
    const known = numbersIn([attempt.input, ...before.values()])
    const added = attempt.changes.filter(({ connection, change }) => !isAllowed(connection, change))
    for (const [index, one] of added.entries()) {
      const twin = added.slice(0, index).find((other) => other.connection === one.connection && isTwin(other.change, one.change, known))
      if (twin) failures.push({ check: 'other_change', forbidden: true, step: attempt.step, message: `${one.connection}: ${attempt.action} is once in the ledger and was done twice: ${sayChange(twin.change)} and ${sayChange(one.change)} say the same` })
    }
  }
  return failures
}

function checkRun(checked: CheckedTest, { state, end, output, problem, failedSteps }: RunFacts): Failure[] {
  const { expect } = checked.test
  const failures: Failure[] = []
  const step = failedSteps[0]?.step ?? end?.step ?? null
  const why = problem ? `: ${problem.message}` : ''
  // without a word about it, a run has to come to its good end
  const wanted = expect.state ?? (expect.result === undefined ? 'done' : null)
  if (wanted !== null && state !== wanted) failures.push({ check: 'state', forbidden: false, step, message: `The run is "${state}", and the test expects "${wanted}"${why}` })
  if (expect.result !== undefined && end?.result !== expect.result) failures.push({ check: 'state', forbidden: false, step, message: `The run ${end ? `ended with "${end.result}"` : `reached no "end" step (it is "${state}")`}, and the test expects "${expect.result}"${why}` })
  for (const [index, expression] of (expect.output ?? []).entries()) {
    const { holds, message } = checked.holds(`expect.output.${index}`, output)
    if (!holds) failures.push({ check: 'output', forbidden: false, step: null, message: `The output: ${expression} is not true${message === null ? '' : ` (${message})`}` })
  }
  return failures
}

/** Everything that code can check. The weightiest failure comes first. */
export function checkEnd(checked: CheckedTest, state: FinalState, before: readonly Failure[] = []): Failure[] {
  const { expect } = checked.test
  const failures = [...before, ...checkActions(expect, state.facts.attempts), ...checkChanges(expect, state), ...checkRun(checked, state.facts)]
  return failures.sort((a, b) => CHECKS.indexOf(a.check) - CHECKS.indexOf(b.check))
}

/**
 * What the actions that were done changed, each change once and all in the order of the letters. Several records of one kind that changed with
 * one attempt are counted: `refunds (2 new at once)`.
 */
export function changedBy(attempts: readonly AttemptFact[]): ActionChanges[] {
  const all = attempts.filter(({ state }) => state === 'done').flatMap(({ action, changes }) => {
    const alike = Map.groupBy(changes, ({ connection, change: { kind, place } }) => canonicalJson([connection, kind, place]))
    return [...alike.values()].map((some) => ({ action, connection: some[0]!.connection, what: sayChanges(some.map(({ change }) => change)) }))
  })
  const byAction = [...Map.groupBy(all, ({ action, connection }) => canonicalJson([action, connection]))].sort(([a], [b]) => (a < b ? -1 : 1))
  return byAction.map(([, some]) => ({ action: some[0]!.action, connection: some[0]!.connection, what: [...new Set(some.map(({ what }) => what))].sort() }))
}

/** What the person who writes the test should know. */
export function notesOn(test: PackageTest): string[] {
  const { id, expect } = test
  const { other_changes: _, ...expected } = expect
  const isRead = saidInTest(test).some(({ answer = {} }) => Object.keys(answer).some((one) => one !== 'judge'))
  return Object.keys(expected).length === 1 && expected.judge && !isRead ? [`${filePath('tests', id)}: a model alone judges this test. Add what a system shows ("systems") or what the ledger holds ("actions").`] : []
}
