/** What a person reads who takes a connection away that a release needs (CNX-1, #2009). */
import { expect, test } from 'bun:test'
import { type ConnectionNeed, sayNeeds } from '../index.ts'

const need = (name: string, more: Partial<ConnectionNeed> = {}): ConnectionNeed => ({ package: name, version: '1.4.0', isActive: true, kind: 'http', ...more })
const what = (needs: ConnectionNeed[], kind: string | null = null) => sayNeeds('ledger', needs, kind)?.replace(/^The connection "ledger" (is in use: |cannot be )/, '') ?? null

test('whom it is taken away from, by name, each once, and never a list without an end', () => {
  expect(what([])).toBeNull()
  const rest = '. First activate a version that works without it, or retire the release, and let its open runs come to their end.'
  expect(what([need('refund')])).toBe(`refund 1.4.0 needs it${rest}`)
  expect(what([need('refund'), need('refund', { version: '1.3.0', isActive: false })])).toBe(`refund 1.4.0 and refund 1.3.0 (runs that are still open) need it${rest}`)
  // of two kinds in one package, by an account of an agent's own
  expect(what([need('refund'), need('refund', { kind: 'mcp' })])).toBe(`refund 1.4.0 needs it${rest}`)
  expect(what(['a', 'b', 'c'].map((name) => need(name)))).toBe(`a 1.4.0, b 1.4.0 and c 1.4.0 need it${rest}`)
  expect(what(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => need(name)))).toBe(`a 1.4.0, b 1.4.0, c 1.4.0, d 1.4.0, e 1.4.0 and 2 more need it${rest}`)
  // nobody knows of what kind it has to be, and without it nothing works all the same
  expect(what([need('refund', { kind: null })])).toBe(`refund 1.4.0 needs it${rest}`)
})

test('another kind hurts only those that need the one of before', () => {
  expect(what([need('refund')], 'http')).toBeNull()
  expect(what([need('refund', { kind: null })], 'sql')).toBeNull()
  expect(what([need('refund'), need('invoices', { kind: 'sql' })], 'sql')).toBe('one of the kind sql: refund 1.4.0 as http needs it.')
})
