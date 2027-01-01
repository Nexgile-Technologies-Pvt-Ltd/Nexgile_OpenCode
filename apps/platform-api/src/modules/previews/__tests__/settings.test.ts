/** The settings of the preview addresses, their names, and the pages that the door shows (SHW-1). */
import { describe, expect, test } from 'bun:test'
import { PREVIEW_NAME } from '@nexgile/platform-client'
import { loadConfig, redactedConfig } from '../../../config.ts'
import { newPreviewName, PREVIEW_NAME_WORDS } from '../names.ts'
import { doorPage, isPage, PAGES } from '../pages.ts'
import { parsePreviews, previewNameOf, previewOrigin } from '../settings.ts'
import { siteOf } from '../site.ts'
import { visitorId } from '../visitor-token.ts'

const read = (env: Record<string, string>, more: { nexgileEnv?: 'production' | 'development'; publicOrigin?: string } = {}) => {
  const problems: string[] = []
  return { config: parsePreviews({ env, nexgileEnv: more.nexgileEnv ?? 'production', publicOrigin: more.publicOrigin ?? 'https://app.example.com' }, problems), problems }
}
const at = (address: string, more?: Parameters<typeof read>[1]) => read({ PLATFORM_PREVIEWS_ADDRESS: address }, more)

describe('the settings', () => {
  test('without an address there are none', () => {
    for (const value of ['', ' ', 'none']) expect(at(value)).toEqual({ config: null, problems: [] })
    expect(read({})).toEqual({ config: null, problems: [] })
  })
  test('an address and the days', () => {
    expect(at('https://previews.example.net')).toEqual({ config: { address: { protocol: 'https:', host: 'previews.example.net' }, days: 7 }, problems: [] })
    expect(read({ PLATFORM_PREVIEWS_ADDRESS: 'https://previews.example.net', PLATFORM_PREVIEWS_DAYS: '2' }).config?.days).toBe(2)
    for (const days of ['0', '8', '1.5', 'a week']) expect(read({ PLATFORM_PREVIEWS_ADDRESS: 'https://previews.example.net', PLATFORM_PREVIEWS_DAYS: days }).problems).toEqual(['PLATFORM_PREVIEWS_DAYS: must be a whole number from 1 to 7'])
  })
  test("never below the platform's own domain", () => {
    for (const [address, publicOrigin] of [
      ['https://previews.example.com', 'https://app.example.com'],
      ['https://example.com', 'https://app.example.com'],
      ['https://a.b.EXAMPLE.com', 'https://example.com'],
      ['https://previews.example.co.uk', 'https://app.example.co.uk'],
    ] as const) expect(at(address, { publicOrigin }).problems).toEqual([expect.stringContaining('another domain')])
    expect(at('https://previews.other.co.uk', { publicOrigin: 'https://app.example.co.uk' }).problems).toEqual([])
    expect(siteOf('app.staging.example.com')).toBe('example.com')
  })
  test('no plain http outside a developer machine, and nothing but a name', () => {
    expect(at('http://previews.example.net').problems).toHaveLength(1)
    expect(at('http://previews.localhost:4100').problems).toHaveLength(1)
    expect(at('http://previews.localhost:4100', { nexgileEnv: 'development', publicOrigin: 'http://localhost:5180' })).toEqual({ config: { address: { protocol: 'http:', host: 'previews.localhost:4100' }, days: 7 }, problems: [] })
    for (const wrong of ['https://203.0.113.7', 'https://[2001:db8::1]', 'https://previews.example.net/x', 'https://u:p@previews.example.net', 'https://previews.example.net?x=1', 'previews.example.net']) expect(at(wrong).problems).toHaveLength(1)
  })
  test('the platform starts with them, and the startup line shows them', () => {
    const needed = { NEXGILE_ENV: 'test', DATABASE_URL: 'postgres://nexgile@127.0.0.1:5442/nexgile', PLATFORM_MASTER_KEY: Buffer.alloc(32, 7).toString('base64') }
    expect(loadConfig(needed).previews).toBeNull()
    const config = loadConfig({ ...needed, PLATFORM_PREVIEWS_ADDRESS: 'http://previews.localhost:4100', PLATFORM_PREVIEWS_DAYS: '3' })
    expect(config.previews).toEqual({ address: { protocol: 'http:', host: 'previews.localhost:4100' }, days: 3 })
    expect(redactedConfig(config)).toMatchObject({ previews_address: 'previews.localhost:4100', previews_days: 3 })
    expect(() => loadConfig({ ...needed, PLATFORM_PREVIEWS_ADDRESS: 'http://previews.example.net' })).toThrow('PLATFORM_PREVIEWS_ADDRESS')
  })
})

describe('the names', () => {
  test('every word fits the pattern of a name, stands once, and there are more than 100 million names', () => {
    const { first, second } = PREVIEW_NAME_WORDS
    for (const list of [first, second]) expect(new Set(list).size).toBe(list.length)
    for (const word of [...first, ...second]) expect(word).toMatch(/^[a-z]{2,20}$/)
    expect(first.length * second.length * 9_990).toBeGreaterThan(100_000_000)
    for (let i = 0; i < 200; i++) expect(newPreviewName()).toMatch(PREVIEW_NAME)
  })
  test('a host is one of a preview, or below its address and no name, or another host', () => {
    const config = { address: { protocol: 'https:' as const, host: 'previews.example.net' } }
    expect(previewOrigin(config, 'brave-otter-41')).toBe('https://brave-otter-41.previews.example.net')
    expect(previewNameOf(config, 'Brave-Otter-41.previews.example.net')).toBe('brave-otter-41')
    for (const host of ['www.previews.example.net', 'a.brave-otter-41.previews.example.net', 'brave-otter.previews.example.net', 'brave-otter-41-x.previews.example.net']) expect(previewNameOf(config, host)).toBe('')
    for (const host of [null, '', 'previews.example.net', 'app.example.com', 'brave-otter-41.previews.example.net.evil.test', 'brave-otter-41.previews.example.net:8443', 'brave-otter-41xpreviews.example.net']) expect(previewNameOf(config, host)).toBeNull()
  })
})

describe('the pages of the door', () => {
  const ask = (headers: Record<string, string>, method = 'GET') => ({ method, headers: new Headers(headers) })
  const DOCUMENT = ask({ 'sec-fetch-dest': 'document' })

  test('a person gets a page, a script gets data', async () => {
    expect([isPage(DOCUMENT), isPage(ask({ accept: 'text/html,*/*' })), isPage(ask({ accept: '*/*' })), isPage(ask({ accept: 'text/html', 'sec-fetch-dest': 'image' })), isPage(ask({ 'sec-fetch-dest': 'document' }, 'POST'))]).toEqual([true, true, false, false, false])
    const data = doorPage(ask({}), PAGES.busy())
    expect([data.status, data.headers.get('retry-after'), data.headers.get('refresh')]).toEqual([503, '3', null])
    expect(await data.json()).toEqual({ error: { code: 'busy', message: 'The app is busy. Many people have it open. This page tries again by itself.' } })
  })

  test('what an app or a chat is named cannot become a part of the page', async () => {
    const page = await doorPage(DOCUMENT, PAGES.nothingThere(5173, { start: true, command: `npm run dev </code><script>alert(1)</script> "&'`, workspaceUrl: 'https://app.example.com/o/a/agents/w/1', askName: 'x' })).text()
    expect(page).not.toContain('<script>')
    expect(page).toContain('npm run dev &#60;/code&#62;&#60;script&#62;')
    const other = await doorPage(DOCUMENT, PAGES.nothingThere(5173, { start: false, command: 'secret', workspaceUrl: 'x', askName: '<b>Mia</b>' })).text()
    expect(other).toContain('Ask &#60;b&#62;Mia&#60;/b&#62; to start it')
    expect(other).not.toContain('secret')
    expect(other).not.toContain('<a ')
  })

  test('it loads nothing, is kept by nothing, and cannot be shown in a frame', () => {
    const { headers } = doorPage(DOCUMENT, PAGES.noConnection())
    expect(headers.get('content-security-policy')).toBe("default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'")
    expect([headers.get('cache-control'), headers.get('referrer-policy'), headers.get('refresh')]).toEqual(['no-store', 'no-referrer', '5'])
  })

  test('how long it takes is said in hours', () => {
    expect(PAGES.usedUp(7_201).text).toBe('It opens again in 3 hours.')
    expect(PAGES.usedUp(60).text).toBe('It opens again in less than an hour.')
  })
})

test('the same person is somebody else at every address', () => {
  expect(visitorId('p1', 'u1')).toBe(visitorId('p1', 'u1'))
  expect(new Set([visitorId('p1', 'u1'), visitorId('p2', 'u1'), visitorId('p1', 'u2')]).size).toBe(3)
})
