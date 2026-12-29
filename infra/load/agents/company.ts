#!/usr/bin/env bun
/**
 * The company around the Runtime in the load scenarios A1 to A3 (SHP-5): a finance system, an archive and a model, in a process of its own.
 * Each answers after a fixed time, so a run measures the Runtime and not them. It keeps its own books: at the end they are compared with what
 * the Runtime says it did (`compare.ts`).
 *
 * `GET /_books` gives the books, and `POST /_set` changes how it answers from now on.
 */
import { paymentOf } from './cases.ts'

export interface Behaviour {
  /** How long each system thinks, in milliseconds. */
  ledgerMs: number
  archiveMs: number
  modelMs: number
  /** This share of the calls of the model is refused with 429. */
  model429: number
}

export interface Books {
  /** How often each invoice was paid back. */
  booked: Record<string, number>
  /** A call that came again with a key that was known: it gets the same answer, and nothing is booked. */
  repeated: number
  calls: { ledger: number; archive: number; model: number; model429: number }
  /** For each invoice, from when to when the finance system worked for it, in milliseconds since 1970: that is not the time of the gateway. */
  worked: Record<string, Array<[from: number, to: number]>>
}

export interface Company {
  url: string
  stop(): Promise<void>
}

const WORDS = 'The customer wants the money back, because the lamp came broken. We have known the customer for four years. We are sorry, and the money is on its way.'
/** An agent of a workflow gives a summary, and the one that helps people in conversations an answer. */
const SAID = { summary: JSON.stringify({ summary: WORDS }), answer: JSON.stringify({ answer: WORDS }) }

export function serveCompany(first: Partial<Behaviour> = {}): Company {
  const behaviour: Behaviour = { ledgerMs: 20, archiveMs: 20, modelMs: 1_000, model429: 0, ...first }
  const books: Books = { booked: {}, repeated: 0, calls: { ledger: 0, archive: 0, model: 0, model429: 0 }, worked: {} }
  const known = new Map<string, string>()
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

  async function model(request: Request): Promise<Response> {
    const said = (await request.text()).includes('You help people') ? SAID.answer : SAID.summary
    books.calls.model++
    // spread evenly, so that a run has the same share in each minute
    const at = modelCalls++
    if (Math.floor((at + 1) * behaviour.model429) > Math.floor(at * behaviour.model429)) {
      books.calls.model429++
      return Response.json({ error: { message: 'Too many requests', type: 'rate_limit_error' } }, { status: 429, headers: { 'retry-after': '1' } })
    }
    await Bun.sleep(behaviour.modelMs)
    const piece = (value: object) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'made-up', ...value })}\n\n`
    return new Response(
      `${piece({ choices: [{ index: 0, delta: { role: 'assistant', content: said }, finish_reason: null }] })}${piece({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}${piece({ choices: [], usage: { prompt_tokens: 900, completion_tokens: 60, total_tokens: 960 } })}data: [DONE]\n\n`,
      { headers: { 'content-type': 'text/event-stream' } },
    )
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
      if (path === '/model/v1/chat/completions') return model(request)
      if (path === '/_books') return Response.json(books)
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
