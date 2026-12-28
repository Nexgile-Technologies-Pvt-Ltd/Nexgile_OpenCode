import { expect, test } from 'bun:test'
import type { AnyJudge } from '../../judges/index.ts'
import type { JudgeScale } from '../../schema/index.ts'
import { afterRound, meanOfJudges, NO_ROUNDS, scaleOfJudges, sizeOfRound, whyStop, type Rounds } from '../index.ts'

const model = (scale: JudgeScale): AnyJudge => ({ kind: 'model', id: 'j', title: 'J', version: null, question: '?', scale, goodFrom: 1, sees: [], examples: [], needsKnown: false, empty: 'worst', role: 'judge', judges: 1, mayBeWriter: false })
const levels = model({ levels: ['1', '2', '3', '4', '5'] })
const program: AnyJudge = { kind: 'program', id: 'p', title: 'P', version: null, check: { kind: 'length', of: 'words', max: 9 } }
const STEP = { good_from: '4.5', max: 6, at_once: 2 }
const play = (rounds: ReadonlyArray<ReadonlyArray<string | null>>, step = STEP, spentIn = -1) => {
  const seen: (string | null)[] = []
  let now: Rounds = NO_ROUNDS
  for (const [index, scores] of rounds.entries()) {
    now = afterRound(now, scores, index === spentIn)
    seen.push(whyStop(now, step))
  }
  return { seen, now }
}

test('the mean of judges with the same scale stays on it, and of others it is in percent', () => {
  expect(scaleOfJudges([levels, levels])).toEqual({ least: 1, most: 5, isPercent: false })
  expect([meanOfJudges([levels], [4]), meanOfJudges([levels, levels], [4, 5]), meanOfJudges([levels, levels, levels], [5, 5, 4])]).toEqual(['4', '4.5', '4.66'])
  expect(scaleOfJudges([levels, program])).toEqual({ least: 0, most: 100, isPercent: true })
  // the worst level is 0 percent of its scale, and not 20
  expect([meanOfJudges([levels, program], [1, 0]), meanOfJudges([levels, program], [5, 1]), meanOfJudges([levels, program], [4, 1])]).toEqual(['0', '100', '87.5'])
  expect(scaleOfJudges([program, model('yes_no')])).toEqual({ least: 0, most: 1, isPercent: false })
})

test('it stops when an answer is good enough', () => {
  expect(play([['3.8', '4.1'], ['3.5', '4.6']]).seen).toEqual([null, 'good'])
  expect(play([['4.5']]).seen).toEqual(['good'])
})

test('it stops when two rounds bring nothing, and an answer that is as good is no gain', () => {
  expect(play([['4'], ['4.1'], ['4.1'], ['4.1']]).seen).toEqual([null, null, null, 'no_gain'])
  expect(play([['4'], ['3'], ['4.2'], ['1'], ['1']], { ...STEP, max: 50 }).seen).toEqual([null, null, null, null, 'no_gain'])
  expect(play([['4'], ['3']], { ...STEP, without_gain: 1 } as never).seen).toEqual([null, 'no_gain'])
})

test('it stops at the most answers and at the budget, and good enough comes before both', () => {
  expect(play([['1', '2'], ['3', '3.5'], ['4', '4.1']]).seen).toEqual([null, null, 'most'])
  expect(play([['1', null]], STEP, 0).seen).toEqual(['budget'])
  expect(play([['4.8', null]], STEP, 0).seen).toEqual(['good'])
  expect(play([['1', '2'], ['3', '3.5'], ['4', '5']]).seen).toEqual([null, null, 'good'])
})

test('an answer without a score counts as made and is no gain', () => {
  const { seen, now } = play([[null, null], [null, '2']])
  expect(seen).toEqual([null, null])
  expect(now).toEqual({ made: 4, best: '2', withoutGain: 0, isSpent: false })
  expect(play([[null, null], [null, null]]).seen).toEqual([null, 'no_gain'])
})

test('the last round has no more answers than are left', () => {
  expect([sizeOfRound(NO_ROUNDS, STEP), sizeOfRound({ ...NO_ROUNDS, made: 5 }, STEP)]).toEqual([2, 1])
})
