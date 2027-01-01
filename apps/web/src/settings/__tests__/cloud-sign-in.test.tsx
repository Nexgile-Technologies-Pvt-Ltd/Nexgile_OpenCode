/**
 * MCH-13 (#2338): what the page "Cloud sign-in" says, checks and sends, with the English sentences. That a cloud takes the text of its steps as it stands:
 * `infra/dev/__tests__/fake-clouds.test.ts`. The page with the real API: `apps/web/e2e/cloud-sign-in.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { CLOUD_SIGN_IN_LIMITS as L, CLOUDS, CloudSignIn as CloudSignInSchema, type CloudSettings, type CloudSignIn, CreateCloudSignInBody, NOT_ASKED, PlatformApiError } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { ResultPill } from '../pages/cloud-sign-in/parts'
import { bodyOf, CLOUD_FIELDS, CLOUD_KEYS, faultsOf, formOf, lackOf, matching, MINUTES, placesOf, type SignInForm, suggestedAudience, usualName, WHY_KEYS } from '../pages/cloud-sign-in/model'
import { faultsSaid, isChangedMeanwhile, signInProblem } from '../pages/cloud-sign-in/problems'
import { hasBlanks, nameInCloud, policyOf, trustOf } from '../pages/cloud-sign-in/steps'

const t = en as never
const id = (n: number) => `0198c0de-0000-7000-8000-${String(n).padStart(12, '0')}`
const SETTINGS: Record<CloudSettings['cloud'], CloudSettings> = {
  aws: { cloud: 'aws', role: 'arn:aws:iam::123456789012:role/nexgile-readonly', region: 'eu-central-1' },
  google: { cloud: 'google', provider: 'projects/123456789012/locations/global/workloadIdentityPools/nexgile/providers/nexgile', account: 'reader@shop-demo.iam.gserviceaccount.com', project: '' },
  azure: { cloud: 'azure', tenant: '7e1c2f0a-1111-4222-8333-444455556666', client: '9b1c2f0a-1111-4222-8333-444455556666', subscription: '' },
  vault: { cloud: 'vault', address: 'https://vault.acme.test:8200', role: 'nexgile', mount: 'jwt', namespace: '' },
  other: { cloud: 'other' },
}
const SHOP = { id: id(10), name: 'acme/shop-demo', branch: 'main' }
const PAY = { id: id(11), name: 'Payments' }
const signIn = (n: number, name: string, over: Partial<CloudSignIn> = {}): CloudSignIn =>
  CloudSignInSchema.parse({ id: id(n), name, settings: SETTINGS.aws, audience: '', minutes: 15, outside: false, repositories: [SHOP], ruleSets: [], version: 1, updatedAt: '2026-12-31T09:00:00.000Z', updatedBy: null, lastUsedAt: null, threads: 0, ...over })
const form = (over: Partial<SignInForm> = {}): SignInForm => ({ ...formOf(null, 'aws'), repositories: [SHOP], ...over })
const values = (cloud: CloudSettings['cloud'], over: Record<string, string>) => ({ ...formOf(null, cloud).values, [cloud]: { ...formOf(null, cloud).values[cloud], ...over } })
const faults = (over: Partial<SignInForm>, name = 'amazon', others: CloudSignIn[] = []) => faultsOf(form(over), name, others, t)

describe('the list', () => {
  test('the search finds a sign-in by its name, its cloud, a name that the cloud gave, a repository and a set of rules', () => {
    const items = [signIn(1, 'reports'), signIn(2, 'money', { settings: SETTINGS.google, ruleSets: [PAY] }), signIn(3, 'secrets', { settings: SETTINGS.vault, repositories: [{ id: id(12), name: 'globex/api', branch: 'main' }] })]
    const names = (text: string) => matching(items, text, t).map(({ name }) => name)
    expect([names(''), names('REPORTS'), names('google'), names('nexgile-readonly'), names('shop-demo payments'), names('globex'), names('nothing like it')]).toEqual([['reports', 'money', 'secrets'], ['reports'], ['money'], ['reports'], ['money'], ['secrets'], []])
  })

  test('what it is for, and why nothing gets a token of it', () => {
    expect(placesOf(signIn(1, 'a', { ruleSets: [PAY] })).map(({ kind, name }) => `${kind} ${name}`)).toEqual(['repository acme/shop-demo', 'ruleSet Payments'])
    expect(lackOf(signIn(1, 'a'))).toBeNull()
    expect(lackOf(signIn(1, 'a', { repositories: [] }))).toBe('nowhere')
    expect(lackOf(signIn(1, 'a', { settings: { cloud: 'aws', role: '', region: '' } }))).toBe('names')
    // a service that we do not know has no names that could be missing
    expect(lackOf(signIn(1, 'a', { settings: SETTINGS.other, audience: 'https://service.example' }))).toBeNull()
  })

  test('each cloud, each result and each reason has words of its own', () => {
    for (const all of [CLOUDS.map((cloud) => en(CLOUD_KEYS[cloud])), NOT_ASKED.map((why) => en(WHY_KEYS[why])), (['works', 'made', 'refused', 'away'] as const).map((result) => textOf(render(<ResultPill result={result} />)))]) {
      expect(new Set(all).size).toBe(all.length)
      for (const one of all) expect(one).not.toContain('web.')
    }
    expect(CLOUDS.map((cloud) => nameInCloud(SETTINGS[cloud]))).toEqual(['arn:aws:iam::123456789012:role/nexgile-readonly', 'reader@shop-demo.iam.gserviceaccount.com', '9b1c2f0a-1111-4222-8333-444455556666', 'nexgile', ''])
  })
})

describe('the form', () => {
  test('a sign-in comes back out of its form as it went in, and the platform takes it', () => {
    for (const cloud of CLOUDS) {
      const one = signIn(1, `one-${cloud}`, { settings: SETTINGS[cloud], audience: cloud === 'other' ? 'https://service.example' : '', minutes: 7, outside: true })
      const back = formOf(one, 'aws')
      expect(faultsOf(back, one.name, [], t)).toEqual({})
      const body = bodyOf(back, one.name)
      expect(body).toEqual({ name: one.name, settings: one.settings, audience: one.audience, minutes: 7, outside: true, repositoryIds: [SHOP.id], ruleSetIds: [] })
      expect(CreateCloudSignInBody.parse(body)).toEqual(body as never)
    }
  })

  test('a new one takes 15 minutes, not work from outside, and a name that is free', () => {
    expect([formOf(null, 'vault').minutes, formOf(null, 'vault').outside, formOf(null, 'vault').cloud]).toEqual([15, false, 'vault'])
    expect([...MINUTES]).toContain(15)
    expect(CLOUDS.map((cloud) => usualName(cloud, []))).toEqual(['amazon', 'google', 'azure', 'vault', 'service'])
    expect(usualName('aws', ['amazon', 'amazon-2', 'amazon-4'])).toBe('amazon-3')
  })

  test('names can come later: a form without them is taken, and spaces around a copied name are nothing', () => {
    for (const cloud of CLOUDS) expect(faults({ cloud })).toEqual({})
    expect(bodyOf(form({ values: values('aws', { role: `  ${'arn:aws:iam::123456789012:role/x'}\n` }) }), ' amazon ')).toMatchObject({ name: 'amazon', settings: { cloud: 'aws', role: 'arn:aws:iam::123456789012:role/x' } })
    expect(bodyOf(form({ cloud: 'vault', values: values('vault', { mount: ' ' }) }), 'v').settings).toMatchObject({ mount: 'jwt' })
  })

  test('each fault stands at its field, with an example', () => {
    expect(faults({}, ' ')).toEqual({ name: 'Enter a name.' })
    expect(faults({}, 'My Role').name).toStartWith('Use small letters')
    expect(faults({}, 'x'.repeat(L.name + 1)).name).toContain(`at most ${L.name}`)
    expect(faults({}, 'reports', [signIn(1, 'reports')])).toEqual({ name: 'Another sign-in has this name.' })
    expect(faults({ repositories: [] })).toEqual({ places: 'Choose at least one repository or one set of rules.' })
    expect(faults({ repositories: Array.from({ length: L.places + 1 }, (_, n) => ({ id: id(n), name: `r${n}` })) }).places).toContain(String(L.places))
    expect(faults({ audience: 'two words' }).audience).toContain('no spaces')
    for (const cloud of CLOUDS) {
      for (const { field, example } of CLOUD_FIELDS[cloud]) {
        expect([field, faults({ cloud, values: values(cloud, { [field]: 'no, not <this>' }) })]).toEqual([field, { [`value.${field}`]: `This is not right. An example: ${example}` }])
        expect([field, faults({ cloud, values: values(cloud, { [field]: example }) })]).toEqual([field, {}])
      }
    }
  })

  test('sets of rules: Amazon gets an audience that is its own, and Azure takes none', () => {
    const withRules = form({ repositories: [], ruleSets: [PAY] })
    expect(faultsOf(withRules, 'payments', [], t)).toEqual({})
    expect(bodyOf(withRules, 'payments')).toMatchObject({ audience: 'nexgile-payments', ruleSetIds: [PAY.id] })
    expect(suggestedAudience(withRules, 'payments')).toBe('nexgile-payments')
    expect(faultsOf({ ...withRules, audience: 'sts.amazonaws.com' }, 'payments', [], t).audience).toContain('one of your own')
    expect(bodyOf({ ...withRules, cloud: 'google' }, 'payments')).toMatchObject({ audience: '', ruleSetIds: [PAY.id] })
    // what was chosen for another cloud stays in the form, and is not sent
    expect(faultsOf({ ...withRules, cloud: 'azure' }, 'payments', [], t).places).toStartWith('Choose at least one repository. Azure')
    expect(bodyOf({ ...withRules, cloud: 'azure', repositories: [SHOP] }, 'payments')).toMatchObject({ audience: '', ruleSetIds: [], repositoryIds: [SHOP.id] })
    for (const cloud of ['aws', 'google', 'vault', 'other'] as const) expect(CreateCloudSignInBody.safeParse(bodyOf({ ...withRules, cloud }, 'payments')).success).toBe(true)
  })
})

describe('what the platform says', () => {
  const error = (status: number, code: string, details: unknown) => new PlatformApiError({ status, code, message: 'no', details, requestId: 'r' } as never)
  test('a name and an audience that are taken stand at their fields', () => {
    expect(faultsSaid(error(409, 'conflict', { reason: 'name_taken' }), t)).toEqual({ name: 'Another sign-in has this name.' })
    expect(faultsSaid(error(409, 'conflict', { reason: 'audience_taken', name: 'reports' }), t)).toEqual({ audience: 'The sign-in reports has this audience. Enter another one.' })
    expect(faultsSaid(error(409, 'conflict', { reason: 'version_conflict' }), t)).toEqual({})
  })
  test('the others are said with what to do', () => {
    expect(isChangedMeanwhile(error(409, 'conflict', { reason: 'version_conflict' }))).toBe(true)
    const said = (one: unknown) => {
      const { key, values } = signInProblem(one)
      return en(key, values as never)
    }
    expect(said(error(409, 'conflict', { reason: 'version_conflict' }))).toContain('save again')
    expect(said(error(404, 'not_found', { reason: 'place_not_found' }))).toContain('Choose again')
    expect(said(error(409, 'limit_reached', { limit: 'cloudSignIns' }))).toContain('1,000')
    expect(said(new TypeError('no line'))).not.toContain('web.')
  })
})

describe('the text to copy', () => {
  const trust = trustOf({ repositories: [SHOP], ruleSets: [], outside: false }, { issuer: 'https://id.nexgile.example', organization: { name: 'acme-dev', isFixed: true } }, id(1))
  const text = async (settings: CloudSettings) => policyOf({ name: 'amazon', audience: '', settings }, await trust)!
  test('what is not known here stands in capitals, and the page says so; a role with its number leaves none', async () => {
    const known = await text(SETTINGS.aws)
    expect(known.text).toContain('org:acme-dev:repo:acme/shop-demo:branch:main')
    expect([known, await text({ cloud: 'aws', role: '', region: '' })].map(hasBlanks)).toEqual([false, true])
    expect((await text({ cloud: 'aws', role: '', region: '' })).text).toContain('ACCOUNT-NUMBER')
  })
  test('a name that only looks like one of these words is no blank', () => {
    expect(['my-ROLE-1', 'ROLES', 'role'].map((word) => hasBlanks({ text: word, as: 'json' }))).toEqual([false, false, false])
  })
})
