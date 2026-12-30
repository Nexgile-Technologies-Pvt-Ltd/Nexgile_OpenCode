/**
 * The second model of the counter (MSR-3), over the chat API that DeepSeek and many others have. The key comes from the
 * environment, is sent to the model's own address and is written nowhere.
 */
import { addUsage, MODELS, usageIn, type Spent } from '../oss-harness/recorder.ts'
import type { Judge, Question } from './judge.ts'

/** Tries for one question: a busy model (429, 5xx) or a lost connection is asked again. */
const TRIES = 3
const TIMEOUT_MS = 180_000

export type JudgeModel = (typeof MODELS)[number]['upstream']
export const JUDGE_MODELS = MODELS.map((m) => m.upstream) as readonly JudgeModel[]
/** The quick model: `judge-check` says how often it agrees with a person. */
export const JUDGE_MODEL: JudgeModel = 'deepseek-flash'

export interface ModelOptions {
  apiKey: string
  model?: JudgeModel
  /** Lets the model think before it answers. It costs ten times as much, and agreed no better with the judgements made by hand (30 December 2026) */
  think?: boolean
  url?: string
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  wait?: (ms: number) => Promise<unknown>
}

type Tried = { text: string; usd: number } | { again: boolean; words: string }

/** The text of an answer, or '' when it has none. */
function contentOf(raw: string): string {
  try {
    const content = (JSON.parse(raw) as { choices?: Array<{ message?: { content?: unknown } }> }).choices?.[0]?.message?.content
    return typeof content === 'string' ? content : ''
  } catch {
    return ''
  }
}

export function modelJudge({ apiKey, model = JUDGE_MODEL, think = false, url = 'https://api.deepseek.com/v1', fetch: send = fetch, wait = Bun.sleep }: ModelOptions): Judge {
  const { prices } = MODELS.find((m) => m.upstream === model)!
  const body = ({ system, text, ask }: Question) =>
    JSON.stringify({
      model,
      temperature: 0,
      thinking: { type: think ? 'enabled' : 'disabled' },
      max_tokens: 16_000,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: `${text}\n\n${ask}` },
      ],
    })

  const once = async (question: Question): Promise<Tried> => {
    let answer: Response
    let raw: string
    try {
      answer = await send(`${url}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: body(question),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      raw = await answer.text()
    } catch (error) {
      return { again: true, words: error instanceof Error && error.name === 'TimeoutError' ? `no answer in ${TIMEOUT_MS / 1000} seconds` : 'no connection' }
    }
    if (!answer.ok) return { again: answer.status === 429 || answer.status >= 500, words: `HTTP ${answer.status}` }
    const spent: Spent = { requests: 0, failed: 0, input: 0, cached: 0, output: 0, usd: 0 }
    addUsage(spent, usageIn(raw), prices)
    return { text: contentOf(raw), usd: spent.usd }
  }

  return {
    model: think ? `${model}, thinking` : model,
    async ask(question) {
      for (let tried = 1; ; tried++) {
        const got = await once(question)
        if ('text' in got) return got
        if (!got.again || tried >= TRIES) throw new Error(got.words)
        await wait(1_000 * 4 ** (tried - 1))
      }
    },
  }
}
