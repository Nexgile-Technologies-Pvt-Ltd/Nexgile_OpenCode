/**
 * Vectors of texts from an open model on this machine (LNG-1.1, docs/adr/0021-search-by-meaning.md): the models compared
 * for search by meaning, each pinned by revision and checksum, and how each wants its input.
 */
import { Tokenizer } from '@huggingface/tokenizers'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as ort from 'onnxruntime-node'

export interface ModelSpec {
  name: string
  /** The model's makers and licence. */
  licence: string
  /** Weights, in millions. */
  weights: number
  repository: string
  revision: string
  model: { file: string; sha256: string }
  tokenizer: { file: string; sha256: string }
  /** `mean`: the average over the tokens; `first`: the first token's numbers. */
  pooling: 'mean' | 'first'
  passagePrefix: string
  questionPrefix: string
  padId: number
  /** Numbers kept of each vector, for a model trained so that its first numbers are a vector of their own. */
  keep?: number
}

const GRANITE = { licence: 'Apache-2.0', pooling: 'first', passagePrefix: '', questionPrefix: '', padId: 179_935, model: 'onnx/model_quint8_avx2.onnx' } as const

export const MODELS: readonly ModelSpec[] = [
  {
    name: 'multilingual-e5-small',
    licence: 'MIT',
    weights: 118,
    repository: 'Xenova/multilingual-e5-small',
    revision: '761b726dd34fb83930e26aab4e9ac3899aa1fa78',
    model: { file: 'onnx/model_quantized.onnx', sha256: 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193' },
    tokenizer: { file: 'tokenizer.json', sha256: '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39' },
    pooling: 'mean',
    passagePrefix: 'passage: ',
    questionPrefix: 'query: ',
    padId: 1,
  },
  {
    name: 'granite-embedding-97m-multilingual-r2',
    weights: 97,
    repository: 'ibm-granite/granite-embedding-97m-multilingual-r2',
    revision: 'd0638e6c9b1f30388df3fd3187951b547c422883',
    tokenizer: { file: 'tokenizer.json', sha256: '4f2842d568e2724370aec203652a42ac783c7937f8347a1a2cc7506d71f1582f' },
    ...GRANITE,
    model: { file: GRANITE.model, sha256: 'a6022dd8220ea6f6595562a1328ee216f4a94faa55362f2f4747c80f1e78772e' },
  },
  {
    name: 'granite-embedding-311m-multilingual-r2',
    weights: 311,
    repository: 'ibm-granite/granite-embedding-311m-multilingual-r2',
    revision: '44399559930365213510b1ee2eb15ded83374f0e',
    tokenizer: { file: 'tokenizer.json', sha256: '0087c868b33bad550a78a08d19798cfd7f713cde4f020803b8f51f405503e15f' },
    ...GRANITE,
    model: { file: GRANITE.model, sha256: 'f1fdd44e7e1ac51f12ab7957c7bd092e064d596c288513bf9d326842f669edee' },
    keep: 384,
  },
  {
    name: 'bge-m3',
    licence: 'MIT',
    weights: 568,
    repository: 'Xenova/bge-m3',
    revision: '4de13258303883538bd53b696b452bf8099f0858',
    model: { file: 'onnx/model_quantized.onnx', sha256: '0826f8c1ab9edf1801db86c61919d4d108e8bfc0b809ec823ad366882ff0b77d' },
    tokenizer: { file: 'tokenizer.json', sha256: '6710678b12670bc442b99edc952c4d996ae309a7020c1fa0096dd245c2faf790' },
    pooling: 'first',
    passagePrefix: '',
    questionPrefix: '',
    padId: 1,
  },
]

/** Longer texts are cut here: a passage of Knowledge has at most 1,500 characters. */
const MAX_TOKENS = 512

/** The model's two files in `folder`, downloaded once; a file with another checksum is refused. */
async function fetchModel(spec: ModelSpec, folder: string): Promise<{ model: string; tokenizer: string; bytes: number }> {
  const dir = join(folder, spec.name)
  mkdirSync(dir, { recursive: true })
  let bytes = 0
  const get = async (part: { file: string; sha256: string }, as: string) => {
    const path = join(dir, as)
    if (!existsSync(path)) {
      const url = `https://huggingface.co/${spec.repository}/resolve/${spec.revision}/${part.file}`
      const r = await fetch(url)
      if (!r.ok) throw new Error(`${url} answered ${r.status}`)
      writeFileSync(path, new Uint8Array(await r.arrayBuffer()))
    }
    const data = readFileSync(path)
    const sum = createHash('sha256').update(data).digest('hex')
    if (sum !== part.sha256) throw new Error(`${path} has the checksum ${sum}, not ${part.sha256}: delete it to download it again`)
    if (as === 'model.onnx') bytes = data.length
    return path
  }
  return { model: await get(spec.model, 'model.onnx'), tokenizer: await get(spec.tokenizer, 'tokenizer.json'), bytes }
}

export interface Embedder {
  spec: ModelSpec
  bytes: number
  loadMs: number
  passages(texts: readonly string[]): Promise<Float32Array[]>
  question(text: string): Promise<Float32Array>
}

export async function loadModel(spec: ModelSpec, folder: string, threads: number): Promise<Embedder> {
  const files = await fetchModel(spec, folder)
  const started = performance.now()
  const tokenizer = new Tokenizer(JSON.parse(readFileSync(files.tokenizer, 'utf8')), {})
  const session = await ort.InferenceSession.create(files.model, { intraOpNumThreads: threads, interOpNumThreads: 1, enableCpuMemArena: false })
  const loadMs = performance.now() - started

  const embed = async (texts: readonly string[]): Promise<Float32Array[]> => {
    const ids = texts.map((t) => tokenizer.encode(t).ids.slice(0, MAX_TOKENS))
    const width = Math.max(...ids.map((i) => i.length))
    const cells = texts.length * width
    const input = new BigInt64Array(cells).fill(BigInt(spec.padId))
    const mask = new BigInt64Array(cells)
    ids.forEach((row, r) =>
      row.forEach((id, k) => {
        input[r * width + k] = BigInt(id)
        mask[r * width + k] = 1n
      }),
    )
    const tensor = (data: BigInt64Array) => new ort.Tensor('int64', data, [texts.length, width])
    const feeds: Record<string, ort.Tensor> = { input_ids: tensor(input), attention_mask: tensor(mask) }
    if (session.inputNames.includes('token_type_ids')) feeds.token_type_ids = tensor(new BigInt64Array(cells))
    const out = (await session.run(feeds))[session.outputNames[0]!]!
    const size = out.dims[2]!
    const data = out.data as Float32Array
    return ids.map((row, r) => {
      const v = new Float32Array(Math.min(size, spec.keep ?? size))
      for (let k = 0; k < (spec.pooling === 'first' ? 1 : row.length); k++) for (let j = 0; j < v.length; j++) v[j]! += data[(r * width + k) * size + j]!
      const length = Math.hypot(...v)
      return v.map((x) => x / length)
    })
  }
  return {
    spec,
    bytes: files.bytes,
    loadMs,
    async passages(texts) {
      const out: Float32Array[] = []
      for (let i = 0; i < texts.length; i += 8) out.push(...(await embed(texts.slice(i, i + 8).map((t) => spec.passagePrefix + t))))
      return out
    },
    question: async (text) => (await embed([spec.questionPrefix + text]))[0]!,
  }
}
