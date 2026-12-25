/** LISTEN/NOTIFY between two Db clients, including a reconnect after the listener is killed or its server vanished. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createDb } from '../src/connect.ts'
import type { Db } from '../src/db.ts'
import { ORG_A, startTcpProxy, twoOrgFixture } from '../src/testing.ts'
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

  test('a server that vanished without closing the connection: a new one subscribes again, and calls onListen', async () => {
    const target = new URL(t.url)
    const proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
    const url = new URL(t.url)
    url.port = String(proxy.port)
    const replaced: string[] = []
    const db = await createDb({ url: url.toString(), env: 'test', poolMax: 2, listenCheck: { everyMs: 200, silenceMs: 400 }, observer: { onPoolReplaced: (pool) => replaced.push(pool) } })
    try {
      const got: string[] = []
      let listens = 0
      const one = await db.listen('plt02_vanished', (p) => got.push(`one ${p}`), { onListen: () => listens++ })
      const two = await db.listen('plt02_vanished', (p) => got.push(`two ${p}`))
      const other = await db.listen('plt02_other', (p) => got.push(`other ${p}`))
      // a connection that answers is left alone
      await Bun.sleep(700)
      expect({ listens, replaced }).toEqual({ listens: 1, replaced: [] })
      await two.unlisten()
      proxy.silence()
      expect(await waitFor(() => listens >= 2, 5000, 20)).toBe(true)
      await t.db.notify('plt02_vanished', 'after')
      await t.db.notify('plt02_other', 'after')
      expect(await waitFor(() => got.length >= 2, 1000, 5)).toBe(true)
      expect({ got, replaced }).toEqual({ got: ['one after', 'other after'], replaced: ['listen'] })
      // what was subscribed before can still be given up
      await one.unlisten()
      await other.unlisten()
      await t.db.notify('plt02_vanished', 'gone')
      await Bun.sleep(200)
      expect(got).toHaveLength(2)
    } finally {
      proxy.stop()
      await db.close()
    }
  }, 15_000)

  test('a server that was away for a while: every channel is subscribed again once it is back', async () => {
    const target = new URL(t.url)
    const proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
    const url = new URL(t.url)
    url.port = String(proxy.port)
    const db = await createDb({ url: url.toString(), env: 'test', poolMax: 2, listenCheck: { everyMs: 200, silenceMs: 400 } })
    try {
      const got: string[] = []
      let listens = 0
      await db.listen('plt02_away', (p) => got.push(p), { onListen: () => listens++ })
      await db.listen('plt02_away_too', (p) => got.push(p))
      proxy.down()
      await Bun.sleep(1500)
      const before = listens
      proxy.up()
      expect(await waitFor(() => listens > before, 8000, 20)).toBe(true)
      await Bun.sleep(300)
      got.length = 0
      await t.db.notify('plt02_away', 'one')
      await t.db.notify('plt02_away_too', 'two')
      expect(await waitFor(() => got.length >= 2, 1000, 5)).toBe(true)
      expect(got.sort()).toEqual(['one', 'two'])
    } finally {
      proxy.stop()
      await db.close()
    }
  }, 15_000)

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
