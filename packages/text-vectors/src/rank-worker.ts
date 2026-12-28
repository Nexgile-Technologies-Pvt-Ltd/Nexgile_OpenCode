/**
 * The process of the model that sorts again (KBS-4; ranker.ts starts it): `bun rank-worker.ts <folder of the model> <threads>`. It says how well
 * each of a few texts answers a question.
 *
 * One JSON object a line. In: `{ "id": 1, "question": "…", "texts": ["…"] }`. Out: `{ "ready": true }` once the model is loaded, then
 * `{ "id": 1, "scores": [0.93] }`, one between 0 and 1 for each text in its order, or `{ "id": 1, "error": "…" }`. It opens no connection, and
 * its environment holds nothing of ours. It never prints a text.
 */
import { Tokenizer } from '@huggingface/tokenizers'
import { join } from 'node:path'
import * as ort from 'onnxruntime-node'
import { RANKING_MODEL } from './model.ts'

/** Of the question, and of the question with one text. What stands behind it is not read: the time grows with each of them. */
export const RANK_TOKENS = { question: 48, all: 112 }

export async function loadRanker(dir: string, threads: number): Promise<(question: string, texts: readonly string[]) => Promise<number[]>> {
  const { begin, end, pad } = RANKING_MODEL.signs
  const tokenizer = new Tokenizer(await Bun.file(join(dir, 'tokenizer.json')).json(), {})
  const session = await ort.InferenceSession.create(join(dir, 'model.onnx'), { intraOpNumThreads: threads, interOpNumThreads: 1, enableCpuMemArena: false, enableMemPattern: false })
  const signsOf = (text: string) => tokenizer.encode(text, { add_special_tokens: false }).ids
  return async (question, texts) => {
    if (texts.length === 0) return []
    const asked = signsOf(question).slice(0, RANK_TOKENS.question)
    const rows = texts.map((text) => [begin, ...asked, end, ...signsOf(text).slice(0, RANK_TOKENS.all - asked.length - 3), end])
    const width = Math.max(...rows.map(({ length }) => length))
    const [ids, mask] = [new BigInt64Array(rows.length * width).fill(BigInt(pad)), new BigInt64Array(rows.length * width)]
    rows.forEach((row, at) => row.forEach((sign, i) => {
      ids[at * width + i] = BigInt(sign)
      mask[at * width + i] = 1n
    }))
    const shape = [rows.length, width]
    const out = await session.run({ input_ids: new ort.Tensor('int64', ids, shape), attention_mask: new ort.Tensor('int64', mask, shape) })
    return Array.from(out[session.outputNames[0]!]!.data as Float32Array, (sum) => 1 / (1 + Math.exp(-sum)))
  }
}

async function main(): Promise<void> {
  const [dir, threads] = process.argv.slice(2)
  if (!dir) throw new Error('usage: rank-worker.ts <folder of the model> <threads>')
  const say = (answer: object) => process.stdout.write(`${JSON.stringify(answer)}\n`)
  const rank = await loadRanker(dir, Number(threads) || 1)
  // the first call takes twice as long as the next ones, and nobody has to wait for it
  await rank('ready', ['ready'])
  Bun.gc(true)
  say({ ready: true })
  for await (const line of console) {
    if (!line) continue
    const { id, question, texts } = JSON.parse(line) as { id: number; question: string; texts: string[] }
    try {
      say({ id, scores: await rank(question, texts) })
    } catch (err) {
      // the runtime's message names a tensor or an operator, never the text
      say({ id, error: err instanceof Error ? err.message.slice(0, 200) : 'error' })
    }
  }
}

if (import.meta.main) {
  try {
    await main()
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
    process.exit(1)
  }
}
