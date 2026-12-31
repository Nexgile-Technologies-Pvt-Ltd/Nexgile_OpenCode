/**
 * One question to a real model, for the measurements of this folder (README.md): no tools, no conversation, as an agent job
 * without tools asks it. With Anthropic's API, or with one that speaks as OpenAI's does.
 */
import { join } from 'node:path'

export interface ModelOptions {
  model: string
  kind: 'anthropic' | 'openai-compatible'
  address: string
  key: string
  /** US dollars for a million tokens: in, out. */
  prices: [number, number]
  /** A folder that keeps the answers: the same question to the same model is not paid for twice. */
  keep: string | null
  /** The longest answer in tokens, with what the model thinks (32,000 when absent). */
  maxTokens?: number
  /** Fields that a request has besides: how much the model thinks, in the words of the vendor. */
  extra?: Record<string, unknown>
}

export interface Answered {
  text: string
  inputTokens: number
  outputTokens: number
  costUsd: number
}

const TRIES = 4
/** A little less than what an agent job may take. */
const ANSWER_MS = 540_000

export async function askModel(o: ModelOptions, prompt: string): Promise<Answered> {
  const kept = o.keep === null ? null : Bun.file(join(o.keep, `${new Bun.CryptoHasher('sha256').update(JSON.stringify([o.address, o.model, prompt, ...(o.maxTokens || o.extra ? [o.maxTokens ?? null, o.extra ?? null] : [])])).digest('hex')}.json`))
  if (await kept?.exists()) return (await kept!.json()) as Answered
  const answered = await ask(o, prompt)
  if (kept) await Bun.write(kept, JSON.stringify(answered))
  return answered
}

async function ask(o: ModelOptions, prompt: string): Promise<Answered> {
  const anthropic = o.kind === 'anthropic'
  const url = `${o.address.replace(/\/$/, '')}${anthropic ? '/v1/messages' : '/chat/completions'}`
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(anthropic ? { 'x-api-key': o.key, 'anthropic-version': '2023-06-01' } : { authorization: `Bearer ${o.key}` }) }
  const body = JSON.stringify({ model: o.model, max_tokens: o.maxTokens ?? 32_000, messages: [{ role: 'user', content: prompt }], ...o.extra })
  for (let tries = 1; ; tries++) {
    const said = await once(url, headers, body)
    if ('json' in said) {
      const { json } = said
      const text = anthropic ? (json.content ?? []).map((c) => c.text ?? '').join('') : (json.choices?.[0]?.message.content ?? '')
      const [inputTokens, outputTokens] = anthropic ? [json.usage.input_tokens ?? 0, json.usage.output_tokens ?? 0] : [json.usage.prompt_tokens ?? 0, json.usage.completion_tokens ?? 0]
      return { text, inputTokens, outputTokens, costUsd: (inputTokens * o.prices[0] + outputTokens * o.prices[1]) / 1e6 }
    }
    if (!said.again || tries >= TRIES) throw new Error(`the vendor answered ${said.status ?? 'nothing'}`)
    await Bun.sleep(2_000 * 2 ** tries)
  }
}

interface Json {
  content?: Array<{ type: string; text?: string }>
  choices?: Array<{ message: { content: string } }>
  usage: Record<string, number>
}

/** One try. A vendor can accept a request and never end its answer: then it is asked again. The vendor's own words are never told, since they may repeat a part of the key. */
async function once(url: string, headers: Record<string, string>, body: string): Promise<{ json: Json } | { status: number | null; again: boolean }> {
  try {
    const res = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(ANSWER_MS) })
    if (res.ok) return { json: (await res.json()) as Json }
    return { status: res.status, again: res.status === 429 || res.status >= 500 }
  } catch {
    return { status: null, again: true }
  }
}

/** The options of the command line that say which model is asked, and with which variable's key. */
export const MODEL_FLAGS = {
  model: { type: 'string', default: 'claude-opus-5-6' },
  kind: { type: 'string', default: 'anthropic' },
  address: { type: 'string', default: 'https://api.anthropic.com' },
  key: { type: 'string', default: 'ANTHROPIC_API_KEY' },
  prices: { type: 'string', default: '4,20' },
  keep: { type: 'string', default: '' },
} as const

export function modelOf(values: Record<keyof typeof MODEL_FLAGS, string>): ModelOptions | null {
  const key = process.env[values.key]
  const [input, output] = values.prices.split(',').map(Number)
  if (!key || (values.kind !== 'anthropic' && values.kind !== 'openai-compatible') || !(input! >= 0) || !(output! >= 0)) return null
  return { model: values.model, kind: values.kind, address: values.address, key, prices: [input!, output!], keep: values.keep || null }
}

/** Runs the work with at most `size` at a time, in its order. */
export async function atOnce<T, R>(size: number, work: readonly T[], run: (one: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(work.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(size, work.length) }, async () => {
    while (next < work.length) {
      const i = next++
      out[i] = await run(work[i]!, i)
    }
  }))
  return out
}
