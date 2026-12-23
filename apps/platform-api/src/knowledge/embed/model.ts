/**
 * The model that turns passages and questions into vectors (LNG-1, docs/adr/0021-search-by-meaning.md), as two files of
 * its publisher's repository, by revision and checksum: they are in platform-api's image (infra/Dockerfile.api), and
 * `bun run models:fetch` brings them to a developer's machine (scripts/fetch-embedding-model.ts).
 *
 * No import beyond Node's own: the image's stage that downloads the files has nothing installed.
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** Files of a publisher's repository, by revision and checksum (`scripts/fetch-embedding-model.ts` brings them). */
export interface ModelFiles {
  repository: string
  revision: string
  files: ReadonlyArray<{ from: string; as: string; sha256: string; bytes: number }>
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

export const modelFileUrl = (model: ModelFiles, file: ModelFiles['files'][number]): string => `https://huggingface.co/${model.repository}/resolve/${model.revision}/${file.from}`

/** Where `bun run models:fetch` puts the model on a developer's machine, and where the service looks in development. */
export const devModelDir = (model: EmbeddingModel = EMBEDDING_MODEL): string => resolve(import.meta.dir, '../../../../../infra/.data/models', model.name)

/** Whether `dir` holds the model's files. */
export function hasModelFiles(dir: string, model: EmbeddingModel = EMBEDDING_MODEL): boolean {
  return model.files.every((f) => existsSync(join(dir, f.as)))
}

/**
 * What the model reads of a passage: its heading path and its text. A passage says less without its headings ("At most
 * 40 EUR a day." under "Travel > Meals").
 */
export function passageInput(headingText: string, text: string): string {
  return headingText ? `${headingText}\n${text}` : text
}
