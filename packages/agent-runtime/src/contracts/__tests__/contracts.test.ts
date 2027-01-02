/**
 * What the shared interfaces promise about themselves: every method says what happens on a repeat, on a restart and on a cancel, nothing here
 * imports an engine, a vendor or a database, and the list of events is whole.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { ATTEMPT_STATES, busyPauseMs, isBusy, LONGEST_AT_WORK_MS, longestBusyMs, neverEvent, notJson, NothingHappened, REFUSALS, RUN_EVENTS, RUN_STATES, RunCanceled, StepFailed, type RunEvent, type RunEventType } from '../index.ts'

const FOLDER = join(import.meta.dir, '..')
const files = readdirSync(FOLDER).filter(name => name.endsWith('.ts'))
const parse = (name: string, text: string) => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true)

/** The interfaces that somebody implements: those with a method. */
function methodsWithout(source: ts.SourceFile): { methods: number; missing: string[] } {
  const missing: string[] = []
  let methods = 0
  for (const statement of source.statements) {
    if (!ts.isInterfaceDeclaration(statement)) continue
    for (const member of statement.members) {
      if (!ts.isMethodSignature(member)) continue
      methods++
      const comment = source.text.slice(member.getFullStart(), member.getStart(source))
      const lacks = ['Repeat', 'Restart', 'Cancel'].filter(word => !comment.includes(`- ${word}: `))
      if (lacks.length > 0) missing.push(`${statement.name.text}.${member.name.getText(source)}: ${lacks.join(', ')}`)
    }
  }
  return { methods, missing }
}

describe('the comments of the interfaces', () => {
  test('every method says what happens on a repeat, on a restart and on a cancel', () => {
    const all = files.map(name => methodsWithout(parse(name, readFileSync(join(FOLDER, name), 'utf8'))))
    expect(all.flatMap(({ missing }) => missing)).toEqual([])
    expect(all.reduce((sum, { methods }) => sum + methods, 0)).toBeGreaterThan(30)
  })

  test('a method without one of them is found', () => {
    const text = 'export interface Part {\n  /**\n   * Does it.\n   *\n   * - Repeat: again.\n   * - Cancel: stops.\n   */\n  act(): void\n  rest(): void\n}\n'
    expect(methodsWithout(parse('part.ts', text)).missing).toEqual(['Part.act: Restart', 'Part.rest: Repeat, Restart, Cancel'])
  })
})

test('nothing here imports anything but files of this folder', () => {
  const foreign = files.flatMap(name =>
    ts.preProcessFile(readFileSync(join(FOLDER, name), 'utf8')).importedFiles.map(({ fileName }) => fileName).filter(path => !/^\.\/[a-z-]+\.ts$/.test(path)),
  )
  expect(foreign).toEqual([])
})

describe('the events of a run', () => {
  /** Every case is here. Take one out, or add a type to the union, and the last line does not compile. */
  function name(event: RunEvent): RunEventType {
    switch (event.type) {
      case 'run.started':
      case 'step.started':
      case 'step.finished':
      case 'step.retried':
      case 'helper.asked':
      case 'rule.decided':
      case 'answer.scored':
      case 'memory.used':
      case 'memory.proposed':
      case 'sentences.checked':
      case 'fit.checked':
      case 'kept.found':
      case 'knowledge.kept':
      case 'run.repeated':
      case 'steps.taken':
      case 'answers.pinned':
      case 'sources.compared':
      case 'code.asked':
      case 'code.ended':
      case 'model.called':
      case 'model.thought':
      case 'model.level':
      case 'action.asked':
      case 'action.done':
      case 'action.refused':
      case 'action.failed':
      case 'action.unknown':
      case 'action.looked_for':
      case 'action.came_back':
      case 'action.put_off':
      case 'action.let_out':
      case 'approval.asked':
      case 'approval.said':
      case 'approval.taken_back':
      case 'approval.decided':
      case 'question.asked':
      case 'question.answered':
      case 'outside.asked':
      case 'outside.sent':
      case 'outside.opened':
      case 'outside.answered':
      case 'outside.ended':
      case 'content.checked':
      case 'database.asked':
      case 'database.put_together':
      case 'other_agent.told':
      case 'other_agent.answered':
      case 'conversation.heard':
      case 'file.given':
      case 'file.came':
      case 'file.sent':
      case 'file.fetched':
      case 'file.placed':
      case 'file.taken_away':
      case 'file.deleted':
      case 'results.left':
      case 'file.made':
      case 'file.written':
      case 'file.not_written':
      case 'sheet.made':
      case 'code.kept':
      case 'computer.opened':
      case 'computer.acted':
      case 'computer.taken':
      case 'computer.given_back':
      case 'computer.ended':
      case 'workbench.opened':
      case 'workbench.did':
      case 'workbench.loaded':
      case 'workbench.taken':
      case 'workbench.given_back':
      case 'workbench.ended':
      case 'workbench.folder_deleted':
      case 'file.read':
      case 'file.rows':
      case 'protect.used':
      case 'file.corrected':
      case 'file.page_read':
      case 'file.piece_corrected':
      case 'file.reading_asked':
      case 'file.shown':
      case 'file.unlocked':
      case 'lists.sent':
      case 'lists.read':
      case 'case.came_again':
      case 'case.looked_at':
      case 'case.given_out':
      case 'case.kept_back':
      case 'case.classed':
      case 'case.class_asked':
      case 'case.class_decided':
      case 'text.translated':
      case 'plan.made':
      case 'job.asked':
      case 'job.stopped':
      case 'plan.told':
      case 'plan.ended':
      case 'run.tried_again':
      case 'run.settled':
      case 'run.stopped':
      case 'run.continued':
      case 'run.finished':
        return event.type
      default:
        return neverEvent(event)
    }
  }

  /** The type check of this package proves it: without an error on the marked line, `@ts-expect-error` is itself an error. */
  function withoutOne(event: Extract<RunEvent, { type: 'run.started' | 'run.stopped' | 'run.finished' }>): string {
    switch (event.type) {
      case 'run.started':
      case 'run.finished':
        return event.type
      default:
        // @ts-expect-error `run.stopped` has no case
        return neverEvent(event)
    }
  }

  test('a switch over all of them compiles, and one with a missing case does not', () => {
    expect(name({ type: 'step.started', v: 1, step: 'read', kind: 'agent' })).toBe('step.started')
    expect(() => withoutOne({ type: 'run.stopped', v: 1, stopId: 's', form: 'end', person: 'p', reason: 'r' })).toThrow('Unknown event')
  })

  test('each has a version', () => {
    expect(Object.keys(RUN_EVENTS)).toHaveLength(102)
    for (const versions of Object.values(RUN_EVENTS)) expect(versions.at(-1)).toBe(versions.length as 1)
  })
})

describe('values that survive a restart', () => {
  class Money {
    amount = 1
  }
  const itself: Record<string, unknown> = {}
  itself.inner = { itself }

  test.each([
    [undefined, 'the value is undefined'],
    [{ a: [1, undefined] }, 'the value.a[1] is undefined'],
    [new Date(0), 'the value is a Date'],
    [{ when: new Date(0) }, 'the value.when is a Date'],
    [Number.NaN, 'the value is NaN'],
    [[Number.POSITIVE_INFINITY], 'the value[0] is Infinity'],
    [() => 1, 'the value is a function'],
    [{ id: 10n }, 'the value.id is a bigint'],
    [Symbol('x'), 'the value is a symbol'],
    [new Map(), 'the value is a Map'],
    [new Money(), 'the value is a Money'],
    [itself, 'the value.inner.itself contains itself'],
    [[1, , 3], 'the value[1] is undefined'],
  ])('%p is refused, and the reason says where', (value, reason) => {
    expect(notJson(value)).toBe(reason)
  })

  test('the same object in two places is not a circle, and everything else passes', () => {
    const shared = { a: 1 }
    for (const value of [null, true, 0, -1.5, '', 'x\u0000', [], {}, [shared, shared], Object.create(null), { ü: [{ b: null }] }]) expect(notJson(value)).toBeNull()
  })
})

test('the errors are known by their name, also those of another copy of this module', () => {
  const copy = Object.assign(new Error('x'), { name: 'NothingHappened' })
  expect([NothingHappened.is(copy), NothingHappened.is(new NothingHappened('x')), NothingHappened.is(new Error('x')), NothingHappened.is('NothingHappened')]).toEqual([true, true, false, false])
  expect(StepFailed.is(new StepFailed('pay', 'timeout', 'no answer after 5 ms', 2))).toBe(true)
  expect(new StepFailed('pay', 'timeout', 'no answer after 5 ms', 2).message).toBe('Step "pay" failed: no answer after 5 ms')
  expect(RunCanceled.is(new RunCanceled('r1', 'not needed'))).toBe(true)
})

test('the lists have no word twice', () => {
  for (const list of [RUN_STATES, ATTEMPT_STATES, Object.keys(REFUSALS)] as Array<readonly string[]>) expect(new Set(list).size).toBe(list.length)
})

test('the pauses for a system that takes no more calls grow up to a minute, are the same after a restart, and are spread over all who wait', () => {
  const most = [10_000, 20_000, 40_000, 60_000, 60_000]
  const pauses = most.map((_, at) => Array.from({ length: 1_000 }, (_, run) => busyPauseMs(at + 1, `run-${run}/book`)))
  for (const [at, all] of pauses.entries()) {
    expect(all).toEqual(Array.from({ length: 1_000 }, (_, run) => busyPauseMs(at + 1, `run-${run}/book`)))
    const [least, longest] = [most[at]! / 2, most[at]!]
    expect(Math.min(...all)).toBeWithin(least, least * 1.05)
    expect(Math.max(...all)).toBeWithin(longest * 0.95, longest + 1)
    // ten parts of the time: in each is about a tenth of them
    const parts = Array.from({ length: 10 }, (_, part) => all.filter((pause) => Math.min(9, Math.floor(((pause - least) / least) * 10)) === part).length)
    for (const part of parts) expect(part).toBeWithin(60, 141)
  }
  expect(busyPauseMs(1_000, 'run-1/book')).toBeWithin(30_000, 60_001)
  // a system whose day is over is asked a few times an hour from the first time on
  const ofDay = Array.from({ length: 1_000 }, (_, run) => busyPauseMs(1, `run-${run}/book`, 'day_used_up'))
  expect([Math.min(...ofDay) >= 450_000, Math.max(...ofDay) <= 900_000, Math.max(...ofDay) - Math.min(...ofDay) > 400_000]).toEqual([true, true, true])
})

test('work that goes on over there is asked for as often as a busy system, after an hour a few times an hour, and for a week', () => {
  expect(Object.fromEntries(['too_many_calls', 'day_used_up', 'still_at_work', 'in_use', 'server_error'].map((code) => [code, [isBusy(code), longestBusyMs(code) / 3_600_000]]))).toEqual({
    too_many_calls: [true, 1], day_used_up: [true, 26], still_at_work: [true, 168], in_use: [true, 24], server_error: [false, 1],
  })
  for (const times of [1, 4, 60]) expect(busyPauseMs(times, 'run-1/wait', 'still_at_work')).toBe(busyPauseMs(times, 'run-1/wait'))
  const later = Array.from({ length: 1_000 }, (_, run) => busyPauseMs(61, `run-${run}/wait`, 'still_at_work'))
  expect([Math.min(...later) >= 150_000, Math.max(...later) <= 300_000]).toEqual([true, true])
  // whoever waits for ten minutes asks about fifteen times, and whoever waits for a week fewer than three thousand times
  const asked = (forMs: number): number => {
    let [times, ms] = [0, 0]
    while (ms < forMs) ms += busyPauseMs(++times, 'run-1/wait', 'still_at_work')
    return times
  }
  expect(asked(600_000)).toBeWithin(10, 25)
  expect(asked(LONGEST_AT_WORK_MS)).toBeWithin(2_000, 3_500)
  // what somebody has open is asked for in the same steps
  for (const times of [1, 4, 60, 61, 300]) expect(busyPauseMs(times, 'run-1/wait', 'in_use')).toBe(busyPauseMs(times, 'run-1/wait', 'still_at_work'))
})
