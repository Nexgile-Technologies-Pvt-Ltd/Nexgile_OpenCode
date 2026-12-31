/**
 * A Whisper model that turns pieces of speech into text on this computer (EVR-3). It runs in a worker (`speech-model.worker.ts`); no sound leaves it.
 *
 * The sound is read once. Which language it is in is asked of the first step of the model, among the languages that one can dictate in, with some
 * weight for those of the person. Then the model writes, with the names of the project and what was said before as words that stand in front: it
 * goes on with them, in their spelling, and does not begin a new sentence after each pause.
 *
 * Its files come from wherever `ModelSource` says, are checked by their sum, and stay in the browser's cache until somebody removes them.
 */
import { AutoProcessor, AutoTokenizer, env, Tensor, WhisperForConditionalGeneration } from '@huggingface/transformers'
import {
  DICTATION_LANGUAGES, DICTATION_MODEL_FILES, dictationLanguage, dictationModelFiles,
  type DictationDevice, type DictationLanguage, type DictationLanguageChoice, type DictationModelId,
} from '@nexgile/shared/dictation'
import { modelFile } from './model-store'
import { SPEECH_RATE } from './resample'

/** Where a file is: addresses of its parts, in their order. */
export type ModelAddresses = Readonly<Record<string, readonly string[]>>

export interface LoadRequest {
  model: DictationModelId
  device: DictationDevice
  /** By the sum of the file. */
  addresses: ModelAddresses
  /** Processors to use on `cpu`; 1 where the page may not share memory. */
  threads: number
}

export interface HearRequest {
  samples: Float32Array
  language: DictationLanguageChoice
  /** The languages of the person, the first one first: a short piece is rather one of these. */
  likely: readonly DictationLanguage[]
  /** Names of the project (`hintNames`). */
  names: readonly string[]
  /** What was written just before. */
  before: string
}

/** What was said in each language goes before the first piece: the model then writes in its alphabet and with its marks. */
const EXAMPLES: Partial<Record<DictationLanguage, string>> = {
  de: 'Bitte sieh dir den Code an und behebe den Fehler.',
  en: 'Please look at the code and fix the mistake.',
  es: 'Mira el código y corrige el error, por favor.',
  fr: 'Regarde le code et corrige l’erreur, s’il te plaît.',
  hi: 'कृपया यह कोड देखो, गलती ठीक करो और मुझे बताओ।',
  it: 'Guarda il codice e correggi l’errore, per favore.',
  ja: 'このコードを見て、間違いを直してください。',
  ko: '이 코드를 보고 오류를 고쳐 주세요.',
  nl: 'Kijk naar de code en herstel de fout, alsjeblieft.',
  pl: 'Zobacz ten kod i popraw błąd, proszę.',
  pt: 'Olhe o código e corrija o erro, por favor.',
  ru: 'Посмотри на код и исправь ошибку, пожалуйста.',
  uk: 'Подивись на код і виправ помилку, будь ласка.',
  zh: '请看一下这段代码，并修复错误。',
}

/** Below this the first step of the model says that nobody spoke. */
const NOBODY = 0.8
/** How much rather a language of the person is taken than another. */
const LIKELY = 4
/** Tokens for a second of speech: whoever writes more has begun to repeat itself. */
const TOKENS_PER_SECOND: Partial<Record<DictationLanguage, number>> = { hi: 22, th: 20, he: 14, ar: 14, el: 14 }
/** Of the 448 that the model can hold, at most this many for the words in front. */
const FRONT_MAX = 160

interface Loaded {
  processor: (samples: Float32Array) => Promise<{ input_features: Tensor }>
  // the parts of the package that its types leave open
  tokenizer: { encode: (text: string, options: { add_special_tokens: boolean }) => number[]; decode: (ids: number[], options: { skip_special_tokens: boolean }) => string }
  model: InstanceType<typeof WhisperForConditionalGeneration> & {
    generation_config: { decoder_start_token_id: number; lang_to_id: Record<string, number>; task_to_id: Record<string, number>; no_timestamps_token_id: number }
    sessions: Record<string, { run: (feeds: Record<string, unknown>) => Promise<Record<string, unknown>> }>
    forward_params: string[]
    forward: (inputs: Record<string, unknown>) => Promise<{ logits: Tensor }>
    dispose: () => Promise<unknown>
  }
}

export class SpeechModel {
  private loaded: Loaded | null = null

  async load({ model, device, addresses, threads }: LoadRequest, onProgress: (loaded: number, total: number) => void): Promise<void> {
    const { repo, revision, weights } = DICTATION_MODEL_FILES[model]
    const way = weights[device]
    if (!way) throw new Error(`the model ${model} does not run on ${device}`)
    const files = dictationModelFiles(model, device)
    const total = files.reduce((sum, file) => sum + file.bytes, 0)
    const arrivals = new Map<string, Promise<Blob>>()
    let count = 0
    env.allowLocalModels = false
    env.allowRemoteModels = true
    env.useBrowserCache = false
    env.useWasmCache = false
    const wasm = (env.backends.onnx as { wasm?: { numThreads?: number } }).wasm
    if (wasm) wasm.numThreads = threads
    env.fetch = async (input: string | URL) => {
      // It asks for some of them at `main`: whichever it names, it gets the file with the sum that is known
      const path = /\/resolve\/[^/]+\/([^?]+)/.exec(String(input))?.[1]
      const file = files.find((entry) => entry.path === path)
      // the package looks for files that this model does not have
      if (!file) return new Response(null, { status: 404 })
      let arriving = arrivals.get(file.sha256)
      if (!arriving) arrivals.set(file.sha256, arriving = modelFile(file, addresses[file.sha256] ?? [], (bytes) => onProgress(Math.min(total, count += bytes), total)))
      const blob = await arriving
      return new Response(blob, { headers: { 'content-length': String(blob.size), 'content-type': file.path.endsWith('.json') ? 'application/json' : 'application/octet-stream' } })
    }
    const [processor, tokenizer, whisper] = await Promise.all([
      AutoProcessor.from_pretrained(repo, { revision }),
      AutoTokenizer.from_pretrained(repo, { revision }),
      WhisperForConditionalGeneration.from_pretrained(repo, {
        revision,
        dtype: { encoder_model: way.encoder, decoder_model_merged: way.decoder },
        device: device === 'gpu' ? 'webgpu' : typeof window === 'undefined' && !('WorkerGlobalScope' in globalThis) ? 'cpu' : 'wasm',
      }),
    ])
    this.loaded = { processor, tokenizer, model: whisper } as unknown as Loaded
    // what was read of the sound can be handed in: it is needed twice
    this.loaded.model.forward_params = [...this.loaded.model.forward_params, 'encoder_outputs']
  }

  async drop(): Promise<void> {
    await this.loaded?.model.dispose()
    this.loaded = null
  }

  async hear({ samples, language, likely, names, before }: HearRequest): Promise<{ text: string; language: DictationLanguage | null }> {
    if (!this.loaded) throw new Error('the model is not loaded')
    const { processor, tokenizer, model } = this.loaded
    const { generation_config: config } = model
    const { input_features } = await processor(samples)
    const read = await model.sessions.model!.run({ input_features: (input_features as unknown as { ort_tensor?: unknown }).ort_tensor ?? input_features })
    const encoder_outputs = new Tensor(...([read.last_hidden_state ?? Object.values(read)[0]] as unknown as ConstructorParameters<typeof Tensor>))
    let spoken = language
    if (spoken === 'auto') {
      const first = await this.firstStep(encoder_outputs, input_features, likely)
      if (first.nobody > NOBODY) return { text: '', language: null }
      spoken = first.language
    }
    const front = this.front(spoken, names, before)
    const start = [...front, config.decoder_start_token_id, config.lang_to_id[`<|${spoken}|>`]!, config.task_to_id.transcribe!, config.no_timestamps_token_id]
    const seconds = samples.length / SPEECH_RATE
    const generate = model.generate.bind(model) as unknown as (inputs: Record<string, unknown>) => Promise<Tensor>
    const written = await generate({
      inputs: input_features,
      encoder_outputs,
      decoder_input_ids: start,
      max_new_tokens: Math.min(440 - start.length, Math.ceil(seconds * (TOKENS_PER_SECOND[spoken] ?? 9)) + 10),
    })
    const ids = (written.tolist() as Array<Array<bigint | number>>)[0]!.slice(start.length).map(Number)
    const text = withoutLoop(tokenizer.decode(ids, { skip_special_tokens: true }).trim())
    return { text, language: spoken }
  }

  /** What the first step of the model says: in which language somebody speaks, and how sure it is that nobody does. */
  private async firstStep(encoder_outputs: Tensor, input_features: Tensor, likely: readonly DictationLanguage[]): Promise<{ language: DictationLanguage; nobody: number }> {
    const { model } = this.loaded!
    const { decoder_start_token_id: sot, lang_to_id, no_timestamps_token_id } = model.generation_config
    const { logits } = await model.forward({ input_features, encoder_outputs, decoder_input_ids: new Tensor('int64', BigInt64Array.from([BigInt(sot)]), [1, 1]) })
    const values = (logits.slice(null, -1, null) as unknown as Tensor).to('float32').data as Float32Array
    let top = -Infinity
    for (const value of values) top = Math.max(top, value)
    let sum = 0
    for (const value of values) sum += Math.exp(value - top)
    // "nobody speaks" stands before "no times" in every multilingual vocabulary of Whisper
    const silent = no_timestamps_token_id - 1
    let best: { language: DictationLanguage; score: number } = { language: likely[0] ?? 'en', score: -Infinity }
    for (const code of DICTATION_LANGUAGES) {
      const id = lang_to_id[`<|${code}|>`]
      if (id === undefined) continue
      const score = values[id]! + (likely.includes(code) ? Math.log(LIKELY) : 0)
      if (score > best.score) best = { language: code, score }
    }
    return { language: dictationLanguage(best.language) ?? 'en', nobody: Math.exp(values[silent]! - top) / sum }
  }

  /** The tokens before the first word: names of the project, then what was said before. */
  private front(language: DictationLanguage, names: readonly string[], before: string): number[] {
    const { tokenizer } = this.loaded!
    const said = before.trim() || EXAMPLES[language] || ''
    const hint = names.length > 0 ? `${names.join(', ')}. ` : ''
    if (!hint && !said) return []
    const tokens = (text: string) => tokenizer.encode(text, { add_special_tokens: false })
    const last = said ? tokens(` ${said}`).slice(-FRONT_MAX / 2) : []
    return [...tokens('<|startofprev|>'), ...(hint ? tokens(` ${hint.trim()}`).slice(0, FRONT_MAX - last.length) : []), ...last]
  }
}

/** The same words so many times in a row are no speech. */
const LOOP_TIMES = 4
const LOOP_LONGEST = 60

/** Speech models sometimes say the same words again and again until they may not go on: they stand there once. */
export function withoutLoop(text: string): string {
  // Only letters and numbers are held against each other: commas and dots change from one time to the next
  const signs = [...text.matchAll(/[\p{L}\p{M}\p{N}]/gu)].map(({ 0: sign, index }) => ({ sign, index, after: index + sign.length }))
  for (let length = 2; length <= LOOP_LONGEST && length * LOOP_TIMES <= signs.length; length++) {
    let from = signs.length - length
    while (from > 0 && signs[from - 1]!.sign === signs[from - 1 + length]!.sign) from -= 1
    if (signs.length - from < length * LOOP_TIMES) continue
    // It begins with a word, where the language has spaces
    const isWord = (at: number) => at === 0 || signs[at - 1]!.after < signs[at]!.index
    let first = from
    while (first < from + length && !isWord(first)) first += 1
    return text.slice(0, signs[(first < from + length ? first : from) + length - 1]!.after)
  }
  return text
}
