/** A provider of models for the chat without a workspace that is only made up: it answers what a test says, one question after the other, and writes down what it got. */
import type { JsonObject } from '@earendil-works/pi-ai'

export interface GotByModel {
  instructions: string
  /** Everything after the instructions, as `role: text`. */
  talk: string[]
  /** The names of the tools it was offered. */
  tools: string[]
  mayUseTools: boolean
  /** How much it may write at most, with what it thinks. */
  room: number | undefined
}
export type ModelSays =
  | { text?: string; calls?: Array<[name: string, args: JsonObject]>; usage?: { in: number; out: number }; isCut?: true }
  | { status: number; error?: string }
  /** Some words, and then the line breaks. `hangs`: nothing more comes. */
  | { text: string; breaks: true }
  | { text: string; hangs: true }

type Content = string | null | Array<{ text?: string }>
const textOf = (content: Content | undefined): string => (typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join(''))
const line = (data: object | string) => `data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`
const chunk = (choice: object, usage?: object) => line({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'deepseek-v4-flash', choices: [{ index: 0, ...choice }], ...(usage && { usage }) })

export class ScriptedChat {
  asked: GotByModel[] = []
  /** What it says to its nth question of this test, from 1. */
  says: (got: GotByModel, n: number) => ModelSays | Promise<ModelSays> = () => ({ text: 'Good day' })
  private readonly before = globalThis.fetch

  constructor() {
    globalThis.fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.host !== 'api.deepseek.com') return this.before(input, init)
      return this.answer(JSON.parse(String(init?.body ?? (await (input as Request).text()))))
    }, { preconnect: this.before.preconnect }) as typeof fetch
  }

  /** The next test begins at its first question. */
  reset(says: ScriptedChat['says'] = () => ({ text: 'Good day' })): void {
    this.asked = []
    this.says = says
  }

  close(): void {
    globalThis.fetch = this.before
  }

  /** The answer to one question as a service of models gives it, for a test that has one of its own on a port. */
  async answer(body: { messages: Array<{ role: string; content?: Content; tool_calls?: Array<{ function: { name: string; arguments: string } }> }>; tools?: Array<{ function: { name: string } }>; tool_choice?: string; max_tokens?: number; max_completion_tokens?: number }): Promise<Response> {
    const [first, ...talk] = body.messages
    const got: GotByModel = {
      instructions: textOf(first!.content),
      talk: talk.map((one) => `${one.role}: ${textOf(one.content)}${(one.tool_calls ?? []).map((call) => `[${call.function.name} ${call.function.arguments}]`).join('')}`),
      tools: (body.tools ?? []).map((tool) => tool.function.name),
      mayUseTools: body.tool_choice !== 'none',
      room: body.max_completion_tokens ?? body.max_tokens,
    }
    this.asked.push(got)
    const says = await this.says(got, this.asked.length)
    if ('status' in says) return Response.json({ error: { message: says.error ?? 'made up' } }, { status: says.status })
    const words = says.text ? chunk({ delta: { role: 'assistant', content: says.text } }) : ''
    const headers = { 'content-type': 'text/event-stream' }
    if ('breaks' in says || 'hangs' in says) {
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(words))
          if ('breaks' in says) setTimeout(() => controller.error(new Error('the line is gone')), 20)
        },
      }), { headers })
    }
    const { calls = [], usage = { in: 100, out: 20 }, isCut } = says
    const wanted = calls.map(([name, args], index) => chunk({ delta: { tool_calls: [{ index, id: `call_${this.asked.length}_${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } })).join('')
    const end = chunk({ delta: {}, finish_reason: isCut ? 'length' : calls.length > 0 ? 'tool_calls' : 'stop' }, { prompt_tokens: usage.in, completion_tokens: usage.out, total_tokens: usage.in + usage.out })
    return new Response(words + wanted + end + line('[DONE]'), { headers })
  }
}
