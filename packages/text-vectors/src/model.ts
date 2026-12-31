/**
 * The model that turns passages and questions into vectors (LNG-1, docs/adr/0021-search-by-meaning.md), as two files of
 * its publisher's repository, by revision and checksum: they are in platform-api's image (infra/Dockerfile.api), and
 * `bun run models:fetch` brings them to a developer's machine (fetch-model.ts).
 *
 * No import beyond Node's own: the image's stage that downloads the files has nothing installed.
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** Files of a publisher's repository, by revision and checksum (`fetch-model.ts` brings them). */
export interface ModelFiles {
  repository: string
  revision: string
  files: readonly ModelFile[]
}
/** `repository` and `revision`: of a file that comes from another place than the others of the same model. */
export interface ModelFile {
  from: string
  as: string
  sha256: string
  bytes: number
  repository?: string
  revision?: string
}

export interface EmbeddingModel extends ModelFiles {
  /** What `knowledge_chunk_vectors.model` holds: the name, its revision and the numbers kept. Vectors of another value are not compared. */
  id: string
  name: string
  licence: string
  files: ReadonlyArray<{ from: string; as: 'model.onnx' | 'tokenizer.json'; sha256: string; bytes: number }>
  /** The first numbers of each vector that are kept: the model is trained so that they are a vector of their own. */
  length: number
  padId: number
}

export const EMBEDDING_MODEL: EmbeddingModel = {
  id: 'granite-embedding-311m-multilingual-r2@4439955:384',
  name: 'granite-embedding-311m-multilingual-r2',
  licence: 'Apache-2.0',
  repository: 'ibm-granite/granite-embedding-311m-multilingual-r2',
  revision: '44399559930365213510b1ee2eb15ded83374f0e',
  files: [
    { from: 'onnx/model_quint8_avx2.onnx', as: 'model.onnx', sha256: 'f1fdd44e7e1ac51f12ab7957c7bd092e064d596c288513bf9d326842f669edee', bytes: 313_421_909 },
    { from: 'tokenizer.json', as: 'tokenizer.json', sha256: '0087c868b33bad550a78a08d19798cfd7f713cde4f020803b8f51f405503e15f', bytes: 33_384_821 },
  ],
  length: 384,
  padId: 179_935,
}

/** A small model that reads a question and a text together, and says how well the one answers the other (KBS-4, docs/adr/0021-search-by-meaning.md). */
export interface RankingModel extends ModelFiles {
  name: string
  licence: string
  files: ReadonlyArray<{ from: string; as: 'model.onnx' | 'tokenizer.json'; sha256: string; bytes: number }>
  /** What it reads: `begin` question `end` text `end`, with `pad` behind a shorter one. */
  signs: { begin: number; end: number; pad: number }
}

/** Its numbers are plain ones, and only its list of words is made small, so every processor gives the same scores. */
export const RANKING_MODEL: RankingModel = {
  name: 'hs-rerank-1',
  licence: 'MIT',
  repository: 'hindsight-ai/hs-rerank-1',
  revision: '6bc7caf42bfcd5873ed76309cd0785cb1f550f51',
  files: [
    { from: 'onnx/model.onnx', as: 'model.onnx', sha256: 'c866580692c6bf274b11ca622db4329f4cbfd6f08f96af964badc31d748ef243', bytes: 160_582_339 },
    { from: 'tokenizer.json', as: 'tokenizer.json', sha256: '609d8f4c067cd3950f88594c5a802616cea245823836ef5848ee4fc40aab5b6f', bytes: 34_363_188 },
  ],
  signs: { begin: 2, end: 1, pad: 0 },
}

const FORMULAS = { repository: 'breezedeus/pix2text-mfr-1.5', revision: '1cef9f0bdcd6a4c63df7de1311fb0894593340cc' }
const LINES = { repository: 'PaddlePaddle/PP-OCRv6_medium_det_onnx', revision: '61323801669c338b7891481ec7bac61ce31b576a' }
const WORDS = { repository: 'PaddlePaddle/PP-OCRv6_medium_rec_onnx', revision: '50c7eacafc52fa7bcf4194e8cd08e46f8558504b' }
/**
 * Four small models that together read everything on a page (BLD-4, docs/adr/0048-reading-everything-on-a-page.md): one finds the parts of the page,
 * one its lines, one reads a line of print or of handwriting, and one writes a formula as LaTeX. `@nexgile/text-recognition` runs them.
 */
export const PAGE_MODELS: ModelFiles & { name: string; licence: string } = {
  name: 'page-reader-1',
  /** The one for formulas has MIT, the others have Apache-2.0. */
  licence: 'Apache-2.0 AND MIT',
  repository: 'PaddlePaddle/PP-DocLayoutV4_onnx',
  revision: 'beb3488e0d7f3a3610d5dc9c2277de8fbdf40d1c',
  files: [
    { from: 'inference.onnx', as: 'parts.onnx', sha256: '47e158c877ba082674a00463e01a52aa84917f3ba5a2c77731688c85eb4b6e75', bytes: 136_832_715 },
    { ...LINES, from: 'inference.onnx', as: 'lines.onnx', sha256: 'eb13b44b25bb36f89528b68720af8a61d9cf381176107f465db1757b65d086e1', bytes: 62_032_837 },
    { ...WORDS, from: 'inference.onnx', as: 'words.onnx', sha256: '9c09abf0957f7968c7586464b7397b84ad2387a0497a351af40e9acc71b673ba', bytes: 76_554_979 },
    { ...WORDS, from: 'inference.yml', as: 'words.yml', sha256: '991b700facf5b50a7de193468207d5f4255b538dde0d312ae3b7c7a9b6873129', bytes: 150_580 },
    { ...FORMULAS, from: 'encoder_model.onnx', as: 'formula-seen.onnx', sha256: '080a3f660f08bc9ebcacdd96e34be6b6400f8c7e62d7cd0dd8251badc37f610b', bytes: 87_510_770 },
    { ...FORMULAS, from: 'decoder_model.onnx', as: 'formula-written.onnx', sha256: '917deb98e91a0453c5f234f58a0f32f9fb037de8527c7eb4ed394daf9e692f2a', bytes: 32_026_253 },
    { ...FORMULAS, from: 'tokenizer.json', as: 'formula-signs.json', sha256: '4ffbeb2143e6a38324bb6111b7a8109530d38a076a8439aa5777535f0a32758a', bytes: 113_168 },
  ],
}

/** What `bun run models:fetch` can bring, by the name that stands behind it. */
export const MODELS = { granite: EMBEDDING_MODEL, sorting: RANKING_MODEL, pages: PAGE_MODELS } as const

export const modelFileUrl = (model: ModelFiles, file: ModelFile): string => `https://huggingface.co/${file.repository ?? model.repository}/resolve/${file.revision ?? model.revision}/${file.from}`

/** Where `bun run models:fetch` puts the model on a developer's machine, and where the service looks in development. */
export const devModelDir = (model: { name: string } = EMBEDDING_MODEL): string => resolve(import.meta.dir, '../../../infra/.data/models', model.name)

/** Whether `dir` holds the model's files. */
export function hasModelFiles(dir: string, model: Pick<ModelFiles, 'files'> = EMBEDDING_MODEL): boolean {
  return model.files.every((f) => existsSync(join(dir, f.as)))
}

/**
 * What the model reads of a passage: its heading path and its text. A passage says less without its headings ("At most
 * 40 EUR a day." under "Travel > Meals").
 */
export function passageInput(headingText: string, text: string): string {
  return headingText ? `${headingText}\n${text}` : text
}
