/**
 * An agent that draws for a training page (FIL-6), in the real program: a model that asks for the pictures which the topic says, the made-up providers that
 * draw them, and a person who chooses one of two proposals.
 */
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { PICTURE_KEY, type PictureVendors, startPictureVendors } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'

export const AREA = '/api/v1/areas/finance'

/** What the agent asks for, by the topic: `DRAW {json}` in it is one call of the tool for each line. Without one, two proposals of the topic. */
export interface Drawing {
  origin: string
  vendors: PictureVendors
  /** What the model of the agent has read, one text for each call. */
  heard: string[]
  stop(): Promise<void>
}

type Message = { role: string; content: unknown }
const textOf = ({ content }: Message): string => (typeof content === 'string' ? content : JSON.stringify(content))

export function startDrawing(): Drawing {
  const vendors = startPictureVendors()
  const heard: string[] = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { messages, tools = [] } = (await request.json()) as { messages: Message[]; tools?: Array<{ function: { name: string } }> }
      heard.push(messages.map(textOf).join('\n'))
      const done = messages.filter(({ role }) => role === 'tool').map(textOf)
      const topic = /TOPIC\((.*?)\)TOPIC/s.exec(messages.map(textOf).join('\n').replaceAll('&#34;', '"').replaceAll('\\"', '"'))?.[1] ?? ''
      const wanted = [...topic.matchAll(/DRAW (\{.*?\})/g)].map(([, json]) => JSON.parse(json!) as object)
      const orders = wanted.length > 0 ? wanted : [{ name: topic, words: `Draw this for a training page: ${topic}`, size: 'wide', number: 2 }]
      const order = orders[done.length]
      const hasTool = tools.some(({ function: { name } }) => name === 'make-picture')
      const files = done.join('\n').match(/file-[0-9a-f-]{36}/g) ?? []
      const answer = { ...(files.length > 0 && { first: files[0], last: files.at(-1) }), says: !hasTool ? 'Nobody can draw here.' : (done.find((one) => one.startsWith('No picture')) ?? 'Drawn.').slice(0, 300) }
      const delta = order && hasTool
        ? { tool_calls: [{ index: 0, id: `call_${done.length + 1}`, type: 'function', function: { name: 'make-picture', arguments: JSON.stringify({ name: 'Picture', size: 'wide', ...order }) } }] }
        : { content: JSON.stringify(answer) }
      const piece = (value: object) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'made-up', ...value })}\n\n`
      const pieces = [
        { choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, finish_reason: 'content' in delta ? 'stop' : 'tool_calls' }] },
        { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 } },
      ]
      return new Response(`${pieces.map(piece).join('')}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  return { origin: server.url.origin, vendors, heard, stop: async () => void (await Promise.all([server.stop(true), vendors.close()])) }
}

/** The settings: `finance` works with files and has a model for pictures, `sales` works with files and has none. `picture`: other settings of the role, or none. */
export const forDrawing = ({ origin, vendors }: Drawing, { picture = '{ connection: drawing, model: made-up-image-1, pictures: { price: "0.05" } }', features = ['files'] }: { picture?: string | null; features?: string[] } = {}) => (text: string): string =>
  `${text.replace(/^( {4})timeZone: /gm, `$1features: [${features.join(', ')}]\n$1timeZone: `)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${origin}/v1", key: none }
    drawing: { kind: openai-compatible, address: "${vendors.address}/v1", key: { env: PICTURE_KEY } }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } }${picture === null ? '' : `, picture: ${picture}`} }
    sales: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
network: { noProxy: [127.0.0.1] }
`
export const DRAWING_ENV = { PICTURE_KEY }

const AGENT = `id: illustrator
title: Illustrator
description: Draws for training pages.
role: You draw for the training pages of a warehouse.
instructions: "Have two proposals drawn for the topic. Name no person."
model: main
mode: read
tools: []
write_files: { kinds: [picture] }
input: { type: object, properties: { topic: { type: string, maxLength: 2000 } }, required: [topic] }
output: { type: object, properties: { first: { type: string }, last: { type: string }, says: { type: string } }, required: [says] }
budget: { money: { amount: "0.50", currency: EUR } }
max_model_calls: 12
`
const WORKFLOW = `id: training-page
title: Draw for a training page
time_zone: Europe/Berlin
case: { key: "\${input.page}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { page: { type: string, title: Page, maxLength: 60 }, topic: { type: string, title: What it shows, maxLength: 2000 } }, required: [page, topic] }
steps:
  - { id: draw, title: Draw two proposals, kind: agent, agent: illustrator, with: { topic: "TOPIC(\${input.topic})TOPIC" } }
  - { id: none, title: There is no picture, kind: end, when: "is_missing(\${steps.draw.output.first})", result: none, message: "\${steps.draw.output.says}" }
  - id: choose
    title: Choose one
    kind: ask
    to: role:trainer
    question: "Which picture goes on the page \${input.page}? The first is \${steps.draw.output.first}, and the last is \${steps.draw.output.last}."
    form:
      - { id: answer, label: Which one?, kind: choice, required: true, options: [{ value: first, label: The first one }, { value: last, label: The last one }, { value: none, label: None of them }] }
    deadline: 2d
  - { id: nobody, title: None of them, kind: end, when: "\${steps.choose.output.answer} == 'none'", result: not-chosen }
  - { id: chosen, title: It is chosen, kind: end, result: chosen, message: "The \${steps.choose.output.answer} one" }
deadline: 10d
`
export const drawingFiles = (change: (text: string) => string = (text) => text): Map<string, Uint8Array> => {
  const files = packageOf({ 'workflows/training-page.yaml': WORKFLOW }, 'training-pages')
  files.set('agents/illustrator.yaml', new TextEncoder().encode(change(AGENT)))
  files.set('models.yaml', new TextEncoder().encode('models:\n  main: { description: Says what is to be drawn. }\n'))
  files.delete('tests/comes-back.yaml')
  files.set('tests/two-proposals.yaml', new TextEncoder().encode('id: two-proposals\ntitle: Two proposals\nworkflow: training-page\ninput: { page: P-1, topic: A parcel }\nmust: true\nexpect: { result: chosen }\n'))
  return files
}

export interface DrawingDesk {
  olga: TestCaller
  /** Chooses. */
  tina: TestCaller
  anna: TestCaller
  /** Works in another area alone. */
  sam: TestCaller
}

export async function activeDrawing(program: Program, { area = 'finance', files = drawingFiles() }: { area?: string; files?: Map<string, Uint8Array> } = {}): Promise<DrawingDesk> {
  const [olga, tina, anna, sam] = await Promise.all([
    addPerson(program, 'Olga', { [area]: ['operator', 'administrator'] }), addPerson(program, 'Tina', { [area]: ['trainer'] }), addPerson(program, 'Anna', { [area]: ['auditor'] }), addPerson(program, 'Sam', { [area === 'finance' ? 'sales' : 'finance']: ['operator'] }),
  ])
  const releaseId = await installedRelease(program, { files }, area)
  const active = await program.runtime.releases.activate({ areaId: area, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })
  if (active.kind === 'refused') throw new Error(active.message)
  const until = new Date(program.runtime.clock.now().getTime() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'training-page'], ['agent', 'illustrator']] as const) await program.runtime.identities.put(area, { kind, package: 'training-pages', id, sponsor: olga!.id, until, connections: {} }, { kind: 'person', id: 'test' })
  return { olga: olga!, tina: tina!, anna: anna!, sam: sam! }
}
