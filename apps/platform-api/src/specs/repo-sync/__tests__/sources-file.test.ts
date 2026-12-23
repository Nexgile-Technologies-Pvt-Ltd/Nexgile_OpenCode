/** TRC-1.3: the text of `sources.json`, what is read back from one, and what the layout and an import's plan make of it. */
import { describe, expect, test } from 'bun:test'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { createWorkflowState } from '@nexgile/spec-model'
import { MAX_CONTRACT_BYTES } from '@nexgile/spec-model/contracts/files'
import { exportFiles } from '../export.ts'
import { gitBlobSha, type GitTreeEntry } from '../git-host.ts'
import { buildPlan, listRepository, type PlanTargets } from '../import.ts'
import type { LayoutSpec } from '../layout.ts'
import { exportPathAllowed } from '../paths.ts'
import { featureSourcesJson, importedSourceId, parseFeatureSources, parseSourcesFile, sourcesJson, SOURCES_FILE_MAX_BYTES, type ExportSource } from '../sources-file.ts'
import type { ImportTargetSpec } from '../store.ts'

const ROOTS = { specsRoot: '.nexgile/specs', steeringRoot: '.nexgile/steering' }
const sha = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`
const QUOTE = 'Buyers may ask for a refund within 14 days.'
const source = (n: number, over: Partial<ExportSource> = {}): ExportSource => ({
  id: id(n), documentKind: 'requirements', anchor: '1.2', anchorText: 'WHEN a buyer asks THE SYSTEM SHALL answer.', kind: 'knowledge', fileId: id(100), fileVersion: 3, fileSha256: sha('bytes'), fileName: 'Refund policy.md', fileOpen: true,
  refId: null, url: null, label: null, headingPath: ['Refunds'], quote: QUOTE, quoteSha256: sha(QUOTE), ...over,
})

describe('writing', () => {
  test('ids, versions and SHA-256, with name, headings and quote for a file everyone may read; the same sources give the same bytes', () => {
    const json = sourcesJson([source(1)])
    expect(JSON.parse(json)).toEqual({
      version: 1,
      documents: {
        requirements: [
          {
            id: id(1), anchor: '1.2', anchorText: 'WHEN a buyer asks THE SYSTEM SHALL answer.', kind: 'knowledge', file: { id: id(100), version: 3, sha256: sha('bytes'), name: 'Refund policy.md' }, headings: ['Refunds'], quote: QUOTE,
            quoteSha256: sha(QUOTE),
          },
        ],
      },
    })
    expect(json.endsWith('}\n')).toBe(true)
    expect(sourcesJson([source(1)])).toBe(json)
  })

  test('a file with restricted readers keeps its id, version and SHA-256 only; so does a file of a chat', () => {
    const json = sourcesJson([source(1, { fileOpen: false }), source(2, { kind: 'attachment', fileId: null, fileVersion: null, fileSha256: null, fileName: null, refId: id(7), label: 'Salaries.xlsx' })])
    expect(JSON.parse(json).documents.requirements).toEqual([
      { id: id(1), anchor: '1.2', anchorText: 'WHEN a buyer asks THE SYSTEM SHALL answer.', kind: 'knowledge', file: { id: id(100), version: 3, sha256: sha('bytes') }, restricted: true },
      { id: id(2), anchor: '1.2', anchorText: 'WHEN a buyer asks THE SYSTEM SHALL answer.', kind: 'attachment', restricted: true, ref: id(7) },
    ])
    for (const secret of ['Refund policy', 'Refunds', QUOTE, sha(QUOTE), 'Salaries']) expect(json).not.toContain(secret)
  })

  test('the other kinds, in the order of the documents and their places', () => {
    const none = { fileId: null, fileVersion: null, fileSha256: null, fileName: null, headingPath: [], quote: null, quoteSha256: null }
    const json = JSON.parse(
      sourcesJson([
        source(5, { ...none, documentKind: 'design', anchor: '#overview', kind: 'web', url: 'https://rules.example.test/refunds', label: 'Refunds' }),
        source(4, { ...none, anchor: '1.10', kind: 'statement', quote: 'Decided by the head of support.', quoteSha256: sha('Decided by the head of support.') }),
        source(3, { ...none, anchor: '1.2', kind: 'work_item', refId: id(8), label: 'SHOP-12' }),
        source(2, { ...none, anchor: '1.2', kind: 'comment', refId: id(9) }),
      ]),
    )
    expect(Object.keys(json.documents)).toEqual(['requirements', 'design'])
    expect(json.documents.requirements.map((e: { anchor: string; kind: string }) => `${e.anchor} ${e.kind}`)).toEqual(['1.2 comment', '1.2 work_item', '1.10 statement'])
    expect(json.documents.requirements[1]).toMatchObject({ ref: id(8), label: 'SHOP-12' })
    expect(json.documents.design[0]).toMatchObject({ url: 'https://rules.example.test/refunds', label: 'Refunds' })
    // a spec whose last source was taken away says so
    expect(JSON.parse(sourcesJson([]))).toEqual({ version: 1, documents: {} })
  })

  test('its ids and hashes are not taken for a credential by the export\'s check', () => {
    expect(findSecretsInContent(sourcesJson(Array.from({ length: 50 }, (_, i) => source(i, { fileSha256: sha(String(i)), quote: `${QUOTE} ${i}`, quoteSha256: sha(`${QUOTE} ${i}`) }))))).toEqual([])
  })
})

describe('reading', () => {
  test('what was written is read back; a key of a newer version is left out', () => {
    const json = sourcesJson([source(1), source(2, { fileOpen: false })])
    expect(parseSourcesFile(json)).toEqual(JSON.parse(json))
    const newer = JSON.parse(json)
    newer.documents.requirements[0].page = 4
    expect(parseSourcesFile(JSON.stringify(newer))).toEqual(JSON.parse(json))
  })

  test('refused: not JSON, another version, an unknown document or kind, a source without what it names, an address that is not a web page, a quote that copies a file', () => {
    const with_ = (change: (entry: Record<string, unknown>) => void) => {
      const file = JSON.parse(sourcesJson([source(1)]))
      change(file.documents.requirements[0])
      return JSON.stringify(file)
    }
    for (const text of [
      null, undefined, '', '{', '[]', '{}', '{"version":2,"documents":{}}', '{"version":1,"documents":{"steering":[]}}', with_((e) => (e.kind = 'rumour')), with_((e) => delete e.file), with_((e) => (e.id = 'x')),
      with_((e) => (e.anchor = '')), with_((e) => (e.quote = 'a'.repeat(2001))), with_((e) => Object.assign(e, { kind: 'web', file: undefined, url: 'javascript:alert(1)' })), with_((e) => Object.assign(e, { kind: 'statement', file: undefined, quote: undefined })),
    ]) expect(parseSourcesFile(text)).toBeNull()
  })

  test('the id a source gets in another document is the same each time, another one per document, and keeps the time of the original', () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    const made = importedSourceId(id(50), id(1))
    expect(made).toMatch(uuid)
    expect(importedSourceId(id(50), id(1))).toBe(made)
    expect(importedSourceId(id(51), id(1))).not.toBe(made)
    expect(made.slice(0, 13)).toBe(id(1).slice(0, 13))
    expect(importedSourceId(id(50), '9b2f5c1e-6f0a-4c6e-9d1f-0a1b2c3d4e5f')).toMatch(uuid)
  })
})

describe('RUL-1: the features, and lines of code', () => {
  const code = (n: number, over: Partial<ExportSource> = {}): ExportSource =>
    source(n, { documentKind: 'feature', anchor: 'REQ-BIL-002', anchorText: 'Refunds over 500 need approval.', kind: 'code', fileId: null, fileVersion: null, fileSha256: null, fileName: null, headingPath: [], quote: null, quoteSha256: sha('lines'), label: 'src/refund.ts:3-4', code: { repository: 'octo-org/alpha', path: 'src/refund.ts', from: 3, to: 4, commit: 'a'.repeat(40), routine: 'refund', part: 'the limit' }, ...over })

  test('by feature, in the order of their rules: repository, path, lines and commit, and no code', () => {
    const json = featureSourcesJson(new Map([['refunds', [code(2), code(1, { anchor: 'REQ-BIL-001', code: { repository: 'octo-org/alpha', path: 'src/a.ts', from: 7, to: 7, commit: null, routine: null, part: null } })]], ['billing', [source(3, { documentKind: 'feature', anchor: '#overview' })]], ['empty', []]]))
    expect(JSON.parse(json)).toEqual({
      version: 1,
      features: {
        billing: [expect.objectContaining({ anchor: '#overview', kind: 'knowledge' })],
        refunds: [
          { id: id(1), anchor: 'REQ-BIL-001', anchorText: 'Refunds over 500 need approval.', kind: 'code', code: { repository: 'octo-org/alpha', path: 'src/a.ts', lines: { from: 7, to: 7 } } },
          { id: id(2), anchor: 'REQ-BIL-002', anchorText: 'Refunds over 500 need approval.', kind: 'code', code: { repository: 'octo-org/alpha', path: 'src/refund.ts', lines: { from: 3, to: 4 }, commit: 'a'.repeat(40), routine: 'refund', part: 'the limit' } },
        ],
      },
    })
    expect(json).not.toContain(sha('lines'))
    expect(parseFeatureSources(json)).toEqual(JSON.parse(json))
    expect(findSecretsInContent(json)).toEqual([])
  })
  test('refused: a spec\'s file, lines the wrong way round or too many, a path out of the repository, a commit that is a branch, code of another kind', () => {
    const with_ = (change: (entry: { kind: string; code?: Record<string, unknown> }) => void) => {
      const file = JSON.parse(featureSourcesJson(new Map([['refunds', [code(1)]]])))
      change(file.features.refunds[0])
      return JSON.stringify(file)
    }
    expect(parseFeatureSources(with_(() => {}))).not.toBeNull()
    for (const text of [
      sourcesJson([source(1)]), with_((e) => (e.code!.lines = { from: 4, to: 3 })), with_((e) => (e.code!.lines = { from: 1, to: 21 })), with_((e) => (e.code!.path = '../../etc/passwd')), with_((e) => (e.code!.commit = 'main')),
      with_((e) => delete e.code), with_((e) => (e.kind = 'statement')),
    ]) expect(parseFeatureSources(text)).toBeNull()
    expect(parseSourcesFile(featureSourcesJson(new Map([['refunds', [code(1)]]])))).toBeNull()
  })
  test('one file beside the features, only when there is something in it', () => {
    const doc = { id: 'f', kind: 'feature' as const, name: 'refunds', markdown: '# Refunds\n', revision: 1, exportPath: null, repositoryId: null }
    const without = exportFiles(ROOTS, { specs: [], projectDocs: [doc] }).map((f) => f.path)
    expect(without.some((p) => p.endsWith('refunds.md'))).toBe(true)
    expect(without.some((p) => p.endsWith('sources.json'))).toBe(false)
    const files = exportFiles(ROOTS, { specs: [], projectDocs: [doc], featureSources: '{}\n' })
    expect(files.find((f) => f.path.endsWith('sources.json'))).toMatchObject({ path: '.nexgile/features/sources.json', content: '{}\n', documentId: null, specId: null })
    expect(exportPathAllowed('.nexgile/features/sources.json', ROOTS)).toBe(true)
    expect(exportPathAllowed('.nexgile/features/x/sources.json', ROOTS)).toBe(false)
  })
})

describe('in the layout and the plan', () => {
  const spec: LayoutSpec = {
    id: 'spec-1', slug: 'login', title: 'Login', type: 'feature', workflow: createWorkflowState('requirements-first', { now: '2026-12-01T10:00:00.000Z' }),
    documents: [{ id: 'r', kind: 'requirements', name: null, markdown: '# Requirements\n', revision: 2 }],
  }
  const blob = (path: string, text: string, size = Buffer.byteLength(text)): GitTreeEntry => ({ path, mode: '100644', type: 'blob', sha: gitBlobSha(new TextEncoder().encode(text)), size })
  const here = (): ImportTargetSpec => ({ id: 'spec-1', slug: 'login', type: 'feature', workflow: spec.workflow, documents: [{ id: 'r', specId: 'spec-1', kind: 'requirements', name: null, markdown: '# Requirements\n', revision: 2, lock: 'open', exportPath: null, repositoryId: null }] })
  const plan = (files: Record<string, string>, targets: Partial<PlanTargets> = {}) => {
    const texts = new Map(Object.entries(files).map(([name, text]) => [`.nexgile/specs/login/${name}`, text]))
    const listing = listRepository([...texts].map(([path, text]) => blob(path, text)), ROOTS)
    return buildPlan(listing, texts, { specs: new Map(), projectDocs: [], states: new Map(), ...targets }).filter((f) => f.path.endsWith('sources.json')).map((f) => [f.status, f.reason, f.kind, f.sources])
  }
  const JSON_TEXT = sourcesJson([source(1), source(2)])

  test('a spec with sources writes one more file beside workflow.json, which no other folder may hold', () => {
    expect(exportFiles(ROOTS, { specs: [spec], projectDocs: [] }).map((f) => f.path)).toEqual(['.nexgile/specs/login/requirements.md', '.nexgile/specs/login/workflow.json'])
    const files = exportFiles(ROOTS, { specs: [{ ...spec, sources: JSON_TEXT }], projectDocs: [] })
    expect(files.find((f) => f.path === '.nexgile/specs/login/sources.json')).toMatchObject({ content: JSON_TEXT, documentId: null, specId: 'spec-1', revision: null })
    for (const path of ['.nexgile/specs/sources.json', '.nexgile/specs/login/x/sources.json', '.nexgile/steering/sources.json', 'sources.json']) expect(exportPathAllowed(path, ROOTS)).toBe(false)
  })

  test('new with its spec; what it adds to one that is here; refused when it is no such file, stands alone or belongs to an approved document', () => {
    expect(plan({ 'requirements.md': '# Requirements\n', 'sources.json': JSON_TEXT })).toEqual([['new', null, 'sources', 2]])
    expect(plan({ 'sources.json': JSON_TEXT })).toEqual([['refused', 'unknown_file', 'sources', undefined]])
    expect(plan({ 'requirements.md': '# Requirements\n', 'sources.json': '{"a":1}' })).toEqual([['refused', 'invalid_sources', 'sources', undefined]])
    const specs = new Map([['login', here()]])
    expect(plan({ 'sources.json': JSON_TEXT }, { specs, sources: new Map([['login', { changes: 2, locked: false }]]) })).toEqual([['fast_forward', null, 'sources', 2]])
    expect(plan({ 'sources.json': JSON_TEXT }, { specs, sources: new Map([['login', { changes: 0, locked: false }]]) })).toEqual([['unchanged', null, 'sources', 0]])
    expect(plan({ 'sources.json': JSON_TEXT }, { specs, sources: new Map([['login', { changes: 1, locked: true }]]) })).toEqual([['refused', 'document_locked', 'sources', undefined]])
  })

  test('a file of up to 8 MB is read, where a document is refused past 512 KB', () => {
    const listing = (name: string, size: number) => listRepository([blob(`.nexgile/specs/login/${name}`, 'x', size)], ROOTS).refused.map((f) => f.reason)
    expect(listing('sources.json', SOURCES_FILE_MAX_BYTES)).toEqual([])
    expect(listing('sources.json', SOURCES_FILE_MAX_BYTES + 1)).toEqual(['too_large'])
    expect(listing('requirements.md', 600 * 1024)).toEqual(['too_large'])
  })

  test('DSI-1: an API contract of that name is a contract: its own size, its own kind, and an export may write it', () => {
    const listing = (size: number) => listRepository([blob('.nexgile/specs/login/api/sources.json', 'x', size)], ROOTS).refused.map((f) => [f.reason, f.kind])
    expect(listing(MAX_CONTRACT_BYTES)).toEqual([])
    expect(listing(MAX_CONTRACT_BYTES + 1)).toEqual([['too_large', 'contract']])
    const contract = '{"openapi":"3.1.0","info":{"title":"Sources","version":"1"},"paths":{}}'
    expect(plan({ 'api/sources.json': contract, 'sources.json': JSON_TEXT }, { specs: new Map([['login', here()]]) }).map(([status, , kind]) => [status, kind])).toEqual([['new', 'contract'], ['unchanged', 'sources']])
    expect(exportPathAllowed('.nexgile/specs/login/api/sources.json', ROOTS)).toBe(true)
  })
})
