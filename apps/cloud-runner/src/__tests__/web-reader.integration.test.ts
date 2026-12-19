/**
 * AGT-8's web reader on a real Chromium: `createRunnerWebReader` as index.ts makes it for a Specs agent workspace, its
 * pages going through its own proxy to a fake gateway `browse` listener on 127.0.0.1 that serves a fake search page,
 * a captcha, a 403, a file, a page that never answers, a long page and a gateway refusal.
 *
 * Covers: the browse listener's secret on every request; the search page's results read with their titles and
 * snippets (`searchResultsOf`); a captcha or 403 judged `blocked` by the channel (`judgeSpecAgentWebPage`); a
 * download, a timeout and a non-text answer; images never fetched; the text cut at the limit; private, link-local and
 * metadata addresses refused before anything opens, after a redirect, and (no gateway, development) after DNS; the
 * gateway's own refusal; the kill switch; at most WEB_READER_MAX_OPEN pages at once; nothing kept between pages; the
 * log naming hosts only; and close.
 *
 * Chromium's sandbox needs a user it can drop to: as root the test's launcher starts it unsandboxed (the reader always
 * asks for the sandbox). Without a Chromium for playwright-core the file skips.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import net from 'node:net'
import { chromium, type Browser, type LaunchOptions } from 'playwright-core'
import { keepBunChildPipes } from '@nexgile/browser-host'
import { judgeSpecAgentWebPage } from '@nexgile/server-core/handlers/rpc/spec-agent-web'
import { searchResultsOf, searchUrlOf, SPEC_AGENT_WEB_TEXT_MAX } from '@nexgile/shared/specs/agent-web'
import { setLogWriters } from '../log.ts'
import { createRunnerWebReader, WEB_READER_MAX_OPEN, type RunnerWebReader } from '../web-reader.ts'

async function probeChromium(): Promise<{ available: boolean; sandbox: boolean; reason?: string }> {
  if (process.platform !== 'linux') return { available: false, sandbox: false, reason: 'Linux only (the runner image)' }
  try {
    const browser = await chromium.launch({ headless: true, chromiumSandbox: true })
    await browser.close()
    return { available: true, sandbox: true }
  } catch {
    try {
      const browser = await chromium.launch({ headless: true, chromiumSandbox: false })
      await browser.close()
      return { available: true, sandbox: false }
    } catch (error) {
      return { available: false, sandbox: false, reason: String((error as Error).message).split('\n')[0] }
    }
  }
}

keepBunChildPipes()
const probe = await probeChromium()
if (!probe.available) console.log(`[cloud-runner] web reader integration tests skipped: no Chromium for playwright-core here (${probe.reason})`)

const SECRET = 'browse-secret-for-the-web-reader-test-0123456789'
const launches: LaunchOptions[] = []
const browsers: Browser[] = []
const launch = async (options: LaunchOptions): Promise<Browser> => {
  launches.push(options)
  const browser = await chromium.launch({ ...options, executablePath: undefined, chromiumSandbox: probe.sandbox && options.chromiumSandbox })
  browsers.push(browser)
  return browser
}

const SEARCH = 'http://search.test/html/?q={query}'

const RESULTS_PAGE = `<!doctype html><title>gdpr retention at DuckDuckGo</title>
<form><input name="q" value="gdpr retention"></form>
<div class="result"><h2><a class="result__a" href="http://search.test/l/?uddg=${encodeURIComponent('http://docs.example.test/gdpr/article-5')}">Art. 5 GDPR: Principles</a></h2>
<a class="result__snippet" href="http://docs.example.test/gdpr/article-5">Personal data shall be kept no longer than is necessary for the purposes.</a></div>
<div class="result"><h2><a class="result__a" href="http://guide.example.test/retention">Data retention guide</a></h2>
<div class="result__snippet">How long to keep personal data under the GDPR, with examples.</div></div>
<p><a href="http://search.test/settings">Settings</a></p>
<img src="http://images.test/logo.png">`

interface Seen { method: string; target: string; auth: string | null }

async function fakeBrowseListener(): Promise<{ server: Server; port: number; seen: Seen[] }> {
  const seen: Seen[] = []
  const expected = `Basic ${Buffer.from(`browse:${SECRET}`).toString('base64')}`
  const server = createServer((req, res) => {
    const auth = req.headers['proxy-authorization'] ?? null
    seen.push({ method: req.method ?? '', target: req.url ?? '', auth: typeof auth === 'string' ? auth : null })
    if (auth !== expected) {
      res.writeHead(407, { 'X-Nexgile-Egress-Reason': 'unauthorized' })
      res.end()
      return
    }
    const url = new URL(req.url ?? '/', 'http://x')
    const html = (body: string, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(body)
    }
    if (url.pathname === '/favicon.ico') return html('', 404)
    switch (url.hostname) {
      case 'search.test':
        return html(RESULTS_PAGE)
      case 'docs.example.test':
        return html(`<!doctype html><title>Art. 5 GDPR</title><h1>Principles</h1><p>Personal data shall be kept in a form which permits identification for no longer than is necessary. 🔒 Ünïcødé ok.</p><img src="http://images.test/a.png">`)
      case 'captcha.test':
        return html('<!doctype html><title>Are you a robot?</title><p>Please complete the security check to continue (captcha).</p>')
      case 'forbidden.test':
        return html('<!doctype html><title>Forbidden</title><p>Access denied.</p>', 403)
      case 'file.test':
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="report.bin"' })
        res.end(Buffer.alloc(2048, 1))
        return
      case 'json.test':
        res.writeHead(200, { 'Content-Type': 'image/png' })
        res.end(Buffer.alloc(64, 0))
        return
      case 'long.test':
        return html(`<!doctype html><title>Long</title><pre>${'word '.repeat(SPEC_AGENT_WEB_TEXT_MAX / 2)}</pre>`)
      case 'redirect.test':
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' })
        res.end()
        return
      case 'internal.test':
        // The gateway's address check after DNS (a name that resolves to a private address)
        res.writeHead(403, { 'X-Nexgile-Sandbox': 'blocked', 'X-Nexgile-Egress-Reason': 'private_address', 'Content-Type': 'text/plain' })
        res.end('refused')
        return
      case 'cookie.test':
        res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'kept=yes; Path=/' })
        res.end(`<!doctype html><title>Cookie</title><p>cookie seen: ${req.headers.cookie ? 'yes' : 'no'}</p>`)
        return
      case 'slow.test':
        // Never answers
        return
      default:
        return html(`<!doctype html><title>${url.hostname}</title><p>page</p>`)
    }
  })
  server.on('connect', (req: IncomingMessage, socket: net.Socket) => {
    seen.push({ method: 'CONNECT', target: req.url ?? '', auth: null })
    socket.end('HTTP/1.1 403 Forbidden\r\nX-Nexgile-Egress-Reason: not_allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { server, port: (server.address() as net.AddressInfo).port, seen }
}

describe.skipIf(!probe.available)('the Specs agent\'s web reader on Chromium (AGT-8)', () => {
  let gateway: Awaited<ReturnType<typeof fakeBrowseListener>>
  let reader: RunnerWebReader
  let switchedOff = false
  const lines: string[] = []
  let restoreLog: () => void

  beforeAll(async () => {
    restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
    gateway = await fakeBrowseListener()
    reader = (await createRunnerWebReader({
      runnerMode: 'platform',
      browser: { mode: 'allowlist', gateway: { url: `http://127.0.0.1:${gateway.port}/`, host: '127.0.0.1', port: gateway.port }, browsePort: gateway.port, specsWeb: true },
      browseSecret: SECRET,
      isSwitchedOff: () => switchedOff,
      log: { info: () => {}, warn: () => {}, error: () => {} },
      launch,
      timeoutMs: 3_000,
    }))!
  })

  afterAll(async () => {
    await reader?.close()
    for (const browser of browsers) await browser.close().catch(() => {})
    gateway?.server.close()
    restoreLog?.()
  })

  test('says how it reaches the web, once', () => {
    expect(reader.describe).toBe('public hosts through the gateway\'s browse listener')
    expect(lines.filter(l => l.includes('runner.web_reader')).length).toBe(1)
  })

  test('reads the search page through the browse listener with its secret, and its results', async () => {
    const searchUrl = searchUrlOf(SEARCH, 'gdpr retention')
    const page = await reader.open({ url: searchUrl, kind: 'search' })
    expect(page.outcome).toBe('ok')
    expect(page.status).toBe(200)
    expect(page.title).toBe('gdpr retention at DuckDuckGo')
    const judged = judgeSpecAgentWebPage(page, { url: searchUrl, kind: 'search' })
    expect(judged.outcome).toBe('ok')
    const results = searchResultsOf(judged, searchUrl)
    expect(results.map(r => r.url)).toEqual(['http://docs.example.test/gdpr/article-5', 'http://guide.example.test/retention'])
    expect(results[0]!.title).toBe('Art. 5 GDPR: Principles')
    expect(results[0]!.snippet).toContain('kept no longer than is necessary')
    expect(results[1]!.snippet).toContain('How long to keep personal data')
    // Every request carried the listener's secret, and Chromium was started with its sandbox asked for
    const requests = gateway.seen.filter(s => s.target.includes('search.test'))
    expect(requests.length).toBeGreaterThan(0)
    expect(requests.every(s => s.auth === `Basic ${Buffer.from(`browse:${SECRET}`).toString('base64')}`)).toBe(true)
    expect(launches[0]!.chromiumSandbox).toBe(true)
    expect(launches[0]!.proxy?.server).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
  })

  test('reads a page with emoji and other scripts; images are never fetched', async () => {
    const page = await reader.open({ url: 'http://docs.example.test/gdpr/article-5', kind: 'page' })
    expect(page.outcome).toBe('ok')
    expect(page.text).toContain('🔒 Ünïcødé ok.')
    expect(gateway.seen.some(s => s.target.includes('images.test'))).toBe(false)
  })

  test('a captcha page and a 403 are judged blocked by the channel', async () => {
    const captcha = await reader.open({ url: 'http://captcha.test/', kind: 'search' })
    expect(captcha.outcome).toBe('ok')
    const judged = judgeSpecAgentWebPage(captcha, { url: 'http://captcha.test/', kind: 'search' })
    expect(judged).toMatchObject({ outcome: 'blocked', reason: 'challenge', text: '', links: [] })
    const forbidden = await reader.open({ url: 'http://forbidden.test/', kind: 'page' })
    expect(forbidden.status).toBe(403)
    expect(judgeSpecAgentWebPage(forbidden, { url: 'http://forbidden.test/', kind: 'page' })).toMatchObject({ outcome: 'blocked', reason: 'status_403' })
  })

  test('a file is no page: a download fails, and so does an answer that is not text', async () => {
    expect(await reader.open({ url: 'http://file.test/report.bin', kind: 'page' })).toMatchObject({ outcome: 'failed', reason: 'download', text: '' })
    expect(await reader.open({ url: 'http://json.test/', kind: 'page' })).toMatchObject({ outcome: 'failed', reason: 'unsupported', text: '' })
  })

  test('a page that never answers ends with timeout', async () => {
    const started = Date.now()
    expect(await reader.open({ url: 'http://slow.test/', kind: 'page' })).toMatchObject({ outcome: 'failed', reason: 'timeout' })
    expect(Date.now() - started).toBeLessThan(8_000)
  })

  test('a long page is cut at the limit and says so', async () => {
    const page = await reader.open({ url: 'http://long.test/', kind: 'page' })
    expect(page.outcome).toBe('ok')
    expect(page.text.length).toBe(SPEC_AGENT_WEB_TEXT_MAX)
    expect(page.truncated).toBe(true)
  })

  test('private, link-local and metadata addresses and other ports are refused before anything opens', async () => {
    const before = gateway.seen.length
    const cases: Array<[string, string]> = [
      ['http://127.0.0.1/', 'private_address'],
      ['http://localhost/', 'private_address'],
      ['http://app.localhost/', 'private_address'],
      ['http://0.0.0.0/', 'private_address'],
      ['http://10.1.2.3/', 'private_address'],
      ['http://192.168.0.1/', 'private_address'],
      ['http://172.16.5.4/', 'private_address'],
      ['http://169.254.169.254/latest/meta-data/', 'metadata'],
      ['http://169.254.10.10/', 'private_address'],
      ['http://[::1]/', 'private_address'],
      ['http://[fe80::1]/', 'private_address'],
      ['http://[fd00:ec2::254]/', 'metadata'],
      ['http://[::ffff:10.0.0.1]/', 'private_address'],
      ['http://example.test:8080/', 'port'],
      ['http://example.test:22/', 'port'],
    ]
    for (const [url, reason] of cases) {
      expect({ url, page: await reader.open({ url, kind: 'page' }) }).toMatchObject({ url, page: { outcome: 'refused', reason, text: '' } })
    }
    expect(gateway.seen.length).toBe(before)
  })

  test('a redirect to a metadata address is refused, and so is a host the gateway refuses after DNS', async () => {
    expect(await reader.open({ url: 'http://redirect.test/', kind: 'page' })).toMatchObject({ outcome: 'refused', reason: 'private_address' })
    expect(gateway.seen.some(s => s.target.includes('169.254.169.254'))).toBe(false)
    expect(await reader.open({ url: 'http://internal.test/', kind: 'page' })).toMatchObject({ outcome: 'refused', reason: 'private_address' })
  })

  test('nothing is kept between pages: a cookie set by one page is not sent by the next', async () => {
    const first = await reader.open({ url: 'http://cookie.test/', kind: 'page' })
    expect(first.text).toContain('cookie seen: no')
    const second = await reader.open({ url: 'http://cookie.test/', kind: 'page' })
    expect(second.text).toContain('cookie seen: no')
  })

  test(`at most ${WEB_READER_MAX_OPEN} pages at once: one more is busy`, async () => {
    const pages = await Promise.all(Array.from({ length: WEB_READER_MAX_OPEN + 1 }, (_, i) => reader.open({ url: `http://slow.test/${i}`, kind: 'page' })))
    expect(pages.filter(p => p.reason === 'busy').length).toBe(1)
    expect(pages.filter(p => p.reason === 'timeout').length).toBe(WEB_READER_MAX_OPEN)
    // And the next one opens again
    expect((await reader.open({ url: 'http://docs.example.test/', kind: 'page' })).outcome).toBe('ok')
  })

  test('the kill switch: every call fails with switched_off and Chromium closes', async () => {
    switchedOff = true
    try {
      expect(await reader.open({ url: 'http://docs.example.test/', kind: 'page' })).toMatchObject({ outcome: 'failed', reason: 'switched_off' })
      expect(browsers.every(b => !b.isConnected())).toBe(true)
    } finally {
      switchedOff = false
    }
    expect((await reader.open({ url: 'http://docs.example.test/', kind: 'page' })).outcome).toBe('ok')
  })

  test('the log names hosts only: never a path, a query, a page\'s text or the secret', () => {
    const reads = lines.filter(l => l.includes('runner.web_read'))
    expect(reads.length).toBeGreaterThan(10)
    const all = lines.join('\n')
    expect(all).not.toContain('gdpr%20retention')
    expect(all).not.toContain('gdpr+retention')
    expect(all).not.toContain('/latest/meta-data')
    expect(all).not.toContain('article-5')
    expect(all).not.toContain('Personal data shall')
    expect(all).not.toContain(SECRET)
    expect(reads.some(l => l.includes('"host":"search.test"'))).toBe(true)
  })

  test('after close, every call fails and Chromium is gone', async () => {
    await reader.close()
    expect(await reader.open({ url: 'http://docs.example.test/', kind: 'page' })).toMatchObject({ outcome: 'failed', reason: 'no_browser' })
    expect(browsers.every(b => !b.isConnected())).toBe(true)
  })
})

describe.skipIf(!probe.available)('the web reader without a gateway, in development (AGT-8)', () => {
  test('refuses a name that resolves to a private or metadata address, after DNS', async () => {
    const addresses: Record<string, string> = { 'metadata.google.internal': '169.254.169.254', 'intranet.example.test': '10.20.30.40', 'six.example.test': 'fd00::1' }
    const restore = setLogWriters({ info: () => {}, warn: () => {}, error: () => {} })
    const reader = (await createRunnerWebReader({
      runnerMode: 'dev',
      browser: { mode: 'allowlist', gateway: null, browsePort: 3129, specsWeb: true },
      log: { info: () => {}, warn: () => {}, error: () => {} },
      launch,
      timeoutMs: 3_000,
      lookup: async (host) => {
        const address = addresses[host]
        return address ? [{ address, family: address.includes(':') ? 6 : 4 }] : []
      },
    }))!
    try {
      expect(reader.describe).toBe('public hosts, direct (development, no gateway)')
      expect(await reader.open({ url: 'http://metadata.google.internal/computeMetadata/v1/', kind: 'page' })).toMatchObject({ outcome: 'refused', reason: 'metadata' })
      expect(await reader.open({ url: 'http://intranet.example.test/', kind: 'page' })).toMatchObject({ outcome: 'refused', reason: 'private_address' })
      expect(await reader.open({ url: 'http://six.example.test/', kind: 'page' })).toMatchObject({ outcome: 'refused', reason: 'private_address' })
      expect(await reader.open({ url: 'http://nowhere.example.test/', kind: 'page' })).toMatchObject({ outcome: 'failed', reason: 'unresolved' })
    } finally {
      await reader.close()
      restore()
    }
  })
})
