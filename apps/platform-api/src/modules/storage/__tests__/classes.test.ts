/** The object class registry (PLT-17 step 4): every class is complete and within the launch limits. */
import { describe, expect, test } from 'bun:test'
import type { RequestContext } from '../../../http/context.ts'
import {
  acceptsType,
  creatorOnly,
  expiryOf,
  MAX_BROWSER_UPLOAD_BYTES,
  MEDIA_TYPE,
  mediaTypeOf,
  OBJECT_CLASS_NAMES,
  OBJECT_CLASSES,
  objectClassesFor,
  ownerOnly,
  type ObjectRow,
} from '../classes.ts'
import { BUCKET_NAMES } from '../object-store.ts'

const ME = '0195d8a4-6c1e-7a00-8000-0000000000a1'
const OTHER = '0195d8a4-6c1e-7a00-8000-0000000000b2'
const ctxOf = (principal: RequestContext['principal']) => ({ principal }) as RequestContext
const row = (o: Partial<ObjectRow>): ObjectRow =>
  ({ id: '0195d8a4-6c1e-7a00-8000-000000000001', orgId: null, ownerUserId: null, createdBy: null, class: 'dev_demo', state: 'ready', ...o }) as ObjectRow

/** An issue of the platform plan (`OPS-07`) or of the Specs plan, a story or one of its tasks (`TST-7`, `AGT-4.2`). */
const OWNER = /^[A-Z]{2,4}-\d{1,2}(\.\d{1,2})?$/

describe('every class', () => {
  test("an owner is an issue's ID of either plan", () => {
    for (const id of ['OPS-07', 'SPC-17', 'TST-7', 'AGT-4.2', 'GRN-12.10']) expect(id).toMatch(OWNER)
    for (const id of ['agt-4.2', 'AGT4.2', 'AGT-4.', 'AGT-4.2.1', 'AGT-123', 'A-1', 'AGT-4.2 ', '']) expect(id).not.toMatch(OWNER)
  })

  test('has a name of a-z and _, a known bucket, an owner, a read rule and sane limits', () => {
    expect(Object.keys(OBJECT_CLASSES).sort()).toEqual([...OBJECT_CLASS_NAMES].sort())
    for (const [name, spec] of Object.entries(OBJECT_CLASSES)) {
      expect(name).toMatch(/^[a-z_]{1,40}$/)
      expect(BUCKET_NAMES).toContain(spec.bucket)
      expect(spec.owner).toMatch(OWNER)
      expect(typeof spec.canRead).toBe('function')
      expect(Number.isInteger(spec.maxBytes) && spec.maxBytes > 0).toBe(true)
      // One signed PUT takes so much; what goes in parts may be larger
      if (spec.uploadedBy !== 'server' && !spec.goesOnHours) expect(spec.maxBytes).toBeLessThanOrEqual(MAX_BROWSER_UPLOAD_BYTES)
      if (spec.contentTypes !== 'any') {
        expect(spec.contentTypes.length).toBeGreaterThan(0)
        for (const t of spec.contentTypes) expect(t).toMatch(MEDIA_TYPE)
      }
      if (spec.retentionDays !== null) expect(Number.isInteger(spec.retentionDays) && spec.retentionDays > 0).toBe(true)
      if (spec.downloadLinkSeconds !== undefined) expect(spec.downloadLinkSeconds).toBeLessThanOrEqual(7 * 86_400)
    }
  })

  test('exports live in the exports bucket, do not count, and keep their links 24 hours', () => {
    for (const name of ['export', 'personal_export'] as const) {
      expect(OBJECT_CLASSES[name]).toMatchObject({ bucket: 'exports', uploadedBy: 'server', retentionDays: 7, countsTowardQuota: false, downloadLinkSeconds: 86_400 })
    }
  })

  test('dev_demo exists only in development and test', () => {
    expect(Object.keys(objectClassesFor('development'))).toContain('dev_demo')
    expect(Object.keys(objectClassesFor('test'))).toContain('dev_demo')
    for (const env of ['staging', 'production'] as const) {
      expect(Object.keys(objectClassesFor(env))).not.toContain('dev_demo')
      expect(Object.keys(objectClassesFor(env))).toContain('export')
    }
  })
})

describe('read rules', () => {
  test('creatorOnly admits only the person who created the object', async () => {
    const o = row({ createdBy: ME })
    expect(await creatorOnly(ctxOf({ kind: 'user', userId: ME, sessionId: 's' }), o)).toBe(true)
    expect(await creatorOnly(ctxOf({ kind: 'user', userId: OTHER, sessionId: 's' }), o)).toBe(false)
    expect(await creatorOnly(ctxOf({ kind: 'anonymous' }), o)).toBe(false)
    expect(await creatorOnly(ctxOf({ kind: 'user', userId: ME, sessionId: 's' }), row({ createdBy: null }))).toBe(false)
  })

  test('ownerOnly admits only the person a personal export belongs to', async () => {
    const o = row({ class: 'personal_export', ownerUserId: ME, createdBy: OTHER })
    expect(await ownerOnly(ctxOf({ kind: 'user', userId: ME, sessionId: 's' }), o)).toBe(true)
    expect(await ownerOnly(ctxOf({ kind: 'user', userId: OTHER, sessionId: 's' }), o)).toBe(false)
    expect(await ownerOnly(ctxOf({ kind: 'operator', name: 'ops' }), o)).toBe(false)
  })
})

describe('content types and expiry', () => {
  test('mediaTypeOf drops parameters and case, and refuses what is not a media type', () => {
    expect(mediaTypeOf('Text/Plain; charset=UTF-8')).toBe('text/plain')
    expect(mediaTypeOf('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    for (const bad of ['', 'text', 'text/', '/plain', 'text/plain/x', 'te xt/plain', null, undefined]) expect(mediaTypeOf(bad as string)).toBeNull()
  })

  test('acceptsType: a list or any', () => {
    expect(acceptsType({ contentTypes: ['text/plain'] }, 'text/plain')).toBe(true)
    expect(acceptsType({ contentTypes: ['text/plain'] }, 'text/html')).toBe(false)
    expect(acceptsType({ contentTypes: 'any' }, 'application/octet-stream')).toBe(true)
  })

  test('expiryOf: creation plus the retention days, or never', () => {
    const at = new Date('2026-11-30T10:00:00.000Z')
    expect(expiryOf({ retentionDays: 7 }, at)?.toISOString()).toBe('2026-12-07T10:00:00.000Z')
    expect(expiryOf({ retentionDays: null }, at)).toBeNull()
  })
})
