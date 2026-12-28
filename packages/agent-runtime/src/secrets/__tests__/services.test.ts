/** Each key service against a made-up one: how the Runtime signs in, what it asks, and what each answer means. */
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { azureService } from '../azure.ts'
import { keyServices, localSecrets, secretServicesSettings, SecretUnreadable, type KeyService } from '../index.ts'
import { madeUpAws, madeUpAzure, madeUpVault, MadeUpService } from '../../testing/key-services.ts'

const open: MadeUpService[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map((service) => service.close()))
})
const start = async <T extends { service: MadeUpService }>(made: T): Promise<T> => {
  open.push(await made.service.open())
  return made
}

const folder = mkdtempSync(join(tmpdir(), 'secrets-'))
const tokenFile = join(folder, 'pod-token')
writeFileSync(tokenFile, 'made-up-pod-token\n')
const env: Record<string, string> = { VAULT_TOKEN: 't-root', SECRET_ID: 'made-up-secret-id', CLIENT_SECRET: 'made-up-client-secret', AWS_ID: 'AKIAMADEUP', AWS_KEY: 'made-up-aws-key' }
const parts = (now = () => new Date()) => ({ fetch: (input: string | URL | Request, init?: RequestInit) => fetch(input, init), own: localSecrets(env), now })
const codeOf = async (read: Promise<string>): Promise<string> => read.catch((error: unknown) => (error instanceof SecretUnreadable ? `${error.code}: ${error.message}` : Promise.reject(error)))

const vaultOf = (address: string, access: object, more: object = {}, now?: () => Date): KeyService => keyServices(secretServicesSettings.parse({ vault: { address, access, ...more } }), parts(now)).vault!
const awsOf = (address: string, access: unknown = { accessKeyId: { env: 'AWS_ID' }, secretAccessKey: { env: 'AWS_KEY' } }): KeyService => keyServices(secretServicesSettings.parse({ aws: { region: 'eu-central-1', address, access } }), parts()).aws!
const azureOf = (address: string, access: object | 'machine' = { tenant: 'tenant-1', clientId: 'client-1', secret: { env: 'CLIENT_SECRET' } }, now?: () => Date): KeyService =>
  azureService(secretServicesSettings.parse({ azure: { address, access, signInAddress: address } }).azure!, { ...parts(now), machineAddress: `${address}/metadata/identity/oauth2/token` })

describe('Vault', () => {
  test('gives a field of a secret, from both versions of its engine', async () => {
    const { service } = await start(madeUpVault({ namespace: 'team-a' }))
    const vault = vaultOf(`${service.url}/`, { token: { env: 'VAULT_TOKEN' } }, { namespace: 'team-a' })
    expect(await vault.read('secret/data/finance/ledger#key')).toBe('vault-value-1')
    expect(await vault.read('kv/finance/ledger#key')).toBe('vault-value-1')
    // a sign-in that needs several parts gets them together
    for (const path of ['secret/data/finance/ledger', 'kv/finance/ledger']) expect(JSON.parse(await vault.read(`${path}#*`))).toEqual({ key: 'vault-value-1', port: 443 })
  })

  test('says what is wrong, and never what the service wrote', async () => {
    const { service } = await start(madeUpVault())
    const vault = vaultOf(service.url, { token: { env: 'VAULT_TOKEN' } })
    expect(await codeOf(vault.read('secret/data/finance/nothing#key'))).toStartWith('not_there: There is no "secret/data/finance/nothing" in Vault')
    expect(await codeOf(vault.read('secret/data/finance/ledger#other'))).toBe('not_there: "secret/data/finance/ledger" in Vault has no field "other".')
    expect(await codeOf(vault.read('secret/data/finance/ledger#constructor'))).toStartWith('not_there: ')
    expect(await codeOf(vault.read('secret/data/finance/nothing#*'))).toStartWith('not_there: ')
    expect(await codeOf(vault.read('secret/data/finance/ledger#port'))).toStartWith('not_usable: ')
    expect(await codeOf(vault.read('closed/x#key'))).toBe('not_allowed: Vault does not let the Runtime read "closed/x".')
    expect(await codeOf(vaultOf(service.url, { token: { env: 'NOT_SET' } }).read('kv/finance/ledger#key'))).toBe('not_allowed: The Runtime has no access to the key service. The variable NOT_SET is empty or not set.')
  })

  test('signs in once for all calls, with a role or with the account of the pod, and again before the end', async () => {
    for (const access of [{ roleId: 'finance-role', secretId: { env: 'SECRET_ID' } }, { kubernetesRole: 'agents', tokenFile, mount: 'clusters/west' }]) {
      const { service, tokens } = await start(madeUpVault({ lease: 1200 }))
      let now = Date.now()
      const vault = vaultOf(service.url, access, {}, () => new Date(now))
      const logins = () => service.asked.filter(({ path }) => path.endsWith('/login')).length
      expect(await Promise.all(Array.from({ length: 5 }, () => vault.read('kv/finance/ledger#key')))).toEqual(Array(5).fill('vault-value-1'))
      expect(logins()).toBe(1)
      now += 899_000
      await vault.read('kv/finance/ledger#key')
      expect(logins()).toBe(1)
      now += 2_000
      // nobody waits for the new one while the old one holds
      expect(await Promise.all(Array.from({ length: 5 }, () => vault.read('kv/finance/ledger#key')))).toEqual(Array(5).fill('vault-value-1'))
      while (logins() < 2) await Bun.sleep(5)
      await vault.read('kv/finance/ledger#key')
      expect(logins()).toBe(2)
      // an administrator of Vault took the token back
      tokens.clear()
      expect(await vault.read('kv/finance/ledger#key')).toBe('vault-value-1')
      expect(logins()).toBe(3)
      // this one is closed with each token: one more sign-in and no more
      expect(await codeOf(vault.read('closed/x#key'))).toStartWith('not_allowed: ')
      expect(logins()).toBe(4)
    }
  })

  test('gives an access with a short life, or one that does not end: it is used all the same for several calls', async () => {
    for (const lease of [40, 0]) {
      const { service } = await start(madeUpVault({ lease }))
      let now = Date.now()
      const vault = vaultOf(service.url, { roleId: 'finance-role', secretId: { env: 'SECRET_ID' } }, {}, () => new Date(now))
      for (let i = 0; i < 3; i++) {
        await vault.read('kv/finance/ledger#key')
        now += 9_000
      }
      expect([lease, service.asked.length]).toEqual([lease, 4])
    }
  })

  test('that lets the Runtime not in names the setting', async () => {
    const { service } = await start(madeUpVault())
    expect(await codeOf(vaultOf(service.url, { roleId: 'another', secretId: { env: 'SECRET_ID' } }).read('kv/finance/ledger#key'))).toBe('not_allowed: Vault does not let the Runtime in (HTTP 400 at "auth/approle/login"). Look at "secrets.vault.access" in the settings.')
  })
})

describe('AWS Secrets Manager', () => {
  test('gives a text, bytes or a field of JSON', async () => {
    const { service } = await start(madeUpAws())
    const aws = awsOf(service.url)
    expect(await aws.read('finance/ledger')).toBe('aws-value-1')
    expect(await aws.read('finance/bytes')).toBe('aws-bytes-1')
    expect(await aws.read('finance/login#password')).toBe('aws-field-1')
  })

  test('says what is wrong', async () => {
    const { service } = await start(madeUpAws())
    const aws = awsOf(service.url)
    expect(await codeOf(aws.read('finance/nothing'))).toBe('not_there: There is no "finance/nothing" in AWS Secrets Manager.')
    expect(await codeOf(aws.read('finance/leaving'))).toStartWith('not_there: ')
    expect(await codeOf(aws.read('finance/empty'))).toBe('not_usable: "finance/empty" in AWS Secrets Manager has no value.')
    expect(await codeOf(aws.read('finance/closed'))).toBe('not_allowed: AWS Secrets Manager does not let the Runtime read "finance/closed" (AccessDeniedException).')
    expect(await codeOf(aws.read('finance/busy'))).toStartWith('away: ')
    expect(await codeOf(aws.read('finance/login#host'))).toStartWith('not_there: ')
    expect(await codeOf(aws.read('finance/login#port'))).toStartWith('not_usable: ')
    expect(await codeOf(aws.read('finance/ledger#key'))).toStartWith('not_usable: ')
    expect(await codeOf(awsOf(service.url, { accessKeyId: { env: 'NOT_SET' }, secretAccessKey: { env: 'AWS_KEY' } }).read('finance/ledger'))).toStartWith('not_allowed: The Runtime has no access to the key service.')
  })
})

describe('the identity of a machine in AWS', () => {
  const names = ['AWS_ROLE_ARN', 'AWS_WEB_IDENTITY_TOKEN_FILE', 'AWS_CONTAINER_CREDENTIALS_FULL_URI', 'AWS_EC2_METADATA_DISABLED', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE', 'AWS_SHARED_CREDENTIALS_FILE', 'AWS_CONFIG_FILE']
  const before = Object.fromEntries(names.map((name) => [name, process.env[name]]))
  const machine = (given: Record<string, string>) => {
    for (const name of names) delete process.env[name]
    Object.assign(process.env, { AWS_EC2_METADATA_DISABLED: 'true', AWS_SHARED_CREDENTIALS_FILE: join(folder, 'none'), AWS_CONFIG_FILE: join(folder, 'none'), ...given })
  }
  afterEach(() => {
    for (const name of names) {
      if (before[name] === undefined) delete process.env[name]
      else process.env[name] = before[name]
    }
  })

  test('is the role of the container', async () => {
    const { service } = await start(madeUpAws())
    const role = await start({ service: new MadeUpService(() => ({ status: 200, body: { AccessKeyId: 'AKIAMADEUP', SecretAccessKey: 'made-up-aws-key', Token: 'made-up-session', Expiration: new Date(Date.now() + 3_600_000).toISOString() } })) })
    machine({ AWS_CONTAINER_CREDENTIALS_FULL_URI: `${role.service.url}/role` })
    expect(await awsOf(service.url, 'machine').read('finance/ledger')).toBe('aws-value-1')
    expect(service.asked[0]!.headers['x-amz-security-token']).toBe('made-up-session')
  })

  test('is the role that Kubernetes gives, and each call goes through the network of the Runtime', async () => {
    const { service } = await start(madeUpAws())
    machine({ AWS_ROLE_ARN: 'arn:aws:iam::000000000000:role/agents', AWS_WEB_IDENTITY_TOKEN_FILE: tokenFile })
    const asked: string[] = []
    const network = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const { host } = new URL(String(input))
      asked.push(host)
      if (!host.startsWith('sts.')) return fetch(input, init)
      expect(new URLSearchParams(String(init!.body)).get('WebIdentityToken')).toBe('made-up-pod-token\n')
      return new Response(`<AssumeRoleWithWebIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><AssumeRoleWithWebIdentityResult><Credentials><AccessKeyId>AKIAMADEUP</AccessKeyId><SecretAccessKey>made-up</SecretAccessKey><SessionToken>s</SessionToken><Expiration>${new Date(Date.now() + 3_600_000).toISOString()}</Expiration></Credentials></AssumeRoleWithWebIdentityResult></AssumeRoleWithWebIdentityResponse>`, { headers: { 'content-type': 'text/xml' } })
    }
    const aws = keyServices(secretServicesSettings.parse({ aws: { region: 'eu-central-1', address: service.url, access: 'machine' } }), { ...parts(), fetch: network }).aws!
    expect(await aws.read('finance/ledger')).toBe('aws-value-1')
    expect(asked).toEqual(['sts.eu-central-1.amazonaws.com', new URL(service.url).host])
  })

  test('that has none is said', async () => {
    const { service } = await start(madeUpAws())
    machine({})
    expect(await codeOf(awsOf(service.url, 'machine').read('finance/ledger'))).toBe('not_allowed: The Runtime has no access to AWS Secrets Manager: this machine has no identity. Look at "secrets.aws.access" in the settings.')
    expect(service.asked).toEqual([])
  })
})

describe('Azure Key Vault', () => {
  test('gives a secret, signed in with a client, with the account of the pod, or with the identity of the machine', async () => {
    for (const access of [undefined, { tenant: 'tenant-1', clientId: 'client-1', tokenFile }, 'machine' as const]) {
      const { service, tokens } = await start(madeUpAzure())
      const azure = azureOf(service.url, access)
      expect(await azure.read('finance-ledger')).toBe('azure-value-1')
      expect(await azure.read('finance-ledger')).toBe('azure-value-1')
      expect(service.asked.length).toBe(3)
      tokens.clear()
      expect(await azure.read('finance-ledger')).toBe('azure-value-1')
    }
  })

  test('says what is wrong', async () => {
    const { service } = await start(madeUpAzure())
    const azure = azureOf(service.url)
    expect(await codeOf(azure.read('finance-nothing'))).toBe('not_there: There is no "finance-nothing" in Azure Key Vault.')
    expect(await codeOf(azure.read('finance-off'))).toStartWith('not_allowed: ')
    expect(await codeOf(azure.read('finance-empty'))).toBe('not_usable: "finance-empty" in Azure Key Vault has no value.')
    expect(await codeOf(azure.read('finance-foreign'))).toBe('not_allowed: Azure Key Vault does not accept the identity of the Runtime.')
    expect(await codeOf(azureOf(service.url, { tenant: 'tenant-1', clientId: 'another', secret: { env: 'CLIENT_SECRET' } }).read('finance-ledger'))).toBe('not_allowed: Azure does not let the Runtime in (HTTP 401, AADSTS7000215). The secret of the client is wrong. Azure shows its value only once, and the id beside it is not the secret. Look at "secrets.azure.access" in the settings.')
  })
})

describe('a service', () => {
  const kinds: Array<[string, () => { service: MadeUpService }, (url: string) => KeyService, string]> = [
    ['Vault', madeUpVault, (url) => vaultOf(url, { token: { env: 'VAULT_TOKEN' } }), 'kv/finance/ledger#key'],
    ['AWS', madeUpAws, (url) => awsOf(url), 'finance/ledger'],
    ['Azure', madeUpAzure, (url) => azureOf(url), 'finance-ledger'],
  ]
  for (const [name, make, of, reference] of kinds) {
    test(`that is away, slow or sealed: it is asked once, and it passes by itself (${name})`, async () => {
      const { service } = await start(make())
      const reader = of(service.url)
      expect(await reader.read(reference)).toEndWith('-value-1')
      const before = service.asked.length
      for (const status of [500, 503, 429]) {
        service.fault = { status, body: { message: 'made-up trouble' } }
        expect(await codeOf(reader.read(reference))).toStartWith('away: ')
      }
      expect(service.asked.length).toBe(before + 3)
      const real = AbortSignal.timeout.bind(AbortSignal)
      const limit = spyOn(AbortSignal, 'timeout').mockImplementation(() => real(30))
      service.fault = 'no_answer'
      expect(await codeOf(reader.read(reference))).toMatch(/^away: .* did not answer within 10 seconds\.$/)
      expect(limit).toHaveBeenCalledWith(10_000)
      limit.mockRestore()
      service.fault = 'none'
      expect(await reader.read(reference)).toEndWith('-value-1')
      await service.close()
      expect(await codeOf(reader.read(reference))).toMatch(/^away: .* cannot be reached \(\w+\)\.$/)
    })

    test(`that refuses, or points to another address: nothing goes there (${name})`, async () => {
      const other = await start(make())
      const { service } = await start(make())
      const reader = of(service.url)
      await reader.read(reference)
      service.fault = { status: 400, body: { message: 'made-up trouble' } }
      expect(await codeOf(reader.read(reference))).toMatch(/^not_allowed: [^"]*"[^"]+" ?\(?.*\.$/)
      service.fault = { status: 307, headers: { location: `${other.service.url}/v1/kv/finance/ledger` } }
      expect(await codeOf(reader.read(reference))).toMatch(name === 'AWS' ? /^away: / : /^not_allowed: .* sends the question to another address/)
      expect(other.service.asked).toEqual([])
    })

    test(`that is asked by a call which ends: the reason of the call comes back (${name})`, async () => {
      const { service } = await start(make())
      service.fault = 'no_answer'
      const call = new AbortController()
      const reading = of(service.url).read(reference, call.signal)
      while (service.asked.length === 0) await Bun.sleep(1)
      call.abort(new Error('the call ended'))
      // the sign-in belongs to all calls, so only the question itself ends with this one
      if (name !== 'Azure') await expect(reading).rejects.toThrow('the call ended')
      else {
        await service.close()
        expect(await codeOf(reading)).toStartWith('away: ')
      }
    })
  }

  test('that gives too much is refused before all of it is read', async () => {
    const { service, secrets } = await start(madeUpVault())
    secrets['finance/ledger']!.other = 'x'.repeat(8 * 64 * 1024)
    expect(await codeOf(vaultOf(service.url, { token: { env: 'VAULT_TOKEN' } }).read('kv/finance/ledger#key'))).toBe('not_usable: Vault gave an answer that is too long.')
  })
})

test('the settings refuse a value, an address without encryption and a way that is none', () => {
  const problems = (settings: object) => secretServicesSettings.safeParse(settings).error?.issues.length ?? 0
  expect(problems({ vault: { address: 'https://vault.example.com:8200', access: { token: { env: 'VAULT_TOKEN' } } } })).toBe(0)
  expect(problems({ vault: { address: 'https://vault.example.com', access: { token: 'hvs.value' } } })).toBe(1)
  expect(problems({ vault: { address: 'http://vault.example.com', access: { token: { env: 'VAULT_TOKEN' } } } })).toBe(1)
  expect(problems({ vault: { address: 'https://me:pw@vault.example.com', access: { token: { env: 'VAULT_TOKEN' } } } })).toBe(1)
  expect(problems({ vault: { address: 'https://vault.example.com', access: { kubernetesRole: 'agents', mount: '../sys' } } })).toBe(1)
  expect(problems({ aws: { region: 'Frankfurt', access: 'machine' } })).toBe(1)
  expect(problems({ azure: { address: 'https://acme.vault.azure.net', access: 'nobody' } })).toBe(1)
  expect(problems({ gcp: {} })).toBe(1)
})
