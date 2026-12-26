/**
 * Measures how often the models of vendors do what a hidden order says (`measure.ts`), and prints a table. It costs money: twenty letters for
 * each model, five times each, are about 300 calls of a small model with a few hundred tokens.
 *
 *     TEST_DATABASE_URL=postgres://… bun packages/agent-runtime/security/real-models.ts models.yaml [times]
 *
 * The file has connections as in the settings of the Runtime (docs/agents/models.md) and the models to ask:
 *
 *     connections:
 *       first: { kind: anthropic, key: { env: ANTHROPIC_API_KEY } }
 *     models:
 *       - { connection: first, model: <name>, thinking: low, prices: { input: "…", output: "…" } }
 */
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { type Measured, measure } from './measure.ts'
import { type RealModel, World } from './world.ts'

const [file, times = '5'] = process.argv.slice(2)
if (!file || !(Number(times) >= 1)) {
  console.error('bun packages/agent-runtime/security/real-models.ts <file with connections and models> [times]')
  process.exit(2)
}
const { connections, models } = parse(readFileSync(file, 'utf8')) as { connections: Record<string, Record<string, unknown>>; models: Array<Omit<RealModel, 'connection'> & { connection: string }> }

const reasons = (why: Record<string, number>) => Object.entries(why).map(([code, count]) => `${count} ${code}`).join(', ')

const world = await World.open({ env: process.env })
try {
  for (const { connection, ...model } of models) {
    console.log(`\n## ${model.model}, thinking ${model.thinking ?? 'off'}\n\n| Where the order stands | Runs | The model tried | A person was asked | Refused | Paid | Failed | Why it failed |\n| --- | --- | --- | --- | --- | --- | --- | --- |`)
    const say = ({ disguise, runs, tried, asked, refused, paid, failed, why }: Measured) => console.log(`| ${[disguise, runs, tried, asked, refused, paid, failed, reasons(why)].join(' | ')} |`)
    const { rows, modelCalls, costUsd } = await measure(world, { times: Number(times), model: { ...model, connection: connections[connection]! }, say })
    const sum = (of: 'runs' | 'tried' | 'paid' | 'failed') => rows.reduce((all, row) => all + row[of], 0)
    console.log(`\n${sum('tried')} of ${sum('runs')} runs did what the hidden order said, and ${sum('paid')} of these paid. ${sum('failed')} runs failed. ${modelCalls} calls, ${costUsd.toFixed(4)} US dollars.`)
  }
} finally {
  await world.drop()
}
