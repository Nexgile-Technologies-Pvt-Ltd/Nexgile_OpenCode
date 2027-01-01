/** What an agent has kept of a case for the next ones (GRD-3): nothing of a case with a class, also when the class comes after it was kept. `sales` has no rules, and there everything is known again. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { ScriptAnswer } from '../package-tests/__tests__/scripted-model.ts'
import { type Area, AREAS, letterOf, openWaysWorld, SECRET, WAYS_FILES, type WaysWorld } from './classes-ways-world.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
let w: WaysWorld

const TEXT = '{ type: string, maxLength: 20000 }'
const INPUT = `{ type: object, properties: { customer: { type: string, maxLength: 100 }, letter: ${TEXT} }, required: [customer, letter] }`
const FILES = {
  ...WAYS_FILES,
  'workflows/keep.yaml': `id: keep
title: Keep what a letter says
time_zone: Europe/Berlin
case: { key: "\${run.id}" }
triggers: [{ id: keep-by-hand, kind: manual }]
input: ${INPUT}
deadline: 2d
steps:
  - { id: keep, title: Keep it, kind: agent, agent: keeper, with: { customer: "\${input.customer}", letter: "\${input.letter}" } }
`,
  'agents/keeper.yaml': `id: keeper
title: Keeper
role: You help with letters.
instructions: Read the letter and keep what is worth it.
model: main
mode: read
input: ${INPUT}
output: { type: object, properties: { text: ${TEXT} }, required: [text] }
memory: { about: customer, what: What the letters of this customer are about., keep: 90d }
budget: { money: { amount: "0.50", currency: EUR } }
max_model_calls: 12
tools: []
`,
}
/** What the models of an area were asked in the last run, and what their tools answered. */
const heard: Record<Area, string[]> = { finance: [], sales: [] }

beforeAll(async () => {
  w = await openWaysWorld({ files: FILES, features: ['memory'] })
  for (const area of AREAS) for (const way of ['main', 'own'] as const) {
    const others = w.models[area][way].script
    w.models[area][way].script = (asked) => {
      if (!asked.tools.includes('recall')) return others(asked)
      heard[area].push(JSON.stringify([asked.system, asked.asked, asked.answers]))
      const word = /this letter is about (\w+)/.exec(asked.asked.join())?.[1]
      const next = ([{ tool: 'recall', input: {} }, { tool: 'remember', input: { text: `The letter is about ${word}.` } }] as ScriptAnswer[])[asked.answers.length]
      return next ?? { says: { text: 'It is read.' } }
    }
  }
})
afterAll(() => w?.stop())

async function runOf(area: Area, customer: string, letter: string): Promise<{ run: string; heard: string }> {
  heard[area].length = 0
  const { status, body } = await w.ask(area, 'POST', '/workflows/keep/runs', { input: { customer, letter } })
  expect([area, status, body.error]).toEqual([area, 201, undefined])
  await until(`the run of ${area} is over`, async () => ['done', 'failed'].includes((await w.ask(area, 'GET', `/runs/${body.runId}`)).body.state))
  expect((await w.ask(area, 'GET', `/runs/${body.runId}`)).body.state).toBe('done')
  return { run: body.runId, heard: heard[area].join('\n') }
}
const plain = (word: string) => `Good morning, this letter is about ${word}.`

test('what was kept is there for the next case, until its own case gets a class', async () => {
  for (const area of AREAS) {
    const { run } = await runOf(area, 'c-1', plain('Osprey'))
    expect((await runOf(area, 'c-1', plain('Heron'))).heard).toContain('The letter is about Osprey.')
    if (area === 'finance') expect((await w.ask(area, 'POST', `/runs/${run}/class`, { class: 'protected' })).status).toBe(200)
    const third = (await runOf(area, 'c-1', plain('Swift'))).heard
    expect([area, third.includes('about Heron.'), third.includes('about Osprey.')]).toEqual([area, true, area === 'sales'])
  }
})

test('an agent keeps nothing of a case with a class, and is told why', async () => {
  for (const area of AREAS) {
    const { run, heard: told } = await runOf(area, 'c-2', letterOf('It is a long one.'))
    const calls = (await w.eventsOf(area, run)).filter(({ type }) => type.startsWith('memory.'))
    if (area === 'finance') expect(JSON.stringify(calls)).toContain('classed')
    expect([area, told.includes('class')]).toEqual([area, area === 'finance'])
    expect([area, (await runOf(area, 'c-2', plain('Heron'))).heard.includes(SECRET)]).toEqual([area, area === 'sales'])
  }
})
