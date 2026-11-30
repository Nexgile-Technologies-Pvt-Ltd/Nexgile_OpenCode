/**
 * The environment-wide runner cap (OPS-13 step 3) without a database: which workspaces hold a runner, the answer over
 * the cap, and the cap rule against an in-memory counter standing in for `runner_capacity` (one locked row, the
 * count raised when a transaction that passed commits). The same race against PostgreSQL, 10 concurrent starts
 * across 10 organisations for 20 rounds, is in test/capacity.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { ERROR_CODES, WORKSPACE_DESIRED_STATES, WORKSPACE_STATES } from '@nexgile/platform-client'
import { ApiError } from '../../../http/errors.ts'
import { CAPACITY_RETRY_AFTER_SECONDS, capacityFull, checkCapacity, holdsRunner } from '../capacity.ts'

const ORG = '0195d8a4-6c1e-7a00-8000-00000000000c'

/**
 * `runner_capacity` in memory: `select … for update` waits for the lock like PostgreSQL's row lock, and a
 * transaction's own workspace is counted when it commits (the deferred trigger), then the lock is released.
 */
function memoryCapacity(initial: number) {
  let running = initial
  let queue: Promise<void> = Promise.resolve()
  const names: string[] = []
  const transaction = async (fn: (tx: OrgTx) => Promise<void>): Promise<'started' | 'refused'> => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const before = queue
    queue = queue.then(() => held)
    let locked = false
    const sql = async (strings: TemplateStringsArray) => {
      const text = strings.join('$')
      if (!text.includes('for update')) throw new Error(`unexpected statement: ${text}`)
      if (!locked) {
        await before
        locked = true
      }
      return [{ running }]
    }
    const tx = { sql, named: (name: string) => (names.push(name), sql), fragment: () => ({}), orgId: ORG } as unknown as OrgTx
    try {
      await fn(tx)
      // The workspace asked to run is counted at commit, while the row is still locked.
      running += 1
      return 'started'
    } catch (err) {
      if (err instanceof ApiError && err.code === 'capacity_full') return 'refused'
      throw err
    } finally {
      if (!locked) await before
      // Another tick between the check and the commit, so an unlocked rule would let others read the old count.
      await Bun.sleep(1)
      release()
    }
  }
  /** A runner stopped: the trigger lowers the count when its workspace leaves the holding states. */
  const stop = () => void (running -= 1)
  return { transaction, stop, running: () => running, names }
}

describe('which workspaces hold a runner', () => {
  test('running or on its way to running, and stopping (the runner is still there); never failed, deleting or deleted', () => {
    const holding = WORKSPACE_DESIRED_STATES.flatMap((d) => WORKSPACE_STATES.filter((s) => holdsRunner(d, s)).map((s) => `${d}/${s}`))
    expect(holding).toEqual([
      'running/pending',
      'running/provisioning',
      'running/starting',
      'running/running',
      'running/stopping',
      'running/stopped',
      'stopped/stopping',
    ])
  })
})

describe('over the cap', () => {
  test('503 capacity_full with Retry-After 60, the cap in details, and the i18n key the clients show', () => {
    const err = capacityFull(25)
    expect(err.code).toBe('capacity_full')
    expect(err.status).toBe(503)
    expect(err.headers).toEqual({ 'Retry-After': '60' })
    expect(err.details).toEqual({ max: 25, retryAfterSeconds: CAPACITY_RETRY_AFTER_SECONDS })
    expect(err.message).toContain('25 runners')
    expect(ERROR_CODES.capacity_full).toEqual({ status: 503, i18nKey: 'cloud.capacity.full' })
  })

  test('under the cap passes; at or over it refuses and counts the refusal; a missing row is a migration error, not a refusal', async () => {
    let rejected = 0
    const counter = { inc: () => void (rejected += 1) }
    for (const [running, max, ok] of [[0, 1, true], [1, 2, true], [2, 2, false], [5, 2, false], [0, 0, false]] as const) {
      const tx = { named: () => async () => [{ running }] } as unknown as OrgTx
      const result = await checkCapacity(tx, max, counter).then(
        () => true,
        (err: unknown) => (err instanceof ApiError && err.code === 'capacity_full' ? false : err),
      )
      expect([running, max, result]).toEqual([running, max, ok])
    }
    expect(rejected).toBe(3)
    const empty = { named: () => async () => [] } as unknown as OrgTx
    await expect(checkCapacity(empty, 2, counter)).rejects.toThrow('runner_capacity has no row: migration 0022_runner_capacity.sql has not run')
    expect(rejected).toBe(3)
  })
})

describe('the cap rule against an in-memory counter', () => {
  test('cap 2: 10 concurrent starts start exactly 2 and refuse 8; the count never passes the cap', async () => {
    for (let round = 0; round < 20; round++) {
      const store = memoryCapacity(0)
      const results = await Promise.all(Array.from({ length: 10 }, () => store.transaction((tx) => checkCapacity(tx, 2))))
      expect([results.filter((r) => r === 'started').length, results.filter((r) => r === 'refused').length, store.running()]).toEqual([2, 8, 2])
      expect(new Set(store.names)).toEqual(new Set(['runners.capacity_lock']))
    }
  })

  test('starting from 4 running with a cap of 5, one of 3 concurrent starts goes through; once one stops, the next does', async () => {
    const store = memoryCapacity(4)
    const results = await Promise.all([1, 2, 3].map(() => store.transaction((tx) => checkCapacity(tx, 5))))
    expect(results.filter((r) => r === 'started')).toHaveLength(1)
    expect(await store.transaction((tx) => checkCapacity(tx, 5))).toBe('refused')
    store.stop()
    expect(await store.transaction((tx) => checkCapacity(tx, 5))).toBe('started')
    expect(store.running()).toBe(5)
  })

  test('without the lock the same race overshoots (the reason the row is read FOR UPDATE)', async () => {
    let running = 0
    const unlocked = { named: () => async () => [{ running }] } as unknown as OrgTx
    const results = await Promise.all(
      Array.from({ length: 10 }, async () => {
        try {
          await checkCapacity(unlocked, 2)
          await Bun.sleep(1)
          running += 1
          return 'started'
        } catch {
          return 'refused'
        }
      }),
    )
    expect(results.filter((r) => r === 'started').length).toBeGreaterThan(2)
  })
})
