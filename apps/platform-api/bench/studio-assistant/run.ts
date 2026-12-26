#!/usr/bin/env bun
/**
 * Measures Studio's assistant with a real model on the 30 descriptions of this folder, and prints the tables for the issue:
 *
 *   ANTHROPIC_API_KEY=... TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres \
 *     bun apps/platform-api/bench/studio-assistant/run.ts --model claude-opus-5-6
 *
 * It makes a throwaway database beside the one that TEST_DATABASE_URL names, as the integration tests do, so that one is never staging's.
 *
 *   --only refunds,holiday   some descriptions, or a whole kind: short, long, gaps
 *   --at-once 3              how many at the same time
 *   --most-usd 30            begins no further description once this was spent
 *   --thinking medium        how much the model thinks: off, low, medium, high
 *   --keep <folder>          writes each conversation, each proposal with what the check said, and each draft into the folder
 *   --prices 4,20,0.2,5      US dollars for a million tokens: in, out, and in from the cache and into it. For a model that the program does not know
 *   --address https://...    another address with the API of Anthropic
 *   --kind openai-compatible --key OTHER_API_KEY   another kind of vendor (docs/agents/models.md) and the variable with its key
 *
 * It ends with 1 when a target of the plan is missed or not everything was measured, and with 2 when it could not begin.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { networkSettings, openNetwork } from '@nexgile/agent-runtime/http'
import { createModelClient, localSecrets, readModelSettings } from '@nexgile/agent-runtime/models'
import { testDatabaseReachable } from '@nexgile/db/src/testing.ts'
import { isPostgresUrl } from '@nexgile/db/src/url.ts'
import { assistantWorld } from '../../src/studio/assistant/__tests__/assistant-world.ts'
import { DESCRIPTIONS } from './descriptions.ts'
import { isMet, measureAssistant, sayMeasured, sayMeasurement, type Measured } from './measure.ts'

const text = (value?: string) => ({ type: 'string' as const, ...(value !== undefined && { default: value }) })
const { values } = parseArgs({ options: { model: text('claude-opus-5-6'), only: text(), 'at-once': text('3'), 'most-usd': text('30'), thinking: text('medium'), keep: text(), prices: text(), address: text(), kind: text('anthropic'), key: { type: 'string', default: 'ANTHROPIC_API_KEY' } } })

const [input, output, cacheRead, cacheWrite] = values.prices?.split(',') ?? []
const reading = readModelSettings({
  connections: { vendor: { kind: values.kind, key: { env: values.key }, ...(values.address !== undefined && { address: values.address }) } },
  areas: { studio: { main: { connection: 'vendor', model: values.model, thinking: values.thinking, ...(values.prices !== undefined && { prices: { input, output, ...(cacheRead && { cacheRead }), ...(cacheWrite && { cacheWrite }) } }) } } },
})
const names = values.only?.split(',') ?? []
const unknown = names.filter((name) => !DESCRIPTIONS.some(({ id, kind }) => id === name || kind === name))
const descriptions = DESCRIPTIONS.filter(({ id, kind }) => names.length === 0 || names.includes(id) || names.includes(kind))
const [atOnce, mostUsd] = [Number(values['at-once']), Number(values['most-usd'])]
const database = process.env.TEST_DATABASE_URL ?? ''
const isOwn = isPostgresUrl(database) && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(database).hostname)
const wrong = !reading.ok
  ? reading.problems.map(({ field, message }) => `${field}: ${message}`).join('\n')
  : unknown.length > 0
    ? `There is no description ${unknown.join(', ')}.`
    : !Number.isInteger(atOnce) || atOnce < 1
      ? '--at-once has to be a whole number from 1.'
      : !(mostUsd > 0)
        ? '--most-usd has to be a number above 0.'
        : !process.env[values.key]
          ? `${values.key} is not set. Only a key of your own counts, never one of a customer.`
          : !isOwn
            ? 'TEST_DATABASE_URL has to name a PostgreSQL on this machine (docs/cloud/database.md).'
            : !(await testDatabaseReachable())
              ? 'The PostgreSQL that TEST_DATABASE_URL names does not answer.'
              : null
if (wrong !== null || !reading.ok) {
  console.error(wrong)
  process.exit(2)
}

function keep(folder: string, { id, conversation, proposals, draft }: Measured): void {
  const files = [
    ['conversation.md', conversation.map(({ role, text, questions }) => `## ${role}\n\n${text}${questions ? `\n\n\`\`\`json\n${JSON.stringify(questions, null, 2)}\n\`\`\`` : ''}\n`).join('\n')],
    ['proposals.md', proposals.map(({ input, text }, index) => `## Proposal ${index + 1}\n\n${text}\n\n\`\`\`json\n${JSON.stringify(input, null, 2)}\n\`\`\`\n`).join('\n')],
    ['findings.json', `${JSON.stringify(draft?.check ?? null, null, 2)}\n`],
    ...(draft?.files ?? []).flatMap(({ path, content }) => (content === null ? [] : [[`package/${path}`, content]])),
  ] as Array<[string, string]>
  for (const [path, content] of files) {
    mkdirSync(dirname(join(folder, id, path)), { recursive: true })
    writeFileSync(join(folder, id, path), content)
  }
}

const secrets = localSecrets(process.env, process.cwd())
const world = await assistantWorld('assistant-measure', { withoutLimits: true })
const measured = await measureAssistant({
  world,
  model: createModelClient({
    settings: () => reading.settings,
    secrets,
    network: await openNetwork({ settings: networkSettings.parse({}), secret: (place) => secrets.read(place), readFile: (path) => Bun.file(path).text() }),
    reserveTested: () => Promise.resolve(false),
    stops: { covering: () => Promise.resolve(null) },
    tell: () => Promise.resolve(),
    clock: systemClock,
  }),
  areaId: 'studio',
  role: 'main',
  descriptions,
  atOnce,
  mostUsd,
  tell(one) {
    console.log(sayMeasured(one))
    if (values.keep !== undefined) keep(values.keep, one)
  },
}).finally(() => world.close())
console.log(`\n${sayMeasurement(measured, new Date().toISOString().slice(0, 10))}`)
process.exit(isMet(measured) ? 0 : 1)
