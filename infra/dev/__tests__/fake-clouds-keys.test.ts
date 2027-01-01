/**
 * The keys of the made-up clouds (CTL-9, `infra/dev/fake-clouds/keys.ts`), asked by the platform's own code: they take exactly what the text of the card "Your own
 * key" lets in when somebody copies it as it stands, they refuse what a real one refuses, and they write down every use.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto'
import { type CustomerKeySettings, type CustomerKeyPage, customerKeySubject, KEY_CHECK_STEPS, type KeyCloud } from '@nexgile/platform-client'
import { type CloudDeps, CustomerKeyAt, CustomerKeyError, faultOf } from '../../../apps/platform-api/src/modules/customer-keys/cloud.ts'
import { AWS_AUDIENCE, hasKeyBlanks, keyTexts, type KeyText } from '../../../apps/web/src/settings/pages/customer-key/steps.ts'
import { type FakeClouds, type Setup, startFakeClouds } from '../fake-clouds.ts'
import type { KeyChange } from '../fake-clouds/keys.ts'
import { typed, typedAwsKey, typedAzure, typedGoogle } from '../fake-clouds/typed.ts'

const ISSUER = 'https://id.nexgile.example'
const ORG = '01999999-0000-7000-8000-00000000000a'
const OTHER = '01999999-0000-7000-8000-00000000000b'
const NUMBER = '123456789012'
const CLIENT = '9b1c2f0a-1111-4222-8333-444455556666'
const TENANT = '7e1c2f0a-1111-4222-8333-444455556666'
const KEYS: Record<KeyCloud, CustomerKeySettings> = {
  aws: { cloud: 'aws', role: `arn:aws:iam::${NUMBER}:role/nexgile-key`, key: `arn:aws:kms:eu-central-1:${NUMBER}:key/1234abcd-12ab-34cd-56ef-1234567890ab` },
  google: { cloud: 'google', provider: `projects/${NUMBER}/locations/global/workloadIdentityPools/nexgile/providers/nexgile-key`, key: 'projects/acme-keys/locations/europe-west3/keyRings/nexgile/cryptoKeys/data' },
  azure: { cloud: 'azure', tenant: TENANT, client: CLIENT, key: 'https://acme.vault.azure.net/keys/nexgile' },
}
const CLOUDS = ['aws', 'google', 'azure'] as const

let clouds: FakeClouds
let documents: ReturnType<typeof Bun.serve>
let key: KeyObject

beforeAll(() => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  key = pair.privateKey
  const jwk = { ...pair.publicKey.export({ format: 'jwk' }), kid: 'one', alg: 'RS256', use: 'sig' }
  documents = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) => Response.json(new URL(request.url).pathname === '/jwks' ? { keys: [jwk] } : { issuer: ISSUER, jwks_uri: `${ISSUER}/jwks`, response_types_supported: ['id_token'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'] }),
  })
  clouds = startFakeClouds()
  clouds.setup({ readAt: { [ISSUER]: documents.url.origin } })
})
afterAll(async () => {
  await clouds.stop()
  await documents.stop(true)
})

const told = (organization: string, organizationId = ORG): Pick<CustomerKeyPage, 'organizationId' | 'issuer' | 'subject'> => ({ organizationId, issuer: ISSUER, subject: customerKeySubject(organization) })
const textsOf = (cloud: KeyCloud, organization = 'acme-dev', settings = KEYS[cloud]): KeyText[] => keyTexts(cloud, settings as unknown as Record<string, string>, told(organization))

/** Somebody copies the texts into the consoles of their cloud. */
async function copied(cloud: KeyCloud, texts: KeyText[], settings: CustomerKeySettings = KEYS[cloud]): Promise<Setup> {
  const [first, second] = texts.map(({ text }) => text)
  if (settings.cloud === 'aws') return { aws: typedAwsKey(first!, second!, { issuer: ISSUER, audience: AWS_AUDIENCE, role: settings.role, keys: [settings.key] }) }
  return settings.cloud === 'google' ? { google: await typedGoogle(first!, { number: NUMBER, buckets: [] }) } : { azure: await typedAzure(first!, { id: TENANT, storage: [] }) }
}

const b64 = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')
const deps = (): CloudDeps => ({
  now: Date.now,
  config: { publicUrl: 'https://app.nexgile.example', identityIssuer: ISSUER, cloudsFakeUrl: clouds.url } as CloudDeps['config'],
  identity: {
    ready: async () => undefined,
    sign: async (claims: object) => {
      const head = `${b64({ alg: 'RS256', typ: 'JWT', kid: 'one' })}.${b64(claims)}`
      return `${head}.${sign('sha256', Buffer.from(head), key).toString('base64url')}`
    },
  } as unknown as CloudDeps['identity'],
})
const keyOf = (cloud: KeyCloud, { organization = 'acme-dev', orgId = ORG, settings = KEYS[cloud] } = {}) => new CustomerKeyAt(deps(), { orgId, organization, settings })
const change = (cloud: KeyCloud, to: KeyChange, name = KEYS[cloud].key) => clouds.clouds[cloud]!.keys.get(name)!.change(to)
const faultAt = async (at: CustomerKeyAt) => (await at.check()).failed

const AAD = `org-key:${ORG}:1`
const DATA_KEY = new Uint8Array(32).fill(7)
const fails = async (work: Promise<unknown>): Promise<CustomerKeyError> => {
  const error = await work.then(() => null, (error: unknown) => error)
  if (!(error instanceof CustomerKeyError)) throw new Error(`it did not fail as it should: ${String(error)}`)
  return error
}

beforeEach(async () => {
  for (const cloud of CLOUDS) clouds.setup(await copied(cloud, textsOf(cloud)))
  for (const cloud of CLOUDS) change(cloud, { standing: 'on', slowMs: 0, failing: null, versionsOff: [] })
})

describe('the text of the card, copied into a cloud as it stands', () => {
  for (const cloud of CLOUDS) {
    test(`${cloud}: every step of the check goes well, and every use stands in the record of the cloud`, async () => {
      // Azure has no place for a text beside a key, so what it is for lies inside and is compared here: the last step opens it once more
      const before = clouds.clouds[cloud]!.keys.get(KEYS[cloud].key)!.records.length
      expect(await keyOf(cloud).check()).toMatchObject({ did: [...KEY_CHECK_STEPS], failed: null })
      const uses = clouds.clouds[cloud]!.keys.get(KEYS[cloud].key)!.records.slice(before)
      expect(uses.filter(({ refused }) => refused === null).map(({ use }) => use).filter((use) => use !== 'describe')).toEqual(cloud === 'azure' ? ['wrap', 'unwrap', 'unwrap'] : ['wrap', 'unwrap'])
      expect(uses.every(({ who }) => who.length > 0)).toBe(true)
    })

    test(`${cloud}: another organisation at Nexgile that names the same key does not get in`, async () => {
      const failed = await faultAt(keyOf(cloud, { organization: 'globex-dev', orgId: OTHER }))
      expect(failed).toMatchObject({ step: 'sign_in', fault: 'sign_in_refused' })
    })

    test(`${cloud}: a rule that lets in everybody at Nexgile is found`, async () => {
      // what somebody types who wants it short: every subject, as far as each cloud has words for that
      const texts = textsOf(cloud).map((one) => ({ ...one, text: one.text.replace('"StringEquals": {', '"StringLike": {').replaceAll('org:acme-dev:customer-key', cloud === 'azure' ? 'org:~nobody:customer-key' : '*') }))
      if (cloud === 'azure') {
        // Azure compares the whole subject: somebody else gets in only with a credential of their own
        clouds.setup({ azure: { ...(await typedAzure(textsOf('azure')[0]!.text, { id: TENANT, storage: [] })), apps: [{ client: CLIENT, federated: ['org:acme-dev:customer-key', 'org:~nobody:customer-key'].map((subject) => ({ issuer: ISSUER, subject, audiences: ['api://AzureADTokenExchange'] })) }] } })
      } else if (cloud === 'google') {
        const project = await typedGoogle(textsOf('google')[0]!.text, { number: NUMBER, buckets: [] })
        const pool = `iam.googleapis.com/projects/${NUMBER}/locations/global/workloadIdentityPools/nexgile`
        clouds.setup({ google: { ...project, pools: project.pools.map(({ condition: _, ...one }) => one), keys: [{ name: KEYS.google.key, members: [`principalSet://${pool}/*`] }] } })
      } else clouds.setup(await copied(cloud, texts))
      expect(await faultAt(keyOf(cloud))).toMatchObject({ step: 'only_you', fault: 'lets_in_others' })
    })
  }

  test('a key in a Managed HSM of Azure gets the role that is there', async () => {
    const settings: CustomerKeySettings = { ...KEYS.azure, key: 'https://acme-hsm.managedhsm.azure.net/keys/nexgile' } as CustomerKeySettings
    const texts = textsOf('azure', 'acme-dev', settings)
    expect(texts[0]!.text).toContain('Managed HSM Crypto Service Encryption User')
    clouds.setup(await copied('azure', texts, settings))
    expect(await keyOf('azure', { settings }).check()).toMatchObject({ failed: null })
  })

  test('before the cloud gave its names, they stand in capitals, and the shell still understands it', async () => {
    for (const cloud of CLOUDS) {
      const texts = keyTexts(cloud, {}, told('acme-dev'))
      expect([cloud, hasKeyBlanks(texts), hasKeyBlanks(textsOf(cloud))]).toEqual([cloud, true, cloud === 'azure'])
      for (const { as, text } of texts) {
        if (as === 'json') JSON.parse(text)
        else expect((await typed(text)).length).toBeGreaterThan(1)
      }
    }
    // the account of the key is the one of the role, until somebody says otherwise
    expect(keyTexts('aws', { key: KEYS.aws.key }, told('acme-dev'))[0]!.text).toContain(`arn:aws:iam::${NUMBER}:oidc-provider/id.nexgile.example`)
  })
})

describe('what a key says', () => {
  for (const cloud of CLOUDS) {
    test(`${cloud}: a new version wraps, and the old one still opens what it wrapped`, async () => {
      const at = keyOf(cloud)
      const old = await at.wrap(DATA_KEY, AAD)
      change(cloud, { turn: true })
      const fresh = await at.wrap(DATA_KEY, AAD)
      expect([await at.unwrap(old, AAD), await at.unwrap(fresh, AAD)]).toEqual([DATA_KEY, DATA_KEY])
    })

    test(`${cloud}: switched off, waiting for its deletion and gone: each is a refusal, and it goes on when the key is back`, async () => {
      const at = keyOf(cloud)
      const wrapped = await at.wrap(DATA_KEY, AAD)
      for (const [standing, fault] of [['off', 'switched_off'], ['leaving', 'switched_off'], ['gone', 'not_there']] as const) {
        change(cloud, { standing })
        const error = await fails(at.unwrap(wrapped, AAD))
        expect([standing, error.isRefusal, error.fault]).toEqual([standing, true, cloud === 'azure' && standing === 'leaving' ? 'not_there' : fault])
      }
      change(cloud, { standing: 'on' })
      expect(await at.unwrap(wrapped, AAD)).toEqual(DATA_KEY)
    })

    test(`${cloud}: a right that was taken away is a refusal; too many calls and a service that is away are none`, async () => {
      const at = keyOf(cloud)
      const wrapped = await at.wrap(DATA_KEY, AAD)
      change(cloud, { failing: { times: 99, status: 429 } })
      expect(await fails(at.unwrap(wrapped, AAD))).toMatchObject({ fault: 'too_many_calls', isRefusal: false })
      change(cloud, { failing: { times: 99, status: 503 } })
      expect(await fails(at.unwrap(wrapped, AAD))).toMatchObject({ fault: 'no_answer', isRefusal: false })
      change(cloud, { failing: null })
      const setup = await copied(cloud, textsOf(cloud))
      if (setup.aws) setup.aws.roles[0]!.allow = []
      for (const one of [...(setup.google?.keys ?? [])]) one.members = []
      for (const one of [...(setup.azure?.keys ?? [])]) one.clients = []
      clouds.setup(setup)
      expect(await fails(at.unwrap(wrapped, AAD))).toMatchObject({ fault: 'no_right', isRefusal: true })
    }, 30_000)
  }

  test('a key of another region is not there', async () => {
    const settings = { ...KEYS.aws, key: KEYS.aws.key.replace('eu-central-1', 'us-east-1') } as CustomerKeySettings
    const failed = await faultAt(keyOf('aws', { settings }))
    expect(failed).toMatchObject({ step: 'wrap' })
    expect(['no_right', 'not_there']).toContain(failed!.fault)
  })

  test('what the codes of the three services mean', () => {
    expect(['ThrottlingException', 'DisabledException', 'KMSInvalidStateException', 'NotFoundException', 'AccessDeniedException', 'DependencyTimeoutException', 'Forbidden_KeyDisabled', 'ForbiddenByRbac', 'PERMISSION_DENIED', 'FAILED_PRECONDITION', 'status_429', 'status_503', 'nobody_knows'].map(faultOf)).toEqual(
      ['too_many_calls', 'switched_off', 'switched_off', 'not_there', 'no_right', 'no_answer', 'switched_off', 'no_right', 'no_right', 'switched_off', 'too_many_calls', 'no_answer', 'other'])
  })
})
