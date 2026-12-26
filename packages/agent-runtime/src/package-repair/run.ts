#!/usr/bin/env bun
/**
 * Measures how well a real model repairs the 50 broken packages of the safety codes, and prints the table for the issue:
 *
 *   ANTHROPIC_API_KEY=... bun packages/agent-runtime/src/package-repair/run.ts --model claude-haiku-5-5 --prices 0.10,0.50
 *
 * `--only KEY_NOT_UNIQUE` takes the packages of one code, `--at-once 3` fewer at the same time, and `--address` another address with the
 * same API. `--kind openai-compatible --address https://… --key OTHER_API_KEY` asks another vendor, whose key is in that variable. The prices
 * are in US dollars for a million tokens, in and out; without them the list of the program counts, which may not know the model. It ends with 1 when fewer are repaired than the plan asks for (45 of 50), and with 2 when it could not begin.
 */
import { parseArgs } from 'node:util'
import { systemClock } from '../clock/index.ts'
import { networkSettings, openNetwork } from '../http/index.ts'
import { createModelClient, localSecrets, readModelSettings } from '../models/index.ts'
import { goodPackage } from './good-package.ts'
import { BROKEN, measureRepairs, sayMeasured, sayMeasurement, TARGET } from './measure.ts'

const { values } = parseArgs({ options: { model: { type: 'string', default: 'claude-haiku-5-5' }, prices: { type: 'string' }, only: { type: 'string' }, address: { type: 'string' }, kind: { type: 'string', default: 'anthropic' }, key: { type: 'string', default: 'ANTHROPIC_API_KEY' }, 'at-once': { type: 'string', default: '5' } } })
const [input, output] = values.prices?.split(',') ?? []
const reading = readModelSettings({
  connections: { vendor: { kind: values.kind, key: { env: values.key }, ...(values.address === undefined ? {} : { address: values.address }) } },
  areas: { repair: { main: { connection: 'vendor', model: values.model, ...(input && output ? { prices: { input, output } } : {}) } } },
})
const examples = BROKEN.filter(({ code }) => values.only === undefined || code === values.only)
const atOnce = Number(values['at-once'])
const wrong = !reading.ok
  ? reading.problems.map(({ field, message }) => `${field}: ${message}`).join('\n')
  : examples.length === 0
    ? `No package has the code ${values.only}.`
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
const measured = await measureRepairs({
  model: createModelClient({
    settings: () => reading.settings,
    secrets,
    network: await openNetwork({ settings: networkSettings.parse({}), secret: (place) => secrets.read(place), readFile: (path) => Bun.file(path).text() }),
    reserveTested: () => Promise.resolve(false),
    stops: { covering: () => Promise.resolve(null) },
    tell: () => Promise.resolve(),
    clock: systemClock,
  }),
  areaId: 'repair',
  role: 'main',
  base: goodPackage,
  examples,
  atOnce,
  tell: (one) => console.log(sayMeasured(one)),
})
console.log(`\n${sayMeasurement(measured)}`)
process.exit(measured.repaired * TARGET.of >= TARGET.repaired * examples.length ? 0 : 1)
