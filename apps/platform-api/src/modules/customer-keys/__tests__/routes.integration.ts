/** CTL-9: who may do what with an organisation's own key, what a wrong call is told, and what happens when two press at once. */
import { describe, expect, test } from 'bun:test'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { EVERYDAY_TOKEN_SCOPES } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { A, app, B, ctx, w } from '../../rule-sets/__tests__/rules-world.ts'
import { ON, openCloudWorld } from '../../cloud-sign-ins/__tests__/cloud-world.ts'
import { rewrapDataKeys } from '../rewrap.ts'
import { putCustomerKey } from '../store.ts'
import { ask, atCloud, AWS_KEY, CLOUDS, eachWithoutKey, errorOf, giveBack, keyEvents, keyPath, KEYS, name, owner, see, trustKey, turnKeys, underOwnKey, use, work } from './key-world.ts'

openCloudWorld()
eachWithoutKey()

const set = (who: Person | null, body: unknown, orgId = A()) => app.call(who, 'PUT', keyPath('', orgId), body)
const jobs = async () => (await w.t.admin<{ count: number }[]>`select count(*)::int as count from jobs where kind = 'customer_keys.move'`)[0]!.count
/** As if the browser had signed in so long ago. */
const signedInAgo = async (who: Person, minutes: number) => w.t.admin`update user_sessions set authenticated_at = ${new Date(w.clock.now - minutes * 60_000)} where user_id = ${who.userId}`

describe('who may do what', () => {
  test('an Owner changes it, an Admin reads it, and nobody else of the organisation gets anything', async () => {
    const { owner, admin, editor, viewer } = ctx.members.A
    await name(KEYS.aws)
    for (const [role, person, reads, changes] of [['owner', owner, 200, 200], ['admin', admin, 200, 403], ['editor', editor, 403, 403], ['viewer', viewer, 403, 403]] as const) {
      const got = await app.call(person, 'GET', keyPath())
      expect([role, got.status]).toEqual([role, reads])
      if (reads === 403) expect(got.text).not.toContain(AWS_KEY)
      const version = 1
      expect([role, (await ask('check', person, version)).status]).toEqual([role, changes])
    }
    for (const person of [admin, editor, viewer]) {
      expect((await set(person, { settings: KEYS.google, version: 1 })).status).toBe(403)
      for (const what of ['use', 'return'] as const) expect((await ask(what, person, 1)).status).toBe(403)
      expect((await app.call(person, 'DELETE', keyPath('?version=1'))).status).toBe(403)
    }
    expect((await see()).key).toMatchObject({ state: 'named', version: 1, settings: KEYS.aws })
  })

  test('nobody of another organisation learns that there is one, and nobody at all without a sign-in', async () => {
    await name(KEYS.aws)
    const none = '01999999-0000-7000-8000-0000000000ff'
    for (const person of Object.values(ctx.members.B)) {
      for (const orgId of [A(), none]) {
        expect((await app.call(person, 'GET', keyPath('', orgId))).status).toBe(404)
        expect((await set(person, { settings: KEYS.aws, version: null }, orgId)).status).toBe(404)
        for (const rest of ['/check', '/use', '/return']) expect((await app.call(person, 'POST', keyPath(rest, orgId), { version: 1 })).status).toBe(404)
        expect((await app.call(person, 'DELETE', keyPath('?version=1', orgId))).status).toBe(404)
      }
    }
    expect((await app.call(null, 'GET', keyPath())).status).toBe(401)
    expect((await set(null, { settings: KEYS.aws, version: null })).status).toBe(401)
    expect(ctx.orgB.id).toBe(B())
  })

  test('a token is no person: also one with every scope gets nowhere', async () => {
    await name(KEYS.aws)
    const token = await mintToken(w, A(), owner(), EVERYDAY_TOKEN_SCOPES)
    expect((await callWith(app, token, 'GET', `/api/v1/orgs/${A()}`)).status).toBe(200)
    expect((await callWith(app, token, 'GET', keyPath())).status).toBeOneOf([401, 403])
    expect((await callWith(app, token, 'POST', keyPath('/use'), { version: 1 })).status).toBeOneOf([401, 403])
  })

  test('the data goes under another key only for an Owner who signed in a moment ago; naming and checking do not ask', async () => {
    await signedInAgo(owner(), 30)
    await name(KEYS.aws)
    expect((await ask('check')).status).toBe(200)
    for (const what of ['use', 'return'] as const) expect(errorOf(await ask(what))).toMatchObject({ status: 401, code: 'reauth_required' })
    await signedInAgo(owner(), 1)
    await use()
    await work()
    await signedInAgo(owner(), 30)
    // one that is in use is the data's key: another one is the same step
    expect(errorOf(await set(owner(), { settings: KEYS.google, version: (await see()).key!.version }))).toMatchObject({ status: 401, code: 'reauth_required' })
    await signedInAgo(owner(), 1)
  })
})

describe('what a wrong call is told', () => {
  test('a wrong body names its field, for each cloud', async () => {
    const paths = async (body: unknown) => {
      const { status, body: said } = await set(owner(), body)
      const error = (said as { error: { code: string; details: unknown } }).error
      return [status, error.code, JSON.stringify(error.details)] as const
    }
    for (const [body, field] of [
      [{ settings: { ...KEYS.aws, key: 'arn:aws:kms:eu-central-1:123456789012:alias/mine' }, version: null }, 'settings.key'],
      [{ settings: { ...KEYS.aws, role: '' }, version: null }, 'settings.role'],
      [{ settings: { ...KEYS.google, provider: 'nexgile' }, version: null }, 'settings.provider'],
      [{ settings: { ...KEYS.google, key: `${(KEYS.google as { key: string }).key}/cryptoKeyVersions/1` }, version: null }, 'settings.key'],
      [{ settings: { ...KEYS.azure, tenant: 'acme' }, version: null }, 'settings.tenant'],
      [{ settings: { ...KEYS.azure, key: 'https://evil.example/keys/nexgile' }, version: null }, 'settings.key'],
      [{ settings: { ...KEYS.aws, extra: 1 }, version: null }, 'extra'],
      [{ settings: { cloud: 'oracle', key: 'x' }, version: null }, 'settings.cloud'],
      [{ settings: KEYS.aws }, 'version'],
    ] as const) {
      const [status, code, details] = await paths(body)
      expect([field, status, code]).toEqual([field, 400, 'validation_failed'])
      expect(details).toContain(field)
    }
    expect((await app.call(owner(), 'PUT', keyPath())).status).toBe(400)
    expect((await app.call(owner(), 'POST', keyPath('/use'), {})).status).toBe(400)
    expect((await app.call(owner(), 'POST', keyPath('/use'), { version: 'one' })).status).toBe(400)
    expect((await app.call(owner(), 'DELETE', keyPath())).status).toBe(400)
    expect((await see()).key).toBeNull()
  })

  test('what the key is not ready for', async () => {
    for (const what of ['check', 'use', 'return'] as const) expect(errorOf(await ask(what, owner(), 1))).toMatchObject({ status: 404, code: 'not_found' })
    await name(KEYS.aws)
    expect(errorOf(await ask('return'))).toMatchObject({ status: 409, details: { reason: 'key_not_in_use' } })
    await use()
    expect(errorOf(await ask('use'))).toMatchObject({ status: 409, details: { reason: 'key_in_use' } })
    const { version } = (await see()).key!
    expect(errorOf(await app.call(owner(), 'DELETE', keyPath(`?version=${version}`)))).toMatchObject({ status: 409, details: { reason: 'key_in_use' } })
    expect(errorOf(await set(owner(), { settings: KEYS.google, version }))).toMatchObject({ status: 409, details: { reason: 'key_moving' } })
  })

  test('a key that does not work is not put to use, and the page says at which step', async () => {
    for (const cloud of CLOUDS) {
      trustKey({ rights: [] })
      await name(KEYS[cloud], (await see()).key?.version ?? null)
      expect(errorOf(await ask('use'))).toMatchObject({ status: 409, details: { reason: 'key_check_failed', step: 'wrap', fault: 'no_right' } })
      expect((await see()).key).toMatchObject({ state: 'named', check: { did: ['sign_in', 'only_you'], failed: { step: 'wrap', fault: 'no_right' } } })
    }
    expect(await jobs()).toBe(0)
  })

  test('a key whose owner trusts somebody else is not ours to use: nobody takes the key of another customer by its name', async () => {
    // Google lets everybody sign in whom the pool takes, and asks at the key who it is
    trustKey({ organization: ctx.orgB.slug })
    for (const cloud of CLOUDS) {
      await name(KEYS[cloud], (await see()).key?.version ?? null)
      expect(errorOf(await ask('use'))).toMatchObject({ status: 409, details: { reason: 'key_check_failed', ...(cloud === 'google' ? { step: 'wrap', fault: 'no_right' } : { step: 'sign_in', fault: 'sign_in_refused' }) } })
    }
  })
})

describe('two at once', () => {
  test('two Owners start it at the same moment: one change-over, and the other one is told', async () => {
    await name(KEYS.aws)
    const answers = await Promise.all([ask('use', owner(), 1), ask('use', owner(), 1)])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(errorOf(answers.find(({ status }) => status === 409)!).details!.reason).toBeOneOf(['version_conflict', 'key_in_use'])
    expect(await jobs()).toBe(1)
    await work()
    expect((await keyEvents()).filter(([action]) => action === 'used')).toHaveLength(1)
    expect((await see()).key).toMatchObject({ state: 'in_use' })
    // also one that looked at the data keys when the other one had just put them under it
    const { db, keyring } = app.deps.customerKeys
    await expect(rewrapDataKeys(db, keyring, A(), { from: null, to: null, settle: () => Promise.reject(new Error('somebody was quicker')) })).rejects.toThrow('somebody was quicker')
  })

  test('two name a key at the same moment: the second one is told, and nothing is overwritten in silence', async () => {
    const answers = await Promise.all([set(owner(), { settings: KEYS.aws, version: null }), set(owner(), { settings: KEYS.google, version: null })])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    const { key } = await see()
    const won = answers.findIndex(({ status }) => status === 200)
    expect(key!.settings).toEqual([KEYS.aws, KEYS.google][won]!)
    // the same once more changes nothing and is no mistake
    expect((await set(owner(), { settings: key!.settings, version: key!.version })).body).toMatchObject({ key: { version: key!.version } })
    expect(errorOf(await set(owner(), { settings: KEYS.azure, version: null }))).toMatchObject({ status: 409, details: { reason: 'version_conflict', currentVersion: key!.version } })
    expect((await keyEvents()).map(([action]) => action)).toEqual(['named'])
    // also one that looked before the other one was there, and writes after it
    expect(await app.deps.db.withOrg(A(), (tx) => putCustomerKey(tx, KEYS.azure, null, null, null, new Date(w.clock.now)), { name: 'test' })).toBeNull()
    expect((await see()).key!.settings).toEqual(key!.settings)
  })
})

describe('the switch', () => {
  test('off: no key is named or put to use, and the page says so; for another organisation it is on', async () => {
    await turnKeys({ enabled: false })
    expect(await see()).toMatchObject({ isOffered: false, key: null })
    expect(errorOf(await set(owner(), { settings: KEYS.aws, version: null }))).toMatchObject({ status: 403, code: 'feature_disabled' })
    await turnKeys(ON)
    expect(await see()).toMatchObject({ isOffered: true, key: null })
    await name(KEYS.aws)
    await turnKeys({ enabled: false })
    expect(errorOf(await ask('use'))).toMatchObject({ status: 403, code: 'feature_disabled' })
  })

  test('turned off while a key is in use: the data opens as before, and its Owner checks it, goes back and takes it out', async () => {
    await underOwnKey()
    await turnKeys({ enabled: false })
    expect(await see()).toMatchObject({ isOffered: false, key: { state: 'in_use' } })
    expect((await ask('check')).status).toBe(200)
    await giveBack()
    await work()
    const { key } = await see()
    expect(key).toMatchObject({ state: 'named' })
    atCloud('aws', { standing: 'gone' })
    expect((await app.call(owner(), 'DELETE', keyPath(`?version=${key!.version}`))).status).toBe(200)
    expect((await see()).key).toBeNull()
  })
})
