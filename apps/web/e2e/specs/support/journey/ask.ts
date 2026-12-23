/**
 * Questions to the judge model, answered as JSON. The judge is the real model's provider through a recording proxy of its
 * own, so a run's cost includes it; `NEXGILE_E2E_JUDGE_MODEL` names another model of the provider. It must read images
 * for the screens (DeepSeek's `deepseek-flash` does).
 */
export interface JudgeEndpoint {
  baseUrl: string
}

export type JudgePart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }

export const imagePart = (png: Buffer): JudgePart => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${png.toString('base64')}` } })

/** The JSON object in a model's answer, with or without a fence around it; null when there is none. */
export function jsonIn(answer: string): Record<string, unknown> | null {
  const start = answer.indexOf('{')
  const end = answer.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const value: unknown = JSON.parse(answer.slice(start, end + 1))
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Asks once, and once more when the answer cannot be read. Throws then, so an unanswered question never reads as a mark. */
export async function askJson(judge: JudgeEndpoint, model: string, system: string, user: string | JudgePart[]): Promise<Record<string, unknown>> {
  let problem = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(`${judge.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, temperature: 0, stream: false, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    })
    const raw = await response.text()
    if (!response.ok) {
      problem = `the judge answered ${response.status}: ${raw.slice(0, 200)}`
      continue
    }
    const body = jsonIn(raw) as { choices?: Array<{ message?: { content?: unknown } }> } | null
    const value = jsonIn(String(body?.choices?.[0]?.message?.content ?? ''))
    if (value) return value
    problem = 'the judge did not answer with JSON'
  }
  throw new Error(problem)
}
