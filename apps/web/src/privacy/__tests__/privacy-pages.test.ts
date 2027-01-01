/**
 * OPS-07's web rules beside the exports store: the words for each refusal (a sole owner's organisations listed, a
 * recent sign-in asked for, a restore too late or not an owner's), the signed-out page's note after an account
 * deletion (shown once, the date in the person's time zone), the restore address of a deleted organisation (from the
 * email's fragment into the query, so a sign-in keeps it), and the page and tab registrations.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type PlatformErrorCode } from '@nexgile/platform-client'
import { ACCOUNT_TABS, accountTabOf } from '../../account/AccountLayout'
import { orgSettingsRegistry } from '../../settings/pages'
import { pageAllowed, pageOrder, PENDING_PAGES } from '../../settings/registry'
import { currentReturnTo } from '../../shell/return-to'
import { accountDeletedNoticeOf, accountDeletedPath, withoutAccountDeleted } from '../account-deleted'
import { deleteAccountProblem, exportProblem, restoreProblem, soleOwnerOrgs } from '../privacy-errors'
import { restorePagePath, restoreTargetOf, withRestoreInQuery } from '../restore-target'

const ORG = '0d9b8f6e-3c1a-4b7e-9f20-5a6c7d8e9f01'

function apiError(status: number, code: PlatformErrorCode, details?: unknown, requestId?: string) {
  return new PlatformApiError({ status, code, message: 'refused', routeId: 'me.delete', ...(details !== undefined ? { details } : {}), ...(requestId ? { requestId } : {}) })
}

const join = (names: string[]) => names.join(' + ')

describe('deleteAccountProblem', () => {
  test('409 sole_owner lists the organisations of its details, joined in the person\'s language', () => {
    const error = apiError(409, 'sole_owner', { orgs: [{ id: ORG, name: 'Acme' }, { id: '1d9b8f6e-3c1a-4b7e-9f20-5a6c7d8e9f01', name: 'Globex' }] })
    expect(soleOwnerOrgs(error)).toEqual(['Acme', 'Globex'])
    expect(deleteAccountProblem(error, join)).toEqual({ key: 'web.privacy.delete.soleOwner', values: { orgs: 'Acme + Globex' } })
  })

  test('a recent sign-in is asked for in words; any other 401 is the session\'s alone', () => {
    expect(deleteAccountProblem(apiError(401, 'reauth_required', { signInUrl: '/api/v1/auth/sign-in?prompt=login' }), join)).toEqual({ key: 'web.privacy.reauthRequired' })
    expect(deleteAccountProblem(apiError(401, 'unauthenticated'), join)).toMatchObject({ silent: true })
  })

  test('a 409 without readable details, a 429, an outage', () => {
    expect(deleteAccountProblem(apiError(409, 'sole_owner', { orgs: 'nope' }, 'req_9'), join)).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req_9' } })
    expect(deleteAccountProblem(new PlatformApiError({ status: 429, code: 'rate_limited', message: 'slow', routeId: 'me.delete', retryAfterSeconds: 12 }), join)).toEqual({ key: 'web.common.rateLimited', values: { seconds: 12 } })
    expect(deleteAccountProblem(new PlatformApiError({ status: 0, code: 'network', message: 'offline', routeId: 'me.delete' }), join)).toEqual({ key: 'cloud.common.offline' })
    expect(deleteAccountProblem(new Error('odd'), join)).toEqual({ key: 'web.common.unexpected' })
  })
})

describe('restoreProblem', () => {
  test('410 gone: too late; 403 and 404 alike: not an owner of a deleted organisation; reauth asked for', () => {
    expect(restoreProblem(apiError(410, 'gone'))).toEqual({ key: 'web.privacy.restore.gone' })
    expect(restoreProblem(apiError(403, 'forbidden'))).toEqual({ key: 'web.privacy.restore.notAllowed' })
    expect(restoreProblem(apiError(404, 'not_found'))).toEqual({ key: 'web.privacy.restore.notAllowed' })
    expect(restoreProblem(apiError(401, 'reauth_required'))).toEqual({ key: 'web.privacy.reauthRequired' })
    expect(restoreProblem(apiError(500, 'internal', undefined, 'req_r'))).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req_r' } })
  })
})

describe('exportProblem', () => {
  test('a 429 on start is the daily limit; elsewhere the wait; a 403 is not allowed; a 404 on download is expired', () => {
    const limited = new PlatformApiError({ status: 429, code: 'rate_limited', message: 'slow', routeId: 'x', retryAfterSeconds: 30 })
    expect(exportProblem(limited, 'start', 5)).toEqual({ key: 'web.privacy.export.limit', values: { max: 5 } })
    expect(exportProblem(limited, 'download')).toEqual({ key: 'web.common.rateLimited', values: { seconds: 30 } })
    expect(exportProblem(limited, 'load')).toEqual({ key: 'web.common.rateLimited', values: { seconds: 30 } })
    expect(exportProblem(apiError(403, 'forbidden'), 'start')).toEqual({ key: 'web.privacy.export.notAllowed' })
    expect(exportProblem(apiError(404, 'not_found'), 'download')).toEqual({ key: 'web.privacy.export.expired' })
    expect(exportProblem(apiError(500, 'internal'), 'load')).toEqual({ key: 'web.privacy.export.loadFailed' })
  })
})

describe('after an account deletion, /sign-in says so once', () => {
  test('the path carries hardDeleteAfter; the notice reads it back; the address loses it and keeps the rest', () => {
    const path = accountDeletedPath('2026-12-09T10:00:00.000Z')
    expect(path).toBe('/sign-in?accountDeleted=2026-12-09T10%3A00%3A00.000Z')
    expect(accountDeletedNoticeOf(path.slice('/sign-in'.length))).toEqual({ until: new Date('2026-12-09T10:00:00.000Z') })
    expect(withoutAccountDeleted('?accountDeleted=2026-12-09T10%3A00%3A00.000Z')).toBe('/sign-in')
    expect(withoutAccountDeleted('?accountDeleted=1&returnTo=%2Fo%2Facme')).toBe('/sign-in?returnTo=%2Fo%2Facme')
  })

  test('no date, or a date that does not parse: the notice without a date; no parameter: no notice', () => {
    expect(accountDeletedPath('not a date')).toBe('/sign-in?accountDeleted=1')
    expect(accountDeletedNoticeOf('?accountDeleted=1')).toEqual({ until: null })
    expect(accountDeletedNoticeOf('?accountDeleted=12')).toEqual({ until: null })
    expect(accountDeletedNoticeOf('?returnTo=%2F')).toBeNull()
  })
})

describe('the restore address of a deleted organisation', () => {
  test('the email\'s fragment or the query, on the data page only, with an organisation id', () => {
    expect(restoreTargetOf({ pathname: '/o/acme/settings/data', search: '', hash: `#restore=${ORG}` })).toEqual({ slug: 'acme', orgId: ORG, fromHash: true })
    expect(restoreTargetOf({ pathname: '/o/acme/settings/data', search: `?restore=${ORG.toUpperCase()}`, hash: '' })).toEqual({ slug: 'acme', orgId: ORG, fromHash: false })
    expect(restoreTargetOf({ pathname: '/o/caf%C3%A9/settings/data/', search: `?restore=${ORG}`, hash: '' })?.slug).toBe('café')
    for (const location of [
      { pathname: '/o/acme/settings/general', search: '', hash: `#restore=${ORG}` },
      { pathname: '/o/acme/settings/data', search: '', hash: '#restore=not-an-id' },
      { pathname: '/o/acme/settings/data', search: '?restore=', hash: '' },
      { pathname: '/o/%E0%A4%A/settings/data', search: `?restore=${ORG}`, hash: '' },
      { pathname: '/o/acme/settings/data', search: '', hash: '' },
    ]) expect(restoreTargetOf(location)).toBeNull()
  })

  test('the sign-in guard\'s returnTo keeps the id in the query; any other fragment is still dropped', () => {
    expect(currentReturnTo(withRestoreInQuery({ pathname: '/o/acme/settings/data', search: '', hash: `#restore=${ORG}` }))).toBe(`/o/acme/settings/data?restore=${ORG}`)
    expect(currentReturnTo(withRestoreInQuery({ pathname: '/o/acme/settings/data', search: '?x=1', hash: `#restore=${ORG}` }))).toBe(`/o/acme/settings/data?x=1&restore=${ORG}`)
    expect(currentReturnTo(withRestoreInQuery({ pathname: '/invite', search: '', hash: '#token=secret' }))).toBe('/invite')
    expect(restorePagePath('acme', ORG.toUpperCase())).toBe(`/o/acme/settings/data?restore=${ORG}`)
  })
})

describe('registrations', () => {
  test('the account tab "privacy" (Data and privacy) is shown and opens its page', () => {
    expect(ACCOUNT_TABS.find(tab => tab.id === 'privacy')?.labelKey).toBe('web.account.tabs.privacy')
    expect(accountTabOf('privacy')?.id).toBe('privacy')
  })

  test('the organisation settings page "data": order 15, owners and admins (org.export), no longer pending', () => {
    const page = orgSettingsRegistry.page('data')!
    expect(page).toMatchObject({ id: 'data', titleKey: 'web.privacy.org.title', action: 'org.export' })
    expect(pageOrder(page)).toBe(15)
    expect((['owner', 'admin', 'editor', 'viewer'] as const).filter(role => pageAllowed(page, { role }))).toEqual(['owner', 'admin'])
    expect('data' in PENDING_PAGES).toBe(false)
  })
})
