/**
 * The models that turn sound into words in the browser (EVR-3): the sound stays on the computer. A person chooses one with its
 * size before anything is fetched. The files come from the app's own origin, which has them from their publisher once, at a fixed
 * revision and with a checked sum (`apps/platform-api/src/modules/dictation/model-files.ts`); a desktop fetches them itself.
 *
 * `cpu` runs everywhere; `gpu` needs WebGPU with 16-bit numbers and is several times faster there.
 */
import type { DictationLanguageChoice } from './languages.ts'

export const DICTATION_MODELS = ['small', 'middle', 'large'] as const
export type DictationModelId = (typeof DICTATION_MODELS)[number]
export type DictationDevice = 'cpu' | 'gpu'

export interface DictationModelFile {
  /** As the publisher names it, below the revision. */
  path: string
  bytes: number
  sha256: string
}
export interface DictationModel {
  id: DictationModelId
  /** At the publisher. */
  repo: string
  revision: string
  /** What both ways need. */
  shared: readonly DictationModelFile[]
  /** The weights for each way that it can run; without `cpu` it is only for computers with a graphics card that WebGPU reaches. */
  weights: Partial<Record<DictationDevice, { encoder: 'q8' | 'fp16' | 'q4f16'; decoder: 'q8' | 'q4' | 'q4f16'; files: readonly DictationModelFile[] }>>
}

export const DICTATION_MODEL_FILES: Record<DictationModelId, DictationModel> = {
  small: {
    id: 'small',
    repo: 'onnx-community/whisper-base',
    revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
    shared: [
      { path: 'config.json', bytes: 2243, sha256: 'f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b' },
      { path: 'generation_config.json', bytes: 3832, sha256: '61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0' },
      { path: 'preprocessor_config.json', bytes: 339, sha256: 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d' },
      { path: 'tokenizer.json', bytes: 2480466, sha256: '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566' },
      { path: 'tokenizer_config.json', bytes: 282682, sha256: '2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573' },
    ],
    weights: {
      cpu: {
        encoder: 'q8',
        decoder: 'q8',
        files: [
          { path: 'onnx/encoder_model_quantized.onnx', bytes: 23201314, sha256: '5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46' },
          { path: 'onnx/decoder_model_merged_quantized.onnx', bytes: 53693315, sha256: 'fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b' },
        ],
      },
    },
  },
  middle: {
    id: 'middle',
    repo: 'onnx-community/whisper-small',
    revision: '36050c46d777d46dc4b5f43f6d90574fc38f8732',
    shared: [
      { path: 'config.json', bytes: 2227, sha256: '457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18' },
      { path: 'generation_config.json', bytes: 3893, sha256: 'f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0' },
      { path: 'preprocessor_config.json', bytes: 339, sha256: 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d' },
      { path: 'tokenizer.json', bytes: 2480466, sha256: '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566' },
      { path: 'tokenizer_config.json', bytes: 282683, sha256: '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce' },
    ],
    weights: {
      cpu: {
        encoder: 'q8',
        decoder: 'q8',
        files: [
          { path: 'onnx/encoder_model_quantized.onnx', bytes: 92326160, sha256: 'a43a83f3c5361cd591cfa7c36f14b43cf7cb22f47a415cc14a8d557be800fa92' },
          { path: 'onnx/decoder_model_merged_quantized.onnx', bytes: 156750845, sha256: 'ec07c3cbb64172c39791e26ee870a65ac22b458c36722bfe2776b3dbf741e0c9' },
        ],
      },
      gpu: {
        encoder: 'fp16',
        decoder: 'q4',
        files: [
          { path: 'onnx/encoder_model_fp16.onnx', bytes: 176607756, sha256: '5549cd8666ff4b694ceb128bfa48b95bdcceec29075cf2c2212f90002cc058de' },
          { path: 'onnx/decoder_model_merged_q4.onnx', bytes: 233149327, sha256: '795c61b344576719c2b249cc9911c78b4cc552c8c6a5407be21a3380a0791b13' },
        ],
      },
    },
  },
  large: {
    id: 'large',
    repo: 'onnx-community/whisper-large-v3-turbo',
    revision: '20ccdf3fb3c2a33b7f66a4da0ce50b4b1c2db0c0',
    shared: [
      { path: 'config.json', bytes: 1332, sha256: '35cd83669f75bc2867f3b3a4461850392d5e308cd6ea951c3700539883c28df1' },
      { path: 'generation_config.json', bytes: 3897, sha256: '16f95291d2f47c944d3c2b19390bba7965666555c1ea2a0bdc850d1fab45612f' },
      { path: 'preprocessor_config.json', bytes: 340, sha256: '7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711' },
      { path: 'tokenizer.json', bytes: 2480617, sha256: '6d8cbd7cd0d8d5815e478dac67b85a26bbe77c1f5e0c6d76d1ce2abc0e5f21ca' },
      { path: 'tokenizer_config.json', bytes: 282843, sha256: '844b642c73a91359722f47b35705f7174686df33d252695d8572cf9ac03a6389' },
    ],
    weights: {
      gpu: {
        encoder: 'q4f16',
        decoder: 'q4f16',
        files: [
          { path: 'onnx/encoder_model_q4f16.onnx', bytes: 369974078, sha256: 'aafd3383f1aa372db0825a885730ebbbae7e34871ec0460428663c69641a63d0' },
          { path: 'onnx/decoder_model_merged_q4f16.onnx', bytes: 193505017, sha256: '45981cdd958a4c8e1447839850d2e6e27e30974ccbe31b4a1e5ebe9ad8965a5f' },
        ],
      },
    },
  },
}

export const isDictationModel = (value: unknown): value is DictationModelId => (DICTATION_MODELS as readonly unknown[]).includes(value)

/** How the model runs on a computer, or null where it cannot. */
export function dictationDevice(model: DictationModelId, hasGpu: boolean): DictationDevice | null {
  const { weights } = DICTATION_MODEL_FILES[model]
  if (hasGpu && weights.gpu) return 'gpu'
  return weights.cpu ? 'cpu' : null
}

export function dictationModelFiles(model: DictationModelId, device: DictationDevice): readonly DictationModelFile[] {
  const { shared, weights } = DICTATION_MODEL_FILES[model]
  return [...shared, ...(weights[device]?.files ?? [])]
}

/** Where the publisher of a model has a file of it. */
export const dictationModelAddress = (model: DictationModelId, file: DictationModelFile): string => {
  const { repo, revision } = DICTATION_MODEL_FILES[model]
  return `https://huggingface.co/${repo}/resolve/${revision}/${file.path}`
}

/** What is fetched when somebody chooses it. */
export const dictationModelBytes = (model: DictationModelId, device: DictationDevice): number =>
  dictationModelFiles(model, device).reduce((sum, file) => sum + file.bytes, 0)

/** Written with another alphabet: the small model often gets these wrong, and with a mistake in most sentences nobody dictates. */
const NEEDS_MORE = new Set<string>(['ar', 'el', 'he', 'hi', 'ja', 'ko', 'ru', 'th', 'uk', 'vi', 'zh'])

/** Which one is proposed: the smallest that understands the language, and the middle one where the graphics card makes it quick. */
export function proposedDictationModel(language: DictationLanguageChoice, hasGpu: boolean): DictationModelId {
  return hasGpu || NEEDS_MORE.has(language) ? 'middle' : 'small'
}
