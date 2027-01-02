/**
 * The model that reads documents for `map draft`: any service that speaks like the API of OpenAI (chat completions), also one on this
 * machine. The answer comes as a stream, because some servers and proxies close a connection on which nothing moves for minutes.
 */
import { StringDecoder } from 'node:string_decoder'
import type { DraftModel } from '@nexgile/agent-ontology/from-sql'
import { startOf } from '@nexgile/agent-spec/cut'
import type { Call, Option, Surroundings } from './command.ts'
import { CommandError, EXIT, wrongUse } from './exit.ts'
import { addressOf, noAnswer, NoAnswer, sender } from './http.ts'
import { VERSION } from './version.ts'

export const MODEL_OPTIONS: Record<string, Option> = {
  model: { value: '<name>', says: 'For documents: the model that reads them, as its service calls it.' },
  'model-service': { value: '<address>', says: 'Where the model is, such as https://api.anthropic.com/v1. It has to speak like the API of OpenAI.' },
  'model-key': { value: '<variable>', says: 'The name of the variable with your key for this service. Without it, no key is sent.' },
}
const EXAMPLE = { address: 'https://api.anthropic.com/v1', key: 'the key and your documents', how: 'give the name of a variable with the key: --model-key ANTHROPIC_API_KEY', what: 'a service' }

/** A model can think for a while before the first word. */
const QUIET_MS = 300_000
/** Waits before the second, the third and the fourth try, when the service does not say how long. */
const WAITS_MS = [2_000, 10_000, 30_000]
const LONGEST_WAIT_MS = 120_000
const MAY_COME_BACK = new Set(['ECONNRESET', 'EPIPE', 'EAI_AGAIN'])
/** A model may think before it answers, and nearly all services count that against the same maximum. */
const ROOM_TO_THINK = 16_384
/** OpenAI's newer models refuse the old name, and other services do not know the new one: they take it for nothing, and the answer has no end. */
const mostTokens = (host: string, most: number) => ({ [/(^|\.)(openai|azure)\.com$/i.test(host) ? 'max_completion_tokens' : 'max_tokens']: most })
/**
 * DeepSeek's models think before every answer unless they are told not to: seven minutes and 190,000 tokens for two procedures, and twelve
 * seconds and 9,500 tokens without it. Code checks every sentence anyway, and the Runtime asks them the same way.
 * No other service is told anything: each has its own word for it, and some refuse a word that they do not know.
 */
export const noThinking = (host: string): { thinking?: { type: 'disabled' } } => (/(^|\.)deepseek\.com$/i.test(host) ? { thinking: { type: 'disabled' } } : {})
/** More than any answer has. */
const MOST_CHARACTERS = 2_000_000

export interface OpenedModel {
  name: string
  /** The host, as people see it. */
  at: string
  model: DraftModel
}

type Chunk = {
  model?: unknown
  choices?: Array<{ delta?: { content?: unknown }; message?: { content?: unknown }; finish_reason?: unknown }>
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } | null
  error?: { message?: unknown } | string | null
}
interface Answer {
  status: number
  retryAfter: string | undefined
  isStream: boolean
  text: string
  model: string | null
  usage: { input: number; output: number }
  /** Why it ended: `stop`, `length`. Null when the connection was closed in the middle. */
  ended: string | null
  error: string | null
}

export function openModel({ options }: Call, { env }: Surroundings, pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))): OpenedModel | null {
  const { model: name, 'model-service': service, 'model-key': variable } = options
  if (name === undefined && service === undefined && variable === undefined) return null
  if (name === undefined || service === undefined) throw wrongUse(`--model and --model-service belong together, such as --model claude-haiku-5-5 --model-service ${EXAMPLE.address} --model-key ANTHROPIC_API_KEY.`)
  const base = addressOf(service, '--model-service', EXAMPLE)
  // what was given is not repeated: it may be the key itself, and that would stay in the history of the shell and in the log
  if (variable !== undefined && !/^[a-z_]\w*$/i.test(variable)) throw wrongUse('--model-key takes the name of a variable, such as --model-key ANTHROPIC_API_KEY. The key itself would stay in the history of the shell.')
  const key = variable === undefined ? undefined : env[variable]?.trim()
  if (variable !== undefined && !key) throw wrongUse(`The variable ${variable} is empty or not set. It has your key for ${base.host}.`)
  if (key && /[^\x21-\x7e]/.test(key)) throw wrongUse(`The variable ${variable} holds signs that no key has.`)
  const open = sender(base, env)
  /** A service can repeat the key in an error, or its first and last signs: "****1f2e". */
  const said = (text: string): string => startOf(key ? text.replaceAll(key, '…').replace(/[\w-]*\*{3,}[\w-]*/g, '…') : text, 500)

  const send = (body: string): Promise<Answer> =>
    new Promise((resolve, reject) => {
      const headers = { accept: 'text/event-stream', 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)), 'user-agent': `nexgile-agents/${VERSION}`, ...(key ? { authorization: `Bearer ${key}` } : {}) }
      const request = open('/chat/completions', { method: 'POST', headers, timeout: QUIET_MS }, (response) => {
        const { statusCode: status = 0 } = response
        const isStream = /^text\/event-stream\b/i.test(response.headers['content-type'] ?? '')
        const answer: Answer = { status, retryAfter: response.headers['retry-after'], isStream, text: '', model: null, usage: { input: 0, output: 0 }, ended: null, error: null }
        const reader = new StringDecoder('utf8')
        let rest = ''
        response.on('data', (part: Buffer) => {
          rest += reader.write(part)
          if (isStream) {
            const lines = rest.split(/\r\n|\n|\r(?!$)/)
            rest = lines.pop()!
            for (const line of lines) if (line.startsWith('data:')) take(answer, line.slice(5))
          }
          if (rest.length + answer.text.length > MOST_CHARACTERS) request.destroy(Object.assign(new Error('too much'), { code: 'too much for an answer' }))
        })
        response.on('error', reject)
        response.on('close', () => (response.complete ? undefined : reject(Object.assign(new Error('closed'), { code: 'ECONNRESET' }))))
        response.on('end', () => {
          if (isStream) take(answer, rest.replace(/^data:/, ''))
          else if (!take(answer, rest)) answer.error ??= 'the answer is no JSON'
          resolve(answer)
        })
      })
      request.on('timeout', () => request.destroy(new NoAnswer()))
      request.on('error', reject)
      request.end(body)
    })

  const ask: DraftModel['ask'] = async ({ instructions, text, answer: schema, maxOutputTokens }) => {
    const body = (most: number): string => JSON.stringify({
      model: name,
      messages: [{ role: 'system', content: `${instructions}\n\nThe JSON Schema of your answer:\n${JSON.stringify(schema)}` }, { role: 'user', content: text }],
      ...mostTokens(base.hostname, most),
      ...noThinking(base.hostname),
      stream: true,
      stream_options: { include_usage: true },
    })
    let most = maxOutputTokens + ROOM_TO_THINK
    for (let attempt = 0; ; attempt++) {
      let wait: number | undefined = WAITS_MS[attempt]
      let failed: CommandError
      try {
        const { status, retryAfter, isStream, error, ended, model, usage, text: words } = await send(body(most))
        if (status >= 200 && status < 300 && error === null && ended !== null) return { text: ended === 'length' ? '' : words, model: model ?? name, usage }
        // a smaller model, which cannot write so much
        if (status === 400 && most > maxOutputTokens && /max_\w*tokens/i.test(error ?? '')) {
          most = maxOutputTokens
          attempt--
          continue
        }
        if (status === 401 || status === 403) throw new CommandError(EXIT.notAllowed, 'model_not_allowed', `${base.host} does not let this key use the model "${name}"${error ? `: ${said(error)}` : '.'}`)
        if (status >= 300 && status < 500 && status !== 408 && status !== 409 && status !== 429) throw new CommandError(EXIT.problem, 'model_refused', `${base.host} answers with the status ${status}: ${said(error ?? 'no reason')}`)
        if (status < 300 && !isStream) throw new CommandError(EXIT.problem, 'no_model', `${base.host} gives an answer that is none of a model: ${said(error ?? 'it does not say how it ended')}`)
        failed = new CommandError(EXIT.notReachable, 'model_unavailable', status >= 400 ? `${base.host} cannot answer now, with the status ${status}${error ? `: ${said(error)}` : '.'}` : `${base.host} stopped in the middle of an answer${error ? `: ${said(error)}` : '.'}`)
        const seconds = retryAfter !== undefined && /^\d{1,6}$/.test(retryAfter) ? Number(retryAfter) : null
        if (seconds !== null && wait !== undefined) wait = seconds * 1_000 > LONGEST_WAIT_MS ? undefined : seconds * 1_000
      } catch (err) {
        if (err instanceof CommandError) throw err
        failed = noAnswer(err, base.host, env)
        // a service that is not there will not be there in ten seconds
        if (!MAY_COME_BACK.has((err as NodeJS.ErrnoException).code ?? '')) throw failed
      }
      if (wait === undefined) throw failed
      await pause(wait)
    }
  }
  return { name, at: base.host, model: { ask } }
}

/** Takes one piece of the answer in, or a whole one from a service that does not stream. False when it is no JSON. */
function take(answer: Answer, data: string): boolean {
  const text = data.trim()
  if (text === '') return true
  if (text === '[DONE]') {
    answer.ended ??= 'stop'
    return true
  }
  let chunk: Chunk
  try {
    chunk = JSON.parse(text) as Chunk
  } catch {
    return false
  }
  if (typeof chunk !== 'object' || chunk === null) return false
  const { choices, usage, error, model } = chunk
  if (error) answer.error = typeof error === 'string' ? error : typeof error.message === 'string' ? error.message : 'it gives no reason'
  if (typeof model === 'string' && model !== '') answer.model = model
  const [choice] = Array.isArray(choices) ? choices : []
  const words = choice?.delta?.content ?? choice?.message?.content
  if (typeof words === 'string') answer.text += words
  if (typeof choice?.finish_reason === 'string') answer.ended = choice.finish_reason
  if (usage) answer.usage = { input: Number(usage.prompt_tokens) || 0, output: Number(usage.completion_tokens) || 0 }
  return true
}
