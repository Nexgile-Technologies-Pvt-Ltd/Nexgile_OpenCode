/**
 * Asks the sixty questions about tables (DAT-5), and the ten without an answer, with models of vendors, and prints a table for each. It costs money: one round
 * is about 150 calls of the model.
 *
 *     TEST_DATABASE_URL=postgres://… bun apps/agent-runtime/src/__tests__/sixty/real-models.ts models.yaml
 *
 * What stands in the file: packages/agent-runtime/src/models/__tests__/asked-models.ts. It exits with 1 when a model has fewer than 54 of the 60 right, or
 * answers one of the ten.
 */
import { readFileSync } from 'node:fs'
import { stringify, parse } from 'yaml'
import { figuresClock, figuresIn, FiguresWorld } from '../figures-world.ts'
import { createInstallation } from '../test-program.ts'
import { measureFigures, tableOfFigures } from './measure.ts'

const ENOUGH = 54
const [file] = process.argv.slice(2)
if (!file) {
  console.error('bun apps/agent-runtime/src/__tests__/sixty/real-models.ts <file with connections and models>')
  process.exit(2)
}
const { connections, models } = parse(readFileSync(file, 'utf8')) as { connections: Record<string, unknown>; models: Array<{ connection: string; model: string }> }
const world = await FiguresWorld.open({ orders: 1200 })
let isEnough = true
try {
  for (const main of models) {
    const t = await createInstallation((text) => world.settingsWith(text, stringify({ models: { connections, areas: { finance: { main } } } })))
    try {
      const program = await t.start({ fetch: (url, init) => fetch(url, init), clock: figuresClock(), env: { ...process.env, ...world.env } })
      await figuresIn(program)
      const outcomes = await measureFigures(() => program, world, { patienceMs: 300_000, say: ({ asks, isRight }) => console.error(`${isRight ? 'right' : 'wrong'}: ${asks}`) })
      console.log(`\n## ${main.model}\n\n${tableOfFigures(outcomes)}\n`)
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
