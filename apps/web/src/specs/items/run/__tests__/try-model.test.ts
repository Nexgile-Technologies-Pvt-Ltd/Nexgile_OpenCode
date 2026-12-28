/** CWK-4: which try the page of a run shows, what became of it, and the time in a recording. */
import { describe, expect, test } from 'bun:test'
import { clockTime, shownTry, wayKey } from '../try-model'
import { cloudRun, finishedRun, step, triedLine, triedOut } from './fixtures'

describe('shownTry', () => {
  test('nothing before a line was tried, and nothing when the application did not start', () => {
    expect(shownTry(cloudRun())).toBeNull()
    expect(shownTry(finishedRun({ tries: [triedOut({ state: 'not_started', why: 'it ended', lines: [] })] }))).toBeNull()
  })
  test('the one of the round, with how many lines hold', () => {
    const run = finishedRun({ steps: [step('try', 'done')], tries: [triedOut({ lines: [triedLine(1), triedLine(2, 'could_not_try')] })] })
    expect(shownTry(run)).toMatchObject({ held: 1, isOfBefore: false, isRepaired: false, isOutdated: false })
  })
  test('after a change was asked for: the one before it, until the new round has its own; whatever order they come in', () => {
    const [first, second] = [triedOut({ round: 1 }), triedOut({ round: 2, lines: [triedLine(1, 'does_not_hold')] })]
    expect(shownTry(cloudRun({ round: 2, tries: [first] }))).toMatchObject({ tried: { round: 1 }, isOfBefore: true, isRepaired: false })
    for (const tries of [[first, second], [second, first]]) expect(shownTry(cloudRun({ round: 2, tries }))).toMatchObject({ tried: { round: 2 }, isOfBefore: false })
    // the application of the new round did not start: what held before says nothing of it
    expect(shownTry(cloudRun({ round: 2, tries: [first, triedOut({ round: 2, state: 'not_started', lines: [] })] }))).toBeNull()
  })
  test('what does not hold is repaired only while the run goes on and its step has not ended', () => {
    const tries = [triedOut({ lines: [triedLine(1, 'does_not_hold')] })]
    const of = (status: 'running' | 'stopped' | 'finished', state: 'waits' | 'running' | 'failed' | 'stopped') => shownTry(cloudRun({ status, tries, steps: [step('try', state)] }))?.isRepaired
    expect([of('running', 'waits'), of('running', 'running'), of('running', 'failed'), of('stopped', 'stopped'), of('stopped', 'waits'), of('finished', 'failed')]).toEqual([true, true, false, false, false, false])
    expect(shownTry(cloudRun({ tries: [triedOut()], steps: [step('try', 'running')] }))?.isRepaired).toBe(false)
  })
  test('files that were changed after it', () => {
    expect(shownTry(finishedRun({ tries: [triedOut()], steps: [step('try', 'not_possible', { reason: 'try_outdated' })] }))?.isOutdated).toBe(true)
  })
})

test('the way it was used', () => {
  expect([{ kind: 'web', phone: false }, { kind: 'web', phone: true }, { kind: 'api', phone: false }, { kind: 'command', phone: false }].map((t) => wayKey(t as never).split('.').at(-1))).toEqual(['web', 'webAndPhone', 'api', 'command'])
})

test('the time in a recording', () => {
  expect([0, 9, 14, 60, 725, 3600, 3725].map(clockTime)).toEqual(['0:00', '0:09', '0:14', '1:00', '12:05', '1:00:00', '1:02:05'])
})
