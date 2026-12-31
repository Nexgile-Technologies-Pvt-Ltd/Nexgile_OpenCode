/**
 * The files of the models that turn speech into text in the browser (EVR-3, `@nexgile/shared/dictation`), from the app's own address: the page's
 * policy lets it fetch from nowhere else, and no visitor's address reaches the publisher.
 *
 * The first question for a model copies it from its publisher to the object storage, at the fixed revision, each file under its SHA-256 and only
 * when that is right. An installation without the internet names a folder instead (`DICTATION_MODEL_DIR`, filled by
 * `bun run apps/platform-api/scripts/fetch-dictation-models.ts`), and nothing is copied.
 *
 * Two instances that copy at once write the same bytes under the same key. A copy that broke off is no file: the storage shows an object when it is whole.
 */
import { join } from 'node:path'
import { DICTATION_MODEL_PART_BYTES, type DictationModelState } from '@nexgile/platform-client'
import { DICTATION_MODEL_FILES, dictationModelFiles, type DictationDevice, type DictationModelFile, type DictationModelId } from '@nexgile/shared/dictation'
import type { Logger } from '../../observability/logger.ts'
import type { ObjectStore } from '../storage/object-store.ts'

const keyOf = (file: DictationModelFile): string => `models/dictation/${file.sha256}`

/** A publisher that sends nothing for so long is given up. */
const SILENCE_MS = 60_000
/** After a failure, before the publisher is asked again. */
const REST_MS = 30_000

export interface ModelFilesOptions {
  store: ObjectStore
  logger: Logger
  /** `DICTATION_MODEL_DIR`: `<folder>/<model>/<path>`, and no copies. */
  dir: string | null
  fetch?: typeof fetch
  now?: () => number
}

export const publishedAt = (model: DictationModelId, file: DictationModelFile): string => {
  const { repo, revision } = DICTATION_MODEL_FILES[model]
  return `https://huggingface.co/${repo}/resolve/${revision}/${file.path}`
}

export class ModelFiles {
  /** What was seen in the storage: a file there stays there. */
  private readonly there = new Set<string>()
  private readonly copies = new Map<string, { copied: number }>()
  private readonly failedAt = new Map<string, number>()

  constructor(private readonly o: ModelFilesOptions) {}

  private now(): number {
    return (this.o.now ?? Date.now)()
  }

  private async has(model: DictationModelId, file: DictationModelFile): Promise<boolean> {
    if (this.there.has(file.sha256)) return true
    const size = this.o.dir ? Bun.file(join(this.o.dir, model, file.path)).size : (await this.o.store.head('objects', keyOf(file)))?.sizeBytes
    if (size !== file.bytes) return false
    this.there.add(file.sha256)
    return true
  }

  /** Whether the model can be fetched; the first question starts its copy. */
  async state(model: DictationModelId, device: DictationDevice): Promise<DictationModelState> {
    const files = dictationModelFiles(model, device)
    const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0)
    const has = await Promise.all(files.map((file) => this.has(model, file)))
    const missing = files.filter((_, at) => !has[at])
    const copiedBytes = files.reduce((sum, file, at) => sum + (has[at] ? file.bytes : Math.min(file.bytes, this.copies.get(file.sha256)?.copied ?? 0)), 0)
    if (missing.length === 0) return { state: 'ready', copiedBytes, totalBytes }
    if (this.o.dir) return { state: 'failed', copiedBytes, totalBytes }
    const isResting = missing.some((file) => this.now() - (this.failedAt.get(file.sha256) ?? -Infinity) < REST_MS)
    if (isResting) return { state: 'failed', copiedBytes, totalBytes }
    for (const file of missing) void this.copy(model, file)
    return { state: 'copying', copiedBytes, totalBytes }
  }

  private async copy(model: DictationModelId, file: DictationModelFile): Promise<void> {
    if (this.copies.has(file.sha256)) return
    const progress = { copied: 0 }
    this.copies.set(file.sha256, progress)
    const { store, logger } = this.o
    const silent = new AbortController()
    let timer = setTimeout(() => silent.abort(), SILENCE_MS)
    try {
      const res = await (this.o.fetch ?? fetch)(publishedAt(model, file), { signal: silent.signal })
      if (!res.ok || !res.body) throw new Error(`the publisher answered ${res.status}`)
      const counted = res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, out) {
          clearTimeout(timer)
          timer = setTimeout(() => silent.abort(), SILENCE_MS)
          progress.copied += chunk.byteLength
          if (progress.copied > file.bytes) throw new Error('the file is longer than it should be')
          out.enqueue(chunk)
        },
      }))
      const put = await store.put('objects', keyOf(file), counted, { contentType: 'application/octet-stream', sizeBytes: file.bytes })
      if (put.sha256 !== file.sha256) {
        await store.deleteObject('objects', keyOf(file))
        throw new Error('the file has another checksum')
      }
      this.there.add(file.sha256)
      logger.info('A model for dictation was copied', { event: 'dictation_model_copied', model, file: file.path, bytes: put.sizeBytes })
    } catch (cause) {
      this.failedAt.set(file.sha256, this.now())
      logger.warn('A model for dictation could not be copied', { event: 'dictation_model_failed', model, file: file.path, reason: cause instanceof Error ? cause.message.slice(0, 200) : 'unknown' })
    } finally {
      clearTimeout(timer)
      this.copies.delete(file.sha256)
    }
  }

  /** A part of a file, or null when the model has no such file or part, or its copy is not there yet. */
  async part(model: DictationModelId, device: DictationDevice, sha256: string, part: number): Promise<ReadableStream<Uint8Array> | null> {
    const file = dictationModelFiles(model, device).find((one) => one.sha256 === sha256)
    const offset = part * DICTATION_MODEL_PART_BYTES
    if (!file || offset >= file.bytes || !(await this.has(model, file))) return null
    const length = Math.min(DICTATION_MODEL_PART_BYTES, file.bytes - offset)
    if (this.o.dir) return Bun.file(join(this.o.dir, model, file.path)).slice(offset, offset + length).stream()
    return this.o.store.get('objects', keyOf(file), { range: { offset, length } })
  }
}
