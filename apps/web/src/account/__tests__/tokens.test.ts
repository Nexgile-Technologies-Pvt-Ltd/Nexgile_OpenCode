/**
 * WEB-15 step 9: the API token rules. Name and expiry checks, role-disabled scopes, the body sent, the list of one
 * organisation sorted by expiry with "Expires soon", and the fake of PLT-14's routes the tests use.
 */
import { describe, expect, test } from 'bun:test'
import { API_TOKEN_SCOPES, CreatePersonalTokenBody, CreateServiceTokenBody, STUDIO_SCOPES, type ApiToken } from '@nexgile/platform-client'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { createWebPlatformClient } from '../../shell/platform'
import { fakeFetch, IDS } from '../../shell/__tests__/fake-fetch'
import { fakeApiTokens } from '../tokens/__fixtures__/fake-api-tokens'
import {
  addressWithPlace,
  chosenPlace,
  createTokenBody,
  EXPIRY_DAY_CHOICES,
  expiresInDays,
  expiresSoon,
  expiryDateBounds,
  expiryDayChoices,
  initialTokenForm,
  isTokenForm,
  loadMyTokens,
  isForThreads,
  offeredScopes,
  scopeAllowed,
  scopeGroups,
  SERVICE_TOKEN_SCOPES,
  tokenFormProblems,
  tokenPlaces,
  tokenProblem,
  withScopes,
  tokensOf,
  TOKEN_LIST_PAGES_MAX,
  type TokenFormValues,
} from '../tokens/token-form'

const NOW = new Date(2026, 11, 1, 12, 0)

describe('where a token can be made', () => {
  const acme = { orgId: IDS.acme, name: 'Acme', role: 'editor' as const }
  const project = { id: IDS.acme, key: 'SHOP', name: 'Shop', role: 'commenter', endsOn: '2027-03-01' }

  test('a guest with a role on a project has a place too, with the scopes that reach something there', () => {
    const places = tokenPlaces([acme], [{ orgId: IDS.beta, name: 'Globex', projects: [project] }])
    expect(places.map(p => [p.name, p.role])).toEqual([['Acme', 'editor'], ['Globex', 'viewer']])
    expect(places[0]!.scopes).toBe(API_TOKEN_SCOPES)
    expect(places[1]!.scopes.map(s => s.scope)).toEqual(['specs:read', 'specs:write', 'knowledge:read'])
    // every one of them can be chosen: none is disabled for the role
    expect(places[1]!.scopes.every(s => scopeAllowed(s, places[1]!))).toBe(true)
  })

  test('a guest of single documents has none, and somebody who became a member is there once, with their role', () => {
    expect(tokenPlaces([], [{ orgId: IDS.beta, name: 'Globex' }, { orgId: IDS.beta, name: 'Globex', projects: [] }])).toEqual([])
    expect(tokenPlaces([acme], [{ orgId: IDS.acme, name: 'Acme', projects: [project] }]).map(p => p.role)).toEqual(['editor'])
  })
})

// Found in #1116: the token was made in the first organisation after signing in again, not in the chosen one
describe('the chosen place', () => {
  const places = [{ orgId: IDS.acme }, { orgId: IDS.beta }]

  test('the one in the address, then the one of the session, then the first', () => {
    expect(chosenPlace(places, `?org=${IDS.beta}`, IDS.acme)?.orgId).toBe(IDS.beta)
    expect(chosenPlace(places, `?org=${IDS.beta}`, null)?.orgId).toBe(IDS.beta)
    expect(chosenPlace(places, '', IDS.beta)?.orgId).toBe(IDS.beta)
    expect(chosenPlace(places, '?org=another', null)?.orgId).toBe(IDS.acme)
    expect(chosenPlace([], `?org=${IDS.beta}`, IDS.beta)).toBeNull()
  })

  test('is written into the address, and leaves the rest of it', () => {
    const tab = { pathname: '/account/api-tokens', search: '', hash: '' }
    expect(addressWithPlace(tab, IDS.beta)).toBe(`/account/api-tokens?org=${IDS.beta}`)
    expect(addressWithPlace({ ...tab, search: `?a=1&org=${IDS.acme}`, hash: '#x' }, IDS.beta)).toBe(`/account/api-tokens?a=1&org=${IDS.beta}#x`)
    expect(addressWithPlace({ ...tab, search: `?org=${IDS.acme}` }, null)).toBe('/account/api-tokens')
  })
})

describe('the form', () => {
  test('a kept one is known again, and anything else is not', () => {
    for (const expiry of [{ kind: 'days', days: 30 }, { kind: 'date', date: '' }] as const) expect(isTokenForm(JSON.parse(JSON.stringify({ name: 'CI', scopes: ['studio:read'], expiry })))).toBe(true)
    for (const other of [null, undefined, 'CI', [], {}, { name: 'CI' }, { name: 'CI', scopes: 'studio:read', expiry: { kind: 'days', days: 30 } }, { name: 'CI', scopes: [1], expiry: { kind: 'days', days: 30 } }, { name: 'CI', scopes: [], expiry: { kind: 'days' } }, { name: 1, scopes: [], expiry: { kind: 'days', days: 30 } }, { name: 'CI', scopes: [] }]) {
      expect(isTokenForm(other)).toBe(false)
    }
    const form = { name: 'Price board', scopes: ['company_map:ask'], expiry: { kind: 'days', days: 30 } }
    for (const numbers of [[], [{ id: 'turnover', by: [] }], [{ id: 'turnover', by: ['order.region'] }]]) expect(isTokenForm({ ...form, numbers })).toBe(true)
    for (const numbers of ['turnover', {}, null, [null], ['turnover'], [{ id: 1, by: [] }], [{ id: 'turnover' }], [{ id: 'turnover', by: [1] }]]) expect(isTokenForm({ ...form, numbers })).toBe(false)
  })

  test('starts empty with 90 days; offers 7, 30, 90, 180 and 366 days', () => {
    expect(initialTokenForm()).toEqual({ name: '', scopes: [], expiry: { kind: 'days', days: 90 } })
    expect([...EXPIRY_DAY_CHOICES]).toEqual([7, 30, 90, 180, 366])
  })

  test('name 1 to 80 characters (trimmed), at least one allowed scope, a valid expiry', () => {
    expect(tokenFormProblems(initialTokenForm(), { role: 'owner' }, NOW)).toEqual({ name: 'web.apiTokens.create.nameRequired', scopes: 'web.apiTokens.create.scopesRequired' })
    expect(tokenFormProblems({ name: '   ', scopes: ['org:read'], expiry: { kind: 'days', days: 30 } }, { role: 'owner' }, NOW).name).toBe('web.apiTokens.create.nameRequired')
    expect(tokenFormProblems({ name: 'x'.repeat(81), scopes: ['org:read'], expiry: { kind: 'days', days: 30 } }, { role: 'owner' }, NOW).name).toBe('web.apiTokens.create.nameTooLong')
    expect(tokenFormProblems({ name: ` ${'x'.repeat(80)} `, scopes: ['org:read'], expiry: { kind: 'days', days: 30 } }, { role: 'owner' }, NOW)).toEqual({})
    // A viewer's audit scope does not count as a scope
    expect(tokenFormProblems({ name: 'CI', scopes: ['audit:read'], expiry: { kind: 'days', days: 30 } }, { role: 'viewer' }, NOW).scopes).toBe('web.apiTokens.create.scopesRequired')
  })

  test('accented letters and emoji are names too, counted as PLT-14 counts them, so the page never sends a name it refuses', () => {
    // The server's `.max(80)` counts code points (zod 4.6): 80 emoji (160 UTF-16 units) are a name, 81 are over on both sides
    for (const name of ['Déploiement ünïcode', 'CI 🚀', '🔑'.repeat(40), '🔑'.repeat(41), '🔑'.repeat(80), '🔑'.repeat(81), 'é'.repeat(80), 'é'.repeat(81)]) {
      const form: TokenFormValues = { name, scopes: ['org:read'], expiry: { kind: 'days', days: 30 } }
      const pageAccepts = tokenFormProblems(form, { role: 'owner' }, NOW).name === undefined
      const serverAccepts = CreatePersonalTokenBody.safeParse({ name, scopes: ['org:read'], expiresInDays: 30 }).success
      // What the page sends is the name as typed (trimmed)
      if (pageAccepts) expect(createTokenBody(form, { role: 'owner' }, NOW)?.name).toBe(name)
      expect({ name, pageAccepts }).toEqual({ name, pageAccepts: serverAccepts })
    }
    expect(tokenFormProblems({ name: '🔑'.repeat(80), scopes: ['org:read'], expiry: { kind: 'days', days: 30 } }, { role: 'owner' }, NOW).name).toBeUndefined()
    expect(tokenFormProblems({ name: '🔑'.repeat(81), scopes: ['org:read'], expiry: { kind: 'days', days: 30 } }, { role: 'owner' }, NOW).name).toBe('web.apiTokens.create.nameTooLong')
  })

  test('a date from tomorrow to 366 days ahead; today, the past, day 367 or a made-up date are refused', () => {
    const { min, max } = expiryDateBounds(NOW)
    expect([min, max]).toEqual(['2026-12-02', '2027-12-02'])
    expect(expiresInDays({ kind: 'date', date: '2026-12-02' }, NOW)).toBe(1)
    expect(expiresInDays({ kind: 'date', date: '2027-12-02' }, NOW)).toBe(366)
    expect(expiresInDays({ kind: 'date', date: '2027-12-03' }, NOW)).toBeNull()
    expect(expiresInDays({ kind: 'date', date: '2026-12-01' }, NOW)).toBeNull()
    expect(expiresInDays({ kind: 'date', date: '2026-02-30' }, NOW)).toBeNull()
    expect(expiresInDays({ kind: 'date', date: '' }, NOW)).toBeNull()
    expect(expiresInDays({ kind: 'days', days: 0 }, NOW)).toBeNull()
    expect(tokenFormProblems({ name: 'CI', scopes: ['org:read'], expiry: { kind: 'date', date: '' } }, { role: 'owner' }, NOW).expiry).toBe('web.apiTokens.create.expiryInvalid')
  })

  test('scopes above the role are disabled; the body keeps only allowed scopes, in PLT-14 order', () => {
    const audit = API_TOKEN_SCOPES.find(s => s.scope === 'audit:read')!
    expect(scopeAllowed(audit, { role: 'admin' })).toBe(true)
    expect(scopeAllowed(audit, { role: 'editor' })).toBe(false)
    expect(scopeAllowed(API_TOKEN_SCOPES.find(s => s.scope === 'workspaces:write')!, { role: 'editor' })).toBe(true)
    expect(createTokenBody({ name: ' CI ', scopes: ['workspaces:read', 'audit:read', 'org:read'], expiry: { kind: 'days', days: 30 } }, { role: 'editor' }, NOW)).toEqual({ name: 'CI', scopes: ['org:read', 'workspaces:read'], expiresInDays: 30 })
    expect(createTokenBody(initialTokenForm(), { role: 'owner' }, NOW)).toBeNull()
  })

  test("an auditor has the audit log's scope with any role, and no other scope more", () => {
    for (const role of ['editor', 'viewer'] as const) {
      const more = API_TOKEN_SCOPES.filter(info => scopeAllowed(info, { role, auditor: true }) && !scopeAllowed(info, { role }))
      expect(more.map(info => info.scope)).toEqual(['audit:read'])
      expect(scopeAllowed(more[0]!, { role, auditor: false })).toBe(false)
    }
    const values = { name: 'SIEM', scopes: ['audit:read' as const], expiry: { kind: 'days' as const, days: 90 } }
    expect(createTokenBody(values, { role: 'viewer', auditor: true }, NOW)).toEqual({ name: 'SIEM', scopes: ['audit:read'], expiresInDays: 90 })
    const places = tokenPlaces([{ orgId: 'o1', name: 'Acme', role: 'viewer', auditor: true }, { orgId: 'o2', name: 'Globex', role: 'viewer' }], [])
    expect(places.map(place => place.auditor === true)).toEqual([true, false])
  })

  test('scope groups follow the areas, each scope once', () => {
    const groups = scopeGroups()
    expect(groups.map(g => g.area)).toEqual(['organization', 'members', 'repositories', 'workspaces', 'audit', 'usage', 'specs', 'studio', 'machines', 'settings'])
    // the token of the company's directory is made under Single sign-on, not here
    expect(groups.flatMap(g => g.scopes).map(info => info.scope).sort()).toEqual(API_TOKEN_SCOPES.map(info => info.scope).filter(scope => scope !== 'directory:sync').sort())
  })

  test('the scopes of own machines are offered while the organisation has these (MCH-9)', () => {
    const names = offeredScopes(API_TOKEN_SCOPES, { studio: true, machines: false, threads: true, settings: true, map: true }).map(({ scope }) => scope)
    expect(API_TOKEN_SCOPES.map(({ scope }) => scope).filter(scope => !names.includes(scope))).toEqual(['machines:read', 'machines:write'])
  })

  test('the scopes of threads are offered while threads can be started from outside the app (DOR-2)', () => {
    const names = offeredScopes(API_TOKEN_SCOPES, { studio: true, machines: true, threads: false, settings: true, map: true }).map(({ scope }) => scope)
    const gone = API_TOKEN_SCOPES.map(({ scope }) => scope).filter(scope => !names.includes(scope))
    expect(gone).toEqual(['threads:read', 'threads:write'])
    expect(API_TOKEN_SCOPES.filter(({ scope }) => isForThreads({ scopes: [scope] })).map(({ scope }) => scope)).toEqual(gone)
  })

  test('the scopes of the settings are offered while a program may keep them (CLI-10)', () => {
    const names = offeredScopes(API_TOKEN_SCOPES, { studio: true, machines: true, threads: true, settings: false, map: true }).map(({ scope }) => scope)
    const gone = API_TOKEN_SCOPES.map(({ scope }) => scope).filter(scope => !names.includes(scope))
    expect(gone.length).toBe(19)
    expect(gone.every(scope => scope.startsWith('settings_'))).toBe(true)
  })

  test('the scopes of the company map are offered while it is on, and the one for its numbers needs a number (USE-9)', () => {
    const names = offeredScopes(API_TOKEN_SCOPES, { studio: true, machines: true, threads: true, settings: true, map: false }).map(({ scope }) => scope)
    expect(API_TOKEN_SCOPES.map(({ scope }) => scope).filter(scope => !names.includes(scope))).toEqual(API_TOKEN_SCOPES.map(({ scope }) => scope).filter(scope => scope.startsWith('company_map:')))
    expect(names).not.toContain('company_map:ask')
    // and no other right speaks of a map that nobody has here
    const said = (map: boolean) => offeredScopes(API_TOKEN_SCOPES, { studio: true, machines: true, threads: true, settings: true, map }).filter(({ descriptionKey }) => /company map/i.test((en as Record<string, string>)[descriptionKey]!)).map(({ scope }) => scope)
    expect([said(true), said(false)]).toEqual([['data:read', 'company_map:read', 'company_map:write', 'company_map:ask'], []])

    const form: TokenFormValues = { name: 'Price board', scopes: ['company_map:ask'], expiry: { kind: 'days', days: 30 } }
    expect(tokenFormProblems(form, { role: 'editor' }, NOW)).toEqual({ numbers: 'web.apiTokens.numbers.required' })
    expect(createTokenBody({ ...form, numbers: [] }, { role: 'editor' }, NOW)).toBeNull()
    const numbers = [{ id: 'turnover', by: ['order.region'] }]
    expect(tokenFormProblems({ ...form, numbers }, { role: 'editor' }, NOW)).toEqual({})
    expect(createTokenBody({ ...form, numbers }, { role: 'editor' }, NOW)).toEqual({ name: 'Price board', scopes: ['company_map:ask'], expiresInDays: 30, numbers })
    // numbers that were chosen before the permission was taken out again stay here: the server refuses numbers without it
    expect(createTokenBody({ ...form, scopes: ['org:read'], numbers }, { role: 'editor' }, NOW)).toEqual({ name: 'Price board', scopes: ['org:read'], expiresInDays: 30 })
    // a role that may not ask has no such permission, so nothing asks it for numbers
    expect(tokenFormProblems(form, { role: 'viewer' }, NOW)).toEqual({ scopes: 'web.apiTokens.create.scopesRequired' })
  })

  test('a permission that a token has for a day at most leaves one day to choose, and the usual days come back without it (CLI-10)', () => {
    const form: TokenFormValues = { name: 'Settings', scopes: ['settings_network:write'], expiry: { kind: 'date', date: '2027-03-01' } }
    expect(expiryDayChoices(form.scopes)).toEqual([7, 30, 90, 180, 366])
    const day = withScopes(form, ['settings_network:write', 'settings_protected:write'], NOW)
    expect(day.expiry).toEqual({ kind: 'days', days: 1 })
    expect(expiryDayChoices(day.scopes)).toEqual([1])
    expect(createTokenBody(day, { role: 'admin' }, NOW)).toEqual({ name: 'Settings', scopes: ['settings_network:write', 'settings_protected:write'], expiresInDays: 1 })
    // another permission besides changes nothing of that, and a date of tomorrow becomes the one day that can be chosen
    expect(withScopes(day, [...day.scopes, 'org:read'], NOW).expiry).toEqual({ kind: 'days', days: 1 })
    expect(withScopes({ ...form, expiry: { kind: 'date', date: '2026-12-02' } }, day.scopes, NOW).expiry).toEqual({ kind: 'days', days: 1 })
    expect(withScopes(day, ['settings_network:write'], NOW).expiry).toEqual({ kind: 'days', days: 90 })
    expect(withScopes(form, ['settings_network:write', 'org:read'], NOW).expiry).toEqual(form.expiry)
    // what was kept by a page before the permission was chosen is refused here too, as the server refuses it
    const late: TokenFormValues = { ...day, expiry: { kind: 'days', days: 7 } }
    expect(tokenFormProblems(late, { role: 'admin' }, NOW)).toEqual({ expiry: 'web.apiTokens.create.expiryTooLong' })
    expect(CreatePersonalTokenBody.safeParse({ name: 'x', scopes: late.scopes, expiresInDays: 7 }).success).toBe(false)
    expect(CreatePersonalTokenBody.safeParse({ name: 'x', scopes: late.scopes, expiresInDays: 1 }).success).toBe(true)
    // a viewer cannot have it: their form is about the others
    expect(tokenFormProblems({ ...late, scopes: ['org:read', 'settings_protected:write'] }, { role: 'viewer' }, NOW)).toEqual({})
  })

  test("Studio's scopes are offered while Studio takes tokens, and never for a service token, which belongs to nobody (OPN-1)", () => {
    const names = (scopes: typeof API_TOKEN_SCOPES) => scopes.map(({ scope }) => scope)
    expect(names(offeredScopes(API_TOKEN_SCOPES, { studio: true, machines: true, threads: true, settings: true, map: true }))).toEqual(names(API_TOKEN_SCOPES))
    const without = names(offeredScopes(API_TOKEN_SCOPES, { studio: false, machines: true, threads: true, settings: true, map: true }))
    expect(names(API_TOKEN_SCOPES).filter(scope => !without.includes(scope))).toEqual([...STUDIO_SCOPES])
    expect(names(SERVICE_TOKEN_SCOPES)).toEqual(without)
    for (const scope of STUDIO_SCOPES) expect(CreateServiceTokenBody.safeParse({ name: 'x', scopes: [scope], role: 'admin' }).success).toBe(false)
    expect(CreateServiceTokenBody.safeParse({ name: 'x', scopes: without.slice(0, 5), role: 'admin' }).success).toBe(true)
    // turned off while the dialog was open
    expect(tokenProblem({ status: 403, code: 'feature_disabled' })).toEqual({ key: 'web.apiTokens.error.studioOff', field: 'scopes' })
    expect(tokenProblem({ status: 403, code: 'feature_disabled', details: { flag: 'cloud.company_map' } })).toEqual({ key: 'web.apiTokens.error.mapOff', field: 'scopes' })
    expect(tokenProblem({ status: 400, code: 'validation_failed', details: { errors: [{ path: 'numbers.0.by', message: 'x' }] } })).toEqual({ key: 'web.apiTokens.numbers.changed', field: 'numbers' })
    expect(tokenProblem({ status: 403, code: 'forbidden' })).toEqual({ key: 'web.apiTokens.error.notAllowed' })
  })
})

const token = (overrides: Partial<ApiToken>): ApiToken => ({
  id: '00000000-0000-4000-8000-000000000701',
  orgId: IDS.acme,
  kind: 'personal',
  name: 'CI',
  displayPrefix: 'ngp_AbCd',
  scopes: ['org:read'],
  role: null,
  owner: { userId: IDS.user, displayName: 'Owner' },
  createdBy: { userId: IDS.user, displayName: 'Owner' },
  creatorIsMember: true,
  createdAt: '2026-11-01T00:00:00.000Z',
  expiresAt: '2026-12-30T00:00:00.000Z',
  lastUsedAt: null,
  state: 'active',
  revokedAt: null,
  revokedReason: null,
  ...overrides,
})

describe('the list', () => {
  test('one organisation, revoked ones left out, the soonest to expire first', () => {
    const items = [
      token({ id: '00000000-0000-4000-8000-000000000701', name: 'late', expiresAt: '2027-02-01T00:00:00.000Z' }),
      token({ id: '00000000-0000-4000-8000-000000000702', name: 'soon', expiresAt: '2026-12-05T00:00:00.000Z' }),
      token({ id: '00000000-0000-4000-8000-000000000703', name: 'gone', state: 'revoked' }),
      token({ id: '00000000-0000-4000-8000-000000000704', name: 'other org', orgId: IDS.beta }),
      token({ id: '00000000-0000-4000-8000-000000000705', name: 'old', state: 'expired', expiresAt: '2026-11-20T00:00:00.000Z' }),
    ]
    expect(tokensOf(items, IDS.acme).map(t => t.name)).toEqual(['old', 'soon', 'late'])
  })

  test('"Expires soon": an active token within 7 days', () => {
    const now = new Date('2026-12-01T00:00:00.000Z')
    expect(expiresSoon(token({ expiresAt: '2026-12-08T00:00:00.000Z' }), now)).toBe(true)
    expect(expiresSoon(token({ expiresAt: '2026-12-08T00:00:01.000Z' }), now)).toBe(false)
    expect(expiresSoon(token({ expiresAt: '2026-12-02T00:00:00.000Z', state: 'expired' }), now)).toBe(false)
  })

  test('loads every page, and stops after the page limit', async () => {
    let pages = 0
    const { fetch } = fakeFetch(() => {
      pages++
      return { status: 200, body: { items: [token({ id: `00000000-0000-4000-8000-${String(pages).padStart(12, '0')}` })], nextCursor: `c${pages}` } }
    })
    const c = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    const all = await loadMyTokens(c)
    expect(pages).toBe(TOKEN_LIST_PAGES_MAX)
    expect(all).toHaveLength(TOKEN_LIST_PAGES_MAX)
  })
})

describe('the fake of PLT-14 (__fixtures__/fake-api-tokens.ts)', () => {
  test('makes 53-character ngp_ tokens, keeps 20 active a person and organisation, and refuses a repeated name', () => {
    const fake = fakeApiTokens({ userId: IDS.user })
    const create = (name: string, orgId: string = IDS.acme) => fake.handle({ method: 'POST', path: `/api/v1/orgs/${orgId}/me/api-tokens`, headers: {}, body: { name, scopes: ['org:read'], expiresInDays: 30 } })!
    const first = create('CI')
    expect(first.status).toBe(201)
    expect((first.body as { token: string }).token).toMatch(/^ngp_[A-Za-z0-9_-]{49}$/)
    expect((create('CI').body as { error: { details: unknown } }).error.details).toEqual({ reason: 'name_taken' })
    for (let n = 2; n <= 20; n++) expect(create(`t${n}`).status).toBe(201)
    expect((create('t21').body as { error: { details: unknown } }).error.details).toEqual({ reason: 'token_limit' })
    expect(create('t21', IDS.beta).status).toBe(201)
    expect(fake.handle({ method: 'POST', path: `/api/v1/orgs/${IDS.acme}/me/api-tokens`, headers: {}, body: { name: 'x', scopes: ['nope'] } })!.status).toBe(400)
    expect(fakeApiTokens({ userId: IDS.user, reauth: true }).handle({ method: 'POST', path: `/api/v1/orgs/${IDS.acme}/me/api-tokens`, headers: {}, body: { name: 'x', scopes: ['org:read'] } })!.status).toBe(401)
  })
})
