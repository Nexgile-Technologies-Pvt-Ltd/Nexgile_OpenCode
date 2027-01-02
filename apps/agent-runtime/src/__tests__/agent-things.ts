/** A package whose agent books refunds itself, and the systems outside that it needs: for the pages about agents (CNS-4). */
import { refundFiles } from '@nexgile/agent-runtime/releases/testing'
import type { Program } from '../program.ts'
import { installedRelease } from './installed-release.ts'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** `refund-booker` works in these. */
export const BOOKING_WORKFLOWS = { mail: 'Refund by mail', phone: 'Refund by phone', shop: 'Refund in the shop' }

const agentText = (id: string, title: string, isBooker: boolean) => `id: ${id}
title: ${title}
description: ${isBooker ? 'Books what a customer gets back.' : 'Looks at invoices.'}
role: You work in the finance team of a shop.
instructions: ${isBooker ? 'Book the refund that is asked for.' : 'Read the invoice.'}
model: main
mode: ${isBooker ? 'act' : 'read'}
tools: [${isBooker ? 'read:get-invoice, action:book-refund' : 'read:get-invoice'}]
input: { type: object, properties: { invoiceId: { type: string, maxLength: 40 }, amount: { type: string, maxLength: 40 } }, required: [invoiceId, amount] }
output: { type: object, properties: { booked: { type: boolean } }, required: [booked] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
`
const TALKS = `id: advisor
title: Answers questions
role: You help the finance team of a shop.
instructions: Say what is asked.
model: main
mode: read
tools: [read:get-invoice]
input: { type: object, properties: {} }
output: { type: object, properties: { answer: { type: string, maxLength: 2000 } }, required: [answer] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
chat: { open_to: [role:finance-lead], time_zone: Europe/Berlin, keep: 30d, max_turns: 20, budget: { money: { amount: "1.00", currency: EUR } } }
`
const workflowText = (id: string, title: string) => `id: ${id}
title: ${title}
time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { invoiceId: { type: string, maxLength: 40 }, amount: { type: string, maxLength: 40 } }, required: [invoiceId, amount] }
steps:
  - { id: book, title: Book it, kind: agent, agent: refund-booker, with: { invoiceId: "\${input.invoiceId}", amount: "\${input.amount}" } }
  - { id: booked, title: It is booked, kind: end, result: booked }
deadline: 10d
`

const lookingText = (id: string, title: string, input: string, steps: string) => `id: ${id}
title: ${title}
time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { invoiceId: { type: string, maxLength: 40 }, ${input} }, required: [invoiceId] }
steps:
${steps}
deadline: 10d
`

const LOOK = lookingText('look', 'Look at an invoice', 'amount: { type: string, maxLength: 40 }', `  - { id: read, title: Read it, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" }, retry: { attempts: 10, wait: 2s } }
  - { id: seen, title: It is seen, kind: end, result: seen }`)

/** Workflows that look once and fail then: at an invoice, at one in a run inside beside a list of others, and one that ends as failed without a step that did. */
const LOOKS_ONCE = {
  peek: lookingText('peek', 'Look once', 'amount: { type: string, maxLength: 40 }', `  - { id: read, title: Read it once, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }
  - { id: seen, title: It is seen, kind: end, result: seen }`),
  pair: lookingText('pair', 'Look at several', 'others: { type: array, maxItems: 9, items: { type: string, maxLength: 40 } }', `  - id: sides
    title: Side by side
    kind: parallel
    branches:
      - { id: one, title: The first one, steps: [{ id: inside, title: Look in a run of its own, kind: workflow, workflow: peek, with: { invoiceId: "\${input.invoiceId}" } }] }
      - { id: rest, title: The others, steps: [{ id: every, title: Each of the others, kind: each, items: "\${input.others}", at_once: 1, max: 9, steps: [{ id: other, title: Read another one, kind: read, read: get-invoice, with: { invoiceId: "\${item}" } }] }] }
  - { id: seen, title: All are seen, kind: end, result: seen }`),
  refuse: lookingText('refuse', 'Say no', 'amount: { type: string, maxLength: 40 }', '  - { id: refused, title: Nothing is paid, kind: end, result: refused, state: failed }'),
}

/** Reads one invoice after the other: two steps that can fail for the same reason. */
const LOOKS_TWICE = lookingText('twice', 'Look at two', 'other: { type: string, maxLength: 40 }', `  - { id: first, title: Read the first one, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }
  - { id: second, title: Read the second one, kind: read, read: get-invoice, with: { invoiceId: "\${input.other}" } }
  - { id: seen, title: Both are seen, kind: end, result: seen }`).replace('required: [invoiceId]', 'required: [invoiceId, other]')

/** Workflows that pay by themselves: once, the same in two branches at the same time, each of a list, and because the invoice LOST could not be read. Above 500 euros a person has to say yes. */
const payingText = (id: string, title: string, steps: string) =>
  lookingText(id, title, 'amount: { type: string, format: decimal, currency: EUR }, others: { type: array, maxItems: 9, items: { type: string, maxLength: 40 } }', `${steps}\n  - { id: paid, title: It is paid, kind: end, result: paid }`).replace('required: [invoiceId]', 'required: [invoiceId, amount]')
const payStep = (id: string, onFailure: 'stop' | 'continue', invoice = 'input.invoiceId') =>
  `{ id: ${id}, title: Pay it, kind: action, action: book-refund, with: { invoiceId: "\${${invoice}}", amount: "\${input.amount}" }, on_failure: ${onFailure} }`
const PAYS = {
  pay: payingText('pay', 'Pay once', `  - ${payStep('pay', 'stop')}`),
  twins: payingText('twins', 'Pay the same in two branches', `  - id: both
    title: Side by side
    kind: parallel
    branches:
      - { id: one, title: One side, steps: [${payStep('left', 'continue')}] }
      - { id: other, title: The other side, steps: [${payStep('right', 'continue')}] }`),
  list: payingText('list', 'Pay each of a list', `  - { id: every, title: Each of them, kind: each, items: "\${input.others}", at_once: 2, max: 9, steps: [${payStep('one', 'stop', 'item')}] }`),
  amends: payingText('amends', 'Pay because an invoice is lost', `  - { id: look, title: Read it, kind: read, read: get-invoice, with: { invoiceId: LOST }, on_failure: { steps: [${payStep('good', 'stop')}], then: stop } }`),
}

export interface BookingOptions {
  name?: string
  title?: string
  /** The title of `refund-booker`, and the name of the connection in place of `ledgerly`, wherever it stands. */
  booker?: string
  connection?: string
  /** So many agents beside it that only read, `reader-1` and so on. */
  readers?: number
  /** In place of 5000.00 euros a day for each agent. */
  limit?: string
  /** Books a refund once for each case, and not once for each invoice. */
  perCase?: boolean
  /** With the workflow `look`, which reads an invoice and tries it again when that fails. */
  looks?: boolean
  /** With the workflows `peek`, `pair` and `refuse`. */
  looksOnce?: boolean
  /** With the workflow `twice`. */
  looksTwice?: boolean
  /** With the workflows `pay`, `twins`, `list` and `amends`. */
  pays?: boolean
  /** Another name for the action `book-refund`, wherever it stands. */
  action?: string
  /** Another name for the agent `refund-booker`, wherever it stands. */
  agent?: string
  /** How long the finance system may need until a read shows a refund, in place of 5 minutes. */
  late?: string
  /** The last day of everything in the business map. Without it nothing ends. */
  until?: string
  /** Its map says that the number of the customer on an invoice is personal data. */
  personal?: boolean
  /** One more agent: people write to it. */
  talks?: boolean
  /** Whoever has an access key starts "mail" too. */
  byProgram?: boolean
}

/** The example "refund", from today on, with `refund-booker` and its three workflows. */
export function bookingFiles({ name = 'bookings', title = 'Bookings', booker = 'Books refunds', connection, readers = 0, limit, perCase = false, looks = false, looksOnce = false, looksTwice = false, pays = false, action, agent, late, until, personal = false, talks = false, byProgram = false }: BookingOptions = {}): Map<string, Uint8Array> {
  const files = new Map([...refundFiles()].map(([path, bytes]) => [path, encoder.encode(decoder.decode(bytes).replaceAll('from: 2027-01-01', 'from: 2026-01-01'))]))
  const change = (path: string, how: (text: string) => string) => files.set(path, encoder.encode(how(decoder.decode(files.get(path)))))
  change('agent-package.yaml', (text) => text.replace(/^name: .*$/m, `name: ${name}`).replace(/^title: .*$/m, `title: ${title}`))
  if (limit !== undefined) change('ontology/actions/book-refund.yaml', (text) => text.replace(/^limit: .*$/m, `limit: ${limit}`))
  if (perCase) change('ontology/actions/book-refund.yaml', (text) => text.replace(/^key: .*$/m, 'key: ["${run.caseId}"]'))
  if (late !== undefined) change('ontology/actions/book-refund.yaml', (text) => text.replace(/^(check: .*) }$/m, `$1, late: ${late} }`))
  if (until !== undefined) for (const path of files.keys()) if (path.startsWith('ontology/')) change(path, (text) => text.replace(/^valid: .*$/m, `valid: { from: 2026-01-01, until: ${until} }`))
  if (personal) change('ontology/objects/invoice.yaml', (text) => text.replace('title: Number of the customer }', 'title: Number of the customer, personal: true }'))
  const agents = ['refund-booker', ...Array.from({ length: readers }, (_, index) => `reader-${index + 1}`)]
  for (const id of agents) files.set(`agents/${id}.yaml`, encoder.encode(agentText(id, id === 'refund-booker' ? booker : `Reader number ${id.slice('reader-'.length)}`, id === 'refund-booker')))
  if (talks) files.set('agents/advisor.yaml', encoder.encode(TALKS))
  for (const [id, called] of Object.entries(BOOKING_WORKFLOWS)) files.set(`workflows/${id}.yaml`, encoder.encode(workflowText(id, called)))
  const looking = { ...(looks && { look: LOOK }), ...(looksOnce && LOOKS_ONCE), ...(looksTwice && { twice: LOOKS_TWICE }) }
  const paying = pays ? PAYS : {}
  for (const [id, text] of Object.entries({ ...looking, ...paying })) files.set(`workflows/${id}.yaml`, encoder.encode(text))
  change('policies/refund.cedar', (text) => `${text}
${[...agents, ...(talks ? ['advisor'] : [])].map((id) => `permit (principal == Agent::"${id}", action == Action::"get-invoice", resource);`).join('\n')}
permit (principal == Agent::"refund-booker", action == Action::"book-refund", resource);
${Object.keys(looking).map((id) => `permit (principal == Workflow::"${id}", action == Action::"get-invoice", resource);`).join('\n')}
${Object.keys(paying).map((id) => `permit (principal == Workflow::"${id}", action, resource);`).join('\n')}
`)
  if (byProgram) change('workflows/mail.yaml', (text) => text.replace('triggers: [{ id: by-hand, kind: manual }]', 'triggers: [{ id: by-hand, kind: manual }, { id: by-program, kind: api }]'))
  if (action === undefined && connection === undefined && agent === undefined) return files
  const renamed = (text: string) => text.replaceAll('book-refund', action ?? 'book-refund').replaceAll('ledgerly', connection ?? 'ledgerly').replaceAll('refund-booker', agent ?? 'refund-booker')
  return new Map([...files].map(([path, bytes]) => [renamed(path), encoder.encode(renamed(decoder.decode(bytes)))]))
}

/** Installs it as a new version, and makes it the active one. Returns the id of the release. */
export async function activeBookings(program: Program, options: BookingOptions & { area?: string } = {}): Promise<string> {
  const { area: areaId = 'finance', ...rest } = options
  const releaseId = await installedRelease(program, { files: bookingFiles(rest) }, areaId)
  const result = await program.runtime.releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  return releaseId
}

/** What `finance` and `sales` need for it: a model for each role, and the connection to the finance system. */
export const forBookings = (origin: string) => (text: string): string => {
  const model = (name: string, price = '{ input: "3.00", output: "15.00" }') => `{ connection: own, model: ${name}, prices: ${price} }`
  const models = `{ main: ${model('made-up')}, reserve: ${model('made-up-too')} }`
  const connections = `    connections:\n      ledgerly: { kind: http, settings: { url: "${origin}/ledgerly", sign_in: none } }\n    roles:\n`
  return `${text.replaceAll('    roles:\n', connections)}models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    own: { kind: openai-compatible, address: "${origin}/v1", key: none }\n  areas:\n    finance: ${models}\n    sales: ${models}\nnetwork: { noProxy: [127.0.0.1] }\n`
}

export interface OutsideOfBookings {
  origin: string
  /** What was booked, by invoice. */
  booked: Map<string, string>
  /** While it is set, a refund is booked and its answer waits for this. */
  holdAnswer: Promise<unknown> | null
  /** How many refunds have come in. */
  arrived: number
  /** With which status the model and the finance system answer whoever asks about this invoice. */
  refuses: Map<string, number>
  /** The same for the model alone. */
  modelRefuses: Map<string, number>
  /** While it is set, the finance system answers everything with this status, and books nothing. */
  says: number | null
  /** And with these words. */
  words: string
  stop(): Promise<void>
}

/** A model that books what it is told, twice at once for an invoice with TWICE in its number, and a finance system that remembers it. */
export function startOutsideOfBookings(): OutsideOfBookings {
  const booked = new Map<string, string>()
  const refuses = new Map<string, number>()
  const modelRefuses = new Map<string, number>()
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, searchParams } = new URL(request.url)
      if (pathname === '/v1/chat/completions') {
        const asked = (await request.json()) as { messages: Array<{ role: string; content: unknown }> }
        const refused = [...refuses, ...modelRefuses].find(([invoiceId]) => JSON.stringify(asked).includes(invoiceId))
        return refused ? Response.json({ error: { message: 'made up' } }, { status: refused[1], ...(refused[1] === 429 && { headers: { 'retry-after': '30' } }) }) : modelAnswer(asked)
      }
      if (outside.says !== null) return Response.json({ error: outside.words }, { status: outside.says })
      if (pathname === '/ledgerly/refunds' && request.method === 'POST') {
        const { invoiceId, amount } = (await request.json()) as { invoiceId: string; amount: string }
        booked.set(invoiceId, amount)
        outside.arrived++
        await outside.holdAnswer
        return Response.json({ refundId: `R-${invoiceId}` }, { status: 201 })
      }
      const invoiceId = searchParams.get('invoiceId') ?? decodeURIComponent(pathname.split('/').at(-1)!)
      const status = refuses.get(invoiceId)
      if (status) return Response.json({ error: 'made up' }, { status })
      if (pathname === '/ledgerly/refunds') return Response.json(booked.has(invoiceId) ? { refundId: `R-${invoiceId}`, status: 'booked' } : { status: 'none' })
      return Response.json({ invoiceId, amount: '900.00', status: 'paid' })
    },
  })
  const outside: OutsideOfBookings = { origin: server.url.origin, booked, holdAnswer: null, arrived: 0, refuses, modelRefuses, says: null, words: 'made up', stop: () => server.stop(true) }
  return outside
}

function modelAnswer({ messages }: { messages: Array<{ role: string; content: unknown }> }): Response {
  const said = JSON.stringify(messages)
  const [invoiceId, amount] = [/invoiceId\W+([\w-]+)/, /amount\W+([\d.]+)/].map((field) => field.exec(said)?.[1])
  const isDone = messages.some(({ role }) => role === 'tool')
  const calls = invoiceId?.includes('TWICE') ? [0, 1] : [0]
  const delta = isDone ? { content: '{"booked":true}' } : { tool_calls: calls.map((index) => ({ index, id: `call_${index + 1}`, type: 'function', function: { name: 'book-refund', arguments: JSON.stringify({ invoiceId, amount }) } })) }
  const piece = (value: object) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'made-up', ...value })}\n\n`
  const text = [
    { choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: isDone ? 'stop' : 'tool_calls' }] },
    { choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 } },
  ].map(piece).join('')
  return new Response(`${text}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
}
