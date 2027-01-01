import { describe, expect, test } from 'bun:test'
import { Connection } from '../connection.ts'

const soon = (ms: number) => new Promise((done) => setTimeout(done, ms))

describe('an answer that is broken off because the person leaves', () => {
  const WELL = { reached: true, signedOut: false, build: 'b1' }
  const AWAY = { reached: false, signedOut: false, build: null }

  test('nothing is called away, and it is asked for again: who stays gets it, and who goes does not miss it', async () => {
    let backs = 0
    const connection: Connection = new Connection({ build: 'b1', firstMs: 2, longestMs: 4, isLeaving: () => true, probe: async () => connection.heard(WELL) })
    connection.onBack(() => backs++)
    connection.heard(AWAY)
    connection.heard(AWAY)
    expect(connection.get().awaySince).toBeNull()
    await soon(30)
    expect([connection.get().awaySince, backs]).toEqual([null, 1])
    // and that was all
    await soon(30)
    expect(backs).toBe(1)
    connection.close()
  })

  test('a Runtime that is really away is called so as soon as the person stays', async () => {
    let isLeaving = true
    const connection: Connection = new Connection({ build: 'b1', firstMs: 2, longestMs: 4, now: () => 7, isLeaving: () => isLeaving, probe: async () => connection.heard(AWAY) })
    connection.heard(AWAY)
    await soon(30)
    expect(connection.get().awaySince).toBeNull()
    isLeaving = false
    await soon(30)
    expect(connection.get().awaySince).toBe(7)
    connection.close()
  })

  test('what was away before somebody leaves stays away', () => {
    let isLeaving = false
    const connection = new Connection({ build: 'b1', firstMs: 60_000, now: () => 7, isLeaving: () => isLeaving, probe: async () => undefined })
    connection.heard(AWAY)
    isLeaving = true
    connection.heard(AWAY)
    expect(connection.get().awaySince).toBe(7)
    connection.heard(WELL)
    expect(connection.get().awaySince).toBeNull()
    connection.close()
  })
})
