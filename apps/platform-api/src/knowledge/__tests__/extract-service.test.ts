/**
 * The extract service of SAG-02 step 5 (`KNOWLEDGE_EXTRACT_MODE=service`): both `KnowledgeExtractor`s give the same
 * Markdown and reading report (DRD-1) for each fixture; the bearer token is checked (none or a wrong one: 401, nothing converted); the service
 * answers 415 and 413 before converting; its failures come back as the same reasons; and the service started as its
 * own process refuses an environment with platform credentials and serves with only its own variables.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createExtractService, forbiddenVariables, hasToken } from '../extract-service.ts'
import { ExtractError, ExtractUnavailable, processExtractor, serviceExtractor, type KnowledgeExtractor } from '../extractor.ts'
import { KNOWLEDGE_CONVERTER_VERSION } from '../reading-report.ts'
import { FIXTURE_TYPES } from './fixture-types.ts'

const FIXTURES = join(import.meta.dir, 'fixtures')
const CONVERTERS = join(import.meta.dir, 'converters')
const SERVICE = join(import.meta.dir, '..', 'extract-service.ts')
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)))
const TOKEN = 'k'.repeat(24) + 'ExtractToken42'

const local = processExtractor({ timeoutMs: 30_000, maxChars: 2_000_000, maxRssMb: 1024 })
let converted = 0
const counting: KnowledgeExtractor = { mode: 'process', extract: (b, t, o) => (converted++, local.extract(b, t, o)) }

let server: ReturnType<typeof Bun.serve>
let url = ''
beforeAll(() => {
  server = Bun.serve({ port: 0, fetch: createExtractService({ token: TOKEN, maxBytes: 4 * 1024 * 1024, extractor: counting }) })
  url = `http://127.0.0.1:${server.port}`
})
afterAll(() => {
  void server?.stop(true)
})

const remote = (token = TOKEN) => serviceExtractor({ url, token, timeoutMs: 30_000, maxChars: 2_000_000 })

describe('both extractors give the same Markdown and the same report', () => {
  for (const f of FIXTURE_TYPES) {
    test(f.file, async () => {
      const [a, b] = await Promise.all([local.extract(fixture(f.file), f.type), remote().extract(fixture(f.file), f.type)])
      expect(b.markdown).toBe(a.markdown)
      expect(b.report).toEqual(a.report)
      expect(b.report.map((n) => n.code) as string[]).toEqual(f.notes ?? [])
      expect([a.converterVersion, b.converterVersion]).toEqual([KNOWLEDGE_CONVERTER_VERSION, KNOWLEDGE_CONVERTER_VERSION])
      for (const s of f.expect) expect(b.markdown).toContain(s)
    }, 60_000)
  }
})

describe('the token', () => {
  test('no token, a wrong one or another scheme: 401 and nothing converted', async () => {
    const before = converted
    for (const authorization of [null, `Bearer ${TOKEN}x`, `Bearer ${TOKEN.slice(1)}`, `Basic ${TOKEN}`, 'Bearer ']) {
      const res = await fetch(`${url}/v1/extract`, { method: 'POST', headers: { 'content-type': 'text/markdown', ...(authorization ? { authorization } : {}) }, body: fixture('notes.md') })
      expect([authorization, res.status]).toEqual([authorization, 401])
    }
    expect(converted).toBe(before)
    const err = await remote('w'.repeat(40)).extract(fixture('notes.md'), 'text/markdown').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ExtractUnavailable)
    expect(converted).toBe(before)
  })

  test('hasToken compares hashes (same time for any length) and only Bearer', () => {
    expect(hasToken(`Bearer ${TOKEN}`, TOKEN)).toBe(true)
    expect(hasToken(`bearer ${TOKEN}`, TOKEN)).toBe(false)
    expect(hasToken(TOKEN, TOKEN)).toBe(false)
    expect(hasToken(null, TOKEN)).toBe(false)
    expect(() => createExtractService({ token: 'short', maxBytes: 1, extractor: counting })).toThrow()
  })
})

describe('answers', () => {
  const post = (body: Uint8Array, type: string) => fetch(`${url}/v1/extract`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': type }, body })

  test('another type: 415; above the size limit: 413; both before converting', async () => {
    const before = converted
    expect((await post(fixture('notes.md'), 'application/x-msdownload')).status).toBe(415)
    expect((await post(new Uint8Array(4 * 1024 * 1024 + 1), 'text/plain')).status).toBe(413)
    expect(converted).toBe(before)
    expect((await fetch(`${url}/healthz`)).status).toBe(200)
    expect((await fetch(`${url}/v1/extract`)).status).toBe(405)
  })

  test("a converter failure comes back as its reason, and the client throws the same ExtractError", async () => {
    const failing = Bun.serve({
      port: 0,
      fetch: createExtractService({ token: TOKEN, maxBytes: 1024 * 1024, extractor: processExtractor({ timeoutMs: 500, maxChars: 1000, maxRssMb: 1024, command: [process.execPath, join(CONVERTERS, 'sleep.ts')] }) }),
    })
    try {
      const err = await serviceExtractor({ url: `http://127.0.0.1:${failing.port}`, token: TOKEN, timeoutMs: 500, maxChars: 1000 })
        .extract(fixture('notes.md'), 'text/markdown')
        .catch((e: unknown) => e)
      expect(err).toBeInstanceOf(ExtractError)
      expect((err as ExtractError).reason).toBe('timeout')
    } finally {
      void failing.stop(true)
    }
  }, 30_000)

  test('a service of another release: an answer without a report is an empty report of an unknown converter, a note this release does not know is left out', async () => {
    const answers = async (body: unknown) => serviceExtractor({ url: 'http://extract.test', token: TOKEN, timeoutMs: 1000, maxChars: 1000, fetch: (async () => Response.json(body)) as unknown as typeof fetch }).extract(fixture('notes.md'), 'text/markdown')
    expect(await answers({ markdown: '# Notes' })).toEqual({ markdown: '# Notes', report: [], converterVersion: null })
    expect(await answers({ markdown: '', report: [{ code: 'no_text', count: 1, places: [] }, { code: 'not_known_yet', count: 4, places: ['page 1'] }], converterVersion: 9 })).toEqual({
      markdown: '',
      report: [{ code: 'no_text', count: 1, places: [] }],
      converterVersion: 9,
    })
    for (const body of [{ report: [] }, ['x'], 'text']) expect(await answers(body).catch((e: unknown) => e)).toBeInstanceOf(ExtractUnavailable)
  })

  test('a service that does not answer is ExtractUnavailable (the job retries), not a failed file', async () => {
    const err = await serviceExtractor({ url: 'http://127.0.0.1:1', token: TOKEN, timeoutMs: 1000, maxChars: 1000 })
      .extract(fixture('notes.md'), 'text/markdown')
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ExtractUnavailable)
  })
})

describe('the service process and its environment', () => {
  test('forbiddenVariables names database URLs, OBJECT_STORAGE_* and platform keys, and nothing of its own', () => {
    expect(forbiddenVariables({ DATABASE_URL: 'x', TEST_DATABASE_URL: 'y', OBJECT_STORAGE_SECRET_ACCESS_KEY: 'z', PLATFORM_MASTER_KEY: 'k', KNOWLEDGE_EXTRACT_TOKEN: TOKEN, PATH: '/bin', EMPTY_DATABASE_URL: '' })).toEqual([
      'DATABASE_URL',
      'OBJECT_STORAGE_SECRET_ACCESS_KEY',
      'PLATFORM_MASTER_KEY',
      'TEST_DATABASE_URL',
    ])
  })

  test('started with a DATABASE_URL or an OBJECT_STORAGE_* variable it refuses to start, naming them', async () => {
    for (const extra of [{ DATABASE_URL: 'postgres://x@127.0.0.1:1/db' }, { OBJECT_STORAGE_ACCESS_KEY_ID: 'id' }]) {
      const child = Bun.spawn([process.execPath, SERVICE], { env: { PATH: process.env.PATH ?? '', KNOWLEDGE_EXTRACT_TOKEN: TOKEN, KNOWLEDGE_EXTRACT_PORT: '0', ...extra }, stdout: 'pipe', stderr: 'pipe' })
      expect(await child.exited).toBe(78)
      const stderr = await new Response(child.stderr).text()
      expect(stderr).toContain(Object.keys(extra)[0]!)
      expect(stderr).not.toContain(Object.values(extra)[0]!)
    }
  }, 30_000)

  test('with only its own variables it serves: the ingest side converts a fixture through it', async () => {
    const port = 20_000 + Math.floor(Math.random() * 20_000)
    const child = Bun.spawn([process.execPath, SERVICE], { env: { PATH: process.env.PATH ?? '', TMPDIR: process.env.TMPDIR ?? '/tmp', KNOWLEDGE_EXTRACT_TOKEN: TOKEN, KNOWLEDGE_EXTRACT_PORT: String(port) }, stdout: 'pipe', stderr: 'pipe' })
    try {
      let up = false
      for (let i = 0; i < 100 && !up; i++) {
        up = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok).catch(() => false)
        if (!up) await Bun.sleep(50)
      }
      expect(up).toBe(true)
      const viaService = await serviceExtractor({ url: `http://127.0.0.1:${port}`, token: TOKEN, timeoutMs: 30_000, maxChars: 2_000_000 }).extract(fixture('pricing.xlsx'), FIXTURE_TYPES.find((f) => f.file === 'pricing.xlsx')!.type)
      expect(viaService.markdown).toContain('4711')
    } finally {
      child.kill()
      await child.exited
    }
  }, 30_000)
})
