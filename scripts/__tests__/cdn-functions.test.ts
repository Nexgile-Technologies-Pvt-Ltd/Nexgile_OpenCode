/**
 * The CloudFront Functions of infra/tofu/modules/cdn-static-site/aws (OPS-02 M2) answer like
 * `web:serve` (apps/web/scripts/serve-dist.ts): the same paths are served, refused or answered
 * with the fallback document, with the same headers from `_headers.json`.
 *
 * Each case runs the rendered viewer-request function, then a bucket that holds exactly the build's
 * files (a missing key is a 404, as with CloudFront's s3:ListBucket grant), then the rendered
 * viewer-response function, and compares status, body and headers with `answerStatic` on the same
 * build folder.
 *
 *   bun test scripts/__tests__/cdn-functions.test.ts
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join, resolve } from 'path'
import { headersForPath, webHeadersTable } from '../../apps/web/build/security-headers.ts'
import { framesSecurityHeaders, kitFileHeaders } from '../../apps/web/frames/headers.ts'
import { answerStatic, loadSite } from '../../apps/web/scripts/serve-dist.ts'

const FOLDER = resolve(import.meta.dir, '..', '..', 'infra', 'tofu', 'modules', 'cdn-static-site', 'aws')

type Headers = Record<string, { value: string }>
type Handler = (event: { request: { uri: string }; response?: { statusCode: number; headers: Headers } }) => any

/** A template rendered the way OpenTofu's templatefile does for these two: ${name} and $${ only. */
function render(file: string, vars: Record<string, string>): string {
  let text = readFileSync(join(FOLDER, file), 'utf-8')
  for (const [name, value] of Object.entries(vars)) text = text.split('${' + name + '}').join(value)
  expect(text).not.toMatch(/(?<!\$)\$\{[a-z_]+\}/)
  return text.split('$${').join('${')
}

function handlerOf(code: string): Handler {
  return new Function(`${code}\nreturn handler`)() as Handler
}

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function build(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-cdn-'))
  dirs.push(dir)
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), body)
  }
  return dir
}

const SITES = {
  'web-static': {
    root: '/index.html',
    fallback: '/index.html' as string | null,
    table: webHeadersTable({ framesOrigin: 'https://frames.staging.example-frames.com', inlineScriptHashes: [`sha256-${'A'.repeat(43)}=`], production: true }),
    files: { 'index.html': '<!doctype html>app', 'assets/app-1a2b.js': 'js', 'assets/app-1a2b.js.map': 'map', 'favicon.ico': 'ico', 'bundle-report.json': '{}', '.vite/manifest.json': '{}', '.well-known/security.txt': 'Contact: x' } as Record<string, string>,
    paths: ['/', '/index.html', '/o/acme/agents', '/o/acme/specs/a/b', '/o/acme.v2/', '/assets/app-1a2b.js', '/assets/missing', '/assets/app-1a2b.js.map', '/favicon.ico', '/missing.png', '/_headers.json', '/bundle-report.json', '/.vite/manifest.json', '/%2Evite/manifest.json', '/.well-known/security.txt', '/a%5Cb', '/o/%E0%A4%A'],
  },
  'web-frames': {
    root: '/frame.html',
    fallback: null as string | null,
    table: {
      '/frame.html': framesSecurityHeaders('https://frames.staging.example-frames.com', ['https://app.staging.example.com']),
      '/kit/*': kitFileHeaders(),
      '/kit/artifact-kit.js': { 'Content-Type': 'text/javascript; charset=utf-8' },
    } as Record<string, Record<string, string>>,
    files: { 'frame.html': '<!doctype html>frame', 'kit/artifact-kit.js': 'kit', 'kit/kit.css': 'css' } as Record<string, string>,
    paths: ['/frame.html', '/kit/artifact-kit.js', '/kit/kit.css', '/kit/missing.js', '/nope', '/o/acme/agents', '/_headers.json', '/.env'],
  },
}

describe('cdn-static-site/aws CloudFront Functions answer like web:serve', () => {
  for (const [bucket, s] of Object.entries(SITES)) {
    const tableJson = `${JSON.stringify(s.table, null, 2)}\n`
    const dir = build({ ...s.files, '_headers.json': tableJson })
    const site = loadSite(dir, s.fallback !== null)
    const onRequest = handlerOf(render('request.js.tftpl', { root: JSON.stringify(s.root), fallback: JSON.stringify(s.fallback) }))
    const removed = bucket === 'web-frames' ? ['Set-Cookie'] : []
    const onResponse = handlerOf(render('headers.js.tftpl', { table: tableJson, removed: JSON.stringify(removed) }))

    /** The distribution: viewer request, the bucket, viewer response (on the path as asked). */
    function cdn(path: string): { status: number; body: string | null; headers: Record<string, string> } {
      const request = onRequest({ request: { uri: path } })
      if (request.statusCode) return { status: request.statusCode, body: null, headers: {} }
      const key = request.uri.slice(1)
      const body = key in s.files ? s.files[key]! : null
      // The bucket's answer, with a cookie a misconfigured object could carry.
      const response = { statusCode: body === null ? 404 : 200, headers: { 'set-cookie': { value: 'x=1' } } as Headers }
      const out = onResponse({ request: { uri: path }, response })
      return { status: out.statusCode, body, headers: Object.fromEntries(Object.entries(out.headers as Headers).map(([k, v]) => [k, v.value])) }
    }

    for (const path of s.paths) {
      it(`${bucket} ${path}`, async () => {
        const got = cdn(path)
        if (path === '/.well-known/security.txt') {
          // The one difference, on purpose: web:serve refuses every dot path, while the app host
          // serves RFC 9116's file from its bucket (the contract's exception to /.well-known/*,
          // launch check G06).
          expect(answerStatic(site, new Request(`http://127.0.0.1${path}`)).status).toBe(404)
          expect(got.status).toBe(200)
          expect(got.body).toBe(s.files['.well-known/security.txt']!)
          return
        }
        const local = answerStatic(site, new Request(`http://127.0.0.1${path}`))
        expect(got.status === 400 ? 400 : got.status).toBe(local.status)
        if (local.status !== 200) return
        expect(got.body).toBe(await local.text())
        // Content-Type comes from the file's type (S3: the object's metadata) unless the table sets it.
        const tableSetsType = Object.keys(headersForPath(s.table, path)).some(k => k.toLowerCase() === 'content-type')
        const localHeaders = Object.fromEntries([...local.headers].filter(([name]) => name !== 'content-type' || tableSetsType))
        const cdnHeaders = Object.fromEntries(Object.entries(got.headers).filter(([name]) => name in localHeaders || name === 'set-cookie'))
        expect(cdnHeaders).toEqual(bucket === 'web-frames' ? localHeaders : { ...localHeaders, 'set-cookie': 'x=1' })
      })
    }
  }

  it('the frames origin never passes a cookie on', () => {
    const removed = handlerOf(render('headers.js.tftpl', { table: '{}', removed: '["Set-Cookie"]' }))
    const out = removed({ request: { uri: '/frame.html' }, response: { statusCode: 200, headers: { 'set-cookie': { value: 'a=1' } } } })
    expect(out.headers['set-cookie']).toBeUndefined()
  })
})
