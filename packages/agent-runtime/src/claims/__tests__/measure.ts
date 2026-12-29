/**
 * Asks a real model about the 200 made-up answers and keeps what it said, so that `measured.test.ts` can count again without it:
 *
 *   bun packages/agent-runtime/src/claims/__tests__/measure.ts <address of an interface like OpenAI's> <name of the model> <file> [first scene] [end]
 *
 * `MEASURE_KEY`: a key for the address. `MEASURE_MORE`: more fields of the request, as JSON, such as `{"thinking":{"type":"disabled"}}` for a model that thinks unless it is told not to:
 * the Runtime tells it so. `MEASURE_SCENES`: `more` or `fresh`, for those of `fresh-answers.ts`.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { SCENES } from './answers.ts'
import { FRESH_SCENES, MORE_SCENES } from './fresh-answers.ts'
import { held } from './held.ts'

const [url, model, file, first = '0', end] = process.argv.slice(2)
if (!url || !model || !file) throw new Error('Say the address, the name of the model and the file')
const kept: Record<string, string> = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { answers: Record<string, string> }).answers : {}
const times: number[] = []
await held(
  async (key, { instructions, text, before, mostTokens }) => {
    if (kept[key] !== undefined) return kept[key]
    const began = Date.now()
    const messages = [{ role: 'system', content: instructions }, { role: 'user', content: text }, ...(before ? [{ role: 'assistant', content: before.answer }, { role: 'user', content: before.message }] : [])]
    const key_ = process.env.MEASURE_KEY
    const response = await fetch(`${url}/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(key_ && { authorization: `Bearer ${key_}` }) }, body: JSON.stringify({ model, messages, temperature: 0, max_tokens: mostTokens + Number(process.env.MEASURE_EXTRA ?? 0), ...(process.env.MEASURE_MORE && (JSON.parse(process.env.MEASURE_MORE) as object)) }),
      // a slow model on a small machine can take longer than the five minutes after which Bun gives up
      timeout: false,
    })
    if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`)
    const said = ((await response.json()) as { choices: Array<{ message: { content: string } }> }).choices[0]!.message.content
    times.push(Date.now() - began)
    kept[key] = said.trim()
    writeFileSync(file, `${JSON.stringify({ model, answers: kept }, null, 1)}\n`)
    return kept[key]
  },
  { scenes: { more: MORE_SCENES, fresh: FRESH_SCENES }[process.env.MEASURE_SCENES ?? ''] ?? SCENES, from: Number(first), ...(end !== undefined && { to: Number(end) }), tell: (line) => console.log(line) },
)
console.log(`${times.length} questions, ${Math.round(times.reduce((sum, one) => sum + one, 0) / Math.max(1, times.length))} ms each`)
