/**
 * The frames site build (WEB-13, frames/build.ts): the kit as the desktop serves it, the headers
 * for the deployment, the refusal of a kit file that differs from its manifest, and the rules for
 * an https frames origin.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createArtifactKitStore } from '@nexgile/shared/artifacts/kit'
import { answerKitRequest } from '../../../electron/src/main/artifact-kit-request'
import { buildFramesSite, framesBuildConfig } from '../build'
import { stageKitInChild } from './stage-kit'

let root: string
let kit: string
let manifest: { files: Array<{ file: string; sha256: string }> }

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'nexgile-frames-build-test-'))
  kit = join(root, 'kit')
  await stageKitInChild(kit)
  manifest = JSON.parse(readFileSync(join(kit, 'manifest.json'), 'utf8'))
}, 120_000)

afterAll(() => rmSync(root, { recursive: true, force: true }))

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

describe('buildFramesSite', () => {
  test('writes frame.html, every kit file as the desktop serves it, and _headers.json', async () => {
    const out = join(root, 'out')
    const result = await buildFramesSite({ outDir: out, framesOrigin: 'https://frames.example.test', appOrigins: ['https://app.example.test'], kitDir: kit })
    expect(result.files).toContain('frame.html')
    expect(result.files).toContain('_headers.json')
    expect(result.files.filter(file => file.startsWith('kit/'))).toHaveLength(manifest.files.length)

    const store = createArtifactKitStore(kit)
    const log = { warn() {}, error() {} }
    for (const entry of manifest.files) {
      const written = readFileSync(join(out, 'kit', ...entry.file.split('/')))
      const served = new Uint8Array(await (await answerKitRequest({ url: `kit:${entry.file}`, method: 'GET' }, store, log)).arrayBuffer())
      expect(sha(written)).toBe(sha(served))
      // A stylesheet is served with its fonts inlined; every other file is the manifest's bytes
      if (!entry.file.endsWith('.css')) expect(sha(written)).toBe(entry.sha256)
    }

    const page = readFileSync(join(out, 'frame.html'), 'utf8')
    expect(page).toContain('"appOrigins":["https://app.example.test"]')
    const headers = JSON.parse(readFileSync(join(out, '_headers.json'), 'utf8')) as Record<string, Record<string, string>>
    expect(headers['/frame.html']!['Content-Security-Policy']).toEndWith('; frame-ancestors https://app.example.test')
    expect(headers['/frame.html']!['Content-Security-Policy']).toContain("script-src 'unsafe-inline' https://frames.example.test/kit/;")
    expect(headers['/kit/*']).toEqual({
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    })
    expect(headers['/kit/chart.js']).toEqual({ 'Content-Type': 'text/javascript; charset=utf-8' })
    expect(headers['/kit/app/react.mjs']!['Content-Type']).toMatch(/^text\/javascript/)
    expect(JSON.stringify(headers).toLowerCase()).not.toContain('set-cookie')
  }, 120_000)

  test('fails, naming the file, when one kit file differs from its manifest sum, and writes nothing', async () => {
    const tampered = join(root, 'tampered')
    cpSync(kit, tampered, { recursive: true })
    appendFileSync(join(tampered, 'chart.js'), '\n// changed')
    const out = join(root, 'out-tampered')
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, 'earlier.txt'), 'kept')
    const failure = await buildFramesSite({ outDir: out, framesOrigin: 'http://127.0.0.1:5181', appOrigins: ['http://localhost:5180'], kitDir: tampered }).then(() => null, (error: Error) => error)
    expect(failure?.message).toContain('does not match its manifest')
    expect(failure?.message).toContain('kit:chart.js failed its integrity check')
    expect(existsSync(join(out, 'earlier.txt'))).toBe(true)
    expect(existsSync(join(out, 'frame.html'))).toBe(false)
  }, 120_000)

  test('fails when a listed kit file is missing', async () => {
    const missing = join(root, 'missing')
    cpSync(kit, missing, { recursive: true })
    rmSync(join(missing, 'kit.css'))
    const failure = await buildFramesSite({ outDir: join(root, 'out-missing'), framesOrigin: 'http://127.0.0.1:5181', appOrigins: ['http://localhost:5180'], kitDir: missing }).then(() => null, (error: Error) => error)
    expect(failure?.message).toContain('kit:kit.css is listed in the kit but its file is missing')
  }, 120_000)
})

describe('framesBuildConfig', () => {
  test('development: the default origins', () => {
    expect(framesBuildConfig({})).toEqual({ framesOrigin: 'http://127.0.0.1:5181', appOrigins: ['http://localhost:5180', 'http://127.0.0.1:5180'] })
  })

  test('an https frames origin without NEXGILE_FRAMES_APP_ORIGINS fails naming it', () => {
    expect(() => framesBuildConfig({ NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'https://frames.example.test' })).toThrow(/^NEXGILE_FRAMES_APP_ORIGINS is not set/)
  })

  test('an https frames origin with a development app origin fails', () => {
    for (const origins of ['http://localhost:5180', 'https://app.example.test,http://127.0.0.1:5180', 'http://[::1]:5180']) {
      expect(() => framesBuildConfig({ NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'https://frames.example.test', NEXGILE_FRAMES_APP_ORIGINS: origins })).toThrow(/NEXGILE_FRAMES_APP_ORIGINS names/)
    }
  })

  test('an https frames origin with its app origin', () => {
    expect(framesBuildConfig({ NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'https://frames.example.test', NEXGILE_FRAMES_APP_ORIGINS: 'https://app.example.test' }))
      .toEqual({ framesOrigin: 'https://frames.example.test', appOrigins: ['https://app.example.test'] })
  })

  test('the script exits 1 and names the variable', async () => {
    const env: Record<string, string | undefined> = { ...process.env, NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'https://frames.example.test' }
    delete env.NEXGILE_FRAMES_APP_ORIGINS
    const child = Bun.spawn([process.execPath, 'run', join(import.meta.dir, '..', 'build.ts')], { env, stdout: 'pipe', stderr: 'pipe' })
    expect(await child.exited).toBe(1)
    expect(await new Response(child.stderr).text()).toContain('NEXGILE_FRAMES_APP_ORIGINS is not set')
  }, 60_000)
})
