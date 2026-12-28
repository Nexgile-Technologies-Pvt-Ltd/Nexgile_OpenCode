/**
 * The limits of SAG-02 step 4: names, the accepted types, files per project and bytes per organisation, kept
 * versions, and the settings (defaults, bounds and the extract mode).
 */
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_KNOWLEDGE_CONFIG, extractUnisolated, KNOWLEDGE_ENV, knowledgeConfigOf, type KnowledgeEnv } from '../config.ts'
import { devModelDir, EMBEDDING_MODEL, hasModelFiles } from '@nexgile/text-vectors/model'
import { IMAGE_MAX_BYTES, isKnowledgeContentType, isKnowledgeImageType, KNOWLEDGE_CONTENT_TYPES, limitBreach, nameProblem, versionsToPrune } from '../limits.ts'
import { z } from 'zod'

const parse = (env: Record<string, string>) => z.object(KNOWLEDGE_ENV).parse(env) as KnowledgeEnv

describe('names', () => {
  test('1 to 255 characters, no / or \\, no control characters, not . or ..', () => {
    for (const ok of ['a', 'rate-limits.pdf', 'Notes (draft) 2026.md', 'é'.repeat(255), 'Q3 – plan.xlsx']) expect([ok.slice(0, 20), nameProblem(ok)]).toEqual([ok.slice(0, 20), null])
    for (const bad of ['', 'x'.repeat(256), 'a/b.md', 'a\\b.md', 'tab\there', 'line\nbreak', 'nul\u0000', 'del\u007f', 'c1\u0085', 'ls ', '.', '..', ' lead.md', 'trail.md ', '   ']) {
      expect([JSON.stringify(bad).slice(0, 20), typeof nameProblem(bad)]).toEqual([JSON.stringify(bad).slice(0, 20), 'string'])
    }
  })
})

describe('content types', () => {
  test('PDF, DOCX, PPTX, XLSX, VSDX, draw.io, CSV, Markdown, plain text, HTML, old Office, OpenDocument, RTF, saved emails, transcripts and (KB-1) PNG, JPEG, GIF and WebP images', () => {
    expect(([...KNOWLEDGE_CONTENT_TYPES] as string[]).sort()).toEqual(
      [
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-visio.drawing.main+xml',
        'application/vnd.jgraph.mxfile',
        'text/csv',
        'text/html',
        'text/markdown',
        'text/plain',
        'text/vtt',
        'image/png',
        'image/jpeg',
        'application/x-subrip',
        'image/gif',
        'image/webp',
        // DRD-11
        'application/msword',
        'application/vnd.ms-excel',
        'application/vnd.ms-powerpoint',
        'application/rtf',
        'application/vnd.oasis.opendocument.text',
        'application/vnd.oasis.opendocument.spreadsheet',
        'application/vnd.oasis.opendocument.presentation',
        'application/vnd.ms-outlook',
        'message/rfc822',
      ].sort(),
    )
    // KB-1 keeps out every other image type (SVG can carry script; HEIC, TIFF and BMP no model takes)
    for (const t of ['application/x-msdownload', 'image/svg+xml', 'image/heic', 'image/tiff', 'image/bmp', 'application/zip', 'text/javascript', 'application/vnd.visio', 'application/onenote']) expect(isKnowledgeContentType(t)).toBe(false)
    expect(isKnowledgeImageType('image/png')).toBe(true)
    expect(isKnowledgeImageType('application/pdf')).toBe(false)
    expect(IMAGE_MAX_BYTES).toBe(20 * 1024 * 1024)
  })
})

describe('files and bytes', () => {
  const config = { projectMaxFiles: 1000, orgMaxBytes: 5 * 1024 ** 3 }

  test('the 1000th file fits, the 1001st is refused; a pick of 20 that crosses the line is refused whole', () => {
    expect(limitBreach({ files: 999, orgBytes: 0 }, { newFiles: 1, addBytes: 10 }, config)).toBeNull()
    expect(limitBreach({ files: 1000, orgBytes: 0 }, { newFiles: 1, addBytes: 10 }, config)).toEqual({ limit: 'project_files', max: 1000 })
    expect(limitBreach({ files: 990, orgBytes: 0 }, { newFiles: 20, addBytes: 10 }, config)).toEqual({ limit: 'project_files', max: 1000 })
    // a new version of an existing name adds no file
    expect(limitBreach({ files: 1000, orgBytes: 0 }, { newFiles: 0, addBytes: 10 }, config)).toBeNull()
  })

  test('bytes of the organisation: up to the limit, not one byte more', () => {
    expect(limitBreach({ files: 0, orgBytes: config.orgMaxBytes - 10 }, { newFiles: 1, addBytes: 10 }, config)).toBeNull()
    expect(limitBreach({ files: 0, orgBytes: config.orgMaxBytes - 10 }, { newFiles: 1, addBytes: 11 }, config)).toEqual({ limit: 'org_bytes', max: config.orgMaxBytes })
  })
})

describe('kept versions', () => {
  test('at most 20: the oldest go first, never version 1 or the current one', () => {
    const v = (n: number) => Array.from({ length: n }, (_, i) => i + 1)
    expect(versionsToPrune(v(20), 20, 20)).toEqual([])
    // the 21st version removes version 2 (version 1 stays)
    expect(versionsToPrune(v(21), 21, 20)).toEqual([2])
    expect(versionsToPrune([1, 4, 5, 6], 6, 3)).toEqual([4])
    // the current one is not the newest (a re-upload while an older one is current): it stays too
    expect(versionsToPrune([1, 2, 3, 4], 2, 2)).toEqual([3, 4])
    expect(versionsToPrune([3, 1, 2, 2], 3, 2)).toEqual([2])
  })
})

describe('settings', () => {
  test('the defaults of step 4 and 5', () => {
    const c = knowledgeConfigOf(parse({}), 'test', [])
    expect(c).toEqual({ ...DEFAULT_KNOWLEDGE_CONFIG })
    expect(c).toMatchObject({ fileMaxBytes: 52_428_800, projectMaxFiles: 1000, orgMaxBytes: 5_368_709_120, versionsKept: 20, extractTimeoutMs: 60_000, extractMaxChars: 2_000_000, extractMaxRssMb: 1024, ingestConcurrency: 2, extractMode: 'process' })
  })

  test('values are read and bounded: a file of more than 480 MiB cannot be allowed (one signed PUT)', () => {
    expect(knowledgeConfigOf(parse({ KNOWLEDGE_FILE_MAX_BYTES: '1048576', KNOWLEDGE_VERSIONS_KEPT: '5' }), 'test', []).fileMaxBytes).toBe(1_048_576)
    expect(() => parse({ KNOWLEDGE_FILE_MAX_BYTES: String(481 * 1024 * 1024) })).toThrow()
    expect(() => parse({ KNOWLEDGE_INGEST_CONCURRENCY: '0' })).toThrow()
    expect(() => parse({ KNOWLEDGE_EXTRACT_MODE: 'sandbox' })).toThrow()
  })

  test('the made-up document systems (SRC-2) are for development and tests: refused in staging and production, and only an http address', () => {
    const of = (url: string, env: string) => {
      const problems: string[] = []
      return { url: knowledgeConfigOf(parse({ KNOWLEDGE_CONNECTIONS_FAKE_URL: url }), env, problems).connectionsFakeUrl, problems: problems.filter((p) => p.includes('KNOWLEDGE_CONNECTIONS_FAKE_URL')) }
    }
    expect(of('http://127.0.0.1:4140', 'development')).toEqual({ url: 'http://127.0.0.1:4140', problems: [] })
    expect(of(' ', 'production')).toEqual({ url: null, problems: [] })
    for (const env of ['staging', 'production']) expect(of('http://127.0.0.1:4140', env).problems).toEqual([expect.stringContaining(`refused in ${env}`)])
    for (const url of ['https://127.0.0.1:4140', 'http://a:b@127.0.0.1:4140', 'http://127.0.0.1:4140/path', 'nonsense']) expect(of(url, 'development').problems).toHaveLength(1)
  })

  test('service mode needs the URL and a token of 32 characters or more; staging and production pick it when the URL is set', () => {
    const token = 't'.repeat(32)
    const problems: string[] = []
    knowledgeConfigOf(parse({ KNOWLEDGE_EXTRACT_MODE: 'service' }), 'production', problems)
    expect(problems.join('\n')).toContain('KNOWLEDGE_EXTRACT_URL')
    expect(problems.join('\n')).toContain('KNOWLEDGE_EXTRACT_TOKEN')
    const bad: string[] = []
    knowledgeConfigOf(parse({ KNOWLEDGE_EXTRACT_MODE: 'service', KNOWLEDGE_EXTRACT_URL: 'http://user:pw@extract:4190', KNOWLEDGE_EXTRACT_TOKEN: token }), 'production', bad)
    expect(bad).toEqual(['KNOWLEDGE_EXTRACT_URL: must be an http or https URL without a user name or password'])
    const fine: string[] = []
    const c = knowledgeConfigOf(parse({ KNOWLEDGE_EXTRACT_URL: 'http://extract.internal:4190', KNOWLEDGE_EXTRACT_TOKEN: token }), 'staging', fine)
    expect(fine).toEqual([])
    expect(c).toMatchObject({ extractMode: 'service', extractUrl: 'http://extract.internal:4190', extractModeDefaulted: true })
    // development keeps process even with a URL; production without one falls back to process (logged as unisolated)
    expect(knowledgeConfigOf(parse({ KNOWLEDGE_EXTRACT_URL: 'http://extract.internal:4190' }), 'development', []).extractMode).toBe('process')
    const prod = knowledgeConfigOf(parse({}), 'production', [])
    expect(prod.extractMode).toBe('process')
    expect(extractUnisolated(prod, 'production')).toBe(true)
    expect(extractUnisolated(prod, 'test')).toBe(false)
    expect(extractUnisolated(c, 'staging')).toBe(false)
  })

  test('LNG-1: where the vectors are computed', () => {
    const problems: string[] = []
    const of = (env: Record<string, string>, name = 'production') => knowledgeConfigOf(parse(env), name, problems)
    expect(of({})).toMatchObject({ embedModelDir: null, embedThreads: 2, embedMaxRssMb: 1536, embedFillPercent: 50 })
    expect(of({ KNOWLEDGE_EMBED_MODEL_DIR: ' ' }).embedModelDir).toBeNull()
    expect(problems).toEqual([])
    // a folder without the model stops the start, and says how to get it
    of({ KNOWLEDGE_EMBED_MODEL_DIR: '/nowhere' })
    expect(problems.splice(0)).toEqual([expect.stringMatching(/^KNOWLEDGE_EMBED_MODEL_DIR: .*bun run models:fetch/)])
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-model-'))
    try {
      for (const f of EMBEDDING_MODEL.files) writeFileSync(join(dir, f.as), '')
      expect(of({ KNOWLEDGE_EMBED_MODEL_DIR: dir, KNOWLEDGE_EMBED_FILL_PERCENT: '5' })).toMatchObject({ embedModelDir: dir, embedFillPercent: 5 })
    } finally {
      rmSync(dir, { recursive: true })
    }
    // with the extract service the folder is that service's
    of({ KNOWLEDGE_EMBED_MODEL_DIR: '/nowhere', KNOWLEDGE_EXTRACT_URL: 'http://extract.internal:4190', KNOWLEDGE_EXTRACT_TOKEN: 't'.repeat(32) })
    expect(problems).toEqual([])
    // on a developer's machine: the folder of `bun run models:fetch` once it is filled, unless the variable is empty
    expect(of({}, 'development').embedModelDir).toBe(hasModelFiles(devModelDir()) ? devModelDir() : null)
    expect(of({ KNOWLEDGE_EMBED_MODEL_DIR: '' }, 'development').embedModelDir).toBeNull()
    for (const [name, value] of [['THREADS', '0'], ['FILL_PERCENT', '0'], ['FILL_PERCENT', '101'], ['MAX_RSS_MB', '100']]) expect(() => parse({ [`KNOWLEDGE_EMBED_${name}`]: value! })).toThrow()
  })
})
