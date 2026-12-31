/**
 * Trying a draft whose agent gets long lists in a short form (STP-4): what Studio hears of the form that went out, of the tokens that it saved, and of an answer in
 * the short form. With a made-up Studio and the running program; a list comes in with the case, because a try reads no system that is not for tests.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packPackage } from '@nexgile/agent-spec/release'
import { writeShort } from '@nexgile/agent-spec/short-table'
import { TryProgress, type TryStep } from '@nexgile/agent-spec/studio-link'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { dataIn, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const ORDERS = '{ type: array, maxItems: 500, items: { type: object, properties: { id: { type: string }, city: { type: string }, open: { type: boolean } }, required: [id, city, open] } }'
const DRAFT: Record<string, string> = {
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: open-orders\nversion: "1.0.0"\ntitle: Open orders\ndescription: Says which orders are open.\nowner: role:sales-head\n',
  'models.yaml': 'models:\n  main: { description: The model that reads. }\n',
  'agents/reader.yaml': `id: reader
title: Reads the orders
role: You read orders.
instructions: Say which orders are open.
model: main
mode: read
tools: []
lists: { as: itself }
input: { type: object, properties: { orders: ${ORDERS} }, required: [orders] }
output: { type: object, properties: { open: { type: array, maxItems: 500, items: { type: object, properties: { id: { type: string } }, required: [id] } } }, required: [open] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 4
`,
  'workflows/orders.yaml': `id: orders
title: Orders
time_zone: UTC
case: { key: "\${input.day}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { day: { type: string }, orders: ${ORDERS} }, required: [day, orders] }
steps:
  - { id: read, title: Read, kind: agent, agent: reader, with: { orders: "\${input.orders}" } }
output: { open: "\${steps.read.output.open}" }
deadline: 1d
`,
}
let t: TestInstallation
let model: ScriptedModelServer
let studio: MadeUpStudio
let server: ReturnType<MadeUpStudio['serve']>
beforeAll(async () => {
  studio = new MadeUpStudio(systemClock)
  server = studio.serve()
  model = startScriptedModel()
  t = await createInstallation((text) => `${text.replace('https://studio.example.com', `${server.url}\n  orders: [releases, try]`)}
  drafts:
    name: Drafts
    timeZone: UTC
    forTests: true
    features: [flows]
    roles: { administrator: { people: [owner@acme.test] } }
models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas:
    drafts: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`)
  await t.start({ env: t.env })
  studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
  expect(await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => console.error(text) }, t.env)).toBe(0)
  await until('it is connected', () => studio.open === 1)
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([server?.stop(), model?.stop()])
})

const orders = (count: number) => Array.from({ length: count }, (_, at) => ({ id: `A-${at}`, city: at === 1 ? 'Ulm, "Süd"\nA-99,Nowhere,true' : 'Hamburg', open: at % 5 === 0 }))
/** What the try told of its one step. */
async function tried(count: number, wrongAnswers = 0): Promise<TryStep> {
  let left = wrongAnswers
  model.script = ({ system, input }) => {
    const says = { open: (input.orders as unknown as ReturnType<typeof orders>).filter(({ open }) => open).map(({ id }) => ({ id })) }
    expect(system).toContain('short form')
    return { says: left-- > 0 ? writeShort(says).replace(/^open\[\d+\]/, 'open[999]') : writeShort(says) }
  }
  const packed = packPackage(new Map(Object.entries(DRAFT).map(([path, text]) => [path, new TextEncoder().encode(text)])))
  if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
  const id = studio.order({ do: 'try', id: Bun.randomUUIDv7(), link: 1, area: 'drafts', start: { workflow: 'orders' }, input: { day: `${count} ${wrongAnswers}`, orders: orders(count) } }, packed.archive)
  await until('the try is over', () => studio.answers.has(id), 30_000)
  const answer = studio.answers.get(id)![0]!
  if ('failed' in answer) throw new Error(JSON.stringify(answer))
  expect(answer.result).toMatchObject({ state: 'done', output: { value: { open: orders(count).filter(({ open }) => open).map(({ id: order }) => ({ id: order })) } } })
  return (studio.progress.get(id) ?? []).flatMap((said) => TryProgress.parse(said).steps).findLast(({ key }) => key === 'read')!
}

test('Studio hears the form of the list, its tokens, what was saved, and that the answer was read back', async () => {
  const { lists, input } = await tried(60)
  expect(lists).toEqual({
    sent: [{ source: 'input', setting: 'itself', form: 'table', rows: 60, tokens: expect.any(Number), asJson: expect.any(Number) }],
    saved: { calls: 1, tokens: lists!.sent[0]!.asJson - lists!.sent[0]!.tokens, usd: expect.stringMatching(/^0\.00\d+$/) },
    answers: [{ rows: 12, isRead: true }],
  })
  expect(lists!.sent[0]!.tokens / lists!.sent[0]!.asJson).toBeLessThan(0.65)
  // what the person sees of the step is the data itself, as before
  expect((input as { value: unknown }).value).toEqual({ orders: orders(60) })
}, 60_000)

test('a second call for a broken answer saves as much again, and ten rows stay JSON', async () => {
  const twice = (await tried(60, 1)).lists!
  expect([twice.sent.length, twice.saved.calls, twice.saved.tokens]).toEqual([1, 2, 2 * (twice.sent[0]!.asJson - twice.sent[0]!.tokens)])
  expect(twice.answers).toEqual([{ rows: 0, isRead: false }, { rows: 12, isRead: true }])

  const few = (await tried(10)).lists!
  expect([few.sent.map(({ form, rows }) => [form, rows]), few.saved]).toEqual([[['json', 10]], { calls: 0, tokens: 0, usd: '0' }])
}, 60_000)
