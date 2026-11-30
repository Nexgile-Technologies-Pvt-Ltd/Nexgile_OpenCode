/** SPC-02 step 2: what is stored of a ticket (the database side is collab.integration.ts). */
import { describe, expect, test } from 'bun:test'
import { ticketHash } from '../tickets.ts'

describe('tickets', () => {
  test('the stored hash is the hex SHA-256 of the ticket, never the ticket', () => {
    const ticket = 'A'.repeat(43)
    const hash = ticketHash(ticket)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hash).toBe(new Bun.CryptoHasher('sha256').update(ticket).digest('hex'))
    expect(hash).not.toContain(ticket)
  })
})
