/**
 * The server's clock on a computer whose own is wrong (server-clock.ts): what the platform's answers say about it, and
 * the words that count from the server's times.
 */
import { afterEach, describe, expect, it, setSystemTime } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import { formatRelative } from '../format'
import { CLOCKS_AGREE_MS, noteServerDate, serverNow } from '../server-clock'
import { createWebPlatformClient } from '../shell/platform'

setupI18n()

const SERVER = Date.parse('2026-12-26T10:00:00.000Z')
const MINUTE = 60_000
const header = (at: number) => new Date(at).toUTCString()

/** This computer's clock says `at` when the server's says SERVER. */
function computerAt(at: number): void {
  setSystemTime(new Date(at))
  noteServerDate(header(SERVER))
}

afterEach(() => {
  setSystemTime()
  noteServerDate(header(Date.now()))
})

describe("the server's clock", () => {
  it('is this computer\'s own while the two agree', () => {
    for (const difference of [0, 700, -1500, CLOCKS_AGREE_MS - 600]) {
      computerAt(SERVER + difference)
      expect(serverNow()).toBe(SERVER + difference)
    }
  })

  it('follows the answers on a computer that is minutes ahead, behind, or a day off', () => {
    for (const difference of [3 * MINUTE, -3 * MINUTE, 26 * 60 * MINUTE]) {
      computerAt(SERVER + difference)
      expect(Math.abs(serverNow() - SERVER)).toBeLessThanOrEqual(500)
      // Two minutes later by both clocks
      setSystemTime(new Date(SERVER + difference + 2 * MINUTE))
      expect(Math.abs(serverNow() - SERVER - 2 * MINUTE)).toBeLessThanOrEqual(500)
    }
  })

  it('goes back to the computer\'s own once somebody set it right, and ignores an answer without a time', () => {
    computerAt(SERVER + 3 * MINUTE)
    noteServerDate(null)
    noteServerDate('soon')
    expect(serverNow()).toBeLessThan(SERVER + MINUTE)
    computerAt(SERVER + 100)
    expect(serverNow()).toBe(SERVER + 100)
  })

  it('words a time of the server right: something that just happened is not "in 3 minutes"', () => {
    computerAt(SERVER - 3 * MINUTE)
    expect(formatRelative(SERVER - 2000, undefined, { locale: 'en' })).toBe('now')
    expect(formatRelative(SERVER - 5 * MINUTE, undefined, { locale: 'en' })).toBe('5 minutes ago')
  })

  it('is learned from every answer of the platform', async () => {
    setSystemTime(new Date(SERVER + 3 * MINUTE))
    const client = createWebPlatformClient({
      onUnauthorized: () => {},
      fetch: async () => new Response(JSON.stringify({ error: { code: 'not_found', message: '', requestId: 'r' } }), { status: 404, headers: { 'content-type': 'application/json', date: header(SERVER) } }),
    })
    await client.call('orgs.list' as never, undefined as never).catch(() => {})
    expect(Math.abs(serverNow() - SERVER)).toBeLessThanOrEqual(500)
  })
})
