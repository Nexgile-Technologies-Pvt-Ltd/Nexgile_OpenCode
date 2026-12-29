/** CWK-4: which try the page of a run shows, what became of it, and the time in a recording. */
import { describe, expect, test } from 'bun:test'
import { clockTime, shownTry, triedKey, wayKey } from '../try-model'
import { before, cloudRun, finishedRun, PR_URL, step, triedLine, triedOut } from './fixtures'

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
  test('an address names a round: that one, when lines were tried in it, and whether a later one was made', () => {
    const run = cloudRun({ round: 3, tries: [triedOut({ round: 1 }), triedOut({ round: 2, state: 'not_started', lines: [] }), triedOut({ round: 3 })] })
    expect(shownTry(run, 1)).toMatchObject({ tried: { round: 1 }, isOfBefore: true, isLast: false })
    for (const asked of [null, 2, 3, 9]) expect(shownTry(run, asked)).toMatchObject({ tried: { round: 3 }, isOfBefore: false, isLast: true })
  })
  test('what does not hold is repaired only while the run goes on and its step has not ended', () => {
    const tries = [triedOut({ lines: [triedLine(1, 'does_not_hold')] })]
    const of = (status: 'running' | 'stopped' | 'finished', state: 'waits' | 'running' | 'failed' | 'stopped') => shownTry(cloudRun({ status, tries, steps: [step('try', state)] }))?.isRepaired
    expect([of('running', 'waits'), of('running', 'running'), of('running', 'failed'), of('stopped', 'stopped'), of('stopped', 'waits'), of('finished', 'failed')]).toEqual([true, true, false, false, false, false])
    expect(shownTry(cloudRun({ tries: [triedOut()], steps: [step('try', 'running')] }))?.isRepaired).toBe(false)
  })
  test('the pull request says so once the step is over, and of the last one alone', () => {
    const of = (state: 'running' | 'waits' | 'done' | 'failed' | 'not_possible' | 'stopped', prUrl: string | null = PR_URL) => shownTry(finishedRun({ tries: [triedOut()], steps: [step('try', state)], prUrl }))?.toldIn
    expect((['running', 'waits', 'done', 'failed', 'not_possible', 'stopped'] as const).map((state) => of(state))).toEqual([null, null, PR_URL, PR_URL, PR_URL, null])
    expect(of('done', null)).toBeNull()
    expect(shownTry(finishedRun({ round: 2, tries: [triedOut(), triedOut({ round: 2 })], steps: [step('try', 'done'), step('try', 'done', { round: 2 })] }), 1)?.toldIn).toBeNull()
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

describe('when the lines of the item are read again', () => {
  const tried = finishedRun({ tries: [triedOut()], steps: [step('try', 'done')] })

  test('nothing was tried: never', () => {
    expect(triedKey([])).toBe('')
    expect(triedKey([cloudRun({ steps: [step('try', 'waits')] }), cloudRun({ steps: [step('try', 'running')] })])).toBe('')
  })

  test('a try, a newer try, the end of the step, files changed after it and a new round each change it', () => {
    const later = [
      tried,
      { ...tried, tries: [triedOut(), triedOut({ time: 2, at: before(2) })] },
      { ...tried, steps: [step('try', 'failed')] },
      { ...tried, steps: [step('try', 'not_possible', { reason: 'try_outdated' })] },
      { ...tried, round: 2, steps: [step('try', 'done'), step('try', 'waits', { round: 2 })] },
    ].map((run) => triedKey([run]))
    expect(new Set(later).size).toBe(later.length)
    expect(later).not.toContain('')
  })

  test('what has nothing to do with it changes nothing', () => {
    expect(triedKey([{ ...tried, status: 'reviewing', costUsd: 4, steps: [step('try', 'done', { seconds: 90 })] } as never])).toBe(triedKey([tried]))
    expect(triedKey([cloudRun(), tried])).toBe(triedKey([tried]))
  })
})
