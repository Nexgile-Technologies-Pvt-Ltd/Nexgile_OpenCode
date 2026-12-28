/**
 * The model's own process (LNG-1.2; embedder.ts starts it): `bun worker.ts <folder of the model> <threads>`. The
 * runtime computes on the thread that asks, so a passage would hold up every request of the process it runs in.
 *
 * One JSON object a line. In: `{ "id": 1, "text": "…" }`. Out: `{ "ready": true }` once the model is loaded, then
 * `{ "id": 1, "vector": "<base64 of little-endian float32>" }` or `{ "id": 1, "error": "…" }` for each, in order. It
 * opens no connection, and its environment holds nothing of platform-api's. It never prints a text.
 */
import { Tokenizer } from '@huggingface/tokenizers'
import { join } from 'node:path'
import * as ort from 'onnxruntime-node'
import { EMBEDDING_MODEL } from './model.ts'
import { encodeVector, MAX_TOKENS, type WorkerAnswer, type WorkerRequest } from './worker-protocol.ts'

/** Loads the model: text in, a vector of length one out. */
export async function loadEmbedder(dir: string, threads: number): Promise<(text: string) => Promise<Float32Array>> {
  const model = EMBEDDING_MODEL
  const tokenizer = new Tokenizer(await Bun.file(join(dir, 'tokenizer.json')).json(), {})
  // Without the arena the process keeps about 400 MB less; one text at a time is also the fastest on a processor.
  const session = await ort.InferenceSession.create(join(dir, 'model.onnx'), { intraOpNumThreads: threads, interOpNumThreads: 1, enableCpuMemArena: false, enableMemPattern: false })
  return async (text) => {
    const ids = tokenizer.encode(text).ids.slice(0, MAX_TOKENS)
    const shape = [1, ids.length]
    const out = await session.run({
      input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), shape),
      attention_mask: new ort.Tensor('int64', new BigInt64Array(ids.length).fill(1n), shape),
    })
    // the first token's numbers stand for the text
    const v = (out[session.outputNames[0]!]!.data as Float32Array).slice(0, model.length)
    const size = Math.hypot(...v)
    return v.map((x) => x / size)
  }
}

async function main(): Promise<void> {
  const [dir, threads] = process.argv.slice(2)
  if (!dir) throw new Error('usage: worker.ts <folder of the model> <threads>')
  const say = (answer: WorkerAnswer) => process.stdout.write(`${JSON.stringify(answer)}\n`)
  const embed = await loadEmbedder(dir, Number(threads) || 1)
  Bun.gc(true)
  say({ ready: true })
  for await (const line of console) {
    if (!line) continue
    const { id, text } = JSON.parse(line) as WorkerRequest
    try {
      say({ id, vector: encodeVector(await embed(text)) })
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
