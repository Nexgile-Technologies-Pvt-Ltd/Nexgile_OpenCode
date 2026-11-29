/** SPC-02 step 13: the message rate of a connection and the connection counts of an instance. */
import { describe, expect, test } from 'bun:test'
import { ConnectionCounts, TokenBucket } from '../limits.ts'
import { ticketHash } from '../tickets.ts'

describe('TokenBucket', () => {
  test('a burst of 200, then 60 a second', () => {
    const b = new TokenBucket(60, 200, 0)
    let ok = 0
    for (let i = 0; i < 250; i++) if (b.take(0)) ok++
    expect(ok).toBe(200)
    expect(b.take(0)).toBe(false)
    // one second later: 60 more
    let later = 0
    for (let i = 0; i < 100; i++) if (b.take(1000)) later++
    expect(later).toBe(60)
    // never more than the burst, however long the wait
    let refill = 0
    for (let i = 0; i < 300; i++) if (b.take(1_000_000)) refill++
    expect(refill).toBe(200)
  })

  test('a clock that goes back gives nothing extra', () => {
    const b = new TokenBucket(1, 1, 5000)
    expect(b.take(5000)).toBe(true)
    expect(b.take(1000)).toBe(false)
  })
})

describe('ConnectionCounts', () => {
  test('the 101st connection to a document and the 21st of a person are refused, and nothing is counted then', () => {
    const c = new ConnectionCounts({ maxConnectionsPerDocument: 100, maxConnectionsPerPerson: 20 })
    for (let i = 0; i < 100; i++) expect(c.reserve('doc', `p${i % 10}`)).toEqual({ ok: true })
    expect(c.reserve('doc', 'new')).toEqual({ ok: false, limit: 'connections_per_document' })
    expect(c.ofDocument('doc')).toBe(100)
    const d = new ConnectionCounts({ maxConnectionsPerDocument: 100, maxConnectionsPerPerson: 20 })
    for (let i = 0; i < 20; i++) expect(d.reserve(`doc${i}`, 'dana')).toEqual({ ok: true })
    expect(d.reserve('another', 'dana')).toEqual({ ok: false, limit: 'connections_per_person' })
    expect(d.ofPerson('dana')).toBe(20)
    expect(d.ofDocument('another')).toBe(0)
    d.release('doc0', 'dana')
    expect(d.reserve('another', 'dana')).toEqual({ ok: true })
    expect(d.total).toBe(20)
  })

  test('release never goes below zero', () => {
    const c = new ConnectionCounts({ maxConnectionsPerDocument: 1, maxConnectionsPerPerson: 1 })
    c.release('doc', 'p')
    expect(c.ofDocument('doc')).toBe(0)
    expect(c.reserve('doc', 'p')).toEqual({ ok: true })
    c.release('doc', 'p')
    c.release('doc', 'p')
    expect(c.total).toBe(0)
  })
})

describe('tickets', () => {
  test('the stored hash is the hex SHA-256 of the ticket, never the ticket', () => {
    const ticket = 'A'.repeat(43)
    const hash = ticketHash(ticket)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hash).toBe(new Bun.CryptoHasher('sha256').update(ticket).digest('hex'))
    expect(hash).not.toContain(ticket)
  })
})
