import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigError, loadConfig, redactedConfig } from '../../../../config.ts'
import { createRunnerCa } from '../../../../modules/runners/providers/runner-ca.ts'
import { addressIn, isHostedFor, labelIn, USUAL_CERTIFICATES } from '../settings.ts'

const KEY = Buffer.alloc(32, 7).toString('base64')
const DATABASE = 'postgres://postgres:very-secret@127.0.0.1:5432/postgres'
const LOCAL = {
  DATABASE_URL: 'postgres://nexgile_app:x@127.0.0.1:5442/nexgile', PLATFORM_MASTER_KEY: KEY, PLATFORM_UNSUBSCRIBE_KEY: KEY,
  STUDIO_HOSTED_REAL: 'all', STUDIO_HOSTED_REGIONS: 'here', STUDIO_HOSTED_HERE_PROVIDER: 'made-up', STUDIO_HOSTED_HERE_NAME: 'This computer', STUDIO_HOSTED_HERE_ADDRESS: 'http://hosted.localhost:4100', STUDIO_HOSTED_HERE_DATABASE: DATABASE,
}
type Env = Record<string, string | undefined>
const wrongIn = (env: Env): string[] => {
  try {
    loadConfig(env)
    return []
  } catch (err) {
    if (err instanceof ConfigError) return [...err.problems]
    throw err
  }
}
const names = (env: Env): string[] => [...new Set(wrongIn(env).map((one) => one.split(':')[0]!))]

const dir = mkdtempSync(join(tmpdir(), 'hosted-'))
const file = (name: string, text: string) => (writeFileSync(join(dir, name), text), join(dir, name))
const ca = createRunnerCa({ commonName: 'the authority of the hosted Runtimes (test)' })
const digest = `@sha256:${'d'.repeat(64)}`
const region = (code: string, at: string): Env => {
  const of = `STUDIO_HOSTED_${code.toUpperCase()}_`
  return {
    [`${of}PROVIDER`]: 'fly-machines', [`${of}NAME`]: code.toUpperCase(), [`${of}ADDRESS`]: `https://${code}.hosted.example.net`, [`${of}GOES_OUT_FROM`]: '203.0.113.14, 2001:db8::14', [`${of}LOGS_REGION`]: at, [`${of}WITHIN`]: `${at},${code}-west`,
    [`${of}BUCKETS_ADDRESS`]: `https://s3.${code}.example.net/`, [`${of}BUCKETS_REGION`]: `${code}-west`, [`${of}BUCKETS_KEY_ID`]: 'made-up-id', [`${of}BUCKETS_KEY_FILE`]: file(`bucket-${code}`, 'made-up-bucket-key\n'),
    [`${of}COPIES_ADDRESS`]: `https://copies.${code}.example.org/`, [`${of}COPIES_REGION`]: `${code}-west`, [`${of}COPIES_KEY_ID`]: 'made-up-copies-id', [`${of}COPIES_KEY_FILE`]: file(`copies-${code}`, 'made-up-copies-key\n'),
    [`${of}RUNNER_FLY_API_TOKEN_FILE`]: file('token', 'made-up-token\n'), [`${of}RUNNER_FLY_APP`]: `nexgile-hosted-${code}`, [`${of}RUNNER_FLY_EGRESS_APP`]: `nexgile-hosted-${code}-egress`, [`${of}RUNNER_FLY_REGION`]: at,
    [`${of}RUNNER_FLY_PLATFORM_URL`]: 'https://nexgile-staging-api.internal:8081', [`${of}RUNNER_TLS_CA_FILE`]: file('ca.pem', ca.certPem), [`${of}RUNNER_TLS_CA_KEY_FILE`]: file('key.pem', ca.keyPem),
  }
}
const STAGING: Env = {
  PLATFORM_MASTER_KEY: KEY, PLATFORM_UNSUBSCRIBE_KEY: KEY, NEXGILE_ENV: 'staging', NEXGILE_CLOUD: 'fly', PLATFORM_MAX_RUNNING_RUNNERS: '10', PLATFORM_SMTP_URL: 'smtps://u:p@mail.example.com', PLATFORM_EMAIL_FROM: 'Nexgile <no-reply@example.com>',
  DATABASE_SYSTEM_URL: 'postgres://nexgile_system:x@db.example.com:5432/nexgile?sslmode=verify-full', DATABASE_URL: 'postgres://nexgile_app:x@db.example.com:5432/nexgile?sslmode=verify-full',
  PLATFORM_PUBLIC_URL: 'https://app.staging.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32), PLATFORM_EDGE_SECRET: 'e'.repeat(32),
  STUDIO_HOSTED_REAL: 'acme, globex,acme', STUDIO_HOSTED_REGIONS: 'eu,us', STUDIO_HOSTED_IMAGE: `registry.fly.io/nexgile-hosted${digest}`, STUDIO_HOSTED_IMAGE_VERSION: '1.8.3', ...region('eu', 'fra'), ...region('us', 'iad'),
}

describe('on a computer', () => {
  test('without the switch there are none, and a wrong name is still said', () => {
    for (const real of [undefined, '', 'off', ' off ']) {
      expect(loadConfig({ ...LOCAL, ...Object.fromEntries(Object.keys(LOCAL).filter((name) => name.startsWith('STUDIO_HOSTED_')).map((name) => [name, undefined])), STUDIO_HOSTED_REAL: real }).hosted).toBeNull()
      // with a region somebody can have one already: nobody orders, and it goes on
      expect(loadConfig({ ...LOCAL, STUDIO_HOSTED_REAL: real }).hosted).toMatchObject({ for: [], doors: ['here'], regions: [{ code: 'here' }] })
    }
    expect(wrongIn({ ...LOCAL, STUDIO_HOSTED_REAL: 'off', STUDIO_HOSTED_REGION: 'eu', STUDIO_HOSTED_EU_NAME: 'EU' }).map((one) => one.split(' ')[0])).toEqual(['STUDIO_HOSTED_EU_NAME', 'STUDIO_HOSTED_REGION'])
  })

  test('what is usual', () => {
    expect(loadConfig(LOCAL).hosted).toEqual({
      for: 'all', image: '', version: '', isSecurity: false, doors: ['here'], certificates: null, ownKeys: null, watch: { places: [], promise: null, operators: [], support: [] },
      regions: [{
        code: 'here', name: 'This computer', address: { protocol: 'http:', host: 'hosted.localhost:4100' }, provider: 'made-up', runners: null, buckets: null, copies: null, goesOutFrom: [], most: 100, database: DATABASE, postgres: null, reaches: [],
        stores: { machine: 'here', volume: 'here', database: 'here', files: 'here', exports: 'here', copies: 'here', logs: 'here' },
      }],
    })
  })

  test('copies need a PostgreSQL of its own, and a version for the made-up machines is in the name of the image', () => {
    const own = { ...LOCAL, STUDIO_HOSTED_HERE_DATABASE: undefined, STUDIO_HOSTED_HERE_POSTGRES: '/usr/lib/postgresql/16/bin' }
    expect(loadConfig({ ...own, STUDIO_HOSTED_HERE_COPIES_FOLDER: '/tmp/copies', STUDIO_HOSTED_IMAGE: 'made-up:1.8.3', STUDIO_HOSTED_IMAGE_SECURITY: '1' }).hosted).toMatchObject({
      image: 'made-up:1.8.3', version: '1.8.3', isSecurity: true, regions: [{ copies: { folder: '/tmp/copies' }, postgres: '/usr/lib/postgresql/16/bin', database: null }],
    })
    expect(loadConfig(own).hosted).toMatchObject({ regions: [{ copies: null }] })
    expect(names({ ...LOCAL, STUDIO_HOSTED_HERE_COPIES_FOLDER: '/tmp/copies' })).toEqual(['STUDIO_HOSTED_HERE_POSTGRES'])
    expect(names({ ...LOCAL, STUDIO_HOSTED_HERE_POSTGRES: '/x' })).toEqual(['STUDIO_HOSTED_HERE_POSTGRES'])
    const both = { ...own, STUDIO_HOSTED_HERE_COPIES_ADDRESS: 'http://127.0.0.1:9000', STUDIO_HOSTED_HERE_COPIES_REGION: 'here', STUDIO_HOSTED_HERE_COPIES_KEY_ID: 'i', STUDIO_HOSTED_HERE_COPIES_KEY: 'k' }
    expect(loadConfig(both).hosted).toMatchObject({ regions: [{ copies: { buckets: { address: 'http://127.0.0.1:9000', region: 'here', usersAddress: 'http://127.0.0.1:9000' } } }] })
    expect(names({ ...both, STUDIO_HOSTED_HERE_COPIES_FOLDER: '/tmp/copies' })).toEqual(['STUDIO_HOSTED_HERE_COPIES_FOLDER'])
    for (const [name, value] of [['IMAGE_VERSION', 'newest'], ['IMAGE_SECURITY', 'yes']]) expect(names({ ...own, [`STUDIO_HOSTED_${name}`]: value })).toEqual([`STUDIO_HOSTED_${name}`])
  })

  test('each wrong one is named', () => {
    const cases: Array<[string, string | undefined]> = [
      ['REAL', 'Acme!'], ['REGIONS', ''], ['REGIONS', 'here,E'], ['REGIONS', 'here,image'], ['HERE_PROVIDER', undefined], ['HERE_PROVIDER', 'docker'], ['HERE_NAME', undefined], ['HERE_NAME', 'x'.repeat(101)],
      ['HERE_ADDRESS', undefined], ['HERE_ADDRESS', 'hosted.example.com'], ['HERE_ADDRESS', 'http://hosted.example.com'], ['HERE_ADDRESS', 'https://127.0.0.1'], ['HERE_ADDRESS', 'https://[::1]'], ['HERE_ADDRESS', 'https://hosted.example.com/x'], ['HERE_ADDRESS', 'https://a:b@hosted.example.com'],
      ['HERE_DATABASE', undefined], ['HERE_DATABASE', 'mysql://127.0.0.1/x'], ['HERE_DATABASE_FILE', file('database', DATABASE)], ['HERE_REACHES', 'erp'], ['HERE_BUCKETS_ADDRESS', 'ftp://s3.example.com'], ['HERE_GOES_OUT_FROM', 'gate.example.com'], ['HERE_MOST', '0'], ['HERE_MOST', '1.5'],
      ['DOORS', 'eu'], ['CERTIFICATES', 'http://localhost/directory'], ['CERTIFICATES', 'lets-encrypt'], ['OWN_KEYS', 'my-cloud'], ['OWN_KEYS', 'azure-key-vault'],
    ]
    for (const [name, value] of cases) {
      const said = names({ ...LOCAL, [`STUDIO_HOSTED_${name}`]: value })
      expect([name, value, said.length > 0 && said.every((one) => one.startsWith(`STUDIO_HOSTED_${name.replace(/_FILE$/, '')}`) || (name === 'REGIONS' && one.startsWith('STUDIO_HOSTED_')) || (name === 'HERE_BUCKETS_ADDRESS' && one.startsWith('STUDIO_HOSTED_HERE_BUCKETS')))]).toEqual([name, value, true])
    }
    for (const [name, value] of [['CERTIFICATES_PORT', 'x'], ['CERTIFICATES_CONTACT', 'nobody'], ['CERTIFICATES_AUTHORITY_FILE', '/nowhere']] as const) expect(names({ ...LOCAL, STUDIO_HOSTED_CERTIFICATES: 'usual', [`STUDIO_HOSTED_${name}`]: value })).toEqual([`STUDIO_HOSTED_${name}`])
  })

  test('own names and own keys', () => {
    const { hosted } = loadConfig({ ...LOCAL, STUDIO_HOSTED_CERTIFICATES: 'usual', STUDIO_HOSTED_CERTIFICATES_CONTACT: 'certificates@nexgile.test', STUDIO_HOSTED_OWN_KEYS: 'aws-kms, gcp-kms', STUDIO_HOSTED_OWN_KEYS_AWS_KMS_LOGIN: ' arn:aws:iam::111122223333:role/hosted ', STUDIO_HOSTED_OWN_KEYS_GCP_KMS_LOGIN: 'hosted@made-up.iam.gserviceaccount.com', STUDIO_HOSTED_OWN_KEYS_ADDRESS: 'http://127.0.0.1:4566' })
    expect(hosted!.certificates).toEqual({ directory: USUAL_CERTIFICATES, contact: 'certificates@nexgile.test', port: 8443, host: '0.0.0.0', isTold: false, authority: null })
    expect(hosted!.ownKeys).toMatchObject({ providers: ['aws-kms', 'gcp-kms'], logins: { 'aws-kms': 'arn:aws:iam::111122223333:role/hosted', 'gcp-kms': 'hosted@made-up.iam.gserviceaccount.com' }, endpoint: 'http://127.0.0.1:4566' })
    expect(names({ ...LOCAL, STUDIO_HOSTED_OWN_KEYS: 'aws-kms', STUDIO_HOSTED_OWN_KEYS_AWS_KMS_LOGIN: 'x'.repeat(501) })).toEqual(['STUDIO_HOSTED_OWN_KEYS_AWS_KMS_LOGIN'])
    // a customer who reads the page has to know whom to let use the key
    expect(names({ ...LOCAL, STUDIO_HOSTED_OWN_KEYS: 'aws-kms' })).toEqual(['STUDIO_HOSTED_OWN_KEYS_AWS_KMS_LOGIN'])
  })
})

describe('on real machines', () => {
  const wrong = (more: Env): string => wrongIn({ ...STAGING, ...more }).join('\n')

  test('two regions, each with machines, buckets and addresses of its own', () => {
    expect(wrong({})).toBe('')
    const { hosted } = loadConfig(STAGING)
    expect(hosted!.for).toEqual(['acme', 'globex'])
    expect([isHostedFor(hosted!, 'acme'), isHostedFor(hosted!, 'initech'), isHostedFor({ for: 'all' }, 'initech')]).toEqual([true, false, true])
    expect(hosted!.regions.map(({ runners, buckets, copies, goesOutFrom, stores }) => [copies && 'buckets' in copies && [copies.buckets.address, copies.buckets.access.secretAccessKey],runners!.image, runners!.fly!.runnersApp, runners!.fly!.region, buckets!.address, buckets!.access.secretAccessKey, goesOutFrom.length, stores])).toEqual(
      ([['eu', 'fra'], ['us', 'iad']] as const).map(([code, at]) => [[`https://copies.${code}.example.org`, 'made-up-copies-key'], `registry.fly.io/nexgile-hosted${digest}`, `nexgile-hosted-${code}`, at, `https://s3.${code}.example.net`, 'made-up-bucket-key', 2, { machine: at, volume: at, database: at, files: `${code}-west`, exports: `${code}-west`, copies: `${code}-west`, logs: at }]))
    expect(loadConfig(STAGING).runners.provider).toBeNull()
  })

  test('no store of a customer lies in a region that nobody named: machine, volume, database, files, exports, copies and logs', () => {
    // each region that is not said to be a part of the one that the customer chose is refused, and so is one that is not known
    expect(wrong({ STUDIO_HOSTED_EU_RUNNER_FLY_REGION: 'iad' })).toBe('STUDIO_HOSTED_EU_RUNNER_FLY_REGION: "iad" is no region of eu. When it is, name it in STUDIO_HOSTED_EU_WITHIN')
    expect(wrong({ STUDIO_HOSTED_EU_BUCKETS_REGION: 'us-west' })).toBe('STUDIO_HOSTED_EU_BUCKETS_REGION: "us-west" is no region of eu. When it is, name it in STUDIO_HOSTED_EU_WITHIN')
    expect(wrong({ STUDIO_HOSTED_EU_BUCKETS_REGION: undefined })).toBe('STUDIO_HOSTED_EU_BUCKETS_REGION: is needed: the region in which the files of a customer lies')
    expect(wrong({ STUDIO_HOSTED_EU_COPIES_REGION: 'us-west' })).toBe('STUDIO_HOSTED_EU_COPIES_REGION: "us-west" is no region of eu. When it is, name it in STUDIO_HOSTED_EU_WITHIN')
    expect(wrong({ STUDIO_HOSTED_EU_COPIES_REGION: undefined })).toBe('STUDIO_HOSTED_EU_COPIES_REGION: is needed: the region in which the copies of a customer lies')
    expect(wrong({ STUDIO_HOSTED_EU_LOGS_REGION: undefined })).toBe('STUDIO_HOSTED_EU_LOGS_REGION: is needed: the region in which the logs of a customer lies')
    expect(wrong({ STUDIO_HOSTED_EU_WITHIN: undefined }).split('\n').map((one) => one.split(':')[0])).toEqual(['STUDIO_HOSTED_EU_RUNNER_FLY_REGION', 'STUDIO_HOSTED_EU_BUCKETS_REGION', 'STUDIO_HOSTED_EU_COPIES_REGION', 'STUDIO_HOSTED_EU_LOGS_REGION'])
  })

  test('the copies lie in a second place: none at all, or the one of the files, is refused', () => {
    expect(names({ ...STAGING, STUDIO_HOSTED_EU_COPIES_ADDRESS: undefined })).toContain('STUDIO_HOSTED_EU_COPIES_ADDRESS')
    expect(wrong({ STUDIO_HOSTED_EU_COPIES_ADDRESS: 'https://s3.eu.example.net' })).toBe('STUDIO_HOSTED_EU_COPIES_ADDRESS: is the place of the files. The copies need a second one, with another address or another region of the same service')
    // another region of one service is another place
    expect(wrong({ STUDIO_HOSTED_EU_COPIES_ADDRESS: 'https://s3.eu.example.net', STUDIO_HOSTED_EU_COPIES_REGION: 'fra' })).toBe('')
    expect(names({ ...STAGING, STUDIO_HOSTED_EU_COPIES_KEY_FILE: undefined })).toEqual(['STUDIO_HOSTED_EU_COPIES_KEY'])
    expect(names({ ...STAGING, STUDIO_HOSTED_EU_COPIES_FOLDER: '/tmp/x' })).toEqual(['STUDIO_HOSTED_EU_COPIES_FOLDER'])
  })

  test('each region has a place of its own, and never that of the workspaces or the trials: each removes what it does not know', () => {
    expect(wrong({ STUDIO_HOSTED_US_RUNNER_FLY_APP: 'nexgile-hosted-eu' })).toBe('STUDIO_HOSTED_US_RUNNER_FLY_APP: is the place of EU_RUNNER_FLY_APP. Each needs one of its own')
    expect(wrong({ RUNNER_FLY_APP: 'nexgile-hosted-eu', RUNNER_PROVIDER: 'fly-machines' })).toContain('STUDIO_HOSTED_EU_RUNNER_FLY_APP: is the place of the workspaces')
    expect(wrong({ STUDIO_TRIALS_PROVIDER: 'fly-machines', STUDIO_TRIALS_RUNNER_FLY_APP: 'nexgile-hosted-us' })).toContain('STUDIO_HOSTED_US_RUNNER_FLY_APP: is the place of the trials')
    expect(wrong({ STUDIO_HOSTED_US_ADDRESS: 'https://eu.hosted.example.net' })).toBe('STUDIO_HOSTED_REGIONS: have the same address twice: each one needs its own')
  })

  test('nothing of a computer for development', () => {
    expect(names({ ...STAGING, STUDIO_HOSTED_EU_PROVIDER: 'made-up' })).toContain('STUDIO_HOSTED_EU_PROVIDER')
    for (const address of ['http://eu.hosted.localhost', 'http://eu.hosted.example.net', 'https://app.staging.example.com', 'https://staging.example.com', 'https://example.com', 'https://eu.hosted.example.com', 'https://hosted.app.staging.example.com']) expect([address, names({ ...STAGING, STUDIO_HOSTED_EU_ADDRESS: address })]).toEqual([address, ['STUDIO_HOSTED_EU_ADDRESS']])
    for (const [name, value] of [['EU_REACHES', 'erp:1'], ['EU_DATABASE', DATABASE], ['EU_BUCKETS_ADDRESS', undefined], ['EU_BUCKETS_KEY_FILE', '/nowhere'], ['EU_BUCKETS_ADDRESS', 'http://s3.example.net'], ['OWN_KEYS_ADDRESS', 'http://127.0.0.1:1'], ['CERTIFICATES_AUTHORITY_FILE', file('ca.pem', ca.certPem)], ['CERTIFICATES_PORT', '0']] as const) {
      expect([name, names({ ...STAGING, STUDIO_HOSTED_CERTIFICATES: 'usual', STUDIO_HOSTED_OWN_KEYS: 'aws-kms', STUDIO_HOSTED_OWN_KEYS_AWS_KMS_LOGIN: 'arn:aws:iam::111122223333:role/hosted', [`STUDIO_HOSTED_${name}`]: value })]).toEqual([name, name === 'EU_BUCKETS_KEY_FILE' ? ['STUDIO_HOSTED_EU_BUCKETS_KEY_FILE', 'STUDIO_HOSTED_EU_BUCKETS_KEY'] : [`STUDIO_HOSTED_${name}`]])
    }
    expect(names({ ...STAGING, STUDIO_HOSTED_IMAGE: 'registry.fly.io/nexgile-hosted:latest' })).toEqual(['STUDIO_HOSTED_IMAGE'])
    expect(names({ ...STAGING, STUDIO_HOSTED_IMAGE_VERSION: undefined })).toEqual(['STUDIO_HOSTED_IMAGE_VERSION'])
    expect(names({ ...STAGING, STUDIO_HOSTED_EU_RUNNER_FLY_APP: undefined })).toEqual(['STUDIO_HOSTED_EU_RUNNER_FLY_APP'])
  })

  test('no secret is in what the program says about its settings', () => {
    const said = JSON.stringify([redactedConfig(loadConfig(STAGING)), redactedConfig(loadConfig(LOCAL))])
    for (const secret of ['made-up-token', 'made-up-bucket-key', 'made-up-copies-key', 'very-secret']) expect(said).not.toContain(secret)
  })
})

describe('the address of a hosted Runtime', () => {
  const eu = { address: { protocol: 'https:' as const, host: 'eu.hosted.example.com' } }
  const label = 'abcdefghij2345672345'

  test('is its label in front of that of its region, and is read back', () => {
    expect(addressIn(eu, label)).toBe(`https://${label}.eu.hosted.example.com`)
    expect([labelIn(eu, `${label}.eu.hosted.example.com`), labelIn(eu, `${label}x.eu.hosted.example.com`)]).toEqual([label, ''])
    for (const host of ['www.eu.hosted.example.com', `a.${label}.eu.hosted.example.com`]) expect([host, labelIn(eu, host)]).toEqual([host, ''])
    for (const host of ['', 'eu.hosted.example.com', `${label}.us.hosted.example.com`, `${label}.eu.hosted.example.com.evil.test`]) expect([host, labelIn(eu, host)]).toEqual([host, null])
  })
})
