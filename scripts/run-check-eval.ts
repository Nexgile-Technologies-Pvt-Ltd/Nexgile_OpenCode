#!/usr/bin/env bun
/**
 * Asks a real model to check six small changes with twelve planted mistakes, and the same six without them (CWK-3), and prints the table
 * for the issue: how many it finds, how often it stops a change that is right, and what a check costs.
 *
 *   ANTHROPIC_API_KEY=... bun scripts/run-check-eval.ts --model claude-sonnet-5-6
 *
 * It asks as a cloud run does (`packages/server-core/src/threads/run-check.ts`): the same instructions, and the same three things that read.
 * Each change is in a repository of its own in the folder for temporary files, which is removed again.
 *
 *   --only SHOP-7            one of the changes
 *   --prices 0.10,0.50       US dollars for a million tokens, in and out, for a model that the program does not know
 *   --address https://...    another address with the API of Anthropic
 *   --kind openai-compatible --key OTHER_API_KEY   another kind of vendor, and the variable with its key
 *   --show                   prints each finding too
 *
 * It ends with 1 when a target of the plan is missed, and with 2 when it could not begin.
 */
import { parseArgs } from 'node:util'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { networkSettings, openNetwork } from '@nexgile/agent-runtime/http'
import { createModelClient, localSecrets, readModelSettings } from '@nexgile/agent-runtime/models'
import { RUN_CHECK_CASES } from '../packages/server-core/src/threads/__fixtures__/run-check-cases.ts'
import { isMet, measureRunCheck, sayMeasurement } from '../packages/server-core/src/threads/__fixtures__/run-check-measure.ts'

const { values } = parseArgs({
  options: {
    model: { type: 'string', default: 'claude-sonnet-5-6' },
    only: { type: 'string' },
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
  areas: { check: { main: { connection: 'vendor', model: values.model, ...(input && output ? { prices: { input, output } } : {}) } } },
})
const changes = RUN_CHECK_CASES.filter(change => values.only === undefined || change.key === values.only)
const wrong = !reading.ok
  ? reading.problems.map(({ field, message }) => `${field}: ${message}`).join('\n')
  : changes.length === 0
    ? `There is no change ${values.only}. They are: ${RUN_CHECK_CASES.map(change => change.key).join(', ')}.`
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
  network: await openNetwork({ settings: networkSettings.parse({}), secret: place => secrets.read(place), readFile: path => Bun.file(path).text() }),
  reserveTested: () => Promise.resolve(false),
  stops: { covering: () => Promise.resolve(null) },
  tell: () => Promise.resolve(),
  clock: systemClock,
})

const measured = await measureRunCheck({
  changes,
  async ask({ systemPrompt, prompt, onCost }) {
    const answer = await model.call({ areaId: 'check', releaseDigest: 'run-check-eval', role: 'main', instructions: systemPrompt, messages: [{ role: 'user', text: prompt }], tools: [], maxOutputTokens: 16_000 })
    onCost(Number(answer.costUsd ?? 0))
    if (answer.kind === 'failed') throw new Error(`${answer.code}: ${answer.message}`)
    return answer.message.text
  },
  tell(one) {
    const said = one.result.state === 'checked' ? `${one.result.findings.length} findings` : `not checked (${one.result.why}: ${one.result.note})`
    console.log(`${one.change.key}  ${one.planted ? `two mistakes, ${one.found.length} found` : `no mistakes, ${one.falseStops.length} that stop`}  ${said}`)
    if (values.show && one.result.state === 'checked') for (const finding of one.result.findings) console.log(`    ${finding.weight}  ${finding.file ?? ''}:${finding.line ?? ''}  ${finding.problem}`)
  },
})
console.log(`\n${sayMeasurement(measured, values.model)}`)
process.exit(isMet(measured) ? 0 : 1)
