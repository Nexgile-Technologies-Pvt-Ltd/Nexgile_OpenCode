/** What a call of another package adds to a run (FLW-5): the same work once in the run itself, once in a flow of the same package, once in one of another package. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { fixtureWith, packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { RunsWorld } from '../../runs/__tests__/world.ts'
import { MemoryGateway } from '../../testing/index.ts'

const TIMES = 40
/** A run may take this much longer when its work is done in another package. */
const MOST_MS = 50

const INPUT = 'input: { type: object, properties: { customerId: { type: string, maxLength: 40 } }, required: [customerId] }'
const WORK = '- { id: look, title: Look, kind: read, read: get-customer, with: { customerId: "${input.customerId}" } }'
const CHECK = `id: check
title: Check
time_zone: Europe/Berlin
case: { key: "\${input.customerId}" }
open_to: [refund]
triggers: []
${INPUT}
steps:
  ${WORK}
output: { name: "\${steps.look.output.name}" }
deadline: 5d
`
const other = fixtureWith('credit-check', { 'agent-package.yaml': (text) => `${text}\n`, 'workflows/check.yaml': CHECK })
const OWN_WORK = '- { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "${input.invoiceId}" } }'
const CALL = '- { id: call, title: Call, kind: workflow, workflow: inner, with: { invoiceId: "${input.invoiceId}" } }'
const FAR = `- { id: call, title: Call, kind: workflow, package: credit-check, release: ^3.2, workflow: check, expects: { ${INPUT}, output: { type: object, properties: { name: { type: string } } } }, with: { customerId: "\${input.invoiceId}" } }`
const pkg: Record<'alone' | 'own' | 'other', AgentPackage> = {
  alone: packageWith(workflowFile('flow', OWN_WORK)),
  own: packageWith(workflowFile('flow', CALL), workflowFile('inner', OWN_WORK)),
  other: packageWith(workflowFile('flow', FAR)),
}

let world: RunsWorld
beforeAll(async () => {
  world = await RunsWorld.open()
  world.outside.gateway = new MemoryGateway({
    reads: { 'get-customer': { run: ({ customerId }) => ({ customerId: customerId!, name: 'Ada', note: '' }) }, 'get-invoice': { run: ({ invoiceId }) => ({ invoiceId: invoiceId!, amount: '1.00', status: 'paid' }) } },
  })
  await world.install(other)
}, 60_000)
afterAll(() => world?.drop())

const at = (times: readonly number[], share: number): number => times.toSorted((a, b) => a - b)[Math.ceil(times.length * share) - 1]!

test(`the work of a step in a flow of another package takes at most ${MOST_MS} ms longer`, async () => {
  const took: Record<keyof typeof pkg, number[]> = { alone: [], own: [], other: [] }
  // one after the other in turns, so that a slow moment of the computer meets all of them
  for (let round = -3; round < TIMES; round++) {
    for (const kind of ['alone', 'own', 'other'] as const) {
      const begun = performance.now()
      const run = await world.start(pkg[kind], { invoiceId: 'C-1' })
      expect(await world.over(run)).toMatchObject({ result: 'done' })
      if (round >= 0) took[kind].push(performance.now() - begun)
    }
  }
  const say = (share: number) => (['alone', 'own', 'other'] as const).map((kind) => `${kind} ${at(took[kind], share).toFixed(1)}`).join(', ')
  console.log(`[others] a run in ms, half of them: ${say(0.5)}; 95 of 100: ${say(0.95)}`)
  expect(at(took.other, 0.5) - at(took.alone, 0.5)).toBeLessThan(process.env.CI ? 10 * MOST_MS : MOST_MS)
}, 120_000)
