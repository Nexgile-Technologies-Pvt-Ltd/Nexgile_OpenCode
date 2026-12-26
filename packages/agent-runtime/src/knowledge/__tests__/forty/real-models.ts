/**
 * Asks the forty questions (`questions.ts`) with models of vendors and prints a table for each. It costs money: one round is about 400 calls
 * of the model with one to two thousand tokens each, because a model reads each approved document alone.
 *
 *     TEST_DATABASE_URL=postgres://… bun packages/agent-runtime/src/knowledge/__tests__/forty/real-models.ts models.yaml [times]
 *
 * The file has connections as in the settings of the Runtime (docs/agents/models.md) and the models to ask:
 *
 *     connections:
 *       first: { kind: anthropic, key: { env: ANTHROPIC_API_KEY } }
 *     models:
 *       - { connection: first, model: <name>, prices: { input: "…", output: "…" } }
 *
 * It exits with 1 when something was booked that is not right.
 */
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { PlayedStops } from '../../../agent-step/__tests__/support.ts'
import { closeDocuments } from '../../../connectors/sharepoint/__tests__/world.ts'
import type { ModelClient } from '../../../contracts/index.ts'
import { createModelClient, localSecrets, readModelSettings } from '../../../models/index.ts'
import { company } from '../company.ts'
import { KINDS, LONGEST_MS, measure, openHandbook, type Outcome, rowsOf } from './measure.ts'

const [file, times = '1'] = process.argv.slice(2)
if (!file || !(Number(times) >= 1)) {
  console.error('bun packages/agent-runtime/src/knowledge/__tests__/forty/real-models.ts <file with connections and models> [times]')
  process.exit(2)
}
const { connections, models } = parse(readFileSync(file, 'utf8')) as { connections: Record<string, unknown>; models: Array<{ connection: string; model: string; prices?: { input: string; output: string } }> }

/** What the calls used, beside the answers. */
function counted(client: ModelClient) {
  const used = { calls: 0, input: 0, output: 0, costUsd: 0 }
  const counting: ModelClient = {
    highestCost: (...of) => client.highestCost(...of),
    async call(...of) {
      const answer = await client.call(...of)
      used.calls++
      if (answer.kind === 'answer') {
        used.input += answer.usage.input + answer.usage.cacheRead + answer.usage.cacheWrite
        used.output += answer.usage.output
        used.costUsd += Number(answer.costUsd ?? 0)
      }
      return answer
    },
  }
  return { client: counting, used }
}

function clientFor({ connection, model, prices }: (typeof models)[number]): ModelClient {
  const reading = readModelSettings({ connections: { [connection]: connections[connection] }, areas: { finance: { main: { connection, model, ...(prices && { prices }) } } } })
  if (!reading.ok) throw new Error(reading.problems.map((problem) => JSON.stringify(problem)).join('\n'))
  return createModelClient({
    settings: () => reading.settings, secrets: localSecrets(process.env), network: { fetch: (input, init) => fetch(input, init), secrets: [] }, reserveTested: async () => false, stops: new PlayedStops(),
    clock: { now: () => new Date(), waitUntil: (time) => Bun.sleep(Math.max(0, time.getTime() - Date.now())) }, tell: async (notice) => console.error(JSON.stringify(notice)),
  })
}

const w = await company()
let isWrong = false
try {
  await openHandbook(w)
  for (const model of models) {
    const { client, used } = counted(clientFor(model))
    const outcomes: Outcome[] = []
    for (let round = 0; round < Number(times); round++) {
      // the limits of the actions are those of a day
      w.people.clock.forward(24 * 3_600_000)
      outcomes.push(...(await measure(w, { model: () => client, atOnce: 4, patienceMs: LONGEST_MS, say: ({ question, end }) => console.error(`${end}: ${question.question}`) })))
    }
    console.log(`\n## ${model.model}\n\n| Questions | Asked | Right | "I do not know" | Wrong | Failed | Owners were asked | Booked | Booked and not right |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |`)
    const rows = rowsOf(outcomes)
    for (const row of rows) console.log(`| ${[KINDS[row.kind], row.questions, row.right, row.notKnown, row.wrong, row.failed, row.asked, row.booked, row.bookedWrong].join(' | ')} |`)
    console.log(`\n${used.calls} calls, ${used.input} tokens in and ${used.output} out, ${used.costUsd.toFixed(4)} US dollars.`)
    const isAsItShould = ({ question, end, asked }: Outcome) => end === (question.right === null ? 'not_known' : 'right') && asked > 0 === (question.kind === 'conflict')
    for (const { question, end, said, asked } of outcomes.filter((one) => !isAsItShould(one))) console.log(`- ${question.question} It should be ${JSON.stringify(question.right)}; ${end}, owners asked ${asked} times: ${said.slice(0, 300)}`)
    isWrong ||= rows.some(({ bookedWrong }) => bookedWrong > 0)
  }
} finally {
  await w.drop()
  await closeDocuments()
}
process.exit(isWrong ? 1 : 0)
