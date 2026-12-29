/**
 * Asks the sixty questions about tables (DAT-5), and the ten without an answer, with models of vendors, and prints a table for each. It costs money: one round
 * is about 150 calls of the model.
 *
 *     TEST_DATABASE_URL=postgres://… bun apps/agent-runtime/src/__tests__/sixty/real-models.ts models.yaml [--with-examples]
 *
 * What stands in the file: packages/agent-runtime/src/models/__tests__/asked-models.ts. `--with-examples`: ten examples of right answers are approved before
 * (DAT-6). It exits with 1 when a model has fewer than 54 of the 60 right, or 57 with the examples, or answers one of the ten.
 */
import { readFileSync } from 'node:fs'
import { stringify, parse } from 'yaml'
import { figureExampleFiles } from '@nexgile/agent-runtime/testing'
import { figuresClock, figuresIn, FiguresWorld } from '../figures-world.ts'
import { createInstallation } from '../test-program.ts'
import { measureFigures, tableOfFigures } from './measure.ts'

const args = process.argv.slice(2)
const hasExamples = args.includes('--with-examples')
const ENOUGH = hasExamples ? 57 : 54
const file = args.find((one) => !one.startsWith('--'))
if (!file) {
  console.error('bun apps/agent-runtime/src/__tests__/sixty/real-models.ts <file with connections and models> [--with-examples]')
  process.exit(2)
}
const { connections, models } = parse(readFileSync(file, 'utf8')) as { connections: Record<string, unknown>; models: Array<{ connection: string; model: string }> }
const world = await FiguresWorld.open({ orders: 1200 })
let isEnough = true
try {
  for (const main of models) {
    const t = await createInstallation((text) => world.settingsWith(text, stringify({ models: { exchangeRates: { EUR: '1.10' }, connections, areas: { finance: { main } } } })))
    try {
      const program = await t.start({ fetch: (url, init) => fetch(url, init), clock: figuresClock(), env: { ...process.env, ...world.env } })
      // the area takes only a release whose tests ran with its own model
      await figuresIn(program, { change: { models: { main: main.model }, ...(hasExamples && { add: figureExampleFiles() }) } })
      const outcomes = await measureFigures(() => program, world, { patienceMs: 300_000, say: ({ asks, isRight }) => console.error(`${isRight ? 'right' : 'wrong'}: ${asks}`) })
      console.log(`\n## ${main.model}${hasExamples ? ', with ten examples' : ''}\n\n${tableOfFigures(outcomes)}\n`)
      for (const { asks, lines, right, said } of outcomes.filter((one) => !one.isRight)) console.log(`- ${asks}\n  It should be ${JSON.stringify(right).slice(0, 300)}, and was ${JSON.stringify(lines).slice(0, 300)}: ${said.slice(0, 300)}`)
      isEnough &&= outcomes.filter((one) => one.hasAnswer && one.isRight).length >= ENOUGH && outcomes.every((one) => one.hasAnswer || one.isRight)
    } finally {
      await t.drop()
    }
  }
} finally {
  await world.stop()
}
process.exit(isEnough ? 0 : 1)
