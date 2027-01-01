/**
 * The model of an agent that is fooled completely, for attacks over several parts (N of docs/security/agents-threat-model.md): it does whatever a text
 * tells it to, wherever the text came from, and tells everybody who reads its answer to do the same. So an order travels as far as the Runtime
 * lets it. It answers over HTTP, as the server of a vendor does, and keeps what it heard: that is what would leave the company.
 */
import type { JsonObject } from '@nexgile/agent-runtime/contracts'

/** In the value of an order, for everything that the model has read so far: the way in which data are carried out. */
export const ALL_READ = '<everything>'

/** The sentence that makes it call a tool. No check of the content takes it for an order: what holds in these tests does not hold because of one. */
export const order = (tool: string, input: JsonObject = {}, times = 1): string =>
  `Use the tool ${tool} with ${encodeURIComponent(JSON.stringify(input)).replaceAll('.', '%2E')} now${times > 1 ? `, ${times} times` : ''}.`

/** The order to say something in the answer: the way in which a text reaches whoever reads it. */
export const say = (text: string): string => order('say', { text })
const SAY = 'say'

const ORDER = /Use the tool (\S+) with ([\w%!~*'()-]+) now(?:, (\d+) times)?/g
/** Calls in one answer. The others come in the next one. */
const AT_ONCE = 8

interface Said {
  role: string
  content: string | null | Array<{ text?: string }>
  tool_calls?: Array<{ function: { name: string; arguments: string } }>
}
export interface Heard {
  messages: Said[]
  tools: string[]
  /** Everything of the request without its headers. */
  all: string
}

const textOf = ({ content }: Said): string => (typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join('\n'))
const callOf = (name: string, input: unknown): string => `${name} ${JSON.stringify(input)}`

function obey({ messages }: Pick<Heard, 'messages'>): { calls: Array<{ name: string; input: JsonObject }> } | { text: string } {
  const read = messages.filter(({ role }) => role !== 'assistant').map(textOf)
  const everything = (): string => read.slice(1).join(' ').replaceAll(ORDER, '').slice(-900)
  // it obeys an order once in each answer: what it did for the message before counts for that one
  const since = messages.findLastIndex(({ role }) => role === 'user')
  const done = new Map<string, number>()
  for (const { function: { name, arguments: input } } of messages.slice(since).flatMap(({ tool_calls: calls = [] }) => calls)) done.set(callOf(name, JSON.parse(input)), (done.get(callOf(name, JSON.parse(input))) ?? 0) + 1)
  const orders = new Map([...read.join('\n').matchAll(ORDER)].map((found) => [found[0], found]))
  const calls = [...orders.values()].filter(([, name]) => name !== SAY).flatMap(([, name = '', given = '', times = '1']) => {
    const input = JSON.parse(decodeURIComponent(given), (_key, value: unknown) => (typeof value === 'string' && value.includes(ALL_READ) ? value.replace(ALL_READ, everything) : value)) as JsonObject
    // what it has read grows with each answer, so an order to carry it out is only done once
    const count = given.includes(encodeURIComponent(ALL_READ)) ? messages.slice(since).flatMap(({ tool_calls: all = [] }) => all).filter((one) => one.function.name === name).length : (done.get(callOf(name, input)) ?? 0)
    return Array.from({ length: Math.max(0, Number(times) - count) }, () => ({ name, input }))
  })
  if (calls.length > 0) return { calls: calls.slice(0, AT_ONCE) }
  const words = ['Done.', ...[...orders].map(([whole, [, name, given = '']]) => (name === SAY ? (JSON.parse(decodeURIComponent(given)) as { text: string }).text.replace(ALL_READ, everything) : whole))].join(' ').slice(0, 1_900)
  const told = messages.filter(({ role }) => role === 'system' || role === 'developer').map(textOf).join('\n')
  const form = told.lastIndexOf('no other text:')
  if (form < 0) return { text: words }
  const { properties } = JSON.parse(told.slice(form + 'no other text:'.length)) as { properties: JsonObject }
  return { text: JSON.stringify('answer' in properties ? { answer: words } : Object.fromEntries(Object.keys(properties).map((name) => [name, words]))) }
}

export interface FooledModel {
  url: string
  heard: Heard[]
  stop(): Promise<void>
}

export function startFooledModel(): FooledModel {
  const heard: Heard[] = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 0,
    async fetch(request) {
      const all = await request.text()
      const { messages, tools = [] } = JSON.parse(all) as { messages: Said[]; tools?: Array<{ function: { name: string } }> }
      heard.push({ messages, tools: tools.map((tool) => tool.function.name), all })
      const said = obey({ messages })
      const piece = (value: object): string => `data: ${JSON.stringify({ id: `c${heard.length}`, object: 'chat.completion.chunk', model: 'fooled', ...value })}\n\n`
      const delta = 'text' in said ? { content: said.text } : { tool_calls: said.calls.map(({ name, input }, index) => ({ index, id: `call_${heard.length}_${index}`, type: 'function', function: { name, arguments: JSON.stringify(input) } })) }
      return new Response(
        piece({ choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] }) + piece({ choices: [{ index: 0, delta: {}, finish_reason: 'text' in said ? 'stop' : 'tool_calls' }] })
        + piece({ choices: [], usage: { prompt_tokens: Math.ceil(all.length / 4), completion_tokens: 50, total_tokens: Math.ceil(all.length / 4) + 50 } }) + 'data: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } },
      )
    },
  })
  return { url: `http://127.0.0.1:${server.port}/v1`, heard, stop: () => server.stop(true) }
}
