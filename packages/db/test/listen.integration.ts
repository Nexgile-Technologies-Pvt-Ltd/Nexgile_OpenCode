/** LISTEN/NOTIFY between two Db clients on Bun 1.3.10, including a reconnect after the listener is killed. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createDb } from '../src/connect.ts'
import type { Db } from '../src/db.ts'
import { ORG_A, twoOrgFixture } from '../src/testing.ts'
import { testDb, waitFor } from './helpers.ts'

let t: Awaited<ReturnType<typeof testDb>>
let second: Db
beforeAll(async () => {
  t = await testDb()
  await twoOrgFixture(t.db)
  second = await createDb({ url: t.url, env: 'test', poolMax: 2 })
})
afterAll(async () => {
  await second?.close()
  await t?.drop()
})

describe('notify and listen', () => {
  test('a notify from one Db reaches a listen callback of a second Db within 1 s', async () => {
    const got: string[] = []
    const sub = await second.listen('plt02_events', (p) => got.push(p))
    const started = performance.now()
    await t.db.notify('plt02_events', 'hello')
    expect(await waitFor(() => got.includes('hello'), 1000, 2)).toBe(true)
    const ms = performance.now() - started
    console.log(`[listen] delivered in ${ms.toFixed(1)} ms`)
    expect(ms).toBeLessThan(1000)
    await sub.unlisten()
  })

  test('after the listener connection is killed it reconnects, calls onListen, and receives the next notification', async () => {
    const got: string[] = []
    let listens = 0
    const sub = await second.listen('plt02_reconnect', (p) => got.push(p), { onListen: () => listens++ })
    expect(listens).toBe(1)
    const killed = await t.admin`select pg_terminate_backend(pid) as ok from pg_stat_activity where datname = current_database() and query ilike 'listen%plt02_reconnect%'`
    expect(killed.length).toBe(1)
    expect(await waitFor(() => listens >= 2, 5000, 20)).toBe(true)
    await t.db.notify('plt02_reconnect', 'after-kill')
    expect(await waitFor(() => got.includes('after-kill'), 1000, 5)).toBe(true)
    await sub.unlisten()
  })

  test('a notify inside a transaction is delivered only when it commits', async () => {
    const got: string[] = []
    const sub = await second.listen('plt02_tx', (p) => got.push(p))
    await t.db
      .withOrg(ORG_A.id, async (tx) => {
        await tx.sql`select pg_notify(${'plt02_tx'}, ${'rolled-back'})`
        throw new Error('abort')
      })
      .catch(() => {})
    await t.db.withOrg(ORG_A.id, async (tx) => {
      await tx.sql`select pg_notify(${'plt02_tx'}, ${'committed'})`
      await Bun.sleep(200)
      expect(got).toEqual([])
    })
    expect(await waitFor(() => got.includes('committed'), 1000, 5)).toBe(true)
    await Bun.sleep(100)
    expect(got).toEqual(['committed'])
    await sub.unlisten()
  })

  test('unlisten stops delivery; payloads keep their text', async () => {
    const got: string[] = []
    const sub = await second.listen('plt02_stop', (p) => got.push(p))
    const payload = JSON.stringify({ id: '0192', quote: "it's", unicode: 'é✓' })
    await t.db.notify('plt02_stop', payload)
    expect(await waitFor(() => got.length === 1, 1000, 5)).toBe(true)
    expect(got[0]).toBe(payload)
    await sub.unlisten()
    await t.db.notify('plt02_stop', 'after')
    await Bun.sleep(200)
    expect(got).toHaveLength(1)
  })

  test('channel names are checked', async () => {
    await expect(t.db.notify('Bad-Channel', 'x')).rejects.toThrow('notify channel must match')
    await expect(second.listen('x; drop', () => {})).rejects.toThrow('listen channel must match')
  })
})
