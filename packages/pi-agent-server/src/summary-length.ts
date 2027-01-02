import { createAssistantMessageEventStream, type AssistantMessage, type Context } from '@earendil-works/pi-ai'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'

/**
 * How long the summary may be that takes the place of a conversation's older messages, in tokens: a twentieth of the
 * window, 8,000 at most. Pi names no length and tells the model to keep all of the earlier summary, so each summary of a
 * long run was longer than the one before it, until the instructions, the tools and the summary filled the window and
 * the agent only read its files again (#1729).
 */
export function summaryTokensFor(contextWindow: number): number {
  return Math.max(1_000, Math.min(8_000, Math.floor(contextWindow / 20)))
}

/** Pi's own measure for a text's tokens. */
const CHARACTERS_PER_TOKEN = 4
/** Markdown with names of files in it: characters for each word a model counts. */
const CHARACTERS_PER_WORD = 7
/** A model does not count exactly. Only a summary this many times too long is worth a second request. */
const TOLERANCE = 1.5

const wordsFor = (tokens: number): number => Math.round((tokens * CHARACTERS_PER_TOKEN) / CHARACTERS_PER_WORD / 50) * 50

const lengthRule = (words: number): string => `# Length
The whole summary has at most ${words} words. This comes before the instruction to preserve all existing information: when the previous summary is longer, or would become longer, make it shorter.
- Keep: what the user asked for, their rules and decisions, what was changed and where, errors that are still open, and the exact next step.
- Finished steps: one line for each result, never one for each file that was read or command that was run.
- Leave out what can be read again from a file or asked again from a tool. Name the file and the place, do not repeat its content.`

/**
 * What the summary has to know about the work after it. An agent that reads all files of a change before it writes the
 * first one is summarized before it writes anything, reads them all again, and so on: seen for an hour with a window of
 * 128,000 tokens, of which the instructions, the tools and the summary take half (#1729).
 */
const roomRule = (words: number): string => `# Room
After this summary the assistant can read about ${words} words, code included, until its history is summarized again. What it has read is gone then; what it has written to files stays.
So "Next Steps" is made of parts that each fit into that room: for each part the few files to read again, and the change to write right after reading them. When this conversation read files and changed none, the first next step is the first change to write, not more reading: say so in these words.`

const shortenPrompt = (summary: string, words: number): string => `<summary>
${summary}
</summary>

The summary above is too long. Write it again with the same headings.

${lengthRule(words)}`

/** Whether a request is Pi's for a summary: `SUMMARIZATION_SYSTEM_PROMPT`, which Pi does not export. */
export function asksForSummary(context: Context): boolean {
  const first = context.messages[0]
  const instructions = context.systemPrompt ?? (first?.role === 'system' ? first.content : undefined)
  return typeof instructions === 'string' && instructions.startsWith('You are a context summarization assistant.')
}

const withPrompt = (context: Context, change: (prompt: string) => string): Context => {
  const asked = context.messages.at(-1)
  if (asked?.role !== 'user') return context
  const prompt = typeof asked.content === 'string' ? asked.content : asked.content.map(part => (part.type === 'text' ? part.text : '')).join('')
  return { ...context, messages: [...context.messages.slice(0, -1), { ...asked, content: [{ type: 'text', text: change(prompt) }] }] }
}

const textOf = (message: AssistantMessage): string => message.content.map(part => (part.type === 'text' ? part.text : '')).join('')

const usageOfBoth = (a: AssistantMessage['usage'], b: AssistantMessage['usage']): AssistantMessage['usage'] => ({
  ...b,
  input: a.input + b.input,
  output: a.output + b.output,
  cacheRead: a.cacheRead + b.cacheRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
  ...(a.cacheWrite1h === undefined && b.cacheWrite1h === undefined ? {} : { cacheWrite1h: (a.cacheWrite1h ?? 0) + (b.cacheWrite1h ?? 0) }),
  ...(a.reasoning === undefined && b.reasoning === undefined ? {} : { reasoning: (a.reasoning ?? 0) + (b.reasoning ?? 0) }),
  totalTokens: a.totalTokens + b.totalTokens,
  cost: {
    input: a.cost.input + b.cost.input,
    output: a.cost.output + b.cost.output,
    cacheRead: a.cost.cacheRead + b.cost.cacheRead,
    cacheWrite: a.cost.cacheWrite + b.cost.cacheWrite,
    total: a.cost.total + b.cost.total,
  },
})

/**
 * Lets each request for a summary (automatic, or by /compact) say how long the summary may be and how much the agent can
 * read after it, and has a summary that is much longer all the same written again, once. The runtime is the only place that sees these requests: Pi sends them
 * past its extensions.
 */
export function keepSummariesShort(
  runtime: Pick<ModelRuntime, 'streamSimple'>,
  windowOf: (model: { contextWindow: number }) => number,
  log: (message: string) => void,
  /** What else a request for a summary says at this moment. */
  moreRules: () => string | null = () => null,
  /** What the requests for one summary used, also when it failed or was stopped: no message of the chat holds it. */
  onUsed: (model: string, usage: AssistantMessage['usage']) => void = () => {},
): void {
  const streamSimple = runtime.streamSimple.bind(runtime)
  runtime.streamSimple = (model, context, options) => {
    if (!asksForSummary(context)) return streamSimple(model, context, options)
    const tokens = summaryTokensFor(windowOf(model))
    const words = wordsFor(tokens)
    const room = wordsFor(windowOf(model) / 4)
    const answer = createAssistantMessageEventStream()
    void (async () => {
      let message = await streamSimple(model, withPrompt(context, prompt => [prompt, lengthRule(words), roomRule(room), moreRules()].filter(Boolean).join('\n\n')), options).result()
      const summary = textOf(message)
      if (message.stopReason === 'stop' && summary.length > tokens * CHARACTERS_PER_TOKEN * TOLERANCE) {
        const shorter = await streamSimple(model, withPrompt(context, () => shortenPrompt(summary, words)), options).result()
        const text = textOf(shorter)
        const usable = shorter.stopReason === 'stop' && text.trim() !== '' && text.length < summary.length
        log(`[summary] ${summary.length} characters where ${words} words were asked for; written again: ${usable ? text.length : `not usable (${shorter.stopReason})`}`)
        message = { ...(usable ? shorter : message), usage: usageOfBoth(message.usage, shorter.usage) }
      }
      onUsed(model.id, message.usage)
      if (message.stopReason === 'error' || message.stopReason === 'aborted') answer.push({ type: 'error', reason: message.stopReason, error: message })
      else answer.push({ type: 'done', reason: message.stopReason === 'pending' ? 'stop' : message.stopReason, message })
      answer.end()
    })()
    return answer
  }
}
