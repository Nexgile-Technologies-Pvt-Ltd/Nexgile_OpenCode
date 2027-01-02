/**
 * The made-up clouds of the local stack (MCH-13, `infra/dev/fake-clouds.ts`): the clouds' own programs work with them, they refuse what a real one refuses, and
 * they take exactly what the text of the page "Cloud sign-in" lets in when somebody copies it as it stands.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto'
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { fromWebToken } from '@aws-sdk/credential-provider-web-identity'
import type { CloudSettings, CloudSignIn } from '@nexgile/platform-client'
import { identitySubject, usualAudience } from '@nexgile/platform-client'
import { ExternalAccountClient } from 'google-auth-library'
import { everySubject, policyOf, trustOf, type Trust } from '../../../apps/web/src/settings/pages/cloud-sign-in/steps.ts'
import { startFakeClouds, type FakeClouds } from '../fake-clouds.ts'
import { holds } from '../fake-clouds/google.ts'
import { typed, typedAws, typedAzure, typedGoogle, typedVault } from '../fake-clouds/typed.ts'

const ISSUER = 'https://id.nexgile.example'
const ORG = '01999999-0000-7000-8000-00000000000a'
const ROLE = 'arn:aws:iam::123456789012:role/nexgile-readonly'
const NUMBER = '123456789012'
const PROVIDER = `projects/${NUMBER}/locations/global/workloadIdentityPools/nexgile/providers/nexgile`
const ACCOUNT = 'reader@shop-demo.iam.gserviceaccount.com'
const CLIENT = '9b1c2f0a-1111-4222-8333-444455556666'
const TENANT = '7e1c2f0a-1111-4222-8333-444455556666'
const VAULT = 'https://vault.acme.test:8200'
const BUCKET = 'shop-demo-reports'

let clouds: FakeClouds
let documents: ReturnType<typeof Bun.serve>
let key: KeyObject
let now = Date.now()

beforeAll(() => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  key = pair.privateKey
  const jwk = { ...pair.publicKey.export({ format: 'jwk' }), kid: 'one', alg: 'RS256', use: 'sig' }
  documents = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) => Response.json(new URL(request.url).pathname === '/jwks' ? { keys: [jwk] } : { issuer: ISSUER, jwks_uri: `${ISSUER}/jwks`, response_types_supported: ['id_token'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'] }),
  })
  clouds = startFakeClouds({ now: () => now })
  clouds.setup({ readAt: { [ISSUER]: documents.url.origin } })
})
afterAll(async () => {
  await clouds.stop()
  await documents.stop(true)
})
beforeEach(() => {
  now = Date.now()
  clouds.ahead(0)
})

interface Work {
  organization?: string
  organizationId?: string
  repository?: string
  branch?: string
  isOutside?: boolean
  rules?: string[]
  aud: string
}
const b64 = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')
/** A token as the platform makes it (`apps/platform-api/src/modules/cloud-sign-ins/tokens.ts`). */
async function tokenOf({ organization = 'acme-dev', organizationId = ORG, repository = 'acme/shop-demo', branch = 'main', isOutside = false, rules, aud }: Work): Promise<string> {
  const iat = Math.floor(now / 1000) - 180
  const claims = {
    iss: ISSUER, aud, sub: await identitySubject({ organization, repository: { name: repository, branch }, workspaceId: null, isOutside }), iat, nbf: iat, exp: iat + 180 + 900, jti: crypto.randomUUID(),
    organization, organization_id: organizationId, repository, branch, started_by: isOutside ? 'outside' : 'person', ...(rules && { rule_sets: rules }),
  }
  const head = `${b64({ alg: 'RS256', typ: 'JWT', kid: 'one' })}.${b64(claims)}`
  return `${head}.${sign('sha256', Buffer.from(head), key).toString('base64url')}`
}

const at = (host: string): string => `${clouds.url}/${host}`
const post = async (url: string, body: string | object, headers: Record<string, string> = {}) => {
  const answer = await fetch(url, { method: 'POST', headers: { 'content-type': typeof body === 'string' ? 'application/x-www-form-urlencoded' : 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
  return { status: answer.status, text: await answer.text() }
}
const ways = {
  aws: async (token: string) => (await post(at('sts.eu-central-1.amazonaws.com/'), new URLSearchParams({ Action: 'AssumeRoleWithWebIdentity', Version: '2011-06-15', RoleArn: ROLE, RoleSessionName: 'nexgile', WebIdentityToken: token }).toString())).status === 200,
  google: async (token: string, provider = PROVIDER) => {
    const first = await post(at('sts.googleapis.com/v1/token'), { audience: `//iam.googleapis.com/${provider}`, grantType: 'urn:ietf:params:oauth:grant-type:token-exchange', requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token', scope: 'https://www.googleapis.com/auth/cloud-platform', subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt', subjectToken: token })
    if (first.status >= 500) throw new Error(first.text)
    if (first.status !== 200) return false
    const { access_token } = JSON.parse(first.text) as { access_token: string }
    return (await post(at(`iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${ACCOUNT}:generateAccessToken`), { scope: ['https://www.googleapis.com/auth/cloud-platform'] }, { authorization: `Bearer ${access_token}` })).status === 200
  },
  azure: async (token: string) => (await post(at(`login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`), new URLSearchParams({ client_id: CLIENT, client_assertion: token, client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', grant_type: 'client_credentials', scope: 'https://management.azure.com/.default' }).toString())).status === 200,
  vault: async (token: string) => (await post(at('vault.acme.test:8200/v1/auth/jwt/login'), { role: 'nexgile', jwt: token })).status === 200,
}

// ── what the page says ──────────────────────────────────────────────────────

type For = { name?: string; repositories?: Array<{ name: string; branch: string }>; ruleSets?: string[]; outside?: boolean; audience?: string; organization?: string }
async function pageFor(settings: CloudSettings, { name = 'amazon', repositories = [], ruleSets = [], outside = false, audience = '', organization = 'acme-dev' }: For): Promise<{ text: string; trust: Trust; aud: string }> {
  const trust = await trustOf({ repositories: repositories.map((one) => ({ id: crypto.randomUUID(), ...one })), ruleSets: ruleSets.map((set) => ({ id: crypto.randomUUID(), name: set })), outside } as Pick<CloudSignIn, 'repositories' | 'ruleSets' | 'outside'>, { issuer: ISSUER, organization: { name: organization, isFixed: true } }, ORG)
  return { text: policyOf({ name, audience, settings }, trust)!.text, trust, aud: audience || usualAudience(settings)! }
}
const SETTINGS = {
  aws: { cloud: 'aws', role: ROLE, region: 'eu-central-1' },
  google: { cloud: 'google', provider: PROVIDER, account: ACCOUNT, project: 'shop-demo' },
  azure: { cloud: 'azure', tenant: TENANT, client: CLIENT, subscription: '' },
  vault: { cloud: 'vault', address: VAULT, role: 'nexgile', mount: 'jwt', namespace: '' },
} satisfies Record<string, CloudSettings>
type Which = keyof typeof SETTINGS

/** Copies the text of the page into the cloud, and gives back the audience of its tokens. */
async function enter(cloud: Which, what: For): Promise<string> {
  const { text, aud } = await pageFor(SETTINGS[cloud], what)
  if (cloud === 'aws') clouds.setup({ aws: typedAws(text, { issuer: ISSUER, audience: aud, role: ROLE, allow: [], buckets: [] }) })
  if (cloud === 'google') clouds.setup({ google: await typedGoogle(text, { number: NUMBER, buckets: [] }) })
  if (cloud === 'azure') clouds.setup({ azure: await typedAzure(text, { id: TENANT, storage: [] }) })
  if (cloud === 'vault') clouds.setup({ vault: await typedVault(text, { host: 'vault.acme.test:8200', policies: { POLICY: [] }, secrets: {} }) })
  return aud
}
const SHOP = { name: 'acme/shop-demo', branch: 'main' }
const PAY = { name: 'acme/pay', branch: 'release/2 x' }

describe('the text of the page, copied into a cloud as it stands', () => {
  for (const cloud of ['aws', 'google', 'azure', 'vault'] as const) {
    test(`${cloud}: one repository, its own branch, and nobody else`, async () => {
      const aud = await enter(cloud, { repositories: [SHOP] })
      expect(await ways[cloud](await tokenOf({ aud }))).toBe(true)
      expect(await ways[cloud](await tokenOf({ aud, branch: 'dev' }))).toBe(false)
      expect(await ways[cloud](await tokenOf({ aud, repository: 'acme/shop-demo-2' }))).toBe(false)
      expect(await ways[cloud](await tokenOf({ aud, isOutside: true }))).toBe(false)
      expect(await ways[cloud](await tokenOf({ aud, organization: 'globex-dev', organizationId: crypto.randomUUID() }))).toBe(false)
      expect(await ways[cloud](await tokenOf({ aud: 'https://somebody-else.example' }))).toBe(false)
    })
    test(`${cloud}: two repositories, one with a strange branch, also for work from outside`, async () => {
      const aud = await enter(cloud, { repositories: [SHOP, PAY], outside: true })
      for (const isOutside of [false, true]) {
        expect(await ways[cloud](await tokenOf({ aud, isOutside }))).toBe(true)
        expect(await ways[cloud](await tokenOf({ aud, isOutside, repository: PAY.name, branch: PAY.branch }))).toBe(true)
        expect(await ways[cloud](await tokenOf({ aud, isOutside, repository: PAY.name, branch: 'main' }))).toBe(false)
      }
    })
  }

  for (const cloud of ['google', 'vault'] as const) {
    test(`${cloud}: sets of rules, with names that a shell and a condition would take apart`, async () => {
      const names = [`Pay! "all" $HOME \`id\` it's`, 'Back\\slash']
      const aud = await enter(cloud, { ruleSets: names })
      expect(await ways[cloud](await tokenOf({ aud, rules: [names[0]!] }))).toBe(true)
      expect(await ways[cloud](await tokenOf({ aud, rules: ['Other', names[1]!], repository: 'acme/any', branch: 'any' }))).toBe(true)
      expect(await ways[cloud](await tokenOf({ aud, rules: ['Other'] }))).toBe(false)
      expect(await ways[cloud](await tokenOf({ aud }))).toBe(false)
      expect(await ways[cloud](await tokenOf({ aud, rules: names, isOutside: true }))).toBe(false)
      expect(await ways[cloud](await tokenOf({ aud, rules: names, organization: 'globex-dev', organizationId: crypto.randomUUID() }))).toBe(false)
      const withOutside = await enter(cloud, { ruleSets: ['Payments'], outside: true })
      expect(await ways[cloud](await tokenOf({ aud: withOutside, rules: ['Payments'], isOutside: true }))).toBe(true)
    })
  }

  test('Amazon: sets of rules are known by the audience that no other sign-in has', async () => {
    const aud = await enter('aws', { ruleSets: ['Payments'], audience: 'nexgile-payments' })
    expect(aud).toBe('nexgile-payments')
    expect(await ways.aws(await tokenOf({ aud, repository: 'acme/any', branch: 'any' }))).toBe(true)
    expect(await ways.aws(await tokenOf({ aud: 'sts.amazonaws.com' }))).toBe(false)
    expect(await ways.aws(await tokenOf({ aud, isOutside: true }))).toBe(false)
    expect(await ways.aws(await tokenOf({ aud, organization: 'acme-dev-2' }))).toBe(false)
    expect(everySubject({ organization: { id: ORG, name: 'acme-dev' }, outside: true })).toEqual(['org:acme-dev:*', 'outside:org:acme-dev:*'])
  })

  test('Google: an audience of its own is told to the provider', async () => {
    const aud = await enter('google', { repositories: [SHOP], audience: 'nexgile-own' })
    expect(await ways.google(await tokenOf({ aud }))).toBe(true)
    expect(await ways.google(await tokenOf({ aud: `https://iam.googleapis.com/${PROVIDER}` }))).toBe(false)
  })

  test('before the cloud gave its names, they stand in capitals, and the shell still understands it', async () => {
    const google = await pageFor({ cloud: 'google', provider: '', account: '', project: '' }, { name: 'for-the-payments-of-the-whole-shop', ruleSets: ['Payments'], audience: 'x' })
    expect(google.text).toContain('SERVICE-ACCOUNT')
    expect(google.text).toContain('projects/PROJECT-NUMBER/')
    // at most 32 characters, and no hyphen at the end
    expect((await typedGoogle(google.text, { number: NUMBER, buckets: [] })).pools[0]!.pool).toBe('nexgile-for-the-payments-of-the')
    expect((await pageFor({ cloud: 'azure', tenant: '', client: '', subscription: '' }, { repositories: [SHOP] })).text).toContain('--id CLIENT-ID')
    expect((await pageFor({ cloud: 'aws', role: '', region: '' }, { repositories: [SHOP] })).text).toContain('arn:aws:iam::ACCOUNT-NUMBER:oidc-provider/id.nexgile.example')
    const vault = await pageFor({ cloud: 'vault', address: '', role: '', mount: 'ci/jwt', namespace: 'team-a' }, { repositories: [SHOP], audience: 'x' })
    expect((await typed(vault.text)).map((call) => call.words.slice(1, 3).join(' '))).toEqual(['auth enable', 'write auth/ci/jwt/config', 'write auth/ci/jwt/role/ROLE'])
  })
})

// ── the clouds' own programs ────────────────────────────────────────────────

describe('the programs of the clouds', () => {
  const allow = [{ action: 's3:*Object', resource: `arn:aws:s3:::${BUCKET}/*` }]
  test('the program of Amazon signs in, writes a file and reads it, until the role ends', async () => {
    const { text, aud } = await pageFor(SETTINGS.aws, { repositories: [SHOP] })
    clouds.setup({ aws: typedAws(text, { issuer: ISSUER, audience: aud, role: ROLE, allow, buckets: [BUCKET] }) })
    const credentials = fromWebToken({ roleArn: ROLE, roleSessionName: 'nexgile-thread', webIdentityToken: await tokenOf({ aud }), durationSeconds: 900, clientConfig: { region: 'eu-central-1', endpoint: at('sts.eu-central-1.amazonaws.com') } })
    const s3 = new S3Client({ region: 'eu-central-1', credentials, endpoint: at('s3.eu-central-1.amazonaws.com'), forcePathStyle: true, maxAttempts: 1 })
    await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: 'a report/über.txt', Body: 'made in a workspace' }))
    expect(await (await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: 'a report/über.txt' }))).Body!.transformToString()).toBe('made in a workspace')
    expect([...clouds.clouds.aws!.files.keys()]).toEqual([`${BUCKET}/a report/über.txt`])
    await expect(s3.send(new PutObjectCommand({ Bucket: 'another', Key: 'x', Body: 'x' }))).rejects.toThrow()
    s3.destroy()
  })

  test('two accounts stand side by side: a role, a key and a file belong to one of them', async () => {
    const { text, aud } = await pageFor(SETTINGS.aws, { repositories: [SHOP] })
    const [one, other] = [ROLE, ROLE.replace('123456789012', '210987654321')]
    for (const role of [one, other]) clouds.setup({ aws: typedAws(text.replaceAll('123456789012', role.split(':')[4]!), { issuer: ISSUER, audience: aud, role, allow, buckets: role === one ? [BUCKET] : ['another'] }) })
    const s3For = async (roleArn: string) => {
      const credentials = fromWebToken({ roleArn, roleSessionName: 'nexgile-thread', webIdentityToken: await tokenOf({ aud }), durationSeconds: 900, clientConfig: { region: 'eu-central-1', endpoint: at('sts.eu-central-1.amazonaws.com') } })
      return new S3Client({ region: 'eu-central-1', credentials, endpoint: at('s3.eu-central-1.amazonaws.com'), forcePathStyle: true, maxAttempts: 1 })
    }
    const file = { Bucket: BUCKET, Key: 'side-by-side.txt', Body: 'made in a workspace' }
    await (await s3For(one)).send(new PutObjectCommand(file))
    await expect((await s3For(other)).send(new PutObjectCommand(file))).rejects.toThrow('The specified bucket does not exist')
    const { aws } = (await (await fetch(at('_dev'))).json()) as { aws: Array<{ account: string; files: Array<{ name: string }> }> }
    expect(aws.map(({ account, files }) => [account, files.some(({ name }) => name.endsWith('side-by-side.txt'))])).toEqual([['123456789012', true], ['210987654321', false]])
    // an account that nobody set
    await expect((await s3For(ROLE.replace('123456789012', '333333333333'))).send(new PutObjectCommand(file))).rejects.toThrow('Not authorized')
  })

  test('the program of Google signs in with the file that a workspace has', async () => {
    const { text, aud } = await pageFor(SETTINGS.google, { repositories: [SHOP] })
    clouds.setup({ google: await typedGoogle(text, { number: NUMBER, buckets: [{ name: BUCKET, members: [`serviceAccount:${ACCOUNT}`] }] }) })
    const client = ExternalAccountClient.fromJSON({
      type: 'external_account',
      audience: `//iam.googleapis.com/${PROVIDER}`,
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
      token_url: at('sts.googleapis.com/v1/token'),
      service_account_impersonation_url: at(`iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${ACCOUNT}:generateAccessToken`),
      subject_token_supplier: { getSubjectToken: () => tokenOf({ aud }) },
    } as Parameters<typeof ExternalAccountClient.fromJSON>[0])!
    const { token } = await client.getAccessToken()
    const saved = await fetch(at(`storage.googleapis.com/upload/storage/v1/b/${BUCKET}/o?uploadType=media&name=a.txt`), { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: 'made in a workspace' })
    expect(saved.status).toBe(200)
    expect([...clouds.clouds.google!.files.keys()]).toEqual([`${BUCKET}/a.txt`])
  })
})

// ── what a real one refuses ─────────────────────────────────────────────────

describe('what a cloud refuses', () => {
  test('a token whose time is over, one that another key signed, one with another algorithm, and one of another issuer', async () => {
    const aud = await enter('aws', { repositories: [SHOP] })
    const good = await tokenOf({ aud })
    expect(await ways.aws(good)).toBe(true)
    const [head, claims, signature] = good.split('.') as [string, string, string]
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    expect(await ways.aws(`${head}.${claims}.${sign('sha256', Buffer.from(`${head}.${claims}`), other).toString('base64url')}`)).toBe(false)
    expect(await ways.aws(`${b64({ alg: 'none', typ: 'JWT' })}.${claims}.`)).toBe(false)
    expect(await ways.aws(`${b64({ alg: 'HS256', typ: 'JWT', kid: 'one' })}.${claims}.${signature}`)).toBe(false)
    const said = JSON.parse(Buffer.from(claims, 'base64url').toString()) as object
    const body = `${head}.${b64({ ...said, iss: `${ISSUER}/` })}`
    expect(await ways.aws(`${body}.${sign('sha256', Buffer.from(body), key).toString('base64url')}`)).toBe(false)
    clouds.ahead(3_600)
    expect(await ways.aws(good)).toBe(false)
  })

  test('a website of somebody else beside the clouds: what is in it, and who asked for it', async () => {
    clouds.setup({ pages: { 'partner.test/delivery.json': { cup: '2 days' } } })
    const asks = (path: string) => fetch(`${clouds.url}${path}`)
    expect(await (await asks('/partner.test/delivery.json')).json()).toEqual({ cup: '2 days' })
    expect((await asks('/partner.test/other.json')).status).toBe(404)
    expect(clouds.calls.at(-1)).toEqual({ host: 'partner.test', method: 'GET', path: '/delivery.json', status: 200 })
  })

  test('the conditions of Google: a claim that is not there refuses, and has() asks for it first', () => {
    const claims = { a: 'x', list: ['one', 'two'], sub: 'org:acme' }
    for (const [condition, expected] of [
      ['assertion.a == "x"', true], ["assertion.a == 'y'", false], ['assertion.a != "y" && assertion.sub.startsWith("org:")', true], ['!assertion.sub.startsWith("org:")', false],
      ['"two" in assertion.list', true], ['"three" in assertion.list || "one" in assertion.list', true], ['has(assertion.no) && "x" in assertion.no', false], ['"x" in assertion.no', false], ['!("x" in assertion.no)', false],
      ['assertion.no == "x" || assertion.a == "x"', true], ['assertion.no != "x"', false], ['(assertion.a == "y" || "one" in assertion.list) && has(assertion.sub)', true], ['assertion.list == "one"', false],
    ] as const) expect([condition, holds(condition, claims)]).toEqual([condition, expected])
    for (const strange of ['assertion.a.matches("x")', 'attribute.a == "x"', 'assertion.a == "x" assertion.a', 'size(assertion.a) > 1', '(assertion.a == "x"']) expect(() => holds(strange, claims)).toThrow('does not know the condition')
  })
})
