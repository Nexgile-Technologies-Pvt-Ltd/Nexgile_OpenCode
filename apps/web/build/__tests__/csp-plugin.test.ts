/**
 * The build plugin of the app page's policy (WEB-10 step 4, build/csp-plugin.ts): the checks of
 * index.html and its stylesheets, the inline script hashes, `_headers.json`, and real Vite builds
 * of the fixtures in ./fixtures/csp.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { cssExternalUrls, DEFAULT_FRAMES_ORIGIN, inlineScriptHashes, inspectIndexHtml, isExternalUrl, isScriptUrl, webSecurity, webSecurityOptionsFromEnv } from '../csp-plugin'
import { webHeadersTable, type HeadersTable } from '../security-headers'
import { readWebEnv, resolveWebEnv } from '../../../../scripts/deploy/web-env'

const FIXTURES = resolve(import.meta.dir, 'fixtures', 'csp')
const sha = (text: string) => `sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}`

test('the deployed staging policy allows signed uploads to the API’s public storage endpoint', () => {
  const api = readFileSync(resolve(import.meta.dir, '../../../../infra/fly/staging/api/fly.toml'), 'utf8')
  const endpoint = api.match(/^\s*OBJECT_STORAGE_PUBLIC_ENDPOINT\s*=\s*"([^"]+)"/m)?.[1]
  expect(endpoint).toBeDefined()
  const env = resolveWebEnv(readWebEnv('staging'), { release: 'a'.repeat(40), domain: 'staging.example.org', frames_domain: 'frames.example.org' })
  const headers = webHeadersTable(webSecurityOptionsFromEnv(env, { dev: false }))
  const policy = headers['/*']!['Content-Security-Policy']!
  const connect = policy.split('; ').find((directive) => directive.startsWith('connect-src '))
  expect(connect?.split(' ')).toContain(new URL(endpoint!).origin)
})

describe('inspectIndexHtml', () => {
  test('finds each inline script exactly as written, not a script with src, nor one inside a comment', () => {
    const html = '<head><script>\n  var a = 1\n</script><!-- <script>no</script> --><script type="module" src="/main.js"></script><script>b()</script></head>'
    expect(inspectIndexHtml(html)).toEqual({ inlineScripts: ['\n  var a = 1\n', 'b()'], problems: [] })
    expect(inlineScriptHashes(html)).toEqual([sha('\n  var a = 1\n'), sha('b()')])
  })

  test('the hash of a known text (the CSP spec hashes the UTF-8 bytes, base64)', () => {
    expect(inlineScriptHashes("<script>alert('Hello, world.');</script>")).toEqual(['sha256-qznLcsROx4GACP2dm0UCKCzCG+HiZ1guq6ZZDob/Tng='])
  })

  test('refuses inline event handlers, quoted, unquoted, in any case, on any tag', () => {
    for (const html of ['<button onclick="x()">', "<body onload='x()'>", '<img src=a.png onerror=x()>', '<div ONMOUSEOVER = x>', '<svg/onload=x>']) {
      const { problems } = inspectIndexHtml(html)
      expect(problems.length, html).toBe(1)
      expect(problems[0]).toContain('inline event handler')
    }
  })

  test('markup inside a script or a style is text, not a handler', () => {
    expect(inspectIndexHtml('<script>document.body.innerHTML = "<b onclick=x>"</script><style>a::after { content: "<i onclick=y>" }</style>').problems).toEqual([])
  })

  test('refuses a script or stylesheet from another origin, a protocol-relative one and a javascript: URL', () => {
    const cases: Array<[string, string]> = [
      ['<script src="https://cdn.example.com/a.js"></script>', 'loads from another origin'],
      ['<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">', 'loads from another origin'],
      ['<link rel="preconnect" href="https://fonts.gstatic.com">', 'loads from another origin'],
      ['<script src="//cdn.example.com/a.js"></script>', 'loads from another origin'],
      ['<img srcset="/a.png 1x, https://x.example/b.png 2x">', 'loads from another origin'],
      ['<iframe src="https://x.example"></iframe>', 'loads from another origin'],
      ['<a href="javascript:alert(1)">', 'javascript: URL'],
      ['<a href="JaVa&#x73;cript&colon;alert(1)">', 'javascript: URL'],
      ['<a href=" java\tscript:alert(1)">', 'javascript: URL'],
    ]
    for (const [html, problem] of cases) expect(inspectIndexHtml(html).problems.join(' '), html).toContain(problem)
  })

  test('passes relative and data: URLs, and a link to another page', () => {
    expect(inspectIndexHtml('<link rel="icon" href="/favicon.svg"><link rel="manifest" href="manifest.json"><img src="data:image/png;base64,AAA"><a href="https://example.com/help">help</a>').problems).toEqual([])
  })

  test('refuses a policy in a meta tag (frame-ancestors needs the header), a meta refresh and a base', () => {
    expect(inspectIndexHtml('<meta http-equiv="Content-Security-Policy" content="default-src *">').problems[0]).toContain('sent as a header only')
    expect(inspectIndexHtml('<meta http-equiv="content-security-policy-report-only" content="x">').problems[0]).toContain('sent as a header only')
    expect(inspectIndexHtml('<meta http-equiv="refresh" content="0;url=https://x.example">').problems[0]).toContain('refresh')
    expect(inspectIndexHtml('<base href="https://x.example/">').problems.join(' ')).toContain('<base>')
  })

  test('the real index.html of the web app passes, with one inline script (the theme)', () => {
    const html = readFileSync(resolve(import.meta.dir, '..', '..', 'src', 'index.html'), 'utf8')
    const report = inspectIndexHtml(html)
    expect(report.problems).toEqual([])
    expect(report.inlineScripts).toHaveLength(1)
    expect(report.inlineScripts[0]).toContain("localStorage.getItem('craft-theme')")
  })
})

describe('URLs', () => {
  test('isExternalUrl', () => {
    for (const url of ['https://a.example/x', 'http://a', '//a.example', ' //a', 'ftp://a', 'wss://a']) expect(isExternalUrl(url), url).toBe(true)
    for (const url of ['/a.js', './a.css', 'a.png', 'data:font/woff2;base64,AA', 'blob:x', '#x', '?q']) expect(isExternalUrl(url), url).toBe(false)
  })

  test('isScriptUrl', () => {
    for (const url of ['javascript:x', 'JAVASCRIPT:x', ' javascript:x', 'java\nscript:x', 'javascript&colon;x', '&#106;avascript:x']) expect(isScriptUrl(url), url).toBe(true)
    expect(isScriptUrl('/javascript:x')).toBe(false)
  })

  test('cssExternalUrls: url() and @import to another origin; data: and relative pass; comments are ignored', () => {
    const css = [
      "@import 'https://fonts.googleapis.com/css2?family=Inter';",
      "@font-face { src: url(https://fonts.gstatic.com/a.woff2) format('woff2'), url('//cdn.example/b.woff2') }",
      "a { background: url(\"/assets/a.png\") } b { background: url(data:image/svg+xml;utf8,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E) }",
      '/* url(https://in.a.comment/x.png) */',
    ].join('\n')
    expect(cssExternalUrls(css)).toEqual(['https://fonts.gstatic.com/a.woff2', '//cdn.example/b.woff2', 'https://fonts.googleapis.com/css2?family=Inter'])
  })
})

describe('webSecurityOptionsFromEnv', () => {
  test('defaults to the development frames origin, not production', () => {
    expect(webSecurityOptionsFromEnv({}, { dev: false })).toEqual({ framesOrigin: DEFAULT_FRAMES_ORIGIN, inlineScriptHashes: [], sentryOrigin: undefined, objectStorageOrigin: undefined, previewsAddress: undefined, production: false, dev: false })
  })

  test('an https frames origin makes a production build; Sentry, object storage and previews when set', () => {
    const options = webSecurityOptionsFromEnv({
      NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'https://frames.example.com/',
      NEXGILE_WEB_PUBLIC_SENTRY_DSN: 'https://key@o1.ingest.sentry.io/2',
      NEXGILE_WEB_PUBLIC_OBJECT_STORAGE_ORIGIN: 'https://objects.example.com',
      NEXGILE_WEB_PUBLIC_PREVIEWS_ADDRESS: 'https://previews.example.net/',
    }, { dev: false })
    expect(options).toMatchObject({ framesOrigin: 'https://frames.example.com', production: true, sentryOrigin: 'https://o1.ingest.sentry.io', objectStorageOrigin: 'https://objects.example.com', previewsAddress: 'https://previews.example.net' })
  })

  test('a frames origin the bundle would not use fails the build instead of a silent mismatch', () => {
    expect(() => webSecurityOptionsFromEnv({ NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'frames.example.com' }, { dev: false })).toThrow('is not an origin')
  })
})

describe('webSecurity() in a real build', () => {
  const outDirs: string[] = []
  afterAll(() => {
    for (const dir of outDirs) rmSync(dir, { recursive: true, force: true })
  })
  const run = async (fixture: string, env: Record<string, string> = {}) => {
    const outDir = mkdtempSync(join(tmpdir(), 'nexgile-csp-plugin-'))
    outDirs.push(outDir)
    await build({
      configFile: false,
      logLevel: 'silent',
      root: resolve(FIXTURES, fixture),
      plugins: [webSecurity({ env })],
      build: { outDir, emptyOutDir: true },
    })
    return outDir
  }

  test('writes _headers.json with the hash of the inline script as built', async () => {
    const outDir = await run('clean')
    const html = readFileSync(join(outDir, 'index.html'), 'utf8')
    const table = JSON.parse(readFileSync(join(outDir, '_headers.json'), 'utf8')) as HeadersTable
    const hashes = inlineScriptHashes(html)
    expect(hashes).toHaveLength(1)
    expect(table).toEqual(webHeadersTable({ ...webSecurityOptionsFromEnv({}, { dev: false }), inlineScriptHashes: hashes }))
    const csp = table['/*']!['Content-Security-Policy']!
    expect(csp).toContain(`'${hashes[0]}'`)
    expect(csp).not.toContain("'unsafe-inline' 'unsafe-eval'")
    expect(/script-src [^;]*'unsafe-(inline|eval)'/.test(csp)).toBe(false)
  }, 60_000)

  test('with a production frames origin: HSTS and upgrade-insecure-requests', async () => {
    const outDir = await run('clean', { NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'https://frames.example.com' })
    const table = JSON.parse(readFileSync(join(outDir, '_headers.json'), 'utf8')) as HeadersTable
    expect(table['/*']!['Strict-Transport-Security']).toBe('max-age=31536000; includeSubDomains')
    expect(table['/*']!['Content-Security-Policy']).toContain("frame-src https://frames.example.com 'self';")
    expect(table['/*']!['Content-Security-Policy']).toEndWith('upgrade-insecure-requests')
  }, 60_000)

  for (const [fixture, message] of [
    ['onclick', '<button onclick=…> is an inline event handler'],
    ['external-stylesheet', 'loads from another origin'],
    ['meta-csp', 'sent as a header only'],
    ['css-external', 'loads https://fonts.gstatic.com/s/inter/v13/x.woff2 from another origin'],
  ] as const) {
    test(`fails the build: ${fixture}`, async () => {
      const failure = await run(fixture).then(() => null, (error: Error) => error)
      expect(failure?.message).toContain('cannot be served under the app\'s policy')
      expect(failure?.message).toContain(message)
    }, 60_000)
  }
})
