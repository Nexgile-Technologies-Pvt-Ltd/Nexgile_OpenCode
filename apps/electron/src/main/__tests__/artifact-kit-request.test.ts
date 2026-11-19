/**
 * ART-09 (#242): the kit: protocol's resolver and answers: allowed names, path traversal, integrity.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createArtifactKitStore, sha256Hex } from '@nexgile/shared/artifacts/kit'
import { answerKitRequest, resolveKitRequest } from '../artifact-kit-request'

describe('resolveKitRequest', () => {
  it('reads the kit path a request names', () => {
    expect(resolveKitRequest('kit:chart.js')).toBe('chart.js')
    expect(resolveKitRequest('KIT:fonts/fraunces.css')).toBe('fonts/fraunces.css')
    expect(resolveKitRequest('kit:/chart.js')).toBe('chart.js')
    expect(resolveKitRequest('kit://chart.js')).toBe('chart.js')
    expect(resolveKitRequest('kit:chart.js?v=1#x')).toBe('chart.js')
  })

  it('names nothing outside the kit (path traversal) and nothing that is not a kit request', () => {
    for (const url of [
      'kit:../../main.js',
      'kit:../main.js',
      'kit:fonts/../../main.js',
      'kit:./chart.js',
      'kit:%2e%2e/%2e%2e/main.js',
      'kit:..%2fmain.js',
      'kit:fonts\\..\\..\\main.js',
      'kit:C:/Windows/win.ini',
      'kit:',
      'https://cdn.jsdelivr.net/npm/chart.js',
      'file:///etc/passwd',
    ]) expect(resolveKitRequest(url), url).toBeUndefined()
  })
})

describe('answerKitRequest', () => {
  let root: string
  const logged: string[] = []
  const log = { warn: (m: string) => logged.push(`warn ${m}`), error: (m: string) => logged.push(`error ${m}`) }

  beforeEach(() => {
    root = join(mkdtempSync(join(tmpdir(), 'nexgile-kit-protocol-')), 'artifact-kit')
    logged.length = 0
    const files: Record<string, string> = {
      'chart.js': 'window.Chart = function () {}',
      'fonts/f.css': '@font-face { font-family: "F"; src: url(f.woff2) format("woff2"); }',
      'fonts/f.woff2': 'WOFF2',
    }
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), text)
    }
    writeFileSync(join(root, 'manifest.json'), JSON.stringify({
      name: 'kit',
      files: Object.entries(files).map(([file, text]) => ({ file, name: file, version: '1.0.0', license: 'MIT', source: 'test', sha256: sha256Hex(Buffer.from(text)) })),
    }))
    writeFileSync(join(root, '..', 'main.js'), '"secret"')
  })

  afterEach(() => {
    rmSync(dirname(root), { recursive: true, force: true })
  })

  it('serves a listed file with its type and an open CORS header', async () => {
    const response = await answerKitRequest({ url: 'kit:chart.js', method: 'GET' }, createArtifactKitStore(root), log)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    expect(await response.text()).toBe('window.Chart = function () {}')
  })

  it('serves a stylesheet with its fonts inline', async () => {
    const response = await answerKitRequest({ url: 'kit:fonts/f.css' }, createArtifactKitStore(root), log)
    expect(await response.text()).toContain(`url("data:font/woff2;base64,${Buffer.from('WOFF2').toString('base64')}")`)
    const font = await answerKitRequest({ url: 'kit:fonts/f.woff2' }, createArtifactKitStore(root), log)
    expect(font.headers.get('content-type')).toBe('font/woff2')
  })

  it('answers 404 for kit:../../main.js and anything the manifest does not list', async () => {
    const store = createArtifactKitStore(root)
    for (const url of ['kit:../../main.js', 'kit:../main.js', 'kit:manifest.json', 'kit:secret.txt']) {
      const response = await answerKitRequest({ url }, store, log)
      expect(response.status, url).toBe(404)
      expect(await response.text()).not.toContain('"secret"')
    }
  })

  it('does not serve a tampered file: a script answers with a console error that names it', async () => {
    writeFileSync(join(root, 'chart.js'), 'window.Chart = "tampered"')
    const response = await answerKitRequest({ url: 'kit:chart.js' }, createArtifactKitStore(root), log)
    const body = await response.text()
    expect(body).not.toContain('tampered')
    expect(body).toStartWith('console.error("Nexgile artifact kit: kit:chart.js failed its integrity check')
    expect(response.headers.get('x-nexgile-kit-error')).toBe('integrity')
    expect(logged.some(line => line.startsWith('error [artifact-kit] kit:chart.js failed its integrity check'))).toBe(true)
  })

  it('refuses a tampered stylesheet or font with a 500', async () => {
    writeFileSync(join(root, 'fonts', 'f.woff2'), 'EVIL')
    const response = await answerKitRequest({ url: 'kit:fonts/f.woff2' }, createArtifactKitStore(root), log)
    expect(response.status).toBe(500)
    // The stylesheet itself is intact; the tampered font is left out of it
    const css = await (await answerKitRequest({ url: 'kit:fonts/f.css' }, createArtifactKitStore(root), log)).text()
    expect(css).not.toContain('data:font/woff2')
  })

  it('is read-only', async () => {
    const response = await answerKitRequest({ url: 'kit:chart.js', method: 'POST' }, createArtifactKitStore(root), log)
    expect(response.status).toBe(405)
  })
})
