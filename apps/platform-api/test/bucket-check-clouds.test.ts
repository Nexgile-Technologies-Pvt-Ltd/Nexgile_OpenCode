/**
 * `storage.ts check` on Azure and Oracle Cloud (PLT-19 steps 4 and 5) against stand-ins: Azure Resource Manager and
 * the Blob service (test/helpers/azure-standin.ts), and OCI's Object Storage API with request signing
 * (test/helpers/oci-standin.ts). Every row of PLT-17's table is reported for both buckets, and each changed setting
 * fails its own row and no other.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runStorage } from '../scripts/storage.ts'
import { TEST_MASTER_KEY } from '../src/config.ts'
import { AZURE_ARM_SCOPE, checkAzureBuckets } from '../src/modules/storage/bucket-check-azure.ts'
import { checkOciBuckets, ociLocation, ociSignedHeaders, readOciApiKey, type OciApiKey } from '../src/modules/storage/bucket-check-oci.ts'
import { formatCheckLine, type CheckLine } from '../src/modules/storage/bucket-check.ts'
import { workloadIdentityCredentials } from '../src/modules/storage/azure-blob-store.ts'
import { goodArmSettings, STANDIN_CLIENT, STANDIN_TENANT, startArmStandIn, startAzureStandIn, startEntraStandIn } from './helpers/azure-standin.ts'
import { goodOciBucket, startOciStandIn } from './helpers/oci-standin.ts'

const ORIGIN = 'https://app.nexgile.example'
const ROWS = ['exists', 'versioning', 'public_access_block', 'anonymous_access', 'encryption', 'lifecycle', 'cors'] as const
const dir = mkdtempSync(join(tmpdir(), 'bucket-check-clouds-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** `<level> <bucket> <setting>` of every line, to compare whole reports. */
const shape = (lines: CheckLine[]) => lines.map((l) => `${l.level} ${l.bucket} ${l.setting}`)
const allOk = (buckets: { objects: string; exports: string }) => [buckets.objects, buckets.exports].flatMap((b) => ROWS.map((r) => `ok ${b} ${r}`))
/** The report with one row of one bucket at another level. */
const withRow = (buckets: { objects: string; exports: string }, bucket: string, row: string, level: string) => allOk(buckets).map((l) => (l === `ok ${bucket} ${row}` ? `${level} ${bucket} ${row}` : l))

describe('storage.ts check on Azure (Resource Manager)', () => {
  const entra = startEntraStandIn()
  const containers = { objects: 'nexgile-objects', exports: 'nexgile-exports' }
  const blob = startAzureStandIn(entra, { account: 'nexgilecheck', containers: { [containers.objects]: true, [containers.exports]: true } })
  const arm = startArmStandIn(entra, { account: 'nexgilecheck', settings: goodArmSettings(containers, ORIGIN) })
  const tokenFile = join(dir, 'azure-token')
  writeFileSync(tokenFile, entra.assertion)
  afterAll(() => {
    arm.stop()
    blob.stop()
    entra.stop()
  })
  const creds = workloadIdentityCredentials({ tenantId: STANDIN_TENANT, clientId: STANDIN_CLIENT, federatedTokenFile: tokenFile, authorityHost: entra.origin })
  const check = (over: Partial<Parameters<typeof checkAzureBuckets>[0]> = {}) =>
    checkAzureBuckets({ buckets: containers, resourceId: arm.resourceId, armEndpoint: arm.origin, blobEndpoint: blob.endpoint, publicOrigin: ORIGIN, env: 'production', token: () => creds.token(AZURE_ARM_SCOPE), ...over })
  const reset = () => {
    arm.settings = goodArmSettings(containers, ORIGIN)
  }

  test('correct settings: every row of both containers is ok, read with a Resource Manager token and a stable API version', async () => {
    reset()
    arm.log.length = 0
    const lines = await check()
    expect(shape(lines)).toEqual(allOk(containers))
    expect(lines.find((l) => l.setting === 'cors')?.detail).toBe(`PUT and GET from ${ORIGIN} (the account's rules serve both containers)`)
    expect(lines.find((l) => l.bucket === containers.exports && l.setting === 'versioning')?.detail).toBe('versioned with the account (its lifecycle rule deletes versions after 1 day), soft delete off')
    expect(arm.log.every((l) => l.endsWith('api-version=2023-05-01'))).toBe(true)
  })

  const CASES: Array<{ name: string; change: () => void; rows: Array<[keyof typeof containers, (typeof ROWS)[number], string?]> }> = [
    { name: 'versioning off', change: () => (arm.settings.service.isVersioningEnabled = false), rows: [['objects', 'versioning', 'blob versioning must be on']] },
    { name: 'blob soft delete on', change: () => (arm.settings.service.deleteRetentionPolicy = { enabled: true, days: 7 }), rows: [['objects', 'versioning', 'blob soft delete must be off (it keeps deleted blobs 7 days; deletes must be final)'], ['exports', 'versioning']] },
    { name: 'anonymous access allowed', change: () => (arm.settings.account.allowBlobPublicAccess = true), rows: [['objects', 'public_access_block', 'the account must not allow anonymous access (allowBlobPublicAccess)'], ['exports', 'public_access_block']] },
    { name: 'account keys allowed (never set)', change: () => (arm.settings.account.allowSharedKeyAccess = null), rows: [['objects', 'public_access_block', 'the account must refuse account keys (allowSharedKeyAccess false)'], ['exports', 'public_access_block']] },
    { name: 'a public container', change: () => arm.settings.containers.set(containers.exports, 'Blob'), rows: [['exports', 'public_access_block', 'the container must be private (public access is Blob)']] },
    { name: 'Microsoft-managed keys only', change: () => (arm.settings.account.encryption = { keySource: 'Microsoft.Storage' }), rows: [['objects', 'encryption', 'no customer-managed key (Microsoft-managed keys only)'], ['exports', 'encryption']] },
    { name: 'no lifecycle policy', change: () => (arm.settings.policy = null), rows: [['objects', 'lifecycle', 'no lifecycle policy (missing: delete the upload records under .uploads/ after 1 day; delete previous versions after 35 days)'], ['exports', 'lifecycle']] },
    { name: 'previous versions kept 90 days', change: () => ((arm.settings.policy?.rules[1] as { definition: { actions: { version: { delete: { daysAfterCreationGreaterThan: number } } } } }).definition.actions.version.delete.daysAfterCreationGreaterThan = 90), rows: [['objects', 'lifecycle', 'missing: delete previous versions after 35 days']] },
    { name: 'a disabled exports rule', change: () => ((arm.settings.policy?.rules[2] as { enabled: boolean }).enabled = false), rows: [['exports', 'lifecycle', 'missing: delete blobs after 8 days; delete previous versions after 1 day']] },
    {
      name: 'CORS without x-ms-blob-type and with another origin',
      change: () => (arm.settings.service.cors = { corsRules: [{ allowedOrigins: [ORIGIN], allowedMethods: ['PUT', 'GET'], allowedHeaders: ['content-type'] }, { allowedOrigins: ['https://evil.example'], allowedMethods: ['GET'], allowedHeaders: ['*'] }] }),
      rows: [['objects', 'cors', 'the x-ms-blob-type header is not allowed; other origins are allowed (https://evil.example)'], ['exports', 'cors']],
    },
    { name: 'CORS allowing DELETE', change: () => arm.settings.service.cors?.corsRules[0]?.allowedMethods.push('DELETE'), rows: [['objects', 'cors', 'DELETE must not be allowed from browsers'], ['exports', 'cors']] },
    { name: 'a missing container', change: () => arm.settings.containers.delete(containers.objects), rows: [] },
  ]
  for (const c of CASES) {
    test(`a changed setting fails its row and no other: ${c.name}`, async () => {
      reset()
      c.change()
      const lines = await check()
      if (c.name === 'a missing container') {
        expect(shape(lines)).toEqual([`error ${containers.objects} exists`, ...ROWS.map((r) => `ok ${containers.exports} ${r}`)])
        expect(lines[0]?.detail).toBe('the objects container does not exist')
        return
      }
      let want = allOk(containers)
      for (const [role, row] of c.rows) want = want.map((l) => (l === `ok ${containers[role]} ${row}` ? `error ${containers[role]} ${row}` : l))
      expect(shape(lines)).toEqual(want)
      for (const [role, row, detail] of c.rows) if (detail) expect(lines.find((l) => l.bucket === containers[role] && l.setting === row)?.detail).toBe(detail)
    })
  }

  test('development: a missing key or lifecycle rule is a warning; no resource id, or a refused token, is an error naming it', async () => {
    reset()
    arm.settings.account.encryption = { keySource: 'Microsoft.Storage' }
    arm.settings.policy = null
    const dev = await check({ env: 'development' })
    expect(shape(dev)).toEqual(withRow(containers, containers.objects, 'encryption', 'warning').map((l, i, a) => (l.endsWith('lifecycle') || l.endsWith(`${containers.exports} encryption`) ? l.replace(/^ok/, 'warning') : a[i] as string)))
    reset()
    expect(await check({ resourceId: null })).toEqual([
      { level: 'error', bucket: containers.objects, setting: 'exists', detail: 'OBJECT_STORAGE_AZURE_RESOURCE_ID is not set: the account settings are read through Azure Resource Manager' },
      { level: 'error', bucket: containers.exports, setting: 'exists', detail: 'OBJECT_STORAGE_AZURE_RESOURCE_ID is not set: the account settings are read through Azure Resource Manager' },
    ])
    entra.nextToken = { status: 401, error: 'invalid_client', code: 700213 }
    const fresh = workloadIdentityCredentials({ tenantId: STANDIN_TENANT, clientId: STANDIN_CLIENT, federatedTokenFile: tokenFile, authorityHost: entra.origin })
    const refused = await check({ token: () => fresh.token(AZURE_ARM_SCOPE) })
    expect(refused.filter((l) => l.setting === 'exists').map((l) => l.detail)).toEqual([
      'the objects container cannot be read (entra_token_status_401_invalid_client_AADSTS700213)',
      'the exports container cannot be read (entra_token_status_401_invalid_client_AADSTS700213)',
    ])
    const text = refused.map(formatCheckLine).join('\n')
    for (const t of entra.tokens.keys()) expect(text).not.toContain(t)
    expect(text).not.toContain(entra.assertion)
  })

  test('anonymous access: Azure refuses with 401 (with a service version) or 409; an answered read fails the row', async () => {
    reset()
    const open = await check({ fetch: (async (url: string | URL | Request, init?: RequestInit) => (init?.headers && !(init.headers as Record<string, string>).authorization ? new Response('<EnumerationResults/>', { status: 200 }) : fetch(url, init))) as typeof fetch })
    expect(open.filter((l) => l.setting === 'anonymous_access').map((l) => `${l.level} ${l.detail}`)).toEqual([
      'error anonymous requests got 200 and 200, expected 401, 403 or 409',
      'error anonymous requests got 200 and 200, expected 401, 403 or 409',
    ])
  })

  test('runStorage dispatches azure-blob to this check with the service identity', async () => {
    reset()
    const out: string[] = []
    const err: string[] = []
    const code = await runStorage(
      ['check'],
      {
        NEXGILE_ENV: 'development',
        DATABASE_URL: 'postgres://nexgile_app:unused@127.0.0.1:1/nexgile',
        PLATFORM_MASTER_KEY: TEST_MASTER_KEY,
        PLATFORM_PUBLIC_URL: ORIGIN,
        OBJECT_STORAGE_DRIVER: 'azure-blob',
        OBJECT_STORAGE_ENDPOINT: blob.endpoint,
        OBJECT_STORAGE_BUCKET: containers.objects,
        OBJECT_STORAGE_EXPORTS_BUCKET: containers.exports,
        OBJECT_STORAGE_AZURE_ACCOUNT: 'nexgilecheck',
        OBJECT_STORAGE_AZURE_RESOURCE_ID: arm.resourceId,
        OBJECT_STORAGE_AZURE_ARM_ENDPOINT: arm.origin,
        AZURE_TENANT_ID: STANDIN_TENANT,
        AZURE_CLIENT_ID: STANDIN_CLIENT,
        AZURE_FEDERATED_TOKEN_FILE: tokenFile,
        AZURE_AUTHORITY_HOST: entra.origin,
      },
      { out: (l) => out.push(l), err: (l) => err.push(l) },
    )
    expect(code).toBe(0)
    expect(out.map((l) => l.split(':')[0])).toEqual(allOk(containers))
    expect(err).toEqual(['storage.ts: 0 errors, 0 warnings'])
  })
})

describe('storage.ts check on OCI (the native Object Storage API)', () => {
  const buckets = { objects: 'nexgile-objects', exports: 'nexgile-exports' }
  const oci = startOciStandIn({ buckets: { [buckets.objects]: goodOciBucket(true), [buckets.exports]: goodOciBucket(false) } })
  afterAll(() => oci.stop())
  const keyFile = join(dir, 'oci_api_key.pem')
  writeFileSync(keyFile, oci.privatePem)
  const configFile = join(dir, 'oci-config')
  writeFileSync(configFile, `[DEFAULT]\nuser=ocid1.user.oc1..someoneelse\n\n[NEXGILE]\nuser=${oci.user}\nfingerprint=${oci.fingerprint}\ntenancy=${oci.tenancy}\nregion=us-ashburn-1\nkey_file=${keyFile}\n`)
  const s3Endpoint = `https://${oci.namespace}.compat.objectstorage.us-ashburn-1.oraclecloud.com`
  let apiKey: OciApiKey
  const check = async (over: Partial<Parameters<typeof checkOciBuckets>[0]> = {}) => {
    apiKey ??= (await readOciApiKey(configFile, 'NEXGILE')) as OciApiKey
    return checkOciBuckets({ buckets, s3Endpoint, publicEndpoint: oci.origin, nativeEndpoint: oci.origin, publicOrigin: ORIGIN, env: 'production', apiKey, ...over })
  }
  const reset = () => {
    oci.buckets.set(buckets.objects, goodOciBucket(true))
    oci.buckets.set(buckets.exports, goodOciBucket(false))
    oci.preflight = { origin: ORIGIN, methods: ['PUT', 'GET'] }
  }

  test('the namespace and region come from the S3 Compatibility endpoint; the config file profile is read; GETs are signed as OCI wants', async () => {
    expect(ociLocation(s3Endpoint)).toEqual({ namespace: 'nexgilestandin', region: 'us-ashburn-1' })
    expect(ociLocation('https://acme.compat.objectstorage.eu-frankfurt-1.oci.customer-oci.com')).toEqual({ namespace: 'acme', region: 'eu-frankfurt-1' })
    expect(ociLocation('https://s3.us-east-1.amazonaws.com')).toBeNull()
    const key = (await readOciApiKey(configFile, 'NEXGILE')) as OciApiKey
    expect([key.tenancy, key.user, key.fingerprint]).toEqual([oci.tenancy, oci.user, oci.fingerprint])
    const headers = ociSignedHeaders(key, new URL('https://objectstorage.us-ashburn-1.oraclecloud.com/n/ns/b/bucket/l'), new Date('2026-12-03T10:00:00Z'))
    expect(headers.date).toBe('Thu, 03 Dec 2026 10:00:00 GMT')
    expect(headers.host).toBe('objectstorage.us-ashburn-1.oraclecloud.com')
    expect(headers.authorization).toMatch(new RegExp(`^Signature version="1",keyId="${oci.tenancy}/${oci.user}/${oci.fingerprint.replace(/:/g, ':')}",algorithm="rsa-sha256",headers="date \\(request-target\\) host",signature="[A-Za-z0-9+/=]+"$`))
    expect(await readOciApiKey(configFile, 'DEFAULT')).toEqual({ problem: `the profile [DEFAULT] of ${configFile} has no fingerprint, tenancy, key_file (OCI_CLI_PROFILE)` })
    expect(await readOciApiKey(join(dir, 'missing'), 'DEFAULT')).toEqual({ problem: `the OCI CLI config file ${join(dir, 'missing')} cannot be read (OCI_CLI_CONFIG_FILE)` })
  })

  test('correct settings: every row of both buckets is ok, and every signed request verified', async () => {
    reset()
    const refusedBefore = oci.refused
    const lines = await check()
    expect(shape(lines)).toEqual(allOk(buckets))
    expect(oci.refused).toBe(refusedBefore)
    expect(lines.find((l) => l.bucket === buckets.exports && l.setting === 'cors')?.detail).toBe(`browsers may PUT and GET from ${ORIGIN} (preflight allowed; OCI has no CORS setting to read)`)
  })

  const CASES: Array<{ name: string; change: () => void; bucket: keyof typeof buckets; row: (typeof ROWS)[number]; detail: string }> = [
    { name: 'versioning suspended', change: () => (oci.buckets.get(buckets.objects)!.versioning = 'Suspended'), bucket: 'objects', row: 'versioning', detail: 'must be Enabled (is Suspended)' },
    { name: 'versioned exports', change: () => (oci.buckets.get(buckets.exports)!.versioning = 'Enabled'), bucket: 'exports', row: 'versioning', detail: 'must be off for short-lived objects (is Enabled)' },
    { name: 'public reads', change: () => (oci.buckets.get(buckets.exports)!.publicAccessType = 'ObjectRead'), bucket: 'exports', row: 'public_access_block', detail: 'public access must be NoPublicAccess (is ObjectRead)' },
    { name: 'no Vault key', change: () => (oci.buckets.get(buckets.objects)!.kmsKeyId = null), bucket: 'objects', row: 'encryption', detail: 'no Vault key (Oracle-managed keys only)' },
    { name: 'no lifecycle policy', change: () => (oci.buckets.get(buckets.exports)!.lifecycle = null), bucket: 'exports', row: 'lifecycle', detail: 'no lifecycle policy (missing: abort incomplete multipart uploads after 1 day; delete objects after 8 days)' },
    { name: 'old versions kept a year', change: () => ((oci.buckets.get(buckets.objects)!.lifecycle![1] as { timeAmount: number; timeUnit: string }).timeUnit = 'YEARS'), bucket: 'objects', row: 'lifecycle', detail: 'missing: delete previous versions after 35 days' },
    { name: 'no CORS answer for GET', change: () => (oci.preflight = { origin: ORIGIN, methods: ['PUT'] }), bucket: 'exports', row: 'cors', detail: `a GET from ${ORIGIN} is not allowed (preflight 403, no matching Access-Control-Allow-Origin)` },
  ]
  for (const c of CASES) {
    test(`a changed setting fails its row and no other: ${c.name}`, async () => {
      reset()
      c.change()
      const lines = await check()
      const extra = c.name === 'public reads' ? [`error ${buckets.exports} anonymous_access`] : []
      let want = withRow(buckets, buckets[c.bucket], c.row, 'error')
      for (const e of extra) want = want.map((l) => (l === e.replace(/^error/, 'ok') ? e : l))
      expect(shape(lines)).toEqual(want)
      expect(lines.find((l) => l.bucket === buckets[c.bucket] && l.setting === c.row)?.detail).toBe(c.detail)
    })
  }

  test('no CORS at all: both buckets fail the row with what the browser would meet', async () => {
    reset()
    oci.preflight = null
    const lines = await check()
    expect(lines.filter((l) => l.setting === 'cors').map((l) => l.level)).toEqual(['error', 'error'])
    expect(lines.find((l) => l.bucket === buckets.objects && l.setting === 'cors')?.detail).toBe(`a PUT from ${ORIGIN} is not allowed (preflight 403, no matching Access-Control-Allow-Origin)`)
  })

  test('a bucket readable by anyone fails anonymous_access with what OCI answered', async () => {
    reset()
    oci.buckets.get(buckets.objects)!.publicAccessType = 'ObjectRead'
    const lines = await check()
    expect(lines.find((l) => l.bucket === buckets.objects && l.setting === 'anonymous_access')?.detail).toBe('anonymous requests got 200 and 404 ObjectNotFound, expected a refusal')
  })

  test('development warnings; a missing bucket, an endpoint that is not OCI, a bad key or another key are errors naming them', async () => {
    reset()
    oci.buckets.get(buckets.objects)!.kmsKeyId = null
    expect(shape(await check({ env: 'development' }))).toEqual(withRow(buckets, buckets.objects, 'encryption', 'warning'))
    reset()
    oci.buckets.delete(buckets.objects)
    const missing = await check()
    expect(missing[0]).toEqual({ level: 'error', bucket: buckets.objects, setting: 'exists', detail: 'the objects bucket does not exist in namespace nexgilestandin (or the API key may not read it)' })
    reset()
    expect((await check({ s3Endpoint: 'https://s3.example.com' }))[0]?.detail).toBe("cannot read the bucket settings: OBJECT_STORAGE_ENDPOINT is not OCI's S3 Compatibility endpoint (https://<namespace>.compat.objectstorage.<region>.oraclecloud.com)")
    expect((await check({ apiKey: { problem: 'the OCI CLI config file x cannot be read (OCI_CLI_CONFIG_FILE)' } }))[0]?.detail).toBe('cannot read the bucket settings: the OCI CLI config file x cannot be read (OCI_CLI_CONFIG_FILE)')
    const otherFile = join(dir, 'other-config')
    const { generateKeyPairSync } = await import('node:crypto')
    writeFileSync(join(dir, 'other.pem'), generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
    writeFileSync(otherFile, `[DEFAULT]\nuser=${oci.user}\nfingerprint=${oci.fingerprint}\ntenancy=${oci.tenancy}\nkey_file=${join(dir, 'other.pem')}\n`)
    const other = (await readOciApiKey(otherFile, 'DEFAULT')) as OciApiKey
    const refused = await check({ apiKey: other })
    expect(refused.map((l) => `${l.level} ${l.setting} ${l.detail}`)).toEqual([`error exists the objects bucket cannot be read (NotAuthenticated)`, `error exists the exports bucket cannot be read (NotAuthenticated)`])
    writeFileSync(join(dir, 'not-a-key.pem'), 'not a key')
    writeFileSync(otherFile, `[DEFAULT]\nuser=${oci.user}\nfingerprint=${oci.fingerprint}\ntenancy=${oci.tenancy}\nkey_file=${join(dir, 'not-a-key.pem')}\n`)
    expect(await readOciApiKey(otherFile, 'DEFAULT')).toEqual({ problem: `the key_file of the profile [DEFAULT] of ${otherFile} is not a readable private key` })
  })

  test('runStorage uses the OCI check when NEXGILE_CLOUD=oci and reads the OCI CLI config file', async () => {
    reset()
    const out: string[] = []
    const err: string[] = []
    const code = await runStorage(
      ['check'],
      {
        NEXGILE_ENV: 'development',
        NEXGILE_CLOUD: 'oci',
        PLATFORM_KEY_PROVIDER: 'local',
        DATABASE_URL: 'postgres://nexgile_app:unused@127.0.0.1:1/nexgile',
        PLATFORM_MASTER_KEY: TEST_MASTER_KEY,
        PLATFORM_PUBLIC_URL: ORIGIN,
        OBJECT_STORAGE_ENDPOINT: s3Endpoint,
        OBJECT_STORAGE_BUCKET: buckets.objects,
        OBJECT_STORAGE_EXPORTS_BUCKET: buckets.exports,
        OCI_CLI_CONFIG_FILE: join(dir, 'missing-config'),
      },
      { out: (l) => out.push(l), err: (l) => err.push(l) },
    )
    expect(code).toBe(1)
    expect(out).toEqual([
      `error ${buckets.objects} exists: cannot read the bucket settings: the OCI CLI config file ${join(dir, 'missing-config')} cannot be read (OCI_CLI_CONFIG_FILE)`,
      `error ${buckets.exports} exists: cannot read the bucket settings: the OCI CLI config file ${join(dir, 'missing-config')} cannot be read (OCI_CLI_CONFIG_FILE)`,
    ])
    expect(err).toEqual(['storage.ts: 2 errors, 0 warnings'])
  })
})
