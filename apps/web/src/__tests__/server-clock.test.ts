/**
 * The server's clock on a computer whose own is wrong (server-clock.ts): what the platform's answers say about it, and
 * the words that count from the server's times.
 */
import { afterEach, describe, expect, it, setSystemTime } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { MySetupHandover } from '@nexgile/platform-client'
import { setupI18n } from '@nexgile/shared/i18n'
import { hostNow, setHostClock } from '@nexgile/ui/host-clock'
import { formatRelative } from '../format'
import { setup } from '../home/__tests__/fixtures'
import { setupSteps } from '../home/setup-steps'
import { handoverOf } from '../setup-step/handovers'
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

  it('does not go back by the half second that two answers differ, because then what came first would be the later one', () => {
    computerAt(SERVER - 72 * 60 * MINUTE)
    const first = serverNow()
    // The header of the next answer was cut off by more, and it was longer on its way
    noteServerDate(header(SERVER - 1000), Date.now() + 900)
    expect(serverNow()).toBe(first)
  })

  it('a link that a colleague got for a step of the setup is not over because this computer is two days ahead', () => {
    const handover = { id: '00000000-0000-4000-8000-000000000070', step: 'git' as const, email: 'it@acme.test', createdAt: '2026-12-25T10:00:00.000Z', expiresAt: '2026-12-27T10:00:00.000Z', acceptedAt: null, finishedAt: null, note: null }
    computerAt(SERVER + 48 * 60 * MINUTE)
    const git = setupSteps(setup({ handovers: [handover] }), { personal: false, who: { role: 'owner' }, usesAi: true }).find(step => step.id === 'git')
    expect(git?.handed?.key).toBe('web.setup.handed.sent')
    // The page behind the link, for the colleague whose computer it is
    expect(handoverOf([{ ...handover, slug: 'acme' } as unknown as MySetupHandover], 'acme', 'git')).toBeDefined()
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

  it('is the clock of the work in a workspace too: a chat that just ended on a computer that is minutes fast is no "12m" old', () => {
    expect(readFileSync(join(import.meta.dir, '../main.tsx'), 'utf8')).toContain('setHostClock(serverNow)')
    computerAt(SERVER + 12 * MINUTE)
    setHostClock(serverNow)
    try {
      expect(hostNow() - SERVER).toBeLessThan(1000)
    } finally {
      setHostClock(() => Date.now())
    }
  })

  it('is what every page counts a time of the server with, not this computer\'s own', () => {
    // What the browser itself wrote down has the browser's clock: the last pages, and the board of a switch-over, which asks for the server's time itself
    const own = /ContinueView|entries=\{recents\}/
    const wrong = [
      /\bnow=\{(?:Date\.now\(\)|new Date\(\))\}/,
      /\bsetNow\(Date\.now\(\)\)/,
      /const \[now(?:, setNow)?\] = useState\(\(\) => Date\.now\(\)\)/,
      /\b(?:relativeTime|formatRelative|whenWords)\(.*(?:Date\.now\(\)|new Date\(\))/,
      /Date\.parse\([^)]*\) *[<>]=? *Date\.now\(\)/,
    ]
    const src = join(import.meta.dir, '..')
    const found = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(src)]
      .filter(file => !file.split(/[\\/]/).includes('__tests__'))
      .flatMap(file => readFileSync(join(src, file), 'utf8').split('\n').filter(line => !own.test(line) && wrong.some(w => w.test(line))).map(line => `${file}: ${line.trim()}`))
    expect(found).toEqual([])
  })

  it('is the only one in Studio: what a page there counts, keeps or sends is never this computer\'s own time', () => {
    const src = join(import.meta.dir, '../studio')
    // How far the person is from UTC is asked of their computer
    const found = [...new Bun.Glob('**/*.{ts,tsx}').scanSync(src)]
      .filter(file => !file.split(/[\\/]/).includes('__tests__'))
      .flatMap(file => readFileSync(join(src, file), 'utf8').split('\n').filter(line => /\bDate\.now\b|\bnew Date\(\)(?!\.getTimezoneOffset)/.test(line)).map(line => `${file}: ${line.trim()}`))
    expect(found).toEqual([])
  })
})
