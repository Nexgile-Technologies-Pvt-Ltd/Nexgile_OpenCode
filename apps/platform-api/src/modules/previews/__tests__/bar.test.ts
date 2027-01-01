/** The visitor's bar in an app's page (SHW-2): where its script goes, what stays as it was, and what a content security policy lets in. */
import { describe, expect, test } from 'bun:test'
import { TRANSLATED_LANGUAGES } from '@nexgile/shared/i18n/app-languages'
import { askWhole, barWords, headersWithBar, isDocument, openPolicy, pageStart, pageWithBar, takesBar, type BarAbout } from '../bar.ts'

const ORIGIN = 'https://brave-otter-41.previews.example.net'
const FRAME = 'https://comment.previews.example.net'
const needs = { nonce: 'bm9uY2U=', origin: ORIGIN, frame: FRAME }
const about: BarAbout = { maker: 'Zoë "Z" <b>', branch: 'größe-🧪', commit: 'a'.repeat(40), until: '2027-01-13T10:00:00.000Z', gone: 'https://app.example.net/previews/brave-otter-41', comments: { origin: FRAME }, ...barWords('en') }

const stream = (chunks: Uint8Array[], waitMs = 0): ReadableStream<Uint8Array> => {
  let at = 0
  return new ReadableStream({
    async pull(out) {
      if (at > 0 && waitMs) await Bun.sleep(waitMs)
      if (at < chunks.length) out.enqueue(chunks[at++]!)
      else out.close()
    },
  })
}
const bytes = (text: string) => new TextEncoder().encode(text)
const through = async (...chunks: Array<string | Uint8Array>): Promise<Buffer> => Buffer.from(await new Response(pageWithBar(stream(chunks.map((one) => (typeof one === 'string' ? bytes(one) : one))), about, needs)).arrayBuffer())
const TAG = /<script async nonce="bm9uY2U=" src="https:\/\/brave-otter-41\.previews\.example\.net\/\.nexgile\/bar\.js\?[0-9a-f]{12}" data-nexgile="([^"]*)"><\/script>/

describe('where the script goes', () => {
  const before: Array<[string, string]> = [
    ['<!doctype html><html lang="en"><head>', '<title>x</title></head><body>hi'],
    ['<!DOCTYPE html>\n<!-- a <head> of old -->\n<html>\n<head><meta charset="utf-8">', '<link rel="x"></head><body>'],
    ['<!doctype html>\n<html><head><title>a</title><meta http-equiv="Content-Type" content="text/html; charset=latin1">', '<base href="https://elsewhere.example/"></head>'],
    ['', 'hello <b>world</b>'],
    ['', '<h1>no head</h1>'],
    ['<!doctype html>', '<body data-a="</head>"><p>'],
    ['<html data-x="a>b"><head>', '<script>"</head><meta charset=x>"</script></head><body>'],
    ['\u{feff}<!doctype html><html><head>', '<style>a::after{content:"<body>"}</style></head><body>'],
    ['<!doctype html><html><head>', '<meta name="viewport" content="a>b"></head></html>'],
  ]
  for (const [start, rest] of before) {
    test(JSON.stringify(start + rest).slice(0, 90), async () => {
      const out = (await through(start + rest)).toString()
      const tag = TAG.exec(out)
      expect(out.indexOf(tag![0])).toBe(start.length)
      expect(out.replace(tag![0], '')).toBe(start + rest)
    })
  }

  test('a page in pieces of one byte is the same page', async () => {
    const page = '<!doctype html><html><head><meta charset="utf-8"><title>Größe 🧪</title><script>if (a</b/.x) {}</script></head><body>ä</body></html>'
    const out = Buffer.from(await new Response(pageWithBar(stream([...bytes(page)].map((one) => new Uint8Array([one]))), about, needs)).arrayBuffer()).toString()
    expect(out.replace(TAG, '')).toBe(page)
    expect(out.indexOf('<script async')).toBe(page.indexOf('<title>'))
  })

  test('the head of a page that comes slowly is not waited for, and nothing gets lost', async () => {
    const reader = pageWithBar(stream([bytes('<!doctype html><html><head><title>slow</title>'), bytes('<meta name=x></head><body>later')], 2_000), about, needs).getReader()
    const began = performance.now()
    const first = Buffer.from((await reader.read()).value!).toString()
    expect(performance.now() - began).toBeLessThan(1_500)
    expect(first).toMatch(TAG)
    expect(first.replace(TAG, '')).toBe('<!doctype html><html><head><title>slow</title>')
    expect(Buffer.from((await reader.read()).value!).toString()).toBe('<meta name=x></head><body>later')
  })

  test('a charset that stands behind the first 1,024 bytes counts for no browser, so it moves nothing', () => {
    const late = `<html><head><title>${'x'.repeat(1_100)}</title><meta charset="utf-8"></head>`
    expect(pageStart(late).at).toBe('<html><head>'.length)
  })

  test('bytes of another encoding stay, and a page in UTF-16 stays whole', async () => {
    const latin = Buffer.concat([Buffer.from('<html><head></head><body>'), Buffer.from([0xe4, 0xff, 0x00, 0x80])])
    expect((await through(latin)).subarray(-4)).toEqual(Buffer.from([0xe4, 0xff, 0x00, 0x80]))
    const wide = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('<html><head></head>', 'utf16le')])
    expect(await through(wide)).toEqual(wide)
  })

  test('a very long head goes on without waiting for its end', async () => {
    const page = `<html><head><style>${'a{}'.repeat(200_000)}</style></head><body>x`
    const out = (await through(...page.match(/.{1,65536}/gs)!)).toString()
    expect(out.replace(TAG, '')).toBe(page)
  })

  test('an empty page and one that breaks off in a tag', async () => {
    expect((await through('')).toString()).toMatch(TAG)
    for (const page of ['<', '<!', '<!--', '<html', '<html><head><script>', '<html><head><meta charset="u']) expect((await through(page)).toString().replace(TAG, '')).toBe(page)
  })
})

test('what the bar says stands in the page as data', async () => {
  const said = TAG.exec((await through('<p>')).toString())![1]!
  expect(said).toMatch(/^[ -~]*$/)
  expect(said).not.toMatch(/[<>"]/)
  expect(JSON.parse(said.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code))))).toEqual(about)
})

describe('a content security policy', () => {
  const bar = `${ORIGIN}/.nexgile/bar.js`
  const own = `${ORIGIN}/.nexgile/`
  const cases: Array<[string, string]> = [
    ["default-src 'self'", `default-src 'self'; script-src-elem 'self' ${bar}; connect-src 'self' ${own}; frame-src 'self' ${own} ${FRAME}/`],
    ["default-src 'none'; script-src 'self' 'unsafe-inline'; frame-src 'none'", `default-src 'none'; script-src 'self' 'unsafe-inline'; frame-src ${own} ${FRAME}/; script-src-elem 'self' 'unsafe-inline' ${bar}; connect-src ${own}`],
    ["script-src 'nonce-abc' 'strict-dynamic'; connect-src wss://x", `script-src 'nonce-abc' 'strict-dynamic'; connect-src wss://x ${own}; script-src-elem 'nonce-abc' 'strict-dynamic' 'nonce-bm9uY2U='`],
    ["script-src 'sha256-abc='", "script-src 'sha256-abc='; script-src-elem 'sha256-abc=' 'nonce-bm9uY2U='"],
    ['frame-ancestors \'none\'; upgrade-insecure-requests', "frame-ancestors 'none'; upgrade-insecure-requests"],
    ["child-src https://a.example", `child-src https://a.example; frame-src https://a.example ${own} ${FRAME}/`],
  ]
  for (const [policy, wanted] of cases) test(policy, () => expect(openPolicy(policy, needs)).toBe(wanted))

  test('of several in one header each is opened, and without comments no frame', () => {
    expect(openPolicy("script-src 'self', frame-src 'none'", { ...needs, frame: null })).toBe(`script-src 'self'; script-src-elem 'self' ${bar}, frame-src 'none'`)
  })

  test('that the page says itself is opened in its place', async () => {
    const page = `<html><head><meta http-equiv="Content-Security-Policy" content="default-src &#39;self&#39;"><script src="/a.js"></script></head><body>`
    const out = (await through(page)).toString()
    expect(out).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src &#39;self&#39;; script-src-elem`.replaceAll('&#39;', "'"))
    expect(out.endsWith('<script src="/a.js"></script></head><body>')).toBe(true)
  })
})

describe('which answers get it', () => {
  const answer = (headers: Record<string, string>) => new Response('', { headers })
  test('pages as they are, and nothing else', () => {
    expect(takesBar(answer({ 'content-type': 'text/html; charset=utf-8' }))).toBe(true)
    expect(takesBar(answer({ 'content-type': 'text/html', 'content-encoding': 'identity' }))).toBe(true)
    for (const headers of <Array<Record<string, string>>>[{ 'content-type': 'application/json' }, { 'content-type': 'text/html', 'content-encoding': 'gzip' }, { 'content-type': 'text/html; charset=UTF-16LE' }, { 'content-type': 'text/html', 'content-disposition': 'attachment; filename=a.html' }, { 'content-type': 'application/xhtml+xml' }]) expect(takesBar(answer(headers))).toBe(false)
  })
  test('that a person opens in a tab', () => {
    const asks = (dest: string, method = 'GET') => isDocument(new Request('http://x/', { method, headers: { 'sec-fetch-dest': dest } }))
    expect([asks('document'), asks('iframe'), asks('empty'), asks('document', 'POST'), asks('document', 'HEAD')]).toEqual([true, false, false, false, false])
  })
  test('their headers no longer speak of the page before', () => {
    const headers = new Headers({ 'content-length': '7', etag: '"1"', 'last-modified': 'x', 'cache-control': 'max-age=60', 'content-security-policy': "default-src 'self'", 'x-app': '1' })
    headersWithBar(headers, needs)
    expect(Object.fromEntries(headers)).toMatchObject({ 'cache-control': 'private, no-cache', 'x-app': '1' })
    expect([headers.has('content-length'), headers.has('etag'), headers.has('last-modified')]).toEqual([false, false, false])
    expect(headers.get('content-security-policy')).toContain('bar.js')
    const strict = new Headers({ 'cache-control': 'no-store' })
    headersWithBar(strict, needs)
    expect(strict.get('cache-control')).toBe('no-store')
    const asked = new Headers({ 'accept-encoding': 'gzip, br', 'if-none-match': '"1"', range: 'bytes=0-1' })
    askWhole(asked)
    expect(Object.fromEntries(asked)).toEqual({ 'accept-encoding': 'identity' })
  })
})

describe('its words', () => {
  test('each language has each of them, with the same places for what only the page knows', () => {
    const places = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort()
    const english = barWords('en').words
    for (const code of TRANSLATED_LANGUAGES) {
      const { language, words } = barWords(code)
      expect([language, Object.keys(words)]).toEqual([code, Object.keys(english)])
      for (const [word, text] of Object.entries(words)) {
        expect([code, word, text !== '', /web\.preview/.test(text)]).toEqual([code, word, true, false])
        expect([code, word, places(text)]).toEqual([code, word, places(english[word as keyof typeof english])])
      }
    }
  })
  test('the script uses each of them, and no other', async () => {
    const script = await Bun.file(new URL('../browser/bar.js', import.meta.url)).text()
    expect([...new Set([...script.matchAll(/\bwords\.(\w+)/g)].map(([, word]) => word!))].sort()).toEqual(Object.keys(barWords('en').words).sort())
  })
})
