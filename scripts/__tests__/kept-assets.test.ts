/**
 * The code of the releases before, which a deploy to the edge takes along (scripts/deploy/kept-assets.ts), asked for through the Worker that serves it.
 *
 *   bun test scripts/__tests__/kept-assets.test.ts
 */
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import worker, { forgetHeadersTable } from '../../infra/cloudflare/worker/site.ts'
import { prepareAssets } from '../deploy/cloudflare-assets.ts'
import { keepAssets, type KeepOptions, type KeptRelease } from '../deploy/kept-assets.ts'

const LIVE = 'https://app.staging.test'
const dirs: string[] = []
afterAll(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }) })
afterEach(() => forgetHeadersTable())

/** A build whose page has `names` as its code. */
function build(...names: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'kept-assets-'))
  dirs.push(dir)
  const files = { '_headers.json': '{"/*":{"X-Test":"1"},"/assets/*":{"Cache-Control":"public, max-age=31536000, immutable"}}', 'index.html': names.join(), 'assets/same.js.map': '{}', ...Object.fromEntries(names.map((name) => [`assets/${name}`, `code of ${name}`])) }
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), body)
  }
  return dir
}

/** The Worker with a folder behind it, as a deploy leaves it. */
const host = (dir: string) => (url: string): Promise<Response> => {
  forgetHeadersTable()
  return worker.fetch(new Request(url), {
    SITE: 'app',
    ASSETS: { fetch: async (request: Request) => { const file = join(dir, new URL(request.url).pathname); return existsSync(file) ? new Response(readFileSync(file)) : new Response(null, { status: 404 }) } },
  } as Parameters<typeof worker.fetch>[1])
}
const at = (dir: string, o: KeepOptions = {}): KeepOptions => ({ read: host(dir), wait: async () => {}, ...o })
const list = (dir: string) => JSON.parse(readFileSync(join(dir, '_releases.json'), 'utf8')) as KeptRelease[]
const has = (dir: string, ...names: string[]) => names.map((name) => existsSync(join(dir, 'assets', name)))

describe('a deploy takes the code of the releases before along', () => {
  it('an open page finds its code after one deploy and after two, and a release that is too old is gone', async () => {
    const [one, two, three, four] = [build('same.js', 'a-1.js'), build('same.js', 'a-2.js', 'sub/b-2.css'), build('same.js', 'a-3.js'), build('same.js', 'a-4.js')]
    expect(await keepAssets(one, LIVE, at(build('same.js', 'never-listed.js')))).toEqual({ kept: 0, files: 0, missing: [], isFirst: true })
    expect(await keepAssets(two, LIVE, at(one))).toEqual({ kept: 1, files: 1, missing: [], isFirst: false })
    expect((await keepAssets(three, LIVE, at(two))).kept).toBe(2)
    expect(has(three, 'a-1.js', 'a-2.js', 'sub/b-2.css', 'a-3.js')).toEqual([true, true, true, true])
    expect(readFileSync(join(three, 'assets/a-1.js'), 'utf8')).toBe('code of a-1.js')
    const old = await host(three)(`${LIVE}/assets/a-1.js`)
    expect([old.status, old.headers.get('cache-control'), await old.text()]).toEqual([200, 'public, max-age=31536000, immutable', 'code of a-1.js'])
    expect((await keepAssets(four, LIVE, at(three, { keep: 3 }))).kept).toBe(2)
    expect(has(four, 'a-1.js', 'a-2.js', 'a-3.js', 'a-4.js')).toEqual([false, true, true, true])
    // the page of today is the page of this build, and no source map went out
    expect(readFileSync(join(four, 'index.html'), 'utf8')).toBe('same.js,a-4.js')
    expect(list(four).flatMap((release) => release.files)).not.toContain('/assets/same.js.map')
  })

  it('run again, also after the deploy or after it was cut off, it gives the same result', async () => {
    const [one, two] = [build('a-1.js', 'b-1.js'), build('a-2.js')]
    await keepAssets(one, LIVE, at(build('x.js')))
    const line = host(one)
    const broken = at(one, { read: async (url) => { if (url.endsWith('b-1.js')) throw new Error('the line broke'); return line(url) } })
    await expect(keepAssets(two, LIVE, broken)).rejects.toThrow(`${LIVE}/assets/b-1.js: the line broke`)
    await keepAssets(two, LIVE, at(one))
    const first = list(two)
    expect(first.map((release) => release.files)).toEqual([['/assets/a-2.js'], ['/assets/a-1.js', '/assets/b-1.js']])
    await keepAssets(two, LIVE, at(one))
    expect(list(two)).toEqual(first)
    const deployed = mkdtempSync(join(tmpdir(), 'kept-assets-'))
    dirs.push(deployed)
    cpSync(two, deployed, { recursive: true })
    await keepAssets(two, LIVE, at(deployed))
    expect(list(two)).toEqual(first)
    expect(has(two, 'a-1.js', 'b-1.js', 'a-2.js')).toEqual([true, true, true])
  })

  it('a file that is gone from the host is left out of the list; a host that does not answer, or answers with something else, stops the deploy', async () => {
    const one = build('a-1.js', 'b-1.js')
    await keepAssets(one, LIVE, at(build('x.js')))
    rmSync(join(one, 'assets/a-1.js'))
    const two = build('a-2.js')
    expect((await keepAssets(two, LIVE, at(one))).missing).toEqual(['/assets/a-1.js'])
    expect(list(two)[1]!.files).toEqual(['/assets/b-1.js'])
    let asked = 0
    await expect(keepAssets(build('a.js'), LIVE, at(one, { read: async () => { asked++; return new Response('busy', { status: 503 }) } }))).rejects.toThrow('_releases.json: status 503')
    expect(asked).toBe(3)
    for (const text of ['<html>', '{}', '[]', '[{"id":"x"}]', '[null]', '[{"id":"x","files":["/assets/../index.html"]}]', '[{"id":"x","files":["/index.html"]}]', '[{"id":"x","files":["/assets/.hidden.js"]}]', '[{"id":"x","files":["/assets/a.js.map"]}]']) {
      await expect(keepAssets(build('a.js'), LIVE, at(one, { read: async () => new Response(text) })), text).rejects.toThrow('is not a list of releases')
    }
    await expect(keepAssets(mkdtempSync(join(tmpdir(), 'kept-assets-none-')), LIVE, at(one))).rejects.toThrow('no _headers.json')
  })

  it('it never brings more files than one deploy may have, and a file that is cut into parts comes back whole', async () => {
    const [one, two] = [build('a-1.js', 'b-1.js'), build('a-2.js')]
    writeFileSync(join(one, 'assets/large-1.wasm'), 'x'.repeat(900))
    await keepAssets(one, LIVE, at(build('x.js')))
    prepareAssets(one, { limitBytes: 500, partBytes: 400 })
    // the host has the parts alone
    rmSync(join(one, 'assets/large-1.wasm'))
    // its own four, the list, and three more
    expect((await keepAssets(two, LIVE, at(one, { maxFiles: 6 }))).kept).toBe(0)
    expect(has(two, 'a-1.js')).toEqual([false])
    expect((await keepAssets(two, LIVE, at(one, { maxFiles: 7 }))).kept).toBe(1)
    expect(readFileSync(join(two, 'assets/large-1.wasm'), 'utf8')).toBe('x'.repeat(900))
  })
})
