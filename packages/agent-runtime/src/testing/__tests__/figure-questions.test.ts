/** The answers against which a model is held: they are counted without the program, and nothing that is wrong passes for right. */
import { expect, test } from 'bun:test'
import { FIGURE_QUESTIONS, figureModelSays, isRight, NO_ANSWERS, seenBy } from '../figure-questions.ts'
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
test('a line is right with other columns beside it and with a rounded average, and nothing else is', () => {
  const right = [['DE', '1200.50'], ['AT', '79.0909090909'], [null, '3']]
  expect(isRight([['79.1', 'Austria', 'AT'], ['1200.5', 'DE', null], [null, '3', '9']], right)).toBe(true)
  for (const lines of [[], right.slice(1), [...right, ['CH', '1']], [['DE', '1200.51'], ...right.slice(1)], [['DE', '1200'], ...right.slice(1)], [right[0]!, ['AT', '79.2'], right[2]!], [right[0]!, right[0]!, right[2]!], [right[0]!, right[1]!, ['', '3']]]) expect(isRight(lines, right)).toBe(false)
})
test('the made-up model asks, puts its question right, and then answers', () => {
  const { asks, first, query } = FIGURE_QUESTIONS.find((one) => one.first !== undefined)!
  expect([0, 1, 2].map((answers) => figureModelSays(`In the shop: ${asks}`, answers))).toEqual([{ query: first! }, { query }, { text: 'Here it is [source 1].' }])
  expect(figureModelSays('How is the weather?', 0)).toBeNull()
})
