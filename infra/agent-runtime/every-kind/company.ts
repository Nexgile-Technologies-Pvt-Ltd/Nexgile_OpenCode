/**
 * The business systems and the model around the package `every-kind` (./package.ts), in the process of the test. The finance system keeps its
 * own books, so a payment that was made twice is seen here, whatever the Runtime says about it.
 */

interface Message {
  role: string
  content?: unknown
}

export interface Company {
  url: string
  /** What was paid, by `<case>/<part>`: each payment that it made, in euros. */
  paid: Map<string, string[]>
  /** The amount of an invoice from now on. */
  setAmount(invoiceId: string, amount: string): void
  /** The register does not answer for this case, until it is called again. */
  setBroken(invoiceId: string, isBroken: boolean): void
  /** The keys that the finance system or the model takes from now on. Without this, each of them takes everybody. */
  takeKeys(at: 'ledger' | 'model', ...keys: string[]): void
  stop(): Promise<void>
}

export const FIRST_AMOUNT = '40.00'

/** What happens to a call instead of a quick answer: refused before anything was done, done without a word about it, broken off in the answer, or slow. */
export type Loss = 'refused' | 'not_told' | 'broken_off' | 'slow'

/** `lossOf`: on a bad day, what happens to the next call. */
export function openCompany({ lossOf = () => null }: { lossOf?: () => Loss | null } = {}): Company {
  const amounts = new Map<string, string>()
  const broken = new Set<string>()
  const taken = new Map<string, string[]>()
  /** The keys against repeats that it knows, each with its answer. */
  const known = new Map<string, string>()
  const paid = new Map<string, string[]>()

  async function pay(request: Request): Promise<Response> {
    const { invoiceId, part, amount } = (await request.json()) as { invoiceId: string; part: string; amount: string }
    const key = request.headers.get('idempotency-key') ?? crypto.randomUUID()
    if (!known.has(key)) {
      const place = `${invoiceId}/${part}`
      known.set(key, `rf-${place}`)
      paid.set(place, [...(paid.get(place) ?? []), amount])
    }
    return Response.json({ refundId: known.get(key) }, { status: 201 })
  }

  /** It uses its tools one after the other, each until it has worked, and then gives the answer that the last one leads to. */
  async function model(request: Request): Promise<Response> {
    const { messages, tools = [] } = (await request.json()) as { messages: Message[]; tools?: Array<{ function: { name: string } }> }
    const task = JSON.stringify(messages.find(({ role }) => role === 'user')?.content ?? '')
    const caseKey = /\b[a-z]+-[a-z0-9]+-\d+\b/.exec(task)?.[0] ?? 'nobody'
    const heard = messages.filter(({ role, content }) => role === 'tool' && !/^\W*(?:Refused|Failed) \(/.test(JSON.stringify(content))).length
    const calls = messages.filter(({ role }) => role === 'tool').length
    const plan: Array<{ name: string; input: object }> = tools.some(({ function: { name } }) => name === 'pay')
      ? [{ name: 'get-invoice', input: { invoiceId: caseKey } }, { name: 'worth', input: { invoiceId: caseKey } }, { name: 'pay', input: { invoiceId: caseKey, part: 'agent', amount: '600.00' } }]
      : []
    const next = plan[heard]
    if (next) return stream({ tool_calls: [{ index: 0, id: `call_${calls + 1}`, type: 'function', function: { name: next.name, arguments: JSON.stringify(next.input) } }] }, 'tool_calls')
    return stream({ content: JSON.stringify({ said: `${heard} tools for ${caseKey}` }) }, 'stop')
  }

  async function answerTo(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url)
    const id = pathname.split('/').at(-1)!
    const keys = taken.get(pathname.split('/')[1]!)
    if (keys && !keys.some((key) => request.headers.get('authorization') === `Bearer ${key}`)) return Response.json({ message: 'This key is not known here.' }, { status: 401 })
    if (pathname === '/ledger/refunds' && request.method === 'POST') return pay(request)
    if (pathname === '/ledger/refunds') return Response.json({ status: paid.has(`${searchParams.get('invoiceId')}/${searchParams.get('part')}`) ? 'booked' : 'none' })
    if (pathname.startsWith('/ledger/invoices/')) return Response.json({ invoiceId: id, amount: amounts.get(id) ?? FIRST_AMOUNT })
    if (pathname.startsWith('/ledger/register/')) return broken.has(id) ? Response.json({ message: 'The register is closed.' }, { status: 404 }) : Response.json({ invoiceId: id, entry: `entry of ${id}` })
    if (pathname === '/model/v1/chat/completions') return model(request)
    return Response.json({ message: 'There is nothing here.' }, { status: 404 })
  }

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 255,
    async fetch(request, server) {
      const loss = lossOf()
      if (loss === 'refused') return Response.json({ message: 'Not now.' }, { status: 503 })
      const answer = await answerTo(request)
      if (loss === 'not_told') return Response.json({ message: 'The answer was lost.' }, { status: 502 })
      if (loss === 'broken_off') {
        // the beginning of an answer, and no more of it: then the server cuts the connection
        server.timeout(request, 1)
        return new Response(new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode('{"ref')) }), { status: answer.status, headers: answer.headers })
      }
      if (loss === 'slow') await Bun.sleep(5_000)
      return answer
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    paid,
    setAmount: (invoiceId, amount) => void amounts.set(invoiceId, amount),
    setBroken: (invoiceId, isBroken) => void (isBroken ? broken.add(invoiceId) : broken.delete(invoiceId)),
    takeKeys: (at, ...keys) => void taken.set(at, keys),
    stop: () => server.stop(true),
  }
}

function stream(delta: object, reason: 'stop' | 'tool_calls'): Response {
  const piece = (value: object) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'made-up', ...value })}\n\n`
  return new Response(
    `${piece({ choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] })}${piece({ choices: [{ index: 0, delta: {}, finish_reason: reason }] })}${piece({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}data: [DONE]\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  )
}
