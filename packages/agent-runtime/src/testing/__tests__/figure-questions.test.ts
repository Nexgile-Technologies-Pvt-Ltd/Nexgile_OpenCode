/** The answers against which a model is held: they are counted without the program, and nothing that is wrong passes for right. */
import { expect, test } from 'bun:test'
import { FIGURE_QUESTIONS, figureModelSays, isRight, isSaid, NO_ANSWERS, seenBy } from '../figure-questions.ts'
import { figureMap, figureRows } from '../figures.ts'

const ROWS = figureRows()

test('there are sixty questions with lines, and ten that nothing answers, each with its own words', () => {
  expect([FIGURE_QUESTIONS.length, NO_ANSWERS.length]).toEqual([60, 10])
  const all = [...FIGURE_QUESTIONS, ...NO_ANSWERS].map(({ asks }) => asks)
  expect(all.filter((asks) => all.some((other) => other !== asks && other.includes(asks)))).toEqual([])
  expect(FIGURE_QUESTIONS.filter(({ right, who = 'finance-lead' }) => right(seenBy(ROWS, who)).length === 0)).toEqual([])
  // what finance knows of 2026 stands in the map, and is counted here in another way
  expect(FIGURE_QUESTIONS[0]!.right(ROWS)).toEqual([[figureMap().numbers!.turnover!.known!.is]])
})
test('a question that says "and" follows another one of the same person, and a second right answer is another one', () => {
  for (const [at, { asks, follows, who }] of FIGURE_QUESTIONS.entries()) expect([asks, follows ?? false, follows ? FIGURE_QUESTIONS[at - 1]!.who === who : true]).toEqual([asks, /^And /.test(asks), true])
  const others = FIGURE_QUESTIONS.filter(({ orRight }) => orRight !== undefined)
  expect(others).toHaveLength(6)
  for (const { asks, right, orRight, who = 'finance-lead' } of others) {
    for (const lines of orRight!(seenBy(ROWS, who))) expect([asks, lines.length > 0, isRight(lines, right(seenBy(ROWS, who)))]).toEqual([asks, true, false])
  }
})
test('a line is right with other columns beside it and with a rounded average, and nothing else is', () => {
  const right = [['DE', '1200.50'], ['AT', '79.0909090909'], [null, '3']]
  expect(isRight([['79.1', 'Austria', 'AT'], ['1200.5', 'DE', null], [null, '3', '9']], right)).toBe(true)
  for (const lines of [[], right.slice(1), [...right, ['CH', '1']], [['DE', '1200.51'], ...right.slice(1)], [['DE', '1200'], ...right.slice(1)], [right[0]!, ['AT', '79.2'], right[2]!], [right[0]!, right[0]!, right[2]!], [right[0]!, right[1]!, ['', '3']]]) expect(isRight(lines, right)).toBe(false)
})
test('an answer that names the right numbers out of a longer list is right, in the numbers of its language, and one that names others is not', () => {
  const months = [['2026-01', '71208.2'], ['2026-04', '64615.67'], ['2026-02', '61644.00']]
  const best = [['2026-01', '71208.20']]
  for (const said of ['January, with **EUR 71,208.20** [source 1].', 'Der Januar mit 71.208,20 EUR.', 'Janvier, avec 71\u202f208,20 euros']) expect([said, isSaid(said, months, best)]).toEqual([said, true])
  for (const said of ['April, with EUR 64,615.67.', 'January was the best one.', '71208', '']) expect([said, isSaid(said, months, best)]).toEqual([said, false])
  // the number alone, without the line in the table
  expect(isSaid('EUR 71,208.20', months.slice(1), best)).toBe(false)
  expect(isSaid('61,644', months, [['61644.00']])).toBe(true)
  expect([isSaid('71,208.2', months, best), isSaid('712,082', months, [['7120820.00']]), isSaid('1,200', [['1200']], [['1200']]), isSaid('12', [['1200']], [['1200']])]).toEqual([true, false, true, false])
  expect([isSaid('Hafen GmbH', [['Hafen GmbH']], [['Hafen GmbH']]), isSaid('', [], [])]).toEqual([false, false])
})
test('the made-up model asks, puts its question right, and then answers', () => {
  const { asks, first, query } = FIGURE_QUESTIONS.find((one) => one.first !== undefined)!
  expect([0, 1, 2].map((answers) => figureModelSays(`In the shop: ${asks}`, answers))).toEqual([{ query: first! }, { query }, { text: 'Here it is [source 1].' }])
  expect(figureModelSays('How is the weather?', 0)).toBeNull()
})
