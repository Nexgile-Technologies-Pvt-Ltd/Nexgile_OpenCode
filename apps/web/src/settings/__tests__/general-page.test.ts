/**
 * WEB-07 step 2: the General page's rules. Owners and admins edit the name and URL name (others read them), owners
 * transfer and delete, everyone leaves; only what changed is sent; a taken or reserved URL name is worded under its
 * field; after a delete `/welcome` names the organisation and, when OPS-07's `hardDeleteAfter` is in the answer,
 * until when it can be restored, in the person's time zone.
 */
import { describe, expect, test } from 'bun:test'
import { ORG_ROLES, PlatformApiError } from '@nexgile/platform-client'
import { deletedNoticeOf, deletedWelcomePath } from '../deleted-notice'
import { formatDate, formatDateTime, formatShortDateTime } from '../format'
import { checkGeneral, generalControls, generalProblem } from '../pages/general-model'

const saved = { name: 'Acme Dev', slug: 'acme-dev' }

describe('controls per role', () => {
  test('edit: owner and admin; transfer and delete: owner; leave: everyone', () => {
    expect(ORG_ROLES.map(role => [role, generalControls({ role })])).toEqual([
      ['owner', { canEdit: true, canTransfer: true, canDelete: true, canLeave: true }],
      ['admin', { canEdit: true, canTransfer: false, canDelete: false, canLeave: true }],
      ['editor', { canEdit: false, canTransfer: false, canDelete: false, canLeave: true }],
      ['viewer', { canEdit: false, canTransfer: false, canDelete: false, canLeave: true }],
    ])
  })

  test('a personal space offers none of them, to its owner either (ADR 0014)', () => {
    for (const role of ORG_ROLES) expect([role, generalControls({ role }, true)]).toEqual([role, { canEdit: false, canTransfer: false, canDelete: false, canLeave: false }])
  })
})

describe('checkGeneral', () => {
  test('nothing changed: no body', () => {
    expect(checkGeneral(saved, saved)).toEqual({ faults: {}, body: null })
    // Spaces around the same name are not a change
    expect(checkGeneral({ name: '  Acme Dev ', slug: 'acme-dev' }, saved)).toEqual({ faults: {}, body: null })
  })

  test('only what changed is sent, the name trimmed', () => {
    expect(checkGeneral({ name: ' Acme Labs ', slug: 'acme-dev' }, saved).body).toEqual({ name: 'Acme Labs' })
    expect(checkGeneral({ name: 'Acme Dev', slug: 'acme-labs' }, saved).body).toEqual({ slug: 'acme-labs' })
    expect(checkGeneral({ name: 'Acme Labs', slug: 'acme-labs' }, saved).body).toEqual({ name: 'Acme Labs', slug: 'acme-labs' })
  })

  test('WEB-03\'s field rules: required, at most 80 characters, no control characters, the slug shape', () => {
    expect(checkGeneral({ name: '', slug: 'acme-dev' }, saved).faults).toEqual({ name: 'required' })
    expect(checkGeneral({ name: 'x'.repeat(81), slug: 'acme-dev' }, saved).faults).toEqual({ name: 'tooLong' })
    expect(checkGeneral({ name: 'x'.repeat(80), slug: 'acme-dev' }, saved).faults).toEqual({})
    expect(checkGeneral({ name: 'Acme\u0007Dev', slug: 'acme-dev' }, saved).faults).toEqual({ name: 'invalid' })
    expect(checkGeneral({ name: 'Acme', slug: '' }, saved).faults).toEqual({ slug: 'required' })
    for (const slug of ['Acme', 'ac', '-acme', 'acme-', 'ac me', 'a'.repeat(41)]) expect(checkGeneral({ name: 'Acme', slug }, saved).faults).toEqual({ slug: 'invalid' })
  })

  test('a name of emoji and other scripts counts characters, not bytes', () => {
    expect(checkGeneral({ name: 'Équipe été 🚀', slug: 'acme-dev' }, saved)).toEqual({ faults: {}, body: { name: 'Équipe été 🚀' } })
  })
})

describe('generalProblem', () => {
  const error = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code: code as never, message: code, requestId: 'req_1', details })

  test('a taken URL name goes under the URL name field', () => {
    expect(generalProblem(error(409, 'conflict', { reason: 'slug_taken' }))).toEqual({ key: 'web.orgs.create.slugTaken', field: 'slug' })
  })

  test('a reserved URL name (the server\'s or the client\'s schema check) goes under the field', () => {
    expect(generalProblem(error(400, 'validation_failed', [{ path: 'body.slug', message: 'this slug is reserved' }]))).toEqual({ key: 'web.orgs.create.slugReserved', field: 'slug' })
    expect(generalProblem(error(400, 'validation_failed', [{ path: 'body.name', message: 'bad' }]))).toEqual({ key: 'web.orgs.create.nameInvalid', field: 'name' })
  })

  test('the rest: the settings words, above the button', () => {
    expect(generalProblem(error(403, 'forbidden'))).toMatchObject({ key: 'web.settings.notAllowed' })
    expect(generalProblem(error(409, 'conflict', { reason: 'already_owner' }))).toEqual({ key: 'web.settings.general.alreadyOwner' })
    expect(generalProblem(error(409, 'conflict', { reason: 'last_owner' }))).toEqual({ key: 'web.settings.members.lastOwner' })
  })
})

describe('after a delete', () => {
  test('without hardDeleteAfter: /welcome with the name only', () => {
    const path = deletedWelcomePath('Acme Dev', { deletedAt: '2026-12-01T10:00:00.000Z' })
    expect(path).toBe('/welcome?orgDeleted=Acme+Dev')
    expect(deletedNoticeOf(path.slice('/welcome'.length))).toEqual({ name: 'Acme Dev', restoreUntil: null })
  })

  test('with OPS-07\'s hardDeleteAfter: the date travels too', () => {
    const path = deletedWelcomePath('Acme & Co', { deletedAt: '2026-12-01T10:00:00.000Z', hardDeleteAfter: '2026-12-31T10:00:00.000Z' })
    const notice = deletedNoticeOf(new URL(path, 'http://x').search)
    expect(notice?.name).toBe('Acme & Co')
    expect(notice?.restoreUntil?.toISOString()).toBe('2026-12-31T10:00:00.000Z')
  })

  test('a hardDeleteAfter that is no date is left out', () => {
    expect(deletedWelcomePath('A', { hardDeleteAfter: 'soon' })).toBe('/welcome?orgDeleted=A')
    expect(deletedWelcomePath('A', { hardDeleteAfter: 42 })).toBe('/welcome?orgDeleted=A')
  })

  test('/welcome without the query shows nothing; a forged long name is cut to 80 characters', () => {
    expect(deletedNoticeOf('')).toBeNull()
    expect(deletedNoticeOf('?other=1')).toBeNull()
    expect(deletedNoticeOf(`?orgDeleted=${'x'.repeat(500)}`)?.name).toHaveLength(80)
    expect(deletedNoticeOf('?orgDeleted=A&restoreUntil=nope')).toEqual({ name: 'A', restoreUntil: null })
  })

  test('the restore date is shown in the person\'s time zone', () => {
    const at = new Date('2026-12-31T23:30:00.000Z')
    expect(formatDateTime(at, 'en-GB', 'UTC')).toContain('31 December 2026')
    expect(formatDateTime(at, 'en-GB', 'Asia/Kolkata')).toContain('1 January 2027')
    expect(formatDateTime(at, 'en-GB', 'Asia/Kolkata')).toContain('05:00')
  })

  test('an unknown locale falls back to English; a bad date gives null', () => {
    expect(formatDate('2026-12-01T00:00:00.000Z', 'zz-invalid-locale-$$', 'UTC')).toContain('2026')
    expect(formatDate('not a date', 'en')).toBeNull()
  })

  test('the formatters kept between calls never mix languages, styles or time zones', () => {
    const iso = '2026-12-31T23:30:00.000Z'
    // The words between date and time come from the ICU data: Bun on Linux writes "31 Dec 2026, 23:30", and on macOS,
    // with the system's ICU, "31 Dec 2026 at 23:30" (DSK-12). A new formatter with the same options is the reference.
    const shortDateTime = (locale: string, timeZone: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(iso))
    for (let i = 0; i < 2; i++) {
      expect(formatShortDateTime(iso, 'en-GB', 'UTC')).toBe(shortDateTime('en-GB', 'UTC'))
      expect(formatShortDateTime(iso, 'en-GB', 'UTC')).toMatch(/^31 Dec 2026\b.*\b23:30$/)
      expect(formatShortDateTime(iso, 'en-GB', 'Asia/Kolkata')).toBe(shortDateTime('en-GB', 'Asia/Kolkata'))
      expect(formatShortDateTime(iso, 'en-GB', 'Asia/Kolkata')).toMatch(/^1 Jan 2027\b.*\b05:00$/)
      expect(formatShortDateTime(iso, 'de-DE', 'UTC')).toBe(shortDateTime('de-DE', 'UTC'))
      expect(formatShortDateTime(iso, 'de-DE', 'UTC')).toMatch(/^31\.12\.2026\b.*\b23:30$/)
      expect(formatDate(iso, 'en-GB', 'UTC')).toBe('31 Dec 2026')
    }
  })
})
