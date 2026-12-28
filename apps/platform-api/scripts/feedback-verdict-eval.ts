#!/usr/bin/env bun
/**
 * Asks a real model what each of the 25 examples beside the skill Triage feedback is (FDB-1), and prints the tables for
 * the issue: how many answers are right, and what 100 messages cost.
 *
 *   ANTHROPIC_API_KEY=... bun apps/platform-api/scripts/feedback-verdict-eval.ts --model claude-haiku-5-5
 *
 * The prompts are those of the job `theme_verdict`. In the product the runner adds its own instructions to each, which
 * cost a little more. The six examples that the dates decide are not asked.
 *
 *   --only "Apple Pay"       the examples whose message has these words
 *   --at-once 3              how many at the same time (5)
 *   --prices 0.10,0.50       US dollars for a million tokens, in and out, for a model that the program does not know
 *   --address https://...    another address with the API of Anthropic
 *   --kind openai-compatible --key OTHER_API_KEY   another kind of vendor, and the variable with its key
 *   --show                   prints each answer too
 *
 * It ends with 1 when a target of the plan is missed, and with 2 when it could not begin.
 */
import { parseArgs } from 'node:util'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { networkSettings, openNetwork } from '@nexgile/agent-runtime/http'
import { createModelClient, localSecrets, readModelSettings } from '@nexgile/agent-runtime/models'
import { VERDICT_EXAMPLES } from '@nexgile/spec-model/skills/examples/feedback-verdicts'
import { isMet, measureVerdicts, sayMeasurement, type Asked } from './lib/feedback-verdicts.ts'

const { values } = parseArgs({
  options: {
    model: { type: 'string', default: 'claude-haiku-5-5' },
    only: { type: 'string' },
    'at-once': { type: 'string', default: '5' },
    prices: { type: 'string' },
    address: { type: 'string' },
    kind: { type: 'string', default: 'anthropic' },
    key: { type: 'string', default: 'ANTHROPIC_API_KEY' },
    show: { type: 'boolean', default: false },
  },
})
const [input, output] = values.prices?.split(',') ?? []
const reading = readModelSettings({
  connections: { vendor: { kind: values.kind, key: { env: values.key }, ...(values.address === undefined ? {} : { address: values.address }) } },
  areas: { feedback: { main: { connection: 'vendor', model: values.model, ...(input && output ? { prices: { input, output } } : {}) } } },
})
const examples = VERDICT_EXAMPLES.filter((e) => values.only === undefined || e.text.toLowerCase().includes(values.only.toLowerCase()))
const atOnce = Number(values['at-once'])
const wrong = !reading.ok
  ? reading.problems.map(({ field, message }) => `${field}: ${message}`).join('\n')
  : examples.length === 0
    ? `No example has the words ${values.only}.`
    : !Number.isInteger(atOnce) || atOnce < 1
      ? '--at-once has to be a whole number from 1.'
      : !process.env[values.key]
        ? `${values.key} is not set. Only a key of your own counts, never one of a customer.`
        : null
if (wrong !== null || !reading.ok) {
  console.error(wrong)
  process.exit(2)
}

const secrets = localSecrets(process.env, process.cwd())
const model = createModelClient({
  settings: () => reading.settings,
  secrets,
  network: await openNetwork({ settings: networkSettings.parse({}), secret: (place) => secrets.read(place), readFile: (path) => Bun.file(path).text() }),
  reserveTested: () => Promise.resolve(false),
  stops: { covering: () => Promise.resolve(null) },
  tell: () => Promise.resolve(),
  clock: systemClock,
})

async function ask(prompt: string): Promise<Asked> {
  const answer = await model.call({ areaId: 'feedback', releaseDigest: 'feedback-verdict-eval', role: 'main', instructions: 'Do what the message asks.', messages: [{ role: 'user', text: prompt }], tools: [], maxOutputTokens: 4000 })
  const used = { costUsd: answer.costUsd === null ? null : Number(answer.costUsd), inputTokens: (answer.usage?.input ?? 0) + (answer.usage?.cacheRead ?? 0) + (answer.usage?.cacheWrite ?? 0), outputTokens: answer.usage?.output ?? 0 }
  if (answer.kind === 'failed') return { text: null, problem: `${answer.code}: ${answer.message}`, ...used }
  return { text: answer.message.text, ...(answer.ended === 'length' ? { problem: 'the answer was cut' } : {}), ...used }
}

const measured = await measureVerdicts({
  ask,
  examples,
  atOnce,
  tell(one) {
    console.log(`${one.right ? 'right' : 'WRONG'}  ${one.example.verdict.padEnd(10)}  ${one.example.text.slice(0, 80)}${one.wrong ? `  (${one.wrong})` : ''}`)
    if (values.show && one.said) console.log(`       ${one.said.sentence}${one.said.question ? ` ${one.said.question}` : ''}`)
  },
})
console.log(`\n${sayMeasurement(measured, values.model)}`)
process.exit(isMet(measured) ? 0 : 1)
