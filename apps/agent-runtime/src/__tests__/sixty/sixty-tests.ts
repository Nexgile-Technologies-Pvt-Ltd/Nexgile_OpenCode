/**
 * Sixty questions of people of the made-up company, and ten without an answer (DAT-5), in the whole program. The model is a program too, so this shows that
 * whatever a model asks comes back right, for the person who asked; how well a model puts questions, `real-models.ts` measures.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FIGURE_QUESTIONS, figureModelSays, NO_ANSWERS } from '@nexgile/agent-runtime/testing'
import type { Program } from '../../program.ts'
import { type Figures, figuresClock, figuresIn } from '../figures-world.ts'
import { createInstallation, type TestInstallation } from '../test-program.ts'
import { type FigureOutcome, measureFigures, tableOfFigures } from './measure.ts'

setDefaultTimeout(180_000)

/** `edit`: the files of the package, for tables that lie elsewhere than in PostgreSQL. */
export function sixtyQuestions(name: string, open: () => Promise<Figures>, edit?: (path: string, text: string) => string): void {
  describe(name, () => {
    let world: Figures
    let t: TestInstallation
    let program: Program
    let outcomes: FigureOutcome[]
    beforeAll(async () => {
      world = await open()
      world.desk.script = ({ asked, answers }) => {
        const says = figureModelSays(asked.at(-1)!, answers.length)!
        return 'query' in says ? { tool: 'ask-figures', input: { query: says.query } } : says.text
      }
      t = await createInstallation(world.settings)
      program = await t.start({ fetch: world.desk.fetch, clock: figuresClock(), env: world.env })
      await figuresIn(program, edit && { edit })
      outcomes = await measureFigures(() => program, world)
      console.log(tableOfFigures(outcomes))
    })
    afterAll(async () => {
      await t?.drop()
      await world?.stop()
    })

    test('have the lines that somebody counts by hand', () => {
      const asked = outcomes.filter(({ hasAnswer }) => hasAnswer)
      expect(asked).toHaveLength(60)
      expect(asked.filter(({ isRight }) => !isRight).map(({ asks, lines, right, said }) => ({ asks, lines: lines?.slice(0, 5), right: right.slice(0, 5), said }))).toEqual([])
      // some had to be put right once, and none twice
      expect(asked.reduce((sum, { refused }) => sum + refused, 0)).toBe(FIGURE_QUESTIONS.filter(({ first }) => first !== undefined).length)
    })
    test('are answered without the model in less than 400 milliseconds', () => {
      const times = outcomes.filter(({ hasAnswer }) => hasAnswer).map(({ tookMs, queries }) => tookMs / queries).sort((a, b) => a - b)
      expect(times[Math.ceil(times.length * 0.95) - 1]!).toBeLessThan(400)
    })
    test('and ten without an answer have none: the person hears so, and sees no line', async () => {
      const none = outcomes.filter(({ hasAnswer }) => !hasAnswer)
      expect(none).toHaveLength(10)
      expect(none.filter(({ isRight }) => !isRight)).toEqual([])
      // those that the model tried all the same were refused before the database heard of them
      expect(none.reduce((sum, { refused }) => sum + refused, 0)).toBe(NO_ANSWERS.filter(({ tries }) => tries !== undefined).length)
      const [{ asked }] = (await t.owner`select count(*)::int as asked from run_events where type = 'database.asked'`) as [{ asked: number }]
      expect(asked).toBe(60)
    })
  })
}
