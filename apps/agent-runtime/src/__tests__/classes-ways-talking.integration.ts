/** What an agent remembers and what people say to it, where a service outside keeps both too (GRD-3): of a case with a class it gets nothing. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { MADE_UP_CLOUD_MEMORIES } from '@nexgile/agent-runtime/testing'
import { type Area, AREAS, letterOf, openWaysWorld, SECRET, WAYS_FILES, type WaysWorld } from './classes-ways-world.ts'
import { Talker } from './helpdesk.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
const google = MADE_UP_CLOUD_MEMORIES.vertex()
let w: WaysWorld

const TEXT = '{ type: string, maxLength: 20000 }'
const FILES = {
  ...WAYS_FILES,
  'workflows/keep.yaml': `id: keep
title: Keep what a letter says
time_zone: Europe/Berlin
case: { key: "\${input.number}" }
triggers: [{ id: keep-by-hand, kind: manual }]
input: { type: object, properties: { number: { type: string, maxLength: 100 }, letter: ${TEXT} }, required: [number, letter] }
deadline: 2d
steps:
  - { id: keep, title: Keep it, kind: agent, agent: keeper, with: { number: "\${input.number}", letter: "\${input.letter}" } }
`,
  'agents/keeper.yaml': `id: keeper
title: Keeper
role: You help with letters.
instructions: Read the letter and keep what is worth it.
model: main
mode: read
input: { type: object, properties: { number: { type: string, maxLength: 100 }, letter: ${TEXT} }, required: [number, letter] }
output: { type: object, properties: { text: ${TEXT} }, required: [text] }
memory: { about: number, what: What the letters of this customer are about., keep: 90d }
budget: { money: { amount: "0.50", currency: EUR } }
max_model_calls: 12
tools: []
`,
  'agents/talker.yaml': `id: talker
title: Talker
role: You help with letters.
instructions: Answer.
model: main
mode: read
output: { type: object, properties: { answer: ${TEXT} }, required: [answer] }
budget: { money: { amount: "0.50", currency: EUR } }
max_model_calls: 12
tools: []
chat: { open_to: [role:case-officer], time_zone: Europe/Berlin, keep: 30d, max_turns: 100, budget: { money: { amount: "2.00", currency: EUR }, tokens: 400000 }, history: { last: 2, older: summary, model: main } }
`,
}
/** Both areas use the same service, so what is said there names the area. */
const lettersAt = (area: Area, word: string) => google.shown().filter(({ text }) => JSON.stringify(text).includes(`${word} of ${area}`))
const talksAt = () => JSON.stringify(google.talks!.shown().map(({ id }) => google.talks!.read(id)))

beforeAll(async () => {
  await google.service.open()
  w = await openWaysWorld({
    files: FILES, features: ['memory', 'chat', 'settings'], area: '    connectionHosts: [127.0.0.1]\n', reaches: [google.service.url], env: google.env,
  })
  for (const area of AREAS) {
    const { ada } = w.people[area]
    const at = async () => (await w.ask(area, 'GET', '/memory-service', undefined, ada)).body
    const change = async () => (await at()).offers.find(({ id }: { id: string }) => id === 'vertex').change
    const connected = await w.ask(area, 'PUT', '/memory-service/vertex', { ...google.setting({ isMachine: true, isDirect: true }), replaces: await change(), reason: 'For a test.' }, ada)
    expect([connected.status, connected.body.error]).toEqual([200, undefined])
    await until('the memory is there', async () => (await at()).service?.state === 'used')
    const talks = await w.ask(area, 'PUT', '/memory-service/vertex/talks', { isOn: true, replaces: await change(), reason: 'For a test.' }, ada)
    expect([talks.status, talks.body.error]).toEqual([200, undefined])
  }
})
afterAll(async () => {
  await w?.stop()
  await google.service.close()
})

test('a memory outside gets what an agent has kept of a letter, and nothing of one with a class', async () => {
  for (const area of AREAS) for (const way of ['main', 'own'] as const) {
    const before = w.models[area][way].script
    w.models[area][way].script = (asked) => (asked.tools.includes('remember') && asked.answers.length === 0 ? { tool: 'remember', input: { text: `The letter is about ${/(?:Kestrel|Osprey) of \w+/.exec(asked.asked.join())?.[0]}.` } } : before(asked))
  }
  for (const area of AREAS) for (const [number, letter] of [['K-1', letterOf(`It is ${SECRET} of ${area}.`)], ['O-1', `Good morning, this letter is about Osprey of ${area}.`]]) {
    const { status, body } = await w.ask(area, 'POST', '/workflows/keep/runs', { input: { number, letter } })
    expect([area, status, body.error]).toEqual([area, 201, undefined])
    await until(`the run of ${area} is over`, async () => ['done', 'failed'].includes((await w.ask(area, 'GET', `/runs/${body.runId}`)).body.state))
  }
  for (const area of AREAS) await until(`the other letter has come to the service of ${area}`, () => lettersAt(area, 'Osprey').length > 0)
  await until('the letter has come to the service of sales', () => lettersAt('sales', SECRET).length > 0)
  expect(lettersAt('finance', SECRET)).toEqual([])
})

test('conversations outside get what a person says, and nothing of a conversation from the first message with a class on', async () => {
  for (const area of AREAS) {
    const talker = new Talker(() => w.program, w.people[area].cara, area, { package: 'orders', agent: 'talker' })
    const took = await talker.begin(`Good morning, I write about Osprey of ${area}.`)
    await talker.answer(took)
    await until(`the first message has come to the service from ${area}`, () => talksAt().includes(`Osprey of ${area}`))
    for (const text of [letterOf(`It is ${SECRET} of ${area}.`), `And what about Heron of ${area}?`]) await talker.answer(await talker.send(took, text))
  }
  await until('the letter has come to the service from sales', () => [SECRET, 'Heron'].every((word) => talksAt().includes(`${word} of sales`)))
  await Bun.sleep(1_000)
  for (const word of [SECRET, 'Heron']) expect(talksAt()).not.toContain(`${word} of finance`)
})
