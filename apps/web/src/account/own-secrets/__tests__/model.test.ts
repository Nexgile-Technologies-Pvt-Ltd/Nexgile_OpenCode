/** CTL-8 on the web, without a browser: the form of an own secret, its days, and the words for each refusal. `e2e/own-secrets.e2e.ts` presses the buttons. */
import { describe, expect, test } from 'bun:test'
import { PERSONAL_SECRET_LIMITS, PERSONAL_SECRET_STATES, type PersonalSecret, PlatformApiError, PutPersonalSecretBody } from '@nexgile/platform-client'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { bodyOf, dayIn, endOfDay, faultsOf, formOf, isChangedMeanwhile, lastDayOf, type OwnRules, type OwnSecretForm, refusalOf, saidOf } from '../model'

const ID = (n: number) => `019b0000-0000-7000-8000-${String(n).padStart(12, '0')}`
const RULES: OwnRules = { allowed: true, names: [], wins: 'person' }
const TODAY = new Date(2027, 0, 15, 13, 30)
const saved = (over: Partial<PersonalSecret> = {}): PersonalSecret => ({
  id: ID(1), name: 'MY_NPM_TOKEN', everywhere: true, workspaces: [], repositories: [], endsAt: null, state: 'counts', alsoOfOrganization: false, version: 3,
  createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', lastUsedAt: null, ...over,
})
const fresh = (over: Partial<OwnSecretForm> = {}): OwnSecretForm => ({ ...formOf(null), name: 'MY_NPM_TOKEN', value: 'secret-value', ...over })
const faults = (form: OwnSecretForm, one: PersonalSecret | null = null, rules = RULES, taken: string[] = []) => Object.fromEntries(Object.entries(faultsOf(form, one, rules, taken, TODAY)).map(([field, fault]) => [field, fault.key.replace(/^web\.(ownSecrets\.fault|settings\.secrets)\./, '')]))
const refused = (status: number, code: string, details: unknown) => new PlatformApiError({ status, code, message: 'in English', details } as never)

describe('the form', () => {
  test('a new one needs a name and a value, and is for all workspaces without an end', () => {
    expect(faults(formOf(null))).toEqual({ name: 'nameRequired', value: 'valueRequired' })
    expect(faults(fresh())).toEqual({})
    expect(bodyOf(fresh(), null, TODAY.getTime())).toEqual({ value: 'secret-value', everywhere: true, workspaceIds: [], repositoryIds: [], endsAt: null, expectedVersion: null })
  })

  test('names that a shell or the workspace needs, one that is there already, and one that the organisation does not allow', () => {
    for (const name of ['PATH', 'BASH_ENV', 'PROMPT_COMMAND', 'GIT_SSH', 'NEXGILE_X', 'HTTPS_PROXY']) expect([name, faults(fresh({ name }))]).toEqual([name, { name: 'nameReserved' }])
    expect(faults(fresh({ name: '1ST' }))).toEqual({ name: 'nameRule' })
    expect(faults(fresh(), null, RULES, ['MY_NPM_TOKEN'])).toEqual({ name: 'nameTaken' })
    const only: OwnRules = { ...RULES, names: ['DEV_*', 'TEST_?'] }
    expect([faults(fresh(), null, only), faults(fresh({ name: 'DEV_DB' }), null, only), faults(fresh({ name: 'TEST_12' }), null, only)]).toEqual([{ name: 'nameNotAllowed' }, {}, { name: 'nameNotAllowed' }])
    expect(faultsOf(fresh(), null, only, [], TODAY).name?.values).toEqual({ names: 'DEV_*, TEST_?' })
  })

  test('a value of 64 KiB is the largest, counted in bytes', () => {
    expect(faults(fresh({ value: 'x'.repeat(64 * 1024) }))).toEqual({})
    expect(faults(fresh({ value: 'ü'.repeat(32 * 1024 + 1) }))).toEqual({ value: 'valueTooLarge' })
  })

  test('without a new value the one that is there stays, and what else changed goes out with the version that was looked at', () => {
    const one = saved({ everywhere: false, workspaces: [{ id: ID(7), name: 'Shop' }], repositories: [{ id: ID(8), name: 'acme/shop' }] })
    const form = formOf(one)
    expect([form.value, faults(form, one)]).toEqual(['', {}])
    const body = bodyOf(form, one, TODAY.getTime())
    expect(body).toEqual({ everywhere: false, workspaceIds: [ID(7)], repositoryIds: [ID(8)], endsAt: null, expectedVersion: 3 })
    expect(PutPersonalSecretBody.safeParse(body).success).toBe(true)
    // the chosen ones stay in the form, and do not go along
    expect(bodyOf({ ...form, everywhere: true }, one, TODAY.getTime())).toMatchObject({ everywhere: true, workspaceIds: [], repositoryIds: [] })
  })

  test('for some: one at least, and not more than the platform takes', () => {
    expect(faults(fresh({ everywhere: false }))).toEqual({ places: 'nowhere' })
    const many = Array.from({ length: PERSONAL_SECRET_LIMITS.places + 1 }, (_, i) => ({ id: ID(i), name: `w${i}` }))
    expect(faults(fresh({ everywhere: false, workspaces: many }))).toEqual({ places: 'tooManyPlaces' })
    expect(faults(fresh({ everywhere: false, workspaces: many.slice(1), repositories: many.slice(1) }))).toEqual({})
  })

  test('the last day counts until it is over, where the person is', () => {
    expect(faults(fresh({ ends: '2027-01-15' }))).toEqual({})
    expect(faults(fresh({ ends: '2027-01-14' }))).toEqual({ ends: 'past' })
    expect(faults(fresh({ ends: '2027-02-30' }))).toEqual({ ends: 'expiresInvalid' })
    const { endsAt } = bodyOf(fresh({ ends: '2027-01-31' }), null, TODAY.getTime())
    expect([new Date(endsAt!), dayIn(lastDayOf(endsAt!))]).toEqual([new Date(2027, 1, 1), '2027-01-31'])
    expect(new Date(endOfDay('2028-02-28'))).toEqual(new Date(2028, 1, 29))
    // the moment that a program set stays, as long as nobody chooses another day; after it, today means the whole day
    const at = new Date(2027, 0, 15, 18).toISOString()
    const one = saved({ endsAt: at })
    expect(bodyOf(formOf(one), one, TODAY.getTime()).endsAt).toBe(at)
    expect(bodyOf(formOf(one), one, new Date(2027, 0, 15, 19).getTime()).endsAt).toBe(new Date(2027, 0, 16).toISOString())
    expect(bodyOf({ ...formOf(one), ends: '' }, one, TODAY.getTime()).endsAt).toBeNull()
  })
})

describe('what the platform refuses', () => {
  const words = en as Record<string, string>
  const said = (error: unknown, isNew = true): Record<string, string> => {
    const { faults, problem } = refusalOf(error, isNew)
    return { ...Object.fromEntries(Object.entries(faults).map(([field, fault]) => [field, fault.key])), ...(problem ? { whole: problem.key } : {}) }
  }
  test('is said at the field that it is about, else for the whole form', () => {
    const changed = refused(409, 'conflict', { reason: 'changed_meanwhile' })
    expect([said(changed), said(changed, false), isChangedMeanwhile(changed)]).toEqual([{ name: 'web.ownSecrets.fault.nameTaken' }, { whole: 'web.ownSecrets.problem.changedMeanwhile' }, true])
    expect(said(refused(403, 'forbidden', { reason: 'not_allowed' }))).toEqual({ whole: 'web.ownSecrets.problem.notAllowed' })
    expect(said(refused(403, 'forbidden', { reason: 'works_nowhere' }))).toEqual({ whole: 'web.ownSecrets.problem.worksNowhere' })
    expect(refusalOf(refused(403, 'forbidden', { reason: 'name_not_allowed', names: ['DEV_*'] }), true).faults).toEqual({ name: { key: 'web.ownSecrets.fault.nameNotAllowed', values: { names: 'DEV_*' } } })
    expect(said(refused(404, 'not_found', { reason: 'place_not_found', kind: 'workspace' }))).toEqual({ places: 'web.ownSecrets.fault.workspaceGone' })
    expect(said(refused(404, 'not_found', { reason: 'place_not_found', kind: 'repository' }))).toEqual({ places: 'web.ownSecrets.fault.repositoryGone' })
    expect(said(refused(409, 'limit_reached', { limit: 'personal_secrets', max: 100 }))).toEqual({ whole: 'web.ownSecrets.problem.tooMany' })
    expect(said(refused(409, 'limit_reached', { limit: 'personal_secrets_bytes', max: 1 }))).toEqual({ value: 'web.ownSecrets.fault.tooMuch' })
    expect(said(refused(400, 'validation_failed', [{ path: 'params.name', message: '' }, { path: 'body.endsAt', message: '' }, { path: 'body.value', message: '' }, { path: 'body.workspaceIds', message: '' }]))).toEqual({
      name: 'web.ownSecrets.fault.nameReserved', ends: 'web.ownSecrets.fault.past', value: 'web.settings.secrets.valueRefused', places: 'web.ownSecrets.fault.nowhere',
    })
    expect(said(refused(403, 'feature_disabled', {}))).toEqual({ whole: 'web.flags.disabled' })
  })

  test('each state of a secret that no command gets is said, and so is whose value counts', () => {
    const keys = PERSONAL_SECRET_STATES.map((state) => [state, saidOf({ state, alsoOfOrganization: false })?.key ?? null])
    expect(Object.fromEntries(keys)).toEqual({ counts: null, ended: null, nowhere: 'web.ownSecrets.state.nowhere', name_not_allowed: 'web.ownSecrets.state.nameNotAllowed', organization_wins: 'web.ownSecrets.state.organizationWins' })
    expect(saidOf({ state: 'counts', alsoOfOrganization: true })).toEqual({ key: 'web.ownSecrets.state.yoursWins', isWarning: false })
    for (const key of ['web.ownSecrets.state.yoursWins', 'web.ownSecrets.state.organizationWins']) expect(words[key]).toBeString()
  })
})
