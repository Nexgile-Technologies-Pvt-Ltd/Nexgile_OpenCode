/**
 * `knowledge_chunks` (SAG-02 step 14; the issue's `knowledge_chunks_total`, named without `_total` because only
 * counters end so here): the knowledge chunks of every organisation, counted by the worker at start and then every
 * minute through `db.system('knowledge.chunks.count')` (apps/platform-api/src/SYSTEM_DB_USES.md): one count, no
 * label. A failed count keeps the last value and logs `knowledge.chunks_count_failed`; it never stops the worker.
 *
 * LNG-1.2: beside it `knowledge_passages_waiting`, those of files that miss vectors for the search by meaning: how far
 * the job `knowledge.embed` has come with the files from before.
 */
import type { Db } from '@nexgile/db'
import type { Lifecycle } from '../lifecycle.ts'
import type { Logger } from '../observability/logger.ts'
import type { Gauge } from '../observability/metrics.ts'

export const CHUNKS_SAMPLE_MS = 60_000

export async function countChunks(db: Pick<Db, 'system'>): Promise<{ all: number; waiting: number }> {
  const rows = await db.system(
    'knowledge.chunks.count',
    (tx) => tx.named('knowledge.chunks.count')<{ all: number; waiting: number }>`
      select (select count(*) from knowledge_chunks)::float8 as "all",
        (select count(*) from knowledge_files f join knowledge_chunks c on c.file_id = f.id where f.status = 'ready' and f.vectors_model is null)::float8 as waiting`,
  )
  return { all: Number(rows[0]?.all ?? 0), waiting: Number(rows[0]?.waiting ?? 0) }
}

export function startKnowledgeChunksGauge(input: { db: Pick<Db, 'system'>; gauge: Pick<Gauge, 'set'>; waiting?: Pick<Gauge, 'set'> | null; lifecycle: Pick<Lifecycle, 'onShutdown'>; logger: Pick<Logger, 'warn'>; intervalMs?: number }): { sample(): Promise<void>; stop(): void } {
  let running: Promise<void> | null = null
  const sample = (): Promise<void> =>
    (running ??= (async () => {
      try {
        const n = await countChunks(input.db)
        input.gauge.set(n.all)
        input.waiting?.set(n.waiting)
      } catch (err) {
        input.logger.warn('Knowledge chunks could not be counted', { event: 'knowledge.chunks_count_failed', err })
      } finally {
        running = null
      }
    })())
  const timer = setInterval(() => void sample(), input.intervalMs ?? CHUNKS_SAMPLE_MS)
  ;(timer as { unref?: () => void }).unref?.()
  void sample()
  const stop = () => clearInterval(timer)
  input.lifecycle.onShutdown('knowledge_chunks sampler', async () => stop())
  return { sample, stop }
}
