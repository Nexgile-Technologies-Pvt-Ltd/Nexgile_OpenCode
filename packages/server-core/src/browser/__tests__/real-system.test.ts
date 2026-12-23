/** DBR-10: the guard of a session's browser against addresses that are marked as the real system. */
import { afterEach, describe, expect, test } from 'bun:test'
import { clearRealSystem, guardRealSystem, realSystemRefusal } from '../real-system'

afterEach(() => {
  for (const id of ['s1', 's2']) clearRealSystem(id)
})

describe('the guard against the real system', () => {
  test('refuses a marked page and what is below it, tells it, and says why without the path', () => {
    let reached = 0
    guardRealSystem('s1', ['live.example.test', 'shop.example.test/live'], () => reached++)
    const refusal = realSystemRefusal('s1', 'https://live.example.test/orders/7?token=x')
    expect(refusal).toMatchObject({ allowed: false, reason: 'blocked', rule: 'live.example.test', host: 'live.example.test' })
    expect(refusal!.message).toContain('live.example.test is marked as the real system')
    expect(refusal!.message).not.toContain('token')
    expect(realSystemRefusal('s1', 'http://shop.example.test/live/x')).not.toBeNull()
    expect(reached).toBe(2)
    for (const address of ['https://shop.example.test/test', 'https://test.example.test', 'about:blank', 'data:text/html,live.example.test', 'blob:https://live.example.test/x', 'not an address']) expect([address, realSystemRefusal('s1', address)]).toEqual([address, null])
    expect(reached).toBe(2)
  })

  test('is of one session, until it is cleared', () => {
    guardRealSystem('s1', ['live.example.test'], () => {})
    for (const other of ['s2', '', null, undefined]) expect(realSystemRefusal(other, 'https://live.example.test')).toBeNull()
    clearRealSystem('s1')
    expect(realSystemRefusal('s1', 'https://live.example.test')).toBeNull()
  })
})
