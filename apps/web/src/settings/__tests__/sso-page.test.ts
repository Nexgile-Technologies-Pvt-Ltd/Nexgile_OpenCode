/**
 * PLT-18 step 9: the rules of the single sign-on settings page (`sso-model.ts`). The buttons of each provider state,
 * when enforcement can be turned on (the server's 409 reasons), the test result that brings the owner back
 * (`?test=…`), the new provider form and its body (checked against the route's own schema), the session lifetime,
 * and the words for PLT-18's refusals. Every key the page can show is in en.json.
 */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { CreateSsoProviderBody, UpdateSsoProviderBody, UpdateSsoSettingsBody, PlatformApiError, SIGN_IN_ERRORS, type PlatformErrorCode, type SsoProvider } from '@nexgile/platform-client'
import {
  activeProviderOf,
  createBody,
  DOMAIN_STATE_KEYS,
  draftFaults,
  EMPTY_DRAFT,
  enforcementBlocker,
  enforcementState,
  ENFORCEMENT_STATE_KEYS,
  GROUP_FAULT_KEYS,
  groupFaults,
  groupsToOffer,
  metadataProblem,
  providerActions,
  PROVIDER_STATE_KEYS,
  secretBody,
  secretFault,
  secretState,
  SESSION_HOURS_MAX,
  SESSION_HOURS_MIN,
  sessionHours,
  settingsChanges,
  settingsDraft,
  SSO_CONFLICT_KEYS,
  ssoProblem,
  TEST_FAILURE_REASONS,
  testFailureKey,
  testOutcomeFromQuery,
  testStartProblem,
  testSucceededKey,
  withoutTestReturn,
} from '../pages/sso-model'

const keys = en as Record<string, string>

function provider(state: SsoProvider['state'], id = `00000000-0000-4000-8000-00000000000${state.length}`): SsoProvider {
  return { id, state, kind: 'oidc' } as SsoProvider
}

function apiError(status: number, code: PlatformErrorCode, details?: unknown) {
  return new PlatformApiError({ status, code, message: `${code} (test)`, routeId: 'sso.settings.update', ...(details === undefined ? {} : { details }) })
}

describe('providerActions', () => {
  test('a draft is tested or removed; a tested one is activated only while no other is active', () => {
    expect(providerActions(provider('draft'), false)).toEqual(['test', 'secret', 'remove'])
    expect(providerActions(provider('tested'), false)).toEqual(['test', 'activate', 'secret', 'remove'])
    expect(providerActions(provider('tested'), true)).toEqual(['test', 'secret', 'remove'])
  })

  test('a SAML one takes new metadata, also while it is on, because its certificates expire; not once it is off', () => {
    const saml = (state: SsoProvider['state']) => ({ ...provider(state), kind: 'saml' as const })
    expect(providerActions(saml('draft'), false)).toEqual(['test', 'metadata', 'remove'])
    expect(providerActions(saml('tested'), false)).toEqual(['test', 'activate', 'metadata', 'remove'])
    expect(providerActions(saml('active'), false)).toEqual(['test', 'metadata', 'disable', 'remove'])
    expect(providerActions(saml('disabled'), false)).toEqual(['remove'])
    expect(metadataProblem(ssoProblem(apiError(409, 'conflict', { reason: 'provider_active' })))).toEqual({ key: 'web.sso.conflict.metadata_active' })
    expect(metadataProblem(ssoProblem(apiError(403, 'forbidden')))).toMatchObject({ key: 'web.settings.notAllowed' })
    expect(keys['web.sso.conflict.metadata_active']).toBeString()
  })

  test('the active one is tested again, disabled or removed; a disabled one is only removed', () => {
    expect(providerActions(provider('active'), false)).toEqual(['test', 'secret', 'disable', 'remove'])
    expect(providerActions(provider('disabled'), true)).toEqual(['remove'])
  })
})

describe('enforcementBlocker', () => {
  test('needs an active provider, then a verified domain (a pending or lapsed one does not count)', () => {
    const active = provider('active')
    expect(activeProviderOf([provider('tested'), active])).toBe(active)
    expect(activeProviderOf([provider('tested')])).toBeNull()
    expect(enforcementBlocker([provider('tested')], [{ state: 'verified' }])).toBe('no_active_provider')
    expect(enforcementBlocker([active], [])).toBe('no_verified_domain')
    expect(enforcementBlocker([active], [{ state: 'pending' }, { state: 'lapsed' }])).toBe('no_verified_domain')
    expect(enforcementBlocker([active], [{ state: 'lapsed' }, { state: 'verified' }])).toBeNull()
  })
})

describe('enforcementState', () => {
  test('enforcement without a verified domain holds nobody, and the page says so', () => {
    expect(enforcementState({ enforced: false }, [{ state: 'verified' }])).toBe('off')
    expect(enforcementState({ enforced: true }, [{ state: 'lapsed' }, { state: 'verified' }])).toBe('on')
    expect(enforcementState({ enforced: true }, [{ state: 'pending' }, { state: 'lapsed' }])).toBe('on_for_nobody')
    expect(enforcementState({ enforced: true }, [])).toBe('on_for_nobody')
    for (const key of Object.values(ENFORCEMENT_STATE_KEYS)) expect(en).toHaveProperty([key])
  })
})

describe('testOutcomeFromQuery', () => {
  test('succeeded, failed with a known reason, and an unknown reason read as unknown', () => {
    expect(testOutcomeFromQuery('?test=succeeded')).toEqual({ outcome: 'succeeded' })
    expect(testOutcomeFromQuery('?test=failed&reason=signature_invalid')).toEqual({ outcome: 'failed', reason: 'signature_invalid' })
    expect(testOutcomeFromQuery('?test=failed&reason=token_invalid')).toEqual({ outcome: 'failed', reason: 'token_invalid' })
    expect(testOutcomeFromQuery('?test=failed&reason=<script>')).toEqual({ outcome: 'failed', reason: 'unknown' })
    expect(testOutcomeFromQuery('?test=failed')).toEqual({ outcome: 'failed', reason: 'unknown' })
  })

  test('no test, or another value, is null', () => {
    for (const search of ['', '?tab=providers', '?test=', '?test=maybe']) expect(testOutcomeFromQuery(search)).toBeNull()
  })

  test('is said once: the address loses it, and keeps what else it says', () => {
    const page = 'https://app.nexgile.example/o/acme/settings/sso'
    expect(withoutTestReturn(`${page}?test=succeeded`)).toBe('/o/acme/settings/sso')
    expect(withoutTestReturn(`${page}?tab=x&test=failed&reason=expired#domains`)).toBe('/o/acme/settings/sso?tab=x#domains')
    expect(withoutTestReturn(`${page}?tab=x`)).toBeNull()
  })

  test('every sign-in error and SAML check has words, and so does unknown', () => {
    for (const reason of SIGN_IN_ERRORS) expect(TEST_FAILURE_REASONS.has(reason)).toBe(true)
    for (const reason of [...TEST_FAILURE_REASONS, 'unknown']) expect(keys[testFailureKey(reason)]).toBeString()
    expect(testFailureKey('__proto__')).toBe('web.sso.testFailed.unknown')
  })
})

const NOW = Date.parse('2027-03-10T23:30:00Z')

describe('the client secret and its last day', () => {
  test('a day that is known: it goes on, ends within 30 days, or is over; on the day itself it still works', () => {
    expect([null, '2027-04-10', '2027-04-09', '2027-03-10', '2027-03-09'].map(day => secretState(day, NOW))).toEqual([null, 'ends', 'soon', 'soon', 'ended'])
  })

  test('a new one, a new one with its day, or only the day; nothing at all and a day that is over are refused', () => {
    expect(secretFault({ secret: '', endsOn: '' }, NOW)).toBe('nothing')
    expect(secretFault({ secret: '   ', endsOn: '' }, NOW)).toBe('nothing')
    expect(secretFault({ secret: 'next', endsOn: '2027-03-09' }, NOW)).toBe('over')
    for (const draft of [{ secret: 'next', endsOn: '' }, { secret: 'next', endsOn: '2027-03-10' }, { secret: '', endsOn: '2029-03-01' }]) {
      expect(secretFault(draft, NOW)).toBeNull()
      expect(UpdateSsoProviderBody.safeParse(secretBody(draft)).success).toBe(true)
    }
    expect(secretBody({ secret: 'next', endsOn: '' })).toEqual({ oidcClientSecret: 'next' })
    expect(secretBody({ secret: '', endsOn: '2029-03-01' })).toEqual({ oidcClientSecretEndsOn: '2029-03-01' })
  })

  test('the new provider form takes the day too', () => {
    const draft = { ...EMPTY_DRAFT, displayName: 'Okta', oidcIssuer: 'https://acme.okta.example', oidcClientId: 'client-1', oidcClientSecret: 'secret', oidcClientSecretEndsOn: '2027-03-09' }
    expect(draftFaults(draft, NOW)).toEqual(['oidcClientSecretEndsOn'])
    const right = { ...draft, oidcClientSecretEndsOn: '2029-03-09' }
    expect(draftFaults(right, NOW)).toEqual([])
    expect(CreateSsoProviderBody.parse(createBody(right))).toMatchObject({ oidcClientSecretEndsOn: '2029-03-09' })
  })
})

describe('the new provider form', () => {
  const oidc = { ...EMPTY_DRAFT, displayName: ' Okta ', oidcIssuer: ' https://acme.okta.example ', oidcClientId: ' client-1 ', oidcClientSecret: ' secret ' }
  const saml = { ...EMPTY_DRAFT, kind: 'saml' as const, displayName: 'Entra ID', samlMetadataXml: '<EntityDescriptor/>' }

  test('an empty draft names every field of its protocol', () => {
    expect(draftFaults(EMPTY_DRAFT, NOW)).toEqual(['displayName', 'oidcIssuer', 'oidcClientId', 'oidcClientSecret'])
    expect(draftFaults({ ...EMPTY_DRAFT, kind: 'saml' }, NOW)).toEqual(['displayName', 'samlMetadataXml'])
  })

  test('limits: a name over 80, an issuer that is not http(s), metadata over 256 KiB', () => {
    expect(draftFaults({ ...oidc, displayName: 'x'.repeat(81) }, NOW)).toEqual(['displayName'])
    expect(draftFaults({ ...oidc, oidcIssuer: 'acme.okta.example' }, NOW)).toEqual(['oidcIssuer'])
    expect(draftFaults({ ...oidc, oidcIssuer: 'javascript:alert(1)' }, NOW)).toEqual(['oidcIssuer'])
    expect(draftFaults({ ...saml, samlMetadataXml: 'x'.repeat(262_145) }, NOW)).toEqual(['samlMetadataXml'])
    expect(draftFaults(oidc, NOW)).toEqual([])
    expect(draftFaults(saml, NOW)).toEqual([])
  })

  test("the bodies pass the route's own schema: trimmed, the secret as typed, email and name mapped", () => {
    const oidcBody = createBody(oidc)
    expect(oidcBody).toEqual({ kind: 'oidc', displayName: 'Okta', oidcIssuer: 'https://acme.okta.example', oidcClientId: 'client-1', oidcClientSecret: ' secret ', attributeMap: { email: 'email', name: 'name' } })
    expect(CreateSsoProviderBody.safeParse(oidcBody).success).toBe(true)
    const samlBody = createBody(saml)
    expect(samlBody).toEqual({ kind: 'saml', displayName: 'Entra ID', samlMetadataXml: '<EntityDescriptor/>', attributeMap: { email: 'email', name: 'name' } })
    expect(CreateSsoProviderBody.safeParse(samlBody).success).toBe(true)
  })
})

describe('sessionHours', () => {
  test(`a whole number of hours from ${SESSION_HOURS_MIN} to ${SESSION_HOURS_MAX}, else null`, () => {
    expect(sessionHours('1')).toBe(1)
    expect(sessionHours(' 24 ')).toBe(24)
    expect(sessionHours('168')).toBe(168)
    for (const value of ['', '0', '169', '1.5', '-1', '1e2', 'abc', '0024']) expect(sessionHours(value)).toBeNull()
  })
})

describe('the settings of the provider that is on (#1147)', () => {
  const active = { ...provider('active'), jitEnabled: true, defaultRole: 'viewer', sessionMaxHours: 24, attributeMap: { email: 'email', name: 'name' }, groupRoles: [{ group: 'a', role: 'editor' }] } as SsoProvider

  test('only what the owner changed is sent, so that a colleague keeps their change of something else', () => {
    const draft = settingsDraft(active)
    expect(settingsChanges(draft, active)).toBeNull()
    expect(settingsChanges({ ...draft, hours: '8' }, active)).toEqual({ sessionMaxHours: 8 })
    expect(settingsChanges({ ...draft, hours: 'x' }, active)).toBeNull()
    expect(settingsChanges({ ...draft, jit: false, role: 'editor' }, active)).toEqual({ jitEnabled: false, defaultRole: 'editor' })
    const changes = settingsChanges({ ...draft, groups: { rows: [{ group: ' a ', role: 'editor' }, { group: 'b ', role: 'admin' }], attribute: ' teams ' } }, active)
    expect(changes).toEqual({ groupRoles: [{ group: 'a', role: 'editor' }, { group: 'b', role: 'admin' }], groupsAttribute: 'teams' })
    expect(UpdateSsoSettingsBody.safeParse(changes).success).toBe(true)
    // the order says which of two groups with one role is named, so it counts
    expect(settingsChanges({ ...draft, groups: { rows: [], attribute: '' } }, active)).toEqual({ groupRoles: [] })
    // back to the usual name
    const named = { ...active, attributeMap: { ...active.attributeMap, groups: 'teams' } }
    expect(settingsDraft(named).groups.attribute).toBe('teams')
    expect(settingsChanges({ ...settingsDraft(named), groups: { rows: active.groupRoles, attribute: '  ' } }, named)).toEqual({ groupsAttribute: null })
    expect(settingsDraft(null)).toEqual({ jit: false, role: 'viewer', groups: { rows: [], attribute: '' }, hours: '24' })
  })

  test('a line without a group and the second line with one group are wrong; the server refuses the same', () => {
    const rows = [{ group: 'a', role: 'editor' as const }, { group: ' ', role: 'viewer' as const }, { group: 'a ', role: 'admin' as const }, { group: 'A', role: 'admin' as const }]
    expect(groupFaults(rows)).toEqual([null, 'missing', 'twice', null])
    expect(UpdateSsoSettingsBody.safeParse({ groupRoles: rows.filter((_, i) => i !== 1) }).success).toBe(false)
    for (const key of Object.values(GROUP_FAULT_KEYS)) expect(keys[key]).toBeString()
    expect(ssoProblem(apiError(400, 'validation_failed', [{ path: 'body.groupRoles.0.group', message: 'x' }])).key).toBe('web.sso.groups.refused')
  })

  test('the groups of the last test are offered until they have a line', () => {
    expect(groupsToOffer([{ group: ' a', role: 'editor' }], ['a', 'b'])).toEqual(['b'])
    expect(groupsToOffer([], null)).toEqual([])
    expect(groupsToOffer([], undefined)).toEqual([])
  })
})

describe('ssoProblem', () => {
  test("PLT-18's codes and conflict reasons have their own words", () => {
    expect(ssoProblem(apiError(409, 'domain_taken'))).toEqual({ key: 'cloud.errors.domainTaken' })
    expect(ssoProblem(apiError(400, 'domain_not_allowed'))).toEqual({ key: 'cloud.errors.domainNotAllowed' })
    for (const [reason, key] of Object.entries(SSO_CONFLICT_KEYS)) expect(ssoProblem(apiError(409, 'conflict', { reason }))).toEqual({ key })
    expect(ssoProblem(apiError(402, 'quota_exceeded', { limitKey: 'features.sso' }))).toEqual({ key: 'web.sso.planNeeded', usageLink: true })
  })

  test("anything else follows the settings pages' rules; sso_required is left to the session", () => {
    expect(ssoProblem(apiError(409, 'conflict', { reason: 'version_conflict_unknown' })).key).not.toStartWith('web.sso.')
    expect(ssoProblem(apiError(403, 'forbidden'))).toMatchObject({ key: 'web.settings.notAllowed', notAllowed: true })
    expect(ssoProblem(apiError(403, 'sso_required', { signInUrl: '/api/v1/auth/sso/acme' }))).toMatchObject({ silent: true })
  })

  test('a refused domain says what a domain is', () => {
    expect(ssoProblem(apiError(400, 'validation_failed', [{ path: 'body.domain', message: 'is wrong' }]))).toMatchObject({ key: 'web.sso.domains.refused' })
  })

  test('a test that worked offers to turn the provider on only where the page has that button', () => {
    expect(testSucceededKey(providerActions(provider('tested'), false))).toBe('web.sso.testSucceeded')
    expect([providerActions(provider('active'), false), providerActions(provider('tested'), true)].map(testSucceededKey)).toEqual(['web.sso.testSucceededOnly', 'web.sso.testSucceededOnly'])
  })

  test('every key the page names is in en.json', () => {
    for (const key of [...Object.values(SSO_CONFLICT_KEYS), 'web.sso.domains.refused', 'web.sso.testSucceeded', 'web.sso.testSucceededOnly', ...Object.values(DOMAIN_STATE_KEYS), ...Object.values(PROVIDER_STATE_KEYS), 'web.sso.planNeeded', 'cloud.errors.domainTaken', 'cloud.errors.domainNotAllowed', 'cloud.errors.ssoRequired']) {
      expect(keys[key]).toBeString()
    }
  })
})

describe('what the server refused of a provider', () => {
  const refused = (path: string) => apiError(400, 'validation_failed', [{ path, message: 'no' }])

  test('names the value and what it has to be, and says that an issuer did not answer when a test could not begin', () => {
    expect(ssoProblem(refused('body.oidcIssuer')).key).toBe('web.sso.providers.refused.issuer')
    for (const field of ['samlMetadataXml', 'samlSsoUrl', 'samlCertificates']) expect(ssoProblem(refused(`body.${field}`)).key).toBe('web.sso.providers.refused.metadata')
    expect(testStartProblem(refused('oidcIssuer')).key).toBe('web.sso.testFailed.provider_unavailable')
    expect(testStartProblem(apiError(409, 'conflict', { reason: 'provider_disabled' })).key).toBe(ssoProblem(apiError(409, 'conflict', { reason: 'provider_disabled' })).key)
    for (const key of ['web.sso.providers.refused.issuer', 'web.sso.providers.refused.metadata']) expect(keys[key]).toBeTruthy()
    expect(ssoProblem(refused('body.displayName')).key).toBe('web.settings.invalid')
  })
})
