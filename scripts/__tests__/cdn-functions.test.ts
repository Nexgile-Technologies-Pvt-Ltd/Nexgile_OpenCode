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
import { headerPatternMatches, headersForPath } from '../../apps/web/build/security-headers.ts'
import { answerStatic, loadSite } from '../../apps/web/scripts/serve-dist.ts'
import { SITES } from './fixtures/cdn-sites.ts'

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
        // RFC 9116's file, the one dot path both serve (the contract's exception to /.well-known/*, launch check G06)
        if (path === '/.well-known/security.txt') expect(got.status).toBe(200)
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

  // CloudFront Functions limit the instructions regular expressions run per request: the frames' 91 patterns went over
  // it and every request was a 503 (staging, 2026-12-16). The viewer-response function matches with string operations.
  it('the viewer-response function runs no regular expression', () => {
    const code = render('headers.js.tftpl', { table: '{}', removed: '[]' }).replace(/^\s*\/\/.*$/gm, '')
    expect(code).not.toMatch(/RegExp|\.test\(|\.match\(|\.search\(|\.replace\(|\/[^/\n*]+\/[gimsuy]*[.,;)]/)
  })

  it('matches a pattern exactly as headerPatternMatches does', () => {
    const patterns = ['/frame.html', '/kit/*', '*', '/*', '*.js', '/a*b*c', '/a*a', '/kit/*.woff2', '/x.y+z(1)[2]$^|?', '/**', '*/', '/assets/*/index-*.css']
    const paths = ['/', '/frame.html', '/frame_html', '/kit/', '/kit/chart.js', '/kit/fonts/a.woff2', '/abc', '/aXbYc', '/ac', '/a', '/aa', '/aba', '/x.y+z(1)[2]$^|?', '/xay+z(1)[2]$^|?', '/assets/v1/index-abc.css', '/assets/index-.css', 'kit/', '']
    for (const pattern of patterns) {
      const one = handlerOf(render('headers.js.tftpl', { table: JSON.stringify({ [pattern]: { 'X-Matched': '1' } }), removed: '[]' }))
      for (const path of paths) {
        const out = one({ request: { uri: path }, response: { statusCode: 200, headers: {} } })
        expect({ pattern, path, matched: 'x-matched' in out.headers }).toEqual({ pattern, path, matched: headerPatternMatches(pattern, path) })
      }
    }
  })

  it('the frames origin never passes a cookie on', () => {
    const removed = handlerOf(render('headers.js.tftpl', { table: '{}', removed: '["Set-Cookie"]' }))
    const out = removed({ request: { uri: '/frame.html' }, response: { statusCode: 200, headers: { 'set-cookie': { value: 'a=1' } } } })
    expect(out.headers['set-cookie']).toBeUndefined()
  })
})
