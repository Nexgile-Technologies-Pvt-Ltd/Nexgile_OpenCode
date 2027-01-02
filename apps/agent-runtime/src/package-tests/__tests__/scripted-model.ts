/**
 * A model that follows a script: the same answer to the same question, without a vendor and without a cost. It speaks the protocol of OpenAI
 * over HTTP, so that the real client of the Runtime talks to it. Without another script it reads the letters of the package `refund`.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { readShort } from '@nexgile/agent-spec/short-table'

/** What stands in a request. */
export interface Asked {
  /** The name of the model that is asked. */
  model: string
  /** What the package tells the agent. */
  system: string
  /** The names of its tools. */
  tools: string[]
  /** The input of the agent. A model that judges reads texts first, and none of them is JSON. */
  input: JsonObject
  /** All that it is asked, first with its input. Behind it stands the document, when it reads one for a decision. */
  asked: string[]
  /** What its tools have answered so far, in their order. */
  answers: string[]
}
export interface ToolCall {
  tool: string
  input: JsonObject
}
/** `says`: an object is the answer to a schema, and a text that to a person who talks. `refuses`: it answers this one question with a status. */
export type ScriptAnswer = ToolCall | { calls: ToolCall[] } | { says: JsonObject | string } | { refuses: number }
/** One that promises its answer lets the caller wait. */
export type Script = (asked: Asked) => ScriptAnswer | Promise<ScriptAnswer>

export interface ScriptedModelServer {
  /** What stands behind `address:` in the settings. */
  url: string
  script: Script
  /** Null: it answers. Else the status with which it refuses everybody. */
  refuses: number | null
  /** What its maker says that it is. Null: only the name that was asked for. */
  version: string | null
  calls: number
  /** How much text it was given in all calls together, in tokens of four characters. */
  heard: number
  /** Every request as it came, for a test that sets a list. */
  requests: string[] | null
  /** What it answers as a model of the search, by its path: `/v1/embeddings` or `/v1/rerank`. Null: this is a question to a model that writes. */
  ofSearch?: (path: string, body: any) => object | null
  stop(): Promise<void>
}

interface Said {
  role: string
  content: string | null | Array<{ text?: string }>
}
const textOf = ({ content }: Said): string => (typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join('\n'))
/** The data between the first marks that the Runtime puts around it: JSON, or the short form when the agent gets its lists in it. */
export function dataIn(text: string): JsonObject {
  const inside = /<(data-\w+)[^>]*>\n([\s\S]*?)\n<\/\1>/.exec(text)?.[2]
  if (inside === undefined) throw new Error(`There is no data in this: ${text.slice(0, 300)}`)
  // a list in the short form begins with the number of its entries, as in "[12]{id,total}:"
  if (/^(?:\{|\[(?!\d+\]))/.test(inside)) return JSON.parse(inside) as JsonObject
  const read = readShort(inside)
  if (!read.ok) throw new Error(`This is no data: ${read.why}. ${inside.slice(0, 200)}`)
  return read.value as JsonObject
}

const REASONS: ReadonlyArray<[RegExp, string]> = [
  [/broken/, 'broken'],
  [/late|spät/, 'late'],
  [/wrong/, 'wrong-item'],
]
/** Looks at the invoices of the customer, and takes the one that the letter names. */
export const readsLetters = ({ input, answers: [invoices] }: Asked): ToolCall | { says: JsonObject } => {
  const { customerId, letter } = input as { customerId: string; letter: string }
  if (invoices === undefined) return { tool: 'list-invoices', input: { customerId } }
  const named = /inv-\d+/.exec(letter)?.[0]
  const invoice = (dataIn(invoices).items as Array<{ id: string; total: string }>).find(({ id }) => id === named)
  if (!invoice) return { says: { invoiceId: 'none', amount: '0.00', reason: 'other' } }
  const amount = /(\d+)[.,](\d\d) euro/i.exec(letter)
  return { says: { invoiceId: invoice.id, amount: amount ? `${amount[1]}.${amount[2]}` : invoice.total, reason: REASONS.find(([word]) => word.test(letter))?.[1] ?? 'other' } }
}

export function startScriptedModel(): ScriptedModelServer {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const text = await request.text()
      const number = ++model.calls
      model.requests?.push(text)
      if (model.refuses !== null) return Response.json({ error: { message: 'Not now' } }, { status: model.refuses })
      const ofSearch = model.ofSearch?.(new URL(request.url).pathname, JSON.parse(text))
      if (ofSearch) return Response.json(ofSearch)
      const { model: name, messages, tools = [] } = JSON.parse(text) as { model: string; messages: Said[]; tools?: Array<{ function: { name: string } }> }
      const system = messages.filter(({ role }) => role === 'system' || role === 'developer').map(textOf).join('\n')
      const asked = messages.filter(({ role }) => role === 'user').map(textOf)
      const answer = await model.script({ model: name, system, tools: tools.map((tool) => tool.function.name), get input() { return dataIn(asked[0]!) }, asked, answers: messages.filter(({ role }) => role === 'tool').map(textOf) })
      if ('refuses' in answer) return Response.json({ error: { message: 'Not now' } }, { status: answer.refuses })
      const calls = 'says' in answer ? [] : 'calls' in answer ? answer.calls : [answer]
      const delta = 'says' in answer ? { content: typeof answer.says === 'string' ? answer.says : JSON.stringify(answer.says) } : { tool_calls: calls.map(({ tool, input }, index) => ({ index, id: `call_${number}_${index}`, type: 'function', function: { name: tool, arguments: JSON.stringify(input) } })) }
      const heard = Math.ceil(text.length / 4)
      model.heard += heard
      const piece = (value: object) => `data: ${JSON.stringify({ id: `c${number}`, object: 'chat.completion.chunk', model: model.version ?? name, ...value })}\n\n`
      return new Response(
        piece({ choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] }) +
          piece({ choices: [{ index: 0, delta: {}, finish_reason: 'says' in answer ? 'stop' : 'tool_calls' }] }) +
          piece({ choices: [], usage: { prompt_tokens: heard, completion_tokens: 50, total_tokens: heard + 50 } }) +
          'data: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } },
      )
    },
  })
  const model: ScriptedModelServer = { url: `http://127.0.0.1:${server.port}/v1`, script: readsLetters, refuses: null, version: null, calls: 0, heard: 0, requests: null, stop: () => server.stop(true) }
  return model
}
