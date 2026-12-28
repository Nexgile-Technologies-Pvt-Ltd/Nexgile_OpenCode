/**
 * Vectors of passages and questions (LNG-1.2), from the model in a process of its own (`worker.ts`): `processEmbedder`
 * beside platform-api, `serviceEmbedder` in the extract service, where KNOWLEDGE_EXTRACT_MODE is `service`.
 *
 * Questions and passages have a process each. A long passage takes over half a second, and a question that waited behind
 * one would come too late for its search. Each starts with the first text, or at start-up for questions (`warm`); the
 * passages' process runs with a lower priority, so that converting files and answering requests come first, and ends
 * after a minute without work. A process above its memory cap, or that does not answer, is killed and the next text
 * starts another.
 *
 * Every failure is an `EmbedUnavailable`: a search then uses words alone, and the job tries again later. No text goes
 * into an error, a log line or a metric, and none leaves our servers.
 */
import { fileURLToPath } from 'node:url'
import { Lane } from './lane.ts'
import { EMBEDDING_MODEL } from './model.ts'
import { decodeVector } from './worker-protocol.ts'

export { EmbedClosed, EmbedUnavailable } from './lane.ts'

export type EmbedKind = 'question' | 'passage'

export interface KnowledgeEmbedder {
  /** What `knowledge_chunk_vectors.model` holds for its vectors. */
  readonly model: string
  /** One vector for each text, in order; null for one the model gives none for, however often it is asked. */
  embed(kind: EmbedKind, texts: readonly string[], opts?: { signal?: AbortSignal }): Promise<Array<Float32Array | null>>
  /** Gets ready for questions, so that the first search does not wait for the model to load. */
  warm(): void
  close(): Promise<void>
}

export const EMBED_WORKER_PATH = fileURLToPath(new URL('./worker.ts', import.meta.url))

/** Free memory a process needs before it is started, in bytes: one that is short of it could stop platform-api itself. */
export const EMBED_NEEDS_BYTES = 800 * 1024 * 1024

export interface ProcessEmbedderOptions {
  modelDir: string
  threads: number
  maxRssMb: number
  /** The passages' process ends after this long without work; default a minute. */
  idleMs?: number
  /** A process that does not load the model in this time, or not answer a text in the next one, is killed. */
  startTimeoutMs?: number
  textTimeoutMs?: number
  /** Tests: another program than the worker, the free memory, how often memory is read, and each start. */
  command?: readonly string[]
  freeBytes?: () => number
  rssIntervalMs?: number
  onSpawn?: (kind: EmbedKind, pid: number) => void
}

export function processEmbedder(options: ProcessEmbedderOptions): KnowledgeEmbedder {
  const { modelDir, threads, maxRssMb, idleMs = 60_000, startTimeoutMs, textTimeoutMs, command, freeBytes, rssIntervalMs, onSpawn } = options
  const lane = (kind: EmbedKind) =>
    new Lane<{ text: string }, Float32Array>({
      command: command ?? [process.execPath, EMBED_WORKER_PATH, modelDir, String(threads)],
      isLow: kind === 'passage', idleMs: kind === 'passage' ? idleMs : null, triesTwice: kind === 'passage',
      maxRssMb, needsBytes: EMBED_NEEDS_BYTES,
      read: ({ vector }) => decodeVector(vector, EMBEDDING_MODEL.length),
      ...(startTimeoutMs !== undefined && { startTimeoutMs }), ...(textTimeoutMs !== undefined && { answerTimeoutMs: textTimeoutMs }),
      ...(freeBytes && { freeBytes }), ...(rssIntervalMs !== undefined && { rssIntervalMs }), ...(onSpawn && { onSpawn: (pid: number) => onSpawn(kind, pid) }),
    })
  const lanes = { question: lane('question'), passage: lane('passage') }
  return {
    model: EMBEDDING_MODEL.id,
    async embed(kind, texts, opts = {}) {
      const all = await Promise.allSettled(texts.map((text) => lanes[kind].add({ text }, opts.signal)))
      const failed = all.find((r) => r.status === 'rejected')
      if (failed) throw (failed as PromiseRejectedResult).reason
      return all.map((r) => (r as PromiseFulfilledResult<Float32Array | null>).value)
    },
    warm: () => lanes.question.warm(),
    async close() {
      await Promise.all([lanes.question.close(), lanes.passage.close()])
    },
  }
}
