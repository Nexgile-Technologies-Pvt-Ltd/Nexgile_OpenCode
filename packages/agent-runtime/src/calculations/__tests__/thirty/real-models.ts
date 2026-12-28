/**
 * Asks the thirty questions (`questions.ts`) with models of vendors, once with the tool `calculate` and once without it, and prints a table for
 * each. It costs money: one round is about 100 calls of the model, and eight of the questions come with a table of 5,000 rows.
 *
 *     TEST_DATABASE_URL=postgres://… bun packages/agent-runtime/src/calculations/__tests__/thirty/real-models.ts models.yaml
 *
 * What stands in the file: ../../../models/__tests__/asked-models.ts. The programs of a model run in gVisor boxes alone, so Docker has to be
 * there with `runsc` and the image of the box (docs/agents/sealed-box.md). It exits with 1 when an agent with the tool has fewer than 29 right.
 */
import { BoxKeeper, DockerBoxes } from '../../../box/index.ts'
import { askedModels } from '../../../models/__tests__/asked-models.ts'
import { CalculatingWorld } from '../world.ts'
import { measure, tableOfOutcomes } from './measure.ts'

const ENOUGH = 29
const [file] = process.argv.slice(2)
if (!file) {
  console.error('bun packages/agent-runtime/src/calculations/__tests__/thirty/real-models.ts <file with connections and models>')
  process.exit(2)
}

const limits = { seconds: 60, memory: 512 * 1024 ** 2, processes: 64, disk: 100 * 1024 ** 2, output: 1024 ** 2, files: 100 }
const maker = new DockerBoxes({ address: 'unix:///var/run/docker.sock', gvisor: 'runsc', image: process.env.NEXGILE_IMAGE_AGENT_BOX || 'nexgile/agent-box:dev', installation: `thirty-${process.pid}`, limits, processors: 1 })
const keeper = new BoxKeeper({ maker, clock: { now: () => new Date() }, limits, most: 2, warm: 1, waitMs: 60_000, log: { info: () => {}, warn: () => {} } })
keeper.start()
for (const end = Date.now() + 60_000; keeper.state.way === null && Date.now() < end; ) await Bun.sleep(100)
if (keeper.state.way !== 'gvisor') {
  console.error(`No gVisor box works here: ${keeper.state.why}`)
  await keeper.stop()
  process.exit(2)
}

const c = await CalculatingWorld.open()
c.w.outside.boxes = { run: (call) => keeper.run(call), state: async () => keeper.state }
let isEnough = true
try {
  for (const withCode of [true, false]) {
    for (const { name, client, used } of askedModels(file)) {
      const outcomes = await measure(c, { withCode, model: () => client, patienceMs: 300_000, say: ({ question, isRight }) => console.error(`${isRight ? 'right' : 'wrong'}: ${question.question.slice(0, 120)}`) })
      console.log(`\n## ${name}, ${withCode ? 'with' : 'without'} the tool\n\n${tableOfOutcomes(outcomes)}\n\n${used.calls} calls, ${used.input} tokens in and ${used.output} out, ${used.costUsd.toFixed(4)} US dollars.`)
      for (const { question, said } of outcomes.filter(({ isRight }) => !isRight)) console.log(`- ${question.question.slice(0, 200)} It should be ${question.right}: ${said.slice(0, 300)}`)
      if (withCode) isEnough &&= outcomes.filter(({ isRight }) => isRight).length >= ENOUGH
    }
  }
} finally {
  await c.w.drop()
  await keeper.stop()
}
process.exit(isEnough ? 0 : 1)
