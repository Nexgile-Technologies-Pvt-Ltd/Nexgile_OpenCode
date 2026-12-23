/**
 * SPC-17's schemas and routes: the content type a browser declares for a file, the attachment URL a document's
 * Markdown carries, the request a client may send, and the five routes' shapes.
 */
import { describe, expect, test } from 'bun:test'
import {
  ATTACHMENT_CONTENT_TYPES,
  ATTACHMENT_EVIDENCE_TYPES,
  ATTACHMENT_LIMITS,
  ATTACHMENT_TARGET_TYPES,
  attachmentMaxBytes,
  AttachmentName,
  AttachmentHtml,
  attachmentContentType,
  attachmentUrl,
  CreateAttachmentRequest,
  isAttachmentImageType,
  isEvidenceAttachmentType,
  parseAttachmentUrl,
  ROUTES,
  SPECS_ATTACHMENT_ROUTES,
} from '@nexgile/platform-client'

const ORG = '01936f3c-7a2b-7c4d-8e5f-60718293a4b5'
const ID = '01936f3c-7a2b-7c4d-8e5f-60718293a4b6'
const SHA = 'a'.repeat(64)

describe('attachmentContentType', () => {
  const cases: Array<[string, string, string]> = [
    ['shot.png', 'image/png', 'image/png'],
    ['shot.png', 'IMAGE/PNG; charset=binary', 'image/png'],
    ['photo.JPG', '', 'image/jpeg'],
    ['server.log', '', 'text/plain'],
    ['server.log', 'text/x-log', 'text/plain'],
    ['notes.md', '', 'text/markdown'],
    ['notes.md', 'text/x-markdown', 'text/markdown'],
    ['data.csv', 'application/octet-stream', 'text/csv'],
    ['report.pdf', 'application/pdf', 'application/pdf'],
    // the browser's own type wins when the class takes it, whatever the extension says
    ['readme.png', 'text/plain', 'text/plain'],
    // a type the class refuses is sent as it is, so the server answers 415 instead of the browser guessing
    ['logo.svg', 'image/svg+xml', 'image/svg+xml'],
    // EDT-3: a prototype and videos (a document takes them; the server refuses them on comments and items)
    ['page.html', 'text/html', 'text/html'],
    ['page.htm', '', 'text/html'],
    ['checkout.html', 'application/octet-stream', 'text/html'],
    ['demo.mp4', 'video/mp4', 'video/mp4'],
    ['demo.MP4', '', 'video/mp4'],
    ['demo.webm', 'video/webm', 'video/webm'],
    ['demo.mov', 'video/quicktime', 'video/quicktime'],
    ['evil.png', 'image/svg+xml', 'image/svg+xml'],
    ['archive.zip', '', 'application/octet-stream'],
    ['noext', '', 'application/octet-stream'],
  ]
  for (const [name, browser, declared] of cases) {
    test(`${JSON.stringify(name)} declared by the browser as ${JSON.stringify(browser)}`, () => {
      expect(attachmentContentType(name, browser)).toBe(declared)
    })
  }

  test('images are the four raster types; SVG is never taken', () => {
    expect(ATTACHMENT_CONTENT_TYPES.filter(isAttachmentImageType)).toEqual(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
    expect((ATTACHMENT_CONTENT_TYPES as readonly string[]).includes('image/svg+xml')).toBe(false)
  })
})

describe('attachment URLs', () => {
  test('the URL a document writes, and its ids back', () => {
    const url = attachmentUrl(ORG, ID)
    expect(url).toBe(`/api/v1/orgs/${ORG}/attachments/${ID}`)
    expect(parseAttachmentUrl(url)).toEqual({ orgId: ORG, attachmentId: ID })
  })

  test('anything else is not an attachment URL', () => {
    for (const src of [
      `https://example.com/api/v1/orgs/${ORG}/attachments/${ID}`,
      `//example.com/api/v1/orgs/${ORG}/attachments/${ID}`,
      `/api/v1/orgs/${ORG}/attachments/${ID}/info`,
      `/api/v1/orgs/${ORG}/attachments/${ID}?x=1`,
      `/api/v1/orgs/${ORG}/attachments/../${ID}`,
      `/api/v1/orgs/${ORG.toUpperCase()}/attachments/${ID}`,
      `/api/v1/orgs/${ORG}/file-transfers/${ID}`,
      'data:image/png;base64,AAAA',
      'javascript:alert(1)',
      '',
    ]) {
      expect({ src, parsed: parseAttachmentUrl(src) }).toEqual({ src, parsed: null })
    }
  })
})

describe('the create request', () => {
  const ok = { targetType: 'document' as const, targetId: ID, name: 'diagram.png', contentType: 'image/png', sizeBytes: 1024, sha256: SHA }

  test('a whole request parses', () => {
    expect(CreateAttachmentRequest.parse(ok)).toEqual(ok)
    expect(CreateAttachmentRequest.parse({ ...ok, targetType: 'work_item', name: 'server.log', contentType: 'text/plain' }).targetType).toBe('work_item')
    // TST-1.2: a test case takes files as a work item does, 20 of them
    expect(CreateAttachmentRequest.parse({ ...ok, targetType: 'test_case', name: 'steps.pdf', contentType: 'application/pdf' }).targetType).toBe('test_case')
    expect(ATTACHMENT_LIMITS.perTestCase).toBe(20)
  })

  test('TST-3.2: an execution of a test run takes evidence: a work item\'s types and MP4 or WebM videos, never HTML or SVG; 10 files', () => {
    expect(ATTACHMENT_TARGET_TYPES).toEqual(['document', 'comment', 'work_item', 'test_case', 'test_execution', 'test_bug', 'control_proof', 'closing_point', 'program_screen'])
    expect(CreateAttachmentRequest.parse({ ...ok, targetType: 'test_execution', name: 'failure.webm', contentType: 'video/webm', sizeBytes: 50 * 1024 * 1024 }).targetType).toBe('test_execution')
    expect([...ATTACHMENT_EVIDENCE_TYPES]).toEqual([...ATTACHMENT_CONTENT_TYPES, 'video/mp4', 'video/webm'])
    for (const type of ['image/png', 'application/pdf', 'text/plain', 'video/mp4', 'video/webm']) expect({ type, ok: isEvidenceAttachmentType(type) }).toEqual({ type, ok: true })
    for (const type of ['text/html', 'image/svg+xml', 'video/quicktime', 'video/x-msvideo', 'application/x-msdownload', 'application/octet-stream', '']) {
      expect({ type, ok: isEvidenceAttachmentType(type) }).toEqual({ type, ok: false })
    }
    // one video limit for documents and evidence
    expect(attachmentMaxBytes('video/webm')).toBe(ATTACHMENT_LIMITS.maxVideoBytes)
    expect(attachmentMaxBytes('image/png')).toBe(ATTACHMENT_LIMITS.maxBytes)
    expect(ATTACHMENT_LIMITS.perTestExecution).toBe(10)
  })

  test('names: 1 to 200 characters, no control character or line break', () => {
    expect(AttachmentName.safeParse('a'.repeat(ATTACHMENT_LIMITS.nameChars)).success).toBe(true)
    expect(AttachmentName.safeParse('Screen Shot 2026-12-03 at 10.15.00 (Grüße 東京).png').success).toBe(true)
    for (const name of ['', 'a'.repeat(201), 'a\nb.png', 'a\rb.png', 'tab\t.png', 'nul\u0000.png', 'del\u007f.png', 'c1\u0085.png', 'ls .png', 'ps .png']) {
      expect({ name, ok: AttachmentName.safeParse(name).success }).toEqual({ name, ok: false })
    }
  })

  test('strict: no unknown field, a known target type, a whole positive size, a lower-case media type, a SHA-256', () => {
    const bad: Array<Record<string, unknown>> = [
      { ...ok, extra: 1 },
      { ...ok, targetType: 'project' },
      { ...ok, targetType: 'test_run' },
      { ...ok, targetId: 'not-an-id' },
      { ...ok, sizeBytes: 0 },
      { ...ok, sizeBytes: -1 },
      { ...ok, sizeBytes: 1.5 },
      { ...ok, sizeBytes: '1024' },
      { ...ok, contentType: 'Image/PNG' },
      { ...ok, contentType: 'image/png; charset=binary' },
      { ...ok, contentType: 'png' },
      { ...ok, sha256: 'A'.repeat(64) },
      { ...ok, sha256: 'a'.repeat(63) },
      Object.fromEntries(Object.entries(ok).filter(([k]) => k !== 'sha256')),
    ]
    for (const body of bad) {
      expect({ body, ok: CreateAttachmentRequest.safeParse(body).success }).toEqual({ body, ok: false })
    }
    // the size limit is the server's (413 with details.maxBytes), not the schema's
    expect(CreateAttachmentRequest.safeParse({ ...ok, sizeBytes: ATTACHMENT_LIMITS.maxBytes + 1 }).success).toBe(true)
  })
})

describe('attachment routes', () => {
  test('six organisation routes of a session, in the route table', () => {
    expect(Object.keys(SPECS_ATTACHMENT_ROUTES).sort()).toEqual([
      'specs.attachments.create',
      'specs.attachments.delete',
      'specs.attachments.html',
      'specs.attachments.info',
      'specs.attachments.listForItem',
      'specs.attachments.read',
    ])
    for (const r of Object.values(SPECS_ATTACHMENT_ROUTES)) {
      expect(ROUTES[r.id]).toBe(r)
      expect({ id: r.id, scope: r.scope, auth: r.auth, org: r.path.startsWith('/api/v1/orgs/:orgId/') }).toEqual({ id: r.id, scope: 'org', auth: 'session', org: true })
    }
  })

  test('create is a 201 that keeps its answer for a retried key; read redirects; delete answers 204', () => {
    const create = SPECS_ATTACHMENT_ROUTES['specs.attachments.create']
    expect({ method: create.method, status: create.status, idempotency: create.idempotency }).toEqual({ method: 'POST', status: 201, idempotency: 'supported' })
    const read = SPECS_ATTACHMENT_ROUTES['specs.attachments.read']
    expect({ method: read.method, status: read.status, response: read.response }).toEqual({ method: 'GET', status: 302, response: { kind: 'redirect' } })
    const del = SPECS_ATTACHMENT_ROUTES['specs.attachments.delete']
    expect({ method: del.method, status: del.status }).toEqual({ method: 'DELETE', status: 204 })
  })

  test('EDT-3: a prototype is read as JSON (never as a page of the app), with what it tries to reach', () => {
    const html = SPECS_ATTACHMENT_ROUTES['specs.attachments.html']
    expect({ method: html.method, path: html.path }).toEqual({ method: 'GET', path: '/api/v1/orgs/:orgId/attachments/:attachmentId/html' })
    expect(AttachmentHtml.parse({ id: ID, html: '<button>Pay</button>', reaches: ['cdn.example.com', 'fetch()'] }).reaches).toEqual(['cdn.example.com', 'fetch()'])
    expect(AttachmentHtml.safeParse({ id: ID, html: 'x'.repeat(ATTACHMENT_LIMITS.maxHtmlBytes + 1), reaches: [] }).success).toBe(false)
    expect(AttachmentHtml.safeParse({ id: ID, html: '', reaches: Array.from({ length: 11 }, (_, i) => `h${i}`) }).success).toBe(false)
  })

  test('the item list takes a key or an id', () => {
    const params = SPECS_ATTACHMENT_ROUTES['specs.attachments.listForItem'].params
    expect(params.safeParse({ orgId: ORG, key: 'SPEC-12' }).success).toBe(true)
    expect(params.safeParse({ orgId: ORG, key: ID }).success).toBe(true)
    for (const key of ['spec-12', 'SPEC-0', '../x', '']) expect({ key, ok: params.safeParse({ orgId: ORG, key }).success }).toEqual({ key, ok: false })
  })
})
