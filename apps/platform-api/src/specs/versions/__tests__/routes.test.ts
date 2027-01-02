/** SPC-06 step 3 without a database: request schemas, cursors and the download's file name. */
import { describe, expect, test } from 'bun:test'
import {
  CompareVersionsQuery,
  CreateDocumentVersionBody,
  ListDocumentVersionsQuery,
  ProjectVersionTimelineQuery,
  RenameDocumentVersionBody,
  RestoreVersionBody,
  SPECS_VERSIONS_ROUTES,
  SpecRestoreBody,
  SpecRestorePreviewQuery,
} from '@nexgile/platform-client'
import { ApiError } from '../../../http/errors.ts'
import { decodeVersionCursor, encodeVersionCursor, versionFileName } from '../store.ts'

describe('request schemas', () => {
  test('a name has 1 to 100 characters after trimming; null removes one on rename only', () => {
    expect(CreateDocumentVersionBody.parse({ name: '  Shared with the client ' })).toEqual({ name: 'Shared with the client' })
    expect(CreateDocumentVersionBody.safeParse({ name: 'x'.repeat(100) }).success).toBe(true)
    expect(CreateDocumentVersionBody.safeParse({ name: 'x'.repeat(101) }).success).toBe(false)
    expect(CreateDocumentVersionBody.safeParse({ name: '   ' }).success).toBe(false)
    expect(CreateDocumentVersionBody.safeParse({ name: null }).success).toBe(false)
    expect(RenameDocumentVersionBody.parse({ name: null })).toEqual({ name: null })
    expect(CreateDocumentVersionBody.safeParse({ name: 'a', extra: 1 }).success).toBe(false)
  })

  test('lists take 1 to 100 a page (25 by default), a known kind, and named=true or false', () => {
    expect(ListDocumentVersionsQuery.parse({})).toEqual({ limit: 25 })
    expect(ListDocumentVersionsQuery.parse({ limit: '100', kind: 'restore', named: 'true' })).toEqual({ limit: 100, kind: 'restore', named: 'true' })
    expect(ListDocumentVersionsQuery.safeParse({ limit: '101' }).success).toBe(false)
    expect(ListDocumentVersionsQuery.safeParse({ kind: 'draft' }).success).toBe(false)
    expect(ProjectVersionTimelineQuery.safeParse({ since: '2026-12-01T00:00:00.000Z', userId: 'nope' }).success).toBe(false)
  })

  test('compare takes a version id or current on each side; a restore names the revision the person saw', () => {
    const id = '01a2273d-97a2-7000-9e62-918f72541c90'
    expect(CompareVersionsQuery.parse({ from: id, to: 'current' })).toEqual({ from: id, to: 'current' })
    expect(CompareVersionsQuery.safeParse({ from: 'latest', to: 'current' }).success).toBe(false)
    expect(CompareVersionsQuery.safeParse({ from: id }).success).toBe(false)
    expect(RestoreVersionBody.parse({ revision: 7 })).toEqual({ revision: 7 })
    for (const bad of [{}, { revision: -1 }, { revision: 1.5 }, { revision: '7' }, { revision: 7, force: true }]) expect(RestoreVersionBody.safeParse(bad).success).toBe(false)
    expect(SpecRestorePreviewQuery.safeParse({ at: '2026-12-01T10:00:00.000Z' }).success).toBe(true)
    expect(SpecRestorePreviewQuery.safeParse({ at: 'yesterday' }).success).toBe(false)
    expect(SpecRestoreBody.parse({ at: '2026-12-01T10:00:00.000Z', revisions: { [id]: 3 } })).toEqual({ at: '2026-12-01T10:00:00.000Z', revisions: { [id]: 3 } })
    expect(SpecRestoreBody.safeParse({ at: '2026-12-01T10:00:00.000Z', revisions: { nope: 3 } }).success).toBe(false)
  })

  test('ten routes under the organisation, naming with an Idempotency-Key, the download as a Markdown stream', () => {
    const routes = Object.values(SPECS_VERSIONS_ROUTES)
    expect(routes.map((r) => r.id).sort()).toEqual([
      'specs.versions.compare',
      'specs.versions.create',
      'specs.versions.download',
      'specs.versions.get',
      'specs.versions.list',
      'specs.versions.rename',
      'specs.versions.restore',
      'specs.versions.restoreTo',
      'specs.versions.restoreToPreview',
      'specs.versions.timeline',
    ])
    for (const r of routes) expect(r.path.startsWith('/api/v1/orgs/:orgId/')).toBe(true)
    expect(SPECS_VERSIONS_ROUTES['specs.versions.create'].idempotency).toBe('supported')
    expect(SPECS_VERSIONS_ROUTES['specs.versions.download'].response).toEqual({ kind: 'stream', contentTypes: ['text/markdown'] })
  })
})

describe('cursors', () => {
  test('a cursor holds the moment and id of the last item and reads back, also one with milliseconds of an earlier release', () => {
    for (const moment of ['2026-12-02T14:05:00.123456Z', '2026-12-02T14:05:00.123Z']) {
      const c = encodeVersionCursor({ moment, id: '01a2273d-97a2-7000-9e62-918f72541c90' })
      expect(decodeVersionCursor(c)).toEqual({ at: moment, id: '01a2273d-97a2-7000-9e62-918f72541c90' })
    }
    expect(decodeVersionCursor(undefined)).toBeNull()
  })

  test('anything else is 400 validation_failed on query.cursor', () => {
    for (const bad of ['nope', Buffer.from('s.2026-12-02T14:05:00.123Z.01a2273d-97a2-7000-9e62-918f72541c90').toString('base64url'), '!!!']) {
      let err: unknown
      try {
        decodeVersionCursor(bad)
      } catch (e) {
        err = e
      }
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).code).toBe('validation_failed')
    }
  })
})

test('the download is named after the document, the version and the time in UTC', () => {
  const at = '2026-12-02T14:05:59.999Z'
  const spec = { slug: 'saved-basket', title: 'Saved basket' }
  const requirements = { kind: 'requirements', name: null, title: '', spec } as const
  expect(versionFileName({ kind: 'auto', name: null, createdAt: '2026-01-09T03:00:00.000Z' }, requirements)).toBe('saved-basket-requirements-auto-2026-01-09-0300.md')
  expect(versionFileName({ kind: 'named', name: 'Before the "big" change / v2', createdAt: at }, requirements)).toBe('saved-basket-requirements-before-the-big-change-v2-2026-12-02-1405.md')
  // no letter in the version's name, and names in another script
  expect(versionFileName({ kind: 'named', name: '🧾', createdAt: at }, requirements)).toBe('saved-basket-requirements-named-2026-12-02-1405.md')
  expect(versionFileName({ kind: 'named', name: '发布', createdAt: at }, { ...requirements, spec: { slug: 'spec-2', title: '登录' } })).toBe('登录-requirements-发布-2026-12-02-1405.md')
  // a document of the project
  expect(versionFileName({ kind: 'auto', name: null, createdAt: at }, { kind: 'steering', name: 'tech', title: 'Tech', spec: null })).toBe('tech-auto-2026-12-02-1405.md')
  // DSI-1: an API contract keeps its name and ending
  expect(versionFileName({ kind: 'named', name: null, createdAt: at }, { kind: 'contract', name: 'orders.openapi.yaml', title: '', spec })).toBe('orders.openapi-named-2026-12-02-1405.yaml')
})
