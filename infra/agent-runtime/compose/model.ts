/**
 * A made-up model for the refund example: a program of a few rules that speaks as a service with OpenAI's chat completions does. It needs
 * no key, costs nothing, and does what the instructions of the agent "letter-reader" say: it looks at the invoices of the customer with
 * the tool, takes the one that the letter names, and fills in the form. For everything else it is no use.
 */
import { z } from 'zod'

const Request = z.object({
  model: z.string(),
  messages: z.array(z.object({ role: z.string(), content: z.unknown() })),
  tools: z.array(z.object({ function: z.object({ name: z.string() }) })).default([]),
})
const Input = z.object({ customerId: z.string(), letter: z.string() })
const Invoice = z.object({ id: z.string(), total: z.string(), description: z.string().default('') })
type Invoice = z.infer<typeof Invoice>

/** The texts that the Runtime marked as data in a message, such as `<data-… source="input">`, without the marks. */
function dataIn(content: unknown): string[] {
  const text = typeof content === 'string' ? content : JSON.stringify(content)
  return [...text.matchAll(/<(data-[0-9a-f]+) [^>]*>\n([\s\S]*?)\n<\/\1>/g)].map(([, , inner]) => inner!)
}

const words = (text: string) => new Set(text.toLowerCase().match(/\p{L}{4,}/gu) ?? [])

/** The invoice whose number stands in the letter, else the one whose description has the most words of it. */
function invoiceOf(letter: string, invoices: Invoice[]): Invoice | undefined {
  const named = invoices.find(({ id }) => new RegExp(`\\b${RegExp.escape(id)}\\b`).test(letter))
  if (named) return named
  const said = words(letter)
  const fits = invoices.map((invoice) => ({ invoice, count: [...words(invoice.description)].filter((word) => said.has(word)).length }))
  return fits.filter(({ count }) => count > 0).sort((a, b) => b.count - a.count)[0]?.invoice
}

/** The answer of the agent for a letter and the invoices of its customer. */
export function readLetter(letter: string, invoices: Invoice[]): { invoiceId: string; amount: string; reason: 'broken' | 'late' | 'wrong-item' | 'other' } {
  const reason = /broken|damaged|scratch/i.test(letter) ? 'broken' : /late|delay/i.test(letter) ? 'late' : /wrong|different/i.test(letter) ? 'wrong-item' : 'other'
  const invoice = invoiceOf(letter, invoices)
  if (!invoice) return { invoiceId: 'none', amount: '0.00', reason }
  return { invoiceId: invoice.id, amount: /(\d+\.\d{2}) euros/.exec(letter)?.[1] ?? invoice.total, reason }
}

type Turn = { tool: string; input: string } | { text: string }

function turnOf({ messages, tools }: z.infer<typeof Request>): Turn {
  const input = messages.filter(({ role }) => role === 'user').flatMap(({ content }) => dataIn(content)).map(readJson).map((value) => Input.safeParse(value)).find(({ success }) => success)?.data
  if (!input) return { text: 'I read letters about refunds only.' }
  const seen = messages.filter(({ role }) => role === 'tool').at(-1)
  const tool = tools.map((one) => one.function.name).find((name) => name.includes('list-invoices') || name.includes('list_invoices'))
  if (!seen && tool) return { tool, input: JSON.stringify({ customerId: input.customerId }) }
  const items = seen ? dataIn(seen.content).map(readJson).map((value) => z.object({ items: z.array(Invoice) }).safeParse(value)).find(({ success }) => success)?.data?.items : undefined
  return { text: JSON.stringify(readLetter(input.letter, items ?? [])) }
}

function readJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export async function answerAsModel(request: globalThis.Request): Promise<Response> {
  if (new URL(request.url).pathname !== '/v1/chat/completions') return Response.json({ error: { message: 'There are chat completions only.' } }, { status: 404 })
  const read = Request.safeParse(await request.json().catch(() => null))
  if (!read.success) return Response.json({ error: { message: 'This is no request for a chat completion.' } }, { status: 400 })
  const turn = turnOf(read.data)
  const piece = (delta: object, finish: string | null) => ({ id: 'made-up', object: 'chat.completion.chunk', model: read.data.model, choices: [{ index: 0, delta, finish_reason: finish }] })
  const pieces = [
    'tool' in turn ? piece({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${crypto.randomUUID()}`, type: 'function', function: { name: turn.tool, arguments: turn.input } }] }, null) : piece({ role: 'assistant', content: turn.text }, null),
    piece({}, 'tool' in turn ? 'tool_calls' : 'stop'),
    { id: 'made-up', object: 'chat.completion.chunk', model: read.data.model, choices: [], usage: { prompt_tokens: 600, completion_tokens: 25, total_tokens: 625 } },
  ]
  return new Response(`${pieces.map((one) => `data: ${JSON.stringify(one)}\n\n`).join('')}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
}
