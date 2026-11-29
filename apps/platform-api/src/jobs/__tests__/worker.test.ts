/** The worker without PostgreSQL: start and stop, and backing off while the database fails. */
import { describe, expect, test } from 'bun:test'
import { Lifecycle } from '../../lifecycle.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { fakeDb } from '../../../test/helpers/fake-db.ts'
import { JobRegistry } from '../registry.ts'
import { startWorker } from '../worker.ts'

describe('worker', () => {
  test('logs worker_started, registers its shutdown hook, and stops once', async () => {
    const { logger, entries } = createCapturingLogger()
    const lifecycle = new Lifecycle()
    const registry = new JobRegistry()
    registry.register('x.y', { handler: async () => {}, samplePayload: {} })
    const metrics = new MetricsRegistry()
    const w = startWorker({ logger, lifecycle, db: fakeDb(), jobs: { pollMs: 50, concurrency: 2, lockSeconds: 5 }, registry, metrics, workerId: 'w-test' })
    expect(w.running).toBe(true)
    expect(w.workerId).toBe('w-test')
    expect(lifecycle.hookNames).toEqual(['worker'])
    expect(entries().find((e) => e.event === 'worker_started')).toMatchObject({ worker_id: 'w-test', kinds: ['x.y'], concurrency: 2 })
    await Promise.all([w.stop(), w.stop()])
    expect(w.running).toBe(false)
    expect(entries().filter((e) => e.event === 'worker_stopped')).toHaveLength(1)
    for (const name of ['jobs_claimed_total', 'jobs_failed_total', 'jobs_dead_total', 'jobs_queue_depth']) expect(metrics.render()).toContain(`# TYPE ${name}`)
  })

  test('while the database fails it backs off and logs once, not on every poll', async () => {
    const { logger, entries } = createCapturingLogger()
    const registry = new JobRegistry()
    registry.register('x.y', { handler: async () => {}, samplePayload: {} })
    const w = startWorker({ logger, lifecycle: new Lifecycle(), db: fakeDb(), jobs: { pollMs: 10, concurrency: 1, lockSeconds: 5 }, registry })
    await Bun.sleep(400)
    await w.stop()
    const failures = entries().filter((e) => e.event === 'worker_poll_failed')
    expect(failures.length).toBe(1)
    expect(failures[0]!.level).toBe('warn')
    expect(Number(failures[0]!.retry_ms)).toBeGreaterThan(10)
  })
})
