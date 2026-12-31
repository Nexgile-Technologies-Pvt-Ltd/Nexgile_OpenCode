/** EVR-5: the model that translates. The key comes from the environment only, and is never printed. */
export const MODELS = {
  // US dollars for a million tokens off-peak (the maker's price list, 2026-12-30): new input, input from its cache, output. Twice as much in the peak hours.
  'deepseek-flash': { input: 0.15, cached: 0.003, output: 0.6 },
  'deepseek-v4-pro': { input: 0.66, cached: 0.022, output: 1.98 },
} as const
export type Model = keyof typeof MODELS

export class Usage {
  calls = 0
  input = 0
  cached = 0
  output = 0
  dollars = 0
  add(model: Model, usage: { prompt_tokens?: number; prompt_cache_hit_tokens?: number; completion_tokens?: number } | undefined): void {
    const [input, cached, output] = [usage?.prompt_tokens ?? 0, usage?.prompt_cache_hit_tokens ?? 0, usage?.completion_tokens ?? 0]
    const price = MODELS[model]
    this.calls++
    this.input += input
    this.cached += cached
    this.output += output
    this.dollars += ((input - cached) * price.input + cached * price.cached + output * price.output) / 1e6
  }
  toString(): string { return `${this.calls} calls, ${this.input} tokens in (${this.cached} from the cache), ${this.output} out, about US$${this.dollars.toFixed(2)} off-peak` }
}

/** Asks for one JSON object. Null when the model cannot be reached or does not answer with one, after three tries. */
export async function askJson(model: Model, system: string, user: string, usage: Usage, ask: typeof fetch = fetch): Promise<Record<string, unknown> | null> {
  const key = process.env.DEEPSEEK_API_KEY
  if (!key) throw new Error('Set DEEPSEEK_API_KEY in the environment. The tool never asks for it and never writes it down.')
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await Bun.sleep(2000 * 3 ** (attempt - 1))
    try {
      const response = await ask('https://api.deepseek.com/chat/completions', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], response_format: { type: 'json_object' }, thinking: { type: 'disabled' }, temperature: 0.2, max_tokens: 8000 }),
        signal: AbortSignal.timeout(180_000),
      })
      if (response.status === 401 || response.status === 402) throw new NoUse(`The model's maker answered ${response.status}: the key or its money is not good.`)
      if (!response.ok) continue
      const answer = (await response.json()) as { usage?: Parameters<Usage['add']>[1]; choices?: Array<{ message?: { content?: string } }> }
      usage.add(model, answer.usage)
      const said: unknown = JSON.parse(answer.choices?.[0]?.message?.content ?? '')
      if (said && typeof said === 'object' && !Array.isArray(said)) return said as Record<string, unknown>
    } catch (error) {
      if (error instanceof NoUse) throw error
    }
  }
  return null
}
class NoUse extends Error {}
