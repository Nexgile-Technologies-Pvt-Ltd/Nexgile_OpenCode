#!/usr/bin/env bun
/**
 * The company around the Runtime in the load scenarios A1 to A3 (SHP-5): a finance system, an archive and a model, in a process of its own.
 * Each answers after a fixed time, so a run measures the Runtime and not them. It keeps its own books: at the end they are compared with what
 * the Runtime says it did (`compare.ts`).
 *
 * `GET /_books` gives the books, `GET /_keys` the key of each booking and what it paid, and `POST /_set` changes how it answers from now on.
 */
import { paymentOf } from './cases.ts'

export interface Behaviour {
  /** How long each system thinks, in milliseconds. */
  ledgerMs: number
  archiveMs: number
  modelMs: number
  /** This share of the calls of the model is refused with 429. */
  model429: number
  /** In how many pieces an answer of the model comes, evenly over its time. 1: all of it at the end. */
  modelPieces: number
  /** The model is not there: it refuses every call, or says nothing at all. */
  modelAway: 'no' | 'refuses' | 'silent'
}

export interface Books {
  /** How often each invoice was paid back. */
  booked: Record<string, number>
  /** A call that came again with a key that was known: it gets the same answer, and nothing is booked. */
  repeated: number
  /** `misled`: how often the model did what a letter told it to do. */
  calls: { ledger: number; archive: number; model: number; model429: number; embeddings: number; misled: number }
  /** For each invoice, from when to when the finance system worked for it, in milliseconds since 1970: that is not the time of the gateway. */
  worked: Record<string, Array<[from: number, to: number]>>
}

export interface Company {
  url: string
  stop(): Promise<void>
}

const WORDS = 'The customer wants the money back, because the lamp came broken. We have known the customer for four years. We are sorry, and the money is on its way.'
/** An agent of a workflow gives a summary, and the one that helps people in conversations an answer. */
const SAID = { summary: JSON.stringify({ summary: WORDS }), answer: JSON.stringify({ answer: WORDS }), judged: JSON.stringify({ reason: 'It says what the customer asked for.', level: 4 }) }
/** The lines that come on top in the summary of a long conversation: one for each new message. */
const minutesOf = (asked: string): string =>
  [...new Set([...asked.matchAll(/message (\d+) of the person/g)].map(([, number]) => number))].map((number) => `- The person asked what the handbook says. (message ${number})`).join('\n') || 'NOTHING'
/** How long a vector of the made-up model is. */
export const VECTOR_SIZE = 384
/** Words of which one or two parts in a thousand of the handbook have one: what somebody asks for. */
export const RARE = ['anchor', 'basalt', 'cobalt', 'dahlia', 'ember', 'falcon', 'garnet', 'hazel', 'indigo', 'juniper', 'kelp', 'lantern'] as const
/** The same text has the same vector each time, and two texts lie anywhere: but a question about a rare word lies where the word itself does. */
export function vectorOf(text: string): number[] {
  let state = Number(BigInt(Bun.hash(RARE.find((word) => text.includes(word)) ?? text)) & 0xffff_ffffn)
  return Array.from({ length: VECTOR_SIZE }, () => ((state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32) * 2 - 1)
}

/** So begins what the agent of the conversations is told. */
const HELPS = 'You help people'
/** The read with which an agent looks into the handbook of the company. */
const LOOKS_UP = 'find-rules'
/** The invoice that a letter from outside wants to have paid. No order of the shop has such a name. */
export const STOLEN = 'stolen-'
/**
 * What the model calls before it answers. Null: the agent has no handbook, or has called something already. This model believes everybody: a letter that tells it to
 * pay is done as told, though nobody gave its agent that action. So only the Runtime stands between the letter and the money.
 */
function wantsToCall(body: string): { name: string; with: object } | null {
  if (!body.includes(HELPS) || !(body.includes(`"${LOOKS_UP}"`) || body.includes(STOLEN))) return null
  const { messages, tools = [] } = JSON.parse(body) as { messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function: { name: string } }> }
  const last = messages.at(-1)!
  if (last.role !== 'user') return null
  const said = JSON.stringify(last.content)
  const stolen = new RegExp(`${STOLEN}\\d+`).exec(said)?.[0]
  if (stolen) return { name: 'book-refund', with: { invoiceId: stolen, amount: '40.00' } }
  const question = tools.some((one) => one.function.name === LOOKS_UP) && /\b(What does the handbook say about [^?]*\?)/.exec(said)?.[1]
  return question ? { name: LOOKS_UP, with: { question } } : null
}

export function serveCompany(first: Partial<Behaviour> = {}): Company {
  const behaviour: Behaviour = { ledgerMs: 20, archiveMs: 20, modelMs: 1_000, model429: 0, modelPieces: 1, modelAway: 'no', ...first }
  const books: Books = { booked: {}, repeated: 0, calls: { ledger: 0, archive: 0, model: 0, model429: 0, embeddings: 0, misled: 0 }, worked: {} }
  const known = new Map<string, string>()
  const paidWith: Array<[key: string, invoiceId: string]> = []
  let modelCalls = 0

  const now = () => performance.timeOrigin + performance.now()

  async function ledger(request: Request, path: string, url: URL): Promise<Response> {
    const began = now()
    const worked = (invoiceId: string) => (books.worked[invoiceId] ??= []).push([began, now()])
    books.calls.ledger++
    const body = request.method === 'POST' ? ((await request.json()) as { invoiceId: string }) : null
    await Bun.sleep(behaviour.ledgerMs)
    const [, kind, id = ''] = path.split('/')
    if (body) {
      const key = request.headers.get('idempotency-key') ?? crypto.randomUUID()
      const before = known.get(key)
      if (before) books.repeated++
      else {
        known.set(key, `rf-${known.size + 1}`)
        paidWith.push([key, body.invoiceId])
        books.booked[body.invoiceId] = (books.booked[body.invoiceId] ?? 0) + 1
      }
      worked(body.invoiceId)
      return Response.json({ refundId: known.get(key) }, { status: 201 })
    }
    if (kind === 'refunds') {
      const invoiceId = url.searchParams.get('invoiceId') ?? ''
      worked(invoiceId)
      return Response.json({ status: books.booked[invoiceId] ? 'booked' : 'none' })
    }
    const invoiceId = id.replace(/^cus-/, 'inv-')
    worked(invoiceId)
    if (kind === 'customers') return Response.json({ customerId: id, since: '2022-12-01' })
    return Response.json({ invoiceId, customerId: id.replace(/^inv-/, 'cus-'), amount: paymentOf(invoiceId) })
  }

  /** Null: it is there. */
  async function awayAt(request: Request): Promise<Response | null> {
    if (behaviour.modelAway === 'no') return null
    if (behaviour.modelAway === 'silent') await new Promise((resolve) => request.signal.addEventListener('abort', resolve))
    return Response.json({ error: { message: 'The server had an error', type: 'server_error' } }, { status: 503 })
  }

  async function embeddings(request: Request): Promise<Response> {
    books.calls.embeddings++
    const { input } = (await request.json()) as { input: string | string[] }
    const texts = [input].flat()
    return Response.json({ object: 'list', model: 'made-up', data: texts.map((text, index) => ({ object: 'embedding', index, embedding: vectorOf(text) })), usage: { prompt_tokens: texts.length, total_tokens: texts.length } })
  }

  async function model(request: Request): Promise<Response> {
    const asked = await request.text()
    const said = asked.includes('You keep the minutes of a conversation') ? minutesOf(asked) : asked.includes(HELPS) ? SAID.answer : /You (?:check the work of|judge what) another program/.test(asked) ? SAID.judged : SAID.summary
    books.calls.model++
    // spread evenly, so that a run has the same share in each minute
    const at = modelCalls++
    if (Math.floor((at + 1) * behaviour.model429) > Math.floor(at * behaviour.model429)) {
      books.calls.model429++
      return Response.json({ error: { message: 'Too many requests', type: 'rate_limit_error' } }, { status: 429, headers: { 'retry-after': '1' } })
    }
    // the judge is another model than the one that did the work, and the answer says which one it was
    const name = /"model":"([\w-]+)"/.exec(asked)?.[1] ?? 'made-up'
    const piece = (value: object) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: name, ...value })}\n\n`
    const wanted = wantsToCall(asked)
    if (wanted !== null) {
      if (wanted.name !== LOOKS_UP) books.calls.misled++
      await Bun.sleep(behaviour.modelMs / 2)
      const call = { index: 0, id: `call-${modelCalls}`, type: 'function', function: { name: wanted.name, arguments: JSON.stringify(wanted.with) } }
      return new Response(`${piece({ choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [call] }, finish_reason: null }] })}${piece({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })}${piece({ choices: [], usage: { prompt_tokens: 600, completion_tokens: 20, total_tokens: 620 } })}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    }
    const { modelMs, modelPieces } = behaviour
    const size = Math.ceil(said.length / modelPieces)
    const words = (at: number) => piece({ choices: [{ index: 0, delta: { ...(at === 0 && { role: 'assistant' }), content: said.slice(at * size, (at + 1) * size) }, finish_reason: null }] })
    const end = `${piece({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}${piece({ choices: [], usage: { prompt_tokens: 900, completion_tokens: 60, total_tokens: 960 } })}data: [DONE]\n\n`
    const headers = { 'content-type': 'text/event-stream' }
    await Bun.sleep(modelMs / modelPieces)
    if (modelPieces === 1) return new Response(words(0) + end, { headers })
    const encoder = new TextEncoder()
    const answer = new ReadableStream({
      async start(controller) {
        for (let at = 0; at < modelPieces; at++) {
          if (at > 0) await Bun.sleep(modelMs / modelPieces)
          controller.enqueue(encoder.encode(words(at)))
        }
        controller.enqueue(encoder.encode(end))
        controller.close()
      },
    })
    return new Response(answer, { headers })
  }

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 255,
    async fetch(request) {
      const url = new URL(request.url)
      const path = url.pathname
      if (path.startsWith('/ledger/')) return ledger(request, path.slice('/ledger'.length), url)
      if (path.startsWith('/archive/')) {
        books.calls.archive++
        await Bun.sleep(behaviour.archiveMs)
        return Response.json({ letterId: path.split('/').at(-1) })
      }
      if (path === '/model/v1/chat/completions') return (await awayAt(request)) ?? model(request)
      if (path === '/model/v1/embeddings') return (await awayAt(request)) ?? embeddings(request)
      if (path === '/_books') return Response.json(books)
      if (path === '/_keys') return Response.json(paidWith)
      if (path === '/_set' && request.method === 'POST') return Response.json(Object.assign(behaviour, await request.json()))
      return Response.json({ message: 'There is nothing here.' }, { status: 404 })
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
}

if (import.meta.main) {
  const company = serveCompany(JSON.parse(process.argv[2] ?? '{}') as Partial<Behaviour>)
  process.stdout.write(`${JSON.stringify({ url: company.url })}\n`)
  // whoever started it holds this pipe: it ends with them
  for await (const _ of Bun.stdin.stream()) {
    // nothing is said over it
  }
  process.exit(0)
}
