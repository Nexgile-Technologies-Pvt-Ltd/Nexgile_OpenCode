/**
 * Says how well each of a few texts answers a question (KBS-4), with the small model of `model.ts` in a process of its own (`rank-worker.ts`).
 * Every failure is an `EmbedUnavailable`: the texts then stay in the order that they had.
 */
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Lane } from './lane.ts'
import { RANKING_MODEL } from './model.ts'

export interface TextRanker {
  readonly model: string
  /** For each text a number between 0 and 1, in their order. Null: the model gives none for these. */
  rank(question: string, texts: readonly string[], opts?: { signal?: AbortSignal }): Promise<number[] | null>
  /** Gets ready, so that the first question does not wait for the model to load. */
  warm(): void
  close(): Promise<void>
}

export const RANK_WORKER_PATH = fileURLToPath(new URL('./rank-worker.ts', import.meta.url))

/** What it takes when it works, and a little more. */
export const RANK_NEEDS_BYTES = 700 * 1024 * 1024
/** A person waits for its answer, so it takes several processors for a tenth of a second. */
const MOST_THREADS = 4

export interface ProcessRankerOptions {
  modelDir: string
  threads?: number
  maxRssMb?: number
  /** It ends after so long without a question. */
  idleMs?: number
  startTimeoutMs?: number
  answerTimeoutMs?: number
  /** Tests: another program, the free memory, and each start. */
  command?: readonly string[]
  freeBytes?: () => number
  onSpawn?: (pid: number) => void
}

export function processRanker({ modelDir, threads = Math.min(MOST_THREADS, availableParallelism()), maxRssMb = 1_200, idleMs = 3_600_000, command, ...rest }: ProcessRankerOptions): TextRanker {
  const lane = new Lane<{ question: string; texts: readonly string[] }, number[]>({
    command: command ?? [process.execPath, RANK_WORKER_PATH, modelDir, String(threads)],
    isLow: false, idleMs, triesTwice: false, maxRssMb, needsBytes: RANK_NEEDS_BYTES, ...rest,
    read: ({ scores }) => (Array.isArray(scores) && scores.every((one) => typeof one === 'number' && one >= 0 && one <= 1) ? (scores as number[]) : null),
  })
  return {
    model: RANKING_MODEL.name,
    async rank(question, texts, { signal } = {}) {
      if (texts.length === 0) return []
      const scores = await lane.add({ question, texts }, signal)
      return scores?.length === texts.length ? scores : null
    },
    warm: () => lane.warm(),
    close: () => lane.close(),
  }
}
