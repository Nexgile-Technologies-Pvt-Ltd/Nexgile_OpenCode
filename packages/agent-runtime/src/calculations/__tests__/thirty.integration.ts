/**
 * Thirty questions with numbers (SBX-3): an agent that writes the right program says the right number, also about a table with 5,000 rows
 * that it reads only in part. What a model of a vendor makes of them, with the tool and without it, is measured by `thirty/real-models.ts`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { ScriptedModel } from '../../testing/index.ts'
import { measure, tableOfOutcomes } from './thirty/measure.ts'
import { QUESTIONS } from './thirty/questions.ts'
import { CalculatingWorld, code, over } from './world.ts'

setDefaultTimeout(120_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())

test('each program gives the answer that is worked out another way, and the agent says what it printed', async () => {
  expect(QUESTIONS).toHaveLength(30)
  const outcomes = await measure(c, {
    withCode: true,
    model: ({ program }) => new ScriptedModel([code(program), ({ messages }) => {
      const heard = messages.at(-1)!
      const printed = heard.role === 'tool' ? /output of your program[^>]*>\s*([^]*?)\s*<\//.exec(heard.text)?.[1] : undefined
      return over((printed ?? 'nothing').replaceAll('&#34;', '"').replaceAll('&#38;', '&').replaceAll('&amp;', '&'))
    }]),
  })
  expect(outcomes.filter(({ isRight }) => !isRight).map(({ question, said }) => ({ question: question.question.slice(0, 80), right: question.right, said }))).toEqual([])
  expect(outcomes.every(({ programs }) => programs === 1)).toBe(true)
  expect(tableOfOutcomes(outcomes)).toContain('| All | 30 | 30 | 30 |')
})
