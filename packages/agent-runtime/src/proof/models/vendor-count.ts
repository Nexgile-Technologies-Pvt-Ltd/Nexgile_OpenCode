/**
 * What a vendor writes about the tokens of an answer, read out of the answer as it came over the line. It is what stands on the invoice, and it is read a
 * second time here on purpose, by another way than the calls of the agents: only so does a mistake in their count show.
 *
 * - OpenAI and Azure: https://platform.openai.com/docs/api-reference/chat/object and .../responses/object
 * - Anthropic: https://platform.claude.com/docs/en/build-with-claude/streaming. The last number of the output is the one that counts
 * - Amazon Bedrock: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_TokenUsage.html
 * - Google: https://docs.cloud.google.com/vertex-ai/generative-ai/docs/reference/rest/v1/GenerateContentResponse#UsageMetadata
 */
import type { Fetch } from '../../http/index.ts'
import type { HeardAnswer } from '../../models/index.ts'

export interface VendorCount {
  /** Everything that went in, also what came from a cache or was put into one. */
  input: number
  output: number
}
export interface LineSeen {
  status: number
  /** For how long the vendor asks to wait. Null: it does not say it. */
  waitMs: number | null
  /** Null: the answer has no count, or it was no answer. */
  count: VendorCount | null
}

type Numbers = Record<string, unknown>
const of = (from: Numbers, ...names: string[]): number | null => {
  const found = names.map((name) => from[name]).find((one) => typeof one === 'number')
  return found === undefined ? null : (found as number)
}

/** The JSON that begins at this brace. Null: it does not end, or it is none. */
function objectAt(text: string, from: number): Numbers | null {
  for (let at = from, depth = 0; at < text.length && at < from + 4_000; at++) {
    if (text[at] === '{') depth++
    else if (text[at] === '}' && --depth === 0) {
      try {
        return JSON.parse(text.slice(from, at + 1)) as Numbers
      } catch {
        return null
      }
    }
  }
  return null
}

/** `text`: the answer with whatever is around its JSON, such as the lines of a stream or the frames of Amazon. */
export function countIn(text: string): VendorCount | null {
  let input: number | null = null
  let output: number | null = null
  for (const { index, 0: mark } of text.matchAll(/"(?:usage|usageMetadata)"\s*:\s*\{/g)) {
    const usage = objectAt(text, index + mark.length - 1)
    if (!usage) continue
    // of these two the first number has everything in it. The others say apart what a cache had
    const whole = of(usage, 'prompt_tokens', 'promptTokenCount') ?? ('input_tokens_details' in usage || 'total_tokens' in usage ? of(usage, 'input_tokens') : null)
    const apart = of(usage, 'input_tokens', 'inputTokens')
    const cached = (of(usage, 'cache_read_input_tokens', 'cacheReadInputTokens') ?? 0) + (of(usage, 'cache_creation_input_tokens', 'cacheWriteInputTokens') ?? 0)
    const inside = whole ?? (apart === null ? null : apart + cached)
    if (inside !== null) input = Math.max(input ?? 0, inside)
    const all = of(usage, 'total_tokens', 'totalTokens', 'totalTokenCount')
    const written = of(usage, 'completion_tokens', 'output_tokens', 'outputTokens', 'candidatesTokenCount')
    // some count what the model thought beside its answer, and only the sum has both
    const out = all !== null && inside !== null && all >= inside ? all - inside : written
    if (out !== null) output = Math.max(output ?? 0, out)
  }
  return input === null && output === null ? null : { input: input ?? 0, output: output ?? 0 }
}

const waitOf = (headers: Headers): number | null => {
  const [ms, seconds] = [headers.get('retry-after-ms'), headers.get('retry-after')]
  if (ms !== null && /^\d+(?:\.\d+)?$/.test(ms)) return Number(ms)
  if (seconds === null) return null
  if (/^\d+(?:\.\d+)?$/.test(seconds)) return Number(seconds) * 1_000
  const at = Date.parse(seconds)
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now())
}

/** Looks at every answer of a vendor on its way to the Runtime, and changes nothing in it. */
export function watching(fetch: Fetch): { fetch: Fetch; /** All answers until now, when they are over. */ seen(): Promise<LineSeen[]> } {
  const seen: Array<Promise<LineSeen>> = []
  return {
    fetch: async (input, init) => {
      const response = await fetch(input, init)
      const { status, headers, body } = response
      if (body === null) {
        seen.push(Promise.resolve({ status, waitMs: waitOf(headers), count: null }))
        return response
      }
      const [own, theirs] = body.tee()
      // an answer that somebody has broken off says no count
      seen.push(new Response(own).text().then((text) => countIn(text), () => null).then((count) => ({ status, waitMs: waitOf(headers), count })))
      return new Response(theirs, { status, statusText: response.statusText, headers })
    },
    seen: () => Promise.all(seen),
  }
}

/** The same for Amazon Bedrock, whose own library holds the line: it gives each piece as Amazon wrote it, before anything is counted here. */
export function listening(): { hears(): HeardAnswer; seen(): Promise<LineSeen[]> } {
  const seen: LineSeen[] = []
  return {
    hears: () => {
      let count: VendorCount | null = null
      return {
        piece: (piece) => void (count = countIn(JSON.stringify(piece) ?? '') ?? count),
        ends: (status) => void seen.push({ status: status ?? 0, waitMs: null, count }),
      }
    },
    seen: () => Promise.resolve([...seen]),
  }
}
