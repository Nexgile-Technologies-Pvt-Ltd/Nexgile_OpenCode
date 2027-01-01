/** The Console from the running Runtime: which addresses are its, with which headers, and what a signed-in page hears about the build. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openConsole } from '../console.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, NOBODY } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
let program: Program
let withPath: string
let folder: string

const DOCUMENT = '<!DOCTYPE html><html><head><base href="/"><meta name="runtime-build" content=""><script type="module" src="./assets/a-1.js"></script></head></html>'
const CODE = `export const text = "${'code '.repeat(200)}"`

beforeAll(async () => {
  t = await createInstallation()
  folder = join(t.folder, 'console')
  mkdirSync(join(folder, 'assets'), { recursive: true })
  writeFileSync(join(folder, 'index.html'), DOCUMENT)
  writeFileSync(join(folder, 'assets/a-1.js'), CODE)
  writeFileSync(join(folder, 'assets/a-1.js.map'), '{}')
  program = await t.start({ consoleFolder: folder, parts: () => [] })
  withPath = `${new URL(program.url).origin}/agents`
})
afterAll(() => t.drop())

const get = (path: string, init: RequestInit = {}) => fetch(`${withPath}${path}`, { redirect: 'manual', ...init })

describe('its pages', () => {
  test('every address of a page gets the document, with the path of the Runtime in it: with and without a slash, and behind a proxy that cuts the path off', async () => {
    for (const url of [withPath, `${withPath}/`, `${withPath}/areas/finance/inbox/a%2F1?x=1`, `${withPath}/signed-in`, `${withPath}/answer/finance`, `${withPath}/work`, `${withPath}/work/finance/chat/new/helpdesk/refunds`, `${new URL(withPath).origin}/areas/finance`]) {
      const response = await fetch(url, { redirect: 'manual' })
      expect([url, response.status, response.headers.get('content-type')]).toEqual([url, 200, 'text/html; charset=utf-8'])
      const text = await response.text()
      expect(text).toContain('<base href="/agents/">')
      expect(text).toMatch(/<meta name="runtime-build" content="[\w.-]+-[0-9a-f]{12}">/)
    }
  })

  test('the document allows nothing from another host and no frame around it, and is asked for anew each time', async () => {
    const { headers } = await get('/')
    const policy = headers.get('content-security-policy')!
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain("script-src 'self';")
    expect(policy).toContain("frame-ancestors 'none'")
    expect(policy).not.toMatch(/unsafe|https?:|\*/)
    expect(headers.get('cache-control')).toBe('no-cache')
    expect(headers.get('x-content-type-options')).toBe('nosniff')
    expect(headers.get('strict-transport-security')).toBe('max-age=31536000')
    // the lines that the build writes into the document run by their sum, and no other ones
    const lines = '(function () { addEventListener("error", function () {}) })()'
    const other = join(t.folder, 'console-with-lines')
    mkdirSync(other)
    writeFileSync(join(other, 'index.html'), DOCUMENT.replace('<head>', `<head><script>${lines}</script>`))
    const { headers: with1 } = openConsole(other, { basePath: '', version: '1.0.0' })!.answer(new Request('http://runtime.test/'), '/')!
    expect(with1.get('content-security-policy')).toContain(`script-src 'self' 'sha256-${createHash('sha256').update(lines).digest('base64')}'; `)
    const again = await get('/', { headers: { 'if-none-match': headers.get('etag')! } })
    expect([again.status, await again.text()]).toEqual([304, ''])
  })

  test('its code is kept by the browser for good, and compressed where the browser takes it', async () => {
    for (const encoding of ['gzip', 'br, gzip;q=0.5', 'identity', 'gzip;q=0', '']) {
      const response = await get('/assets/a-1.js', { headers: { 'accept-encoding': encoding }, decompress: false } as RequestInit)
      const bytes = new Uint8Array(await response.arrayBuffer())
      const isZipped = encoding.includes('gzip') && !encoding.includes('q=0,') && !encoding.endsWith('q=0')
      expect([encoding, response.headers.get('content-encoding')]).toEqual([encoding, isZipped ? 'gzip' : null])
      expect(new TextDecoder().decode(isZipped ? Bun.gunzipSync(bytes) : bytes)).toBe(CODE)
      expect(response.headers.get('content-length')).toBe(String(bytes.byteLength))
      expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
      expect(response.headers.get('vary')).toBe('accept-encoding')
    }
  })

  test('HEAD has the headers and no body', async () => {
    const response = await get('/', { method: 'HEAD' })
    expect([response.status, await response.text()]).toEqual([200, ''])
    expect(Number(response.headers.get('content-length'))).toBeGreaterThan(100)
  })

  test('a search engine keeps none of it: neither a page of the Console nor the sign-in', async () => {
    for (const path of ['/', '/areas/finance/runs', '/sign-in']) expect([path, (await get(path, { redirect: 'manual' })).headers.get('x-robots-tag')]).toEqual([path, 'noindex'])
  })
})

describe('what is not a page', () => {
  test('code that is not there any more, a source map and an unknown route say 404, and never with the document', async () => {
    for (const path of ['/assets/a-0.js', '/assets/a-1.js.map', '/assets', '/api/v1/nothing', '/api', '/health/nothing']) {
      // a browser that loads code for a page does not ask for a page
      const response = await get(path, { headers: { accept: '*/*' } })
      expect([path, response.status, response.headers.get('content-type')]).toEqual([path, 404, 'application/json;charset=utf-8'])
      const opened = await get(path, { headers: { accept: 'text/html' } })
      const page = await opened.text()
      expect([path, opened.status, page.includes('<h1>There is no such page</h1>'), page.includes('<base')]).toEqual([path, 404, true, false])
    }
  })

  test('no way leads out of its folder', async () => {
    writeFileSync(join(t.folder, 'secret.js'), 'hidden-word')
    for (const path of ['/../secret.js', '/assets/../../secret.js', '/assets/..%2f..%2fsecret.js', '/%2e%2e/secret.js', '/assets/%2e%2e/%2e%2e/secret.js', '/..%5csecret.js', '//secret.js']) {
      const response = await get(path)
      expect([path, response.status]).toEqual([path, 404])
      expect(await response.text()).not.toContain('hidden-word')
    }
  })

  test('an address that no page has: 404, for a person in words of the Console and for a program as from every route', async () => {
    for (const path of ['/inbox', '/signed-in/x', '/works', '/areas', '/index.html']) {
      const seen = await get(path, { headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } })
      expect([path, seen.status, (await seen.text()).includes('<base href="/agents/">')]).toEqual([path, 404, true])
      expect((await get(path, { headers: { accept: 'text/html', 'if-none-match': seen.headers.get('etag')! } })).status).toBe(404)
      const program = await get(path)
      expect([path, program.status, program.headers.get('content-type')]).toEqual([path, 404, 'application/json;charset=utf-8'])
    }
  })

  test('only a GET opens a page, and the addresses of the Runtime keep their meaning', async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) expect((await get('/areas/finance', { method })).status).toBe(404)
    expect((await get('/sign-out')).status).toBe(405)
    expect((await get('/sign-in')).status).toBe(302)
    expect((await get('/api/v1/me')).status).toBe(401)
  })
})

describe('while an update replaces one copy after the other', () => {
  test('both copies have the code of both versions; one that keeps nothing, as a program for a test, has its own alone', async () => {
    const next = join(t.folder, 'console-next')
    mkdirSync(join(next, 'assets'), { recursive: true })
    writeFileSync(join(next, 'index.html'), DOCUMENT.replace('a-1', 'a-2'))
    writeFileSync(join(next, 'assets/a-2.js'), `${CODE} + 2`)
    const before = await t.start({ consoleFolder: folder, parts: () => [], keepsConsole: true })
    const after = await t.start({ consoleFolder: next, parts: () => [], keepsConsole: true })
    const codeOf = async ({ url }: Program, name: string) => {
      const response = await fetch(`${new URL(url).origin}/agents/assets/${name}.js`)
      return [response.status, response.headers.get('content-type'), response.headers.get('cache-control'), response.ok ? await response.text() : null]
    }
    for (const one of [before, after]) {
      expect(await codeOf(one, 'a-1')).toEqual([200, 'text/javascript; charset=utf-8', 'public, max-age=31536000, immutable', CODE])
      expect(await codeOf(one, 'a-2')).toEqual([200, 'text/javascript; charset=utf-8', 'public, max-age=31536000, immutable', `${CODE} + 2`])
      expect((await codeOf(one, 'a-3'))[0]).toBe(404)
    }
    expect((await codeOf(program, 'a-2'))[0]).toBe(404)
  })
})

describe('the build', () => {
  test('a person and a program hear it with each answer, also with a refusal; nobody else does', async () => {
    const build = /content="([^"]+-[0-9a-f]{12})"/.exec(await (await get('/')).text())![1]!
    const person = await addPerson(program, 'ada', { finance: ['auditor'] })
    const key = await addKey(program, 'finance', 'auditor')
    for (const [caller, path] of [[person, '/api/v1/me'], [person, '/api/v1/areas/sales'], [key, '/api/v1/areas/finance']] as const) expect((await call(program, caller, 'GET', path)).headers.get('x-runtime-build')).toBe(build)
    for (const path of ['/api/v1/me', '/health/live', '/']) expect((await call(program, NOBODY, 'GET', path)).headers.get('x-runtime-build')).toBeNull()
  })

  test('it changes with the document and with the names of the files; without a Console, the Runtime works and says so once', async () => {
    const buildOf = async (one: Program) => /content="([^"]*)"/.exec(await (await fetch(`${one.url}/`)).text())?.[1]
    const first = await buildOf(program)
    writeFileSync(join(folder, 'assets/b-2.js'), CODE)
    // The running one stays with what it read at its start
    expect(await buildOf(program)).toBe(first)
    expect((await get('/assets/b-2.js')).status).toBe(404)
    const next = await t.start({ consoleFolder: folder, parts: () => [] })
    expect(await buildOf(next)).not.toBe(first)
    const without = await t.start({ consoleFolder: join(t.folder, 'nothing'), parts: () => [] })
    expect((await fetch(`${without.url}/`)).status).toBe(404)
    expect((await fetch(`${without.url}/health/live`)).status).toBe(200)
    expect(t.lines.filter(({ event }) => event === 'no_console')).toHaveLength(1)
  })

  test('a document without the places for the address and the build stops the start', async () => {
    const broken = join(t.folder, 'broken')
    mkdirSync(broken, { recursive: true })
    writeFileSync(join(broken, 'index.html'), DOCUMENT.replace('<base href="/">', ''))
    expect(await t.start({ consoleFolder: broken, parts: () => [] }).then(() => 'started', String)).toContain('has no place for the address of the Runtime')
  })
})
