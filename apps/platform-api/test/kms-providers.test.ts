/**
 * PLT-20: the key provider contract (`src/modules/keys/provider-contract.ts`) for `local`, and for `gcp-kms`,
 * `azure-key-vault` and `oci-vault` against stand-ins of their APIs (`helpers/kms-standins.ts`), built from the
 * configuration as main.ts builds them; then what each cloud's provider does beyond the contract: retries, integrity
 * checks, key versions and rotation, credentials (the metadata server, Entra workload identity, OKE workload identity,
 * an OCI config file), and errors that never carry a token. `aws-kms` runs the contract against LocalStack's KMS in
 * `aws-kms.integration.ts`.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig, TEST_MASTER_KEY } from '../src/config.ts'
import { AZURE_KEY_VERSION_TTL_MS, AzureKeyVaultKey, parseAzureEnvelope } from '../src/modules/keys/azure-key-vault.ts'
import { crc32c, GcpKmsKey } from '../src/modules/keys/gcp-kms.ts'
import { KMS_ATTEMPTS } from '../src/modules/keys/kms-http.ts'
import { KeyProviderProbeError, probeKeyProvider } from '../src/modules/keys/kms-providers.ts'
import { ociConfigFileCredentials, okeWorkloadIdentity, OciVaultKey } from '../src/modules/keys/oci-vault.ts'
import { errorText, keyProviderContract, secretForms } from '../src/modules/keys/provider-contract.ts'
import { createKeyProvider, isKeyUnavailable, KeyChain, LocalKeyProvider, type KeyProvider } from '../src/modules/keys/provider.ts'
import { workloadIdentityCredentials } from '../src/modules/storage/azure-blob-store.ts'
import { startAzureKeyVaultStandIn, startGcpKmsStandIn, startOciVaultStandIn } from './helpers/kms-standins.ts'

const dir = mkdtempSync(join(tmpdir(), 'plt20-kms-'))
const gcp = startGcpKmsStandIn()
const azure = startAzureKeyVaultStandIn()
const oci = startOciVaultStandIn()
afterAll(async () => {
  await Promise.all([gcp.close(), azure.close(), oci.close()])
  rmSync(dir, { recursive: true, force: true })
})

const dek = () => new Uint8Array(randomBytes(32))
async function failure(p: Promise<unknown>): Promise<{ reason: string; code?: string; text: string }> {
  try {
    await p
  } catch (err) {
    if (!isKeyUnavailable(err)) throw err
    return { reason: err.reason, ...(err.code ? { code: err.code } : {}), text: errorText(err) }
  }
  return { reason: 'none', text: '' }
}

/** A provider as main.ts builds it: `loadConfig` of `env` (test environment), then `createKeyProvider`. */
function fromConfig(env: Record<string, string>): KeyProvider {
  const config = loadConfig({ NEXGILE_ENV: 'test', DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db', ...env })
  return createKeyProvider(config.keys)
}

// ---- local ------------------------------------------------------------------------------------------------------
const localA = new Uint8Array(randomBytes(32))
const localB = new Uint8Array(randomBytes(32))
keyProviderContract('local', () => ({ a: new LocalKeyProvider(localA), rotated: new LocalKeyProvider(localB, [localA]), unknownKekId: 'deadbeef' }))

// ---- gcp-kms ----------------------------------------------------------------------------------------------------
const GCP_A = gcp.createKey('projects/nexgile-test/locations/us-central1/keyRings/nexgile-test/cryptoKeys/workspace-secrets')
const GCP_B = gcp.createKey('projects/nexgile-test/locations/us-central1/keyRings/nexgile-test/cryptoKeys/workspace-secrets-2027')
const gcpEnv = (current: string, previous: string[] = []) => ({
  PLATFORM_KEY_PROVIDER: 'gcp-kms',
  PLATFORM_KMS_KEY_ID: current,
  PLATFORM_KMS_KEY_IDS_PREVIOUS: previous.join(','),
  PLATFORM_KMS_ENDPOINT: gcp.url,
  GCE_METADATA_HOST: gcp.host,
})
keyProviderContract('gcp-kms @ Cloud KMS stand-in', () => ({
  a: fromConfig(gcpEnv(GCP_A)),
  rotated: fromConfig(gcpEnv(GCP_B, [GCP_A])),
  unknownKekId: 'projects/nexgile-test/locations/us-central1/keyRings/nexgile-test/cryptoKeys/never-made',
  serviceCalls: () => gcp.calls,
}))

// ---- azure-key-vault --------------------------------------------------------------------------------------------
const tokenFile = join(dir, 'azure-identity-token')
writeFileSync(tokenFile, `${azure.federatedToken}\n`)
const AZ_A = azure.createKey('workspace-secrets')
const AZ_B = azure.createKey('workspace-secrets-2027')
const azureEnv = (current: string, previous: string[] = [], token = tokenFile) => ({
  PLATFORM_KEY_PROVIDER: 'azure-key-vault',
  PLATFORM_KMS_KEY_ID: current,
  PLATFORM_KMS_KEY_IDS_PREVIOUS: previous.join(','),
  AZURE_TENANT_ID: azure.tenantId,
  AZURE_CLIENT_ID: azure.clientId,
  AZURE_FEDERATED_TOKEN_FILE: token,
  AZURE_AUTHORITY_HOST: azure.url,
})
keyProviderContract('azure-key-vault @ Key Vault stand-in', () => ({
  a: fromConfig(azureEnv(AZ_A)),
  rotated: fromConfig(azureEnv(AZ_B, [AZ_A])),
  unknownKekId: `${azure.url}/keys/never-made`,
  serviceCalls: () => azure.calls,
}))

// ---- oci-vault --------------------------------------------------------------------------------------------------
const saTokenFile = join(dir, 'sa-token')
writeFileSync(saTokenFile, oci.serviceAccountToken)
const OCI_A = oci.createKey()
const OCI_B = oci.createKey()
const workload = () => okeWorkloadIdentity({ proxymuxUrl: oci.proxymuxUrl, tokenFile: saTokenFile })
keyProviderContract('oci-vault @ Vault stand-in, OKE workload identity', () => {
  const credentials = workload()
  const a = new OciVaultKey(OCI_A, { cryptoEndpoint: oci.url, credentials })
  const b = new OciVaultKey(OCI_B, { cryptoEndpoint: oci.url, credentials })
  return { a, rotated: new KeyChain('oci-vault', b, [a]), unknownKekId: 'ocid1.key.oc1.iad.nevermade.abcdefabcdef', serviceCalls: () => oci.calls }
})

// An API key in an OCI CLI config file, through the configuration (PLATFORM_KMS_OCI_AUTH=config-file).
const apiKey = oci.addApiKey('ocid1.tenancy.oc1..aaaatest/ocid1.user.oc1..aaaatest/aa:bb:cc:dd')
const apiKeyFile = join(dir, 'oci_api_key.pem')
writeFileSync(apiKeyFile, apiKey.export({ type: 'pkcs8', format: 'pem' }) as string)
const ociConfigFile = join(dir, 'oci-config')
writeFileSync(
  ociConfigFile,
  ['[DEFAULT]', 'user=ocid1.user.oc1..aaaatest', 'fingerprint=aa:bb:cc:dd', 'tenancy=ocid1.tenancy.oc1..aaaatest', 'region=us-ashburn-1', `key_file=${apiKeyFile}`, ''].join('\n'),
)
const ociEnv = (current: string, previous: string[] = []) => ({
  PLATFORM_KEY_PROVIDER: 'oci-vault',
  PLATFORM_KMS_KEY_ID: current,
  PLATFORM_KMS_KEY_IDS_PREVIOUS: previous.join(','),
  PLATFORM_KMS_ENDPOINT: oci.url,
  PLATFORM_KMS_OCI_AUTH: 'config-file',
  OCI_CLI_CONFIG_FILE: ociConfigFile,
})
keyProviderContract('oci-vault @ Vault stand-in, API key in a config file', () => ({
  a: fromConfig(ociEnv(OCI_A)),
  rotated: fromConfig(ociEnv(OCI_B, [OCI_A])),
  unknownKekId: 'ocid1.key.oc1.iad.nevermade.abcdefabcdef',
  serviceCalls: () => oci.calls,
}))

// ---- beyond the contract ----------------------------------------------------------------------------------------

describe('retries and failures (every HTTP provider)', () => {
  const cases: Array<{ name: string; provider: () => KeyProvider; standIn: { failNext(n: number, s: number, ops?: readonly string[]): void; calls: number } }> = [
    { name: 'gcp-kms', provider: () => fromConfig(gcpEnv(GCP_A)), standIn: gcp },
    { name: 'azure-key-vault', provider: () => fromConfig(azureEnv(AZ_A)), standIn: azure },
    { name: 'oci-vault', provider: () => fromConfig(ociEnv(OCI_A)), standIn: oci },
  ]
  for (const c of cases) {
    test(`${c.name}: a 503 or 429 is tried again (at most ${KMS_ATTEMPTS} attempts); a 403 is not; what fails is provider_unavailable with the status`, async () => {
      const p = c.provider()
      const key = dek()
      const w = await p.wrap(key, 'org-key:retry:1')
      // two failures then success: three calls, the value opens
      const before = c.standIn.calls
      c.standIn.failNext(2, 503, ['decrypt', 'unwrapkey'])
      expect(Buffer.from(await p.unwrap(w, 'org-key:retry:1')).equals(Buffer.from(key))).toBe(true)
      expect(c.standIn.calls - before).toBe(3)
      c.standIn.failNext(1, 429, ['decrypt', 'unwrapkey'])
      expect(Buffer.from(await p.unwrap(w, 'org-key:retry:1')).equals(Buffer.from(key))).toBe(true)
      // three failures: provider_unavailable, the last status, the key named
      c.standIn.failNext(KMS_ATTEMPTS, 503, ['decrypt', 'unwrapkey'])
      const f = await failure(p.unwrap(w, 'org-key:retry:1'))
      expect(f.reason).toBe('provider_unavailable')
      expect(f.code).toStartWith('status_503')
      expect(f.text).toContain(p.currentKekId())
      for (const form of secretForms(key)) expect(f.text).not.toContain(form)
      // a refusal is final at once
      const atRefusal = c.standIn.calls
      c.standIn.failNext(1, 403, ['decrypt', 'unwrapkey'])
      const refused = await failure(p.unwrap(w, 'org-key:retry:1'))
      expect([refused.reason, refused.code?.slice(0, 10)]).toEqual(['provider_unavailable', 'status_403'])
      expect(c.standIn.calls - atRefusal).toBe(1)
    })
  }

  test("a key service that does not answer is provider_unavailable 'ConnectionRefused' (or a time-out), never a hang", async () => {
    const p = new GcpKmsKey(GCP_A, { endpoint: 'http://127.0.0.1:9', tokens: { token: async () => 'token' }, timeoutMs: 500 })
    const f = await failure(p.wrap(dek(), 'org-key:down:1'))
    expect(f.reason).toBe('provider_unavailable')
    expect(f.code).toMatch(/^(ConnectionRefused|ECONNREFUSED|timeout|FailedToOpenSocket)$/)
  })

  test("startup's probe names the key and the code when the key cannot be used, never a token", async () => {
    const wrongToken = join(dir, 'wrong-token')
    writeFileSync(wrongToken, 'eyJ.not-the-federated-token')
    let err: unknown
    try {
      await probeKeyProvider(fromConfig(azureEnv(AZ_A, [], wrongToken)))
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(KeyProviderProbeError)
    expect((err as Error).message).toContain(AZ_A)
    expect((err as Error).message).toContain('credentials_entra_token_status_401_invalid_client')
    expect(errorText(err)).not.toContain('eyJ.not-the-federated-token')
    // a key that does not exist
    let missing: unknown
    try {
      await probeKeyProvider(fromConfig(gcpEnv('projects/nexgile-test/locations/us-central1/keyRings/nexgile-test/cryptoKeys/never-made')))
    } catch (e) {
      missing = e
    }
    expect((missing as Error).message).toContain('provider_unavailable: status_404_NOT_FOUND')
  })
})

describe('gcp-kms beyond the contract', () => {
  test('CRC32C: the known check value, and an answer whose checksum does not match is asked again', async () => {
    // RFC 3720's check value of CRC32C for "123456789"
    expect(crc32c(new TextEncoder().encode('123456789'))).toBe(0xe3069283)
    const p = fromConfig(gcpEnv(GCP_A))
    const before = gcp.calls
    gcp.corruptNextAnswer()
    const key = dek()
    const w = await p.wrap(key, 'org-key:crc:1')
    expect(gcp.calls - before).toBe(2)
    expect(Buffer.from(await p.unwrap(w, 'org-key:crc:1')).equals(Buffer.from(key))).toBe(true)
  })

  test("Cloud KMS's own rotation needs nothing here: old versions decrypt, a disabled one is provider_unavailable", async () => {
    const name = gcp.createKey('projects/nexgile-test/locations/us-central1/keyRings/nexgile-test/cryptoKeys/rotating')
    const p = fromConfig(gcpEnv(name))
    const key = dek()
    const before = await p.wrap(key, 'org-key:gcp-rotate:1')
    const v2 = gcp.rotate(name)
    const after = await p.wrap(key, 'org-key:gcp-rotate:1')
    expect(after.kekId).toBe(before.kekId)
    expect(Buffer.from(await p.unwrap(before, 'org-key:gcp-rotate:1')).equals(Buffer.from(key))).toBe(true)
    expect(Buffer.from(await p.unwrap(after, 'org-key:gcp-rotate:1')).equals(Buffer.from(key))).toBe(true)
    gcp.disableVersion(`${name}/cryptoKeyVersions/1`)
    const f = await failure(p.unwrap(before, 'org-key:gcp-rotate:1'))
    expect([f.reason, f.code]).toEqual(['provider_unavailable', 'status_400_FAILED_PRECONDITION'])
    expect(v2).toEndWith('/cryptoKeyVersions/2')
  })
})

describe('azure-key-vault beyond the contract', () => {
  const credentials = () => workloadIdentityCredentials({ tenantId: azure.tenantId, clientId: azure.clientId, federatedTokenFile: tokenFile, authorityHost: azure.url })

  test('the envelope names the version that wrapped; a rotation is picked up after ten minutes, old versions still unwrap', async () => {
    const name = 'rotating-key'
    const keyId = azure.createKey(name)
    let now = Date.parse('2026-12-10T00:00:00Z')
    const p = new AzureKeyVaultKey(keyId, { credentials: credentials(), now: () => now })
    const [v1] = azure.versionsOf(name)
    const key = dek()
    const w1 = await p.wrap(key, 'org-key:az-rotate:1')
    expect(parseAzureEnvelope(w1.ciphertext)?.version).toBe(v1 as string)
    expect([w1.iv.length, w1.tag.length]).toEqual([12, 16])
    const v2 = azure.rotate(name)
    // within ten minutes the version read stays in use (no GET per wrap)
    now += AZURE_KEY_VERSION_TTL_MS - 1000
    expect(parseAzureEnvelope((await p.wrap(key, 'org-key:az-rotate:1')).ciphertext)?.version).toBe(v1 as string)
    now += 2000
    const w2 = await p.wrap(key, 'org-key:az-rotate:1')
    expect(parseAzureEnvelope(w2.ciphertext)?.version).toBe(v2)
    expect(w2.kekId).toBe(w1.kekId)
    for (const w of [w1, w2]) expect(Buffer.from(await p.unwrap(w, 'org-key:az-rotate:1')).equals(Buffer.from(key))).toBe(true)
    // a version this key does not have (or one purged) is this row's failure, not the service's
    const other = new Uint8Array(w1.ciphertext)
    other.set(Buffer.from('0'.repeat(v1!.length), 'latin1'), 2)
    expect((await failure(p.unwrap({ ...w1, ciphertext: other }, 'org-key:az-rotate:1'))).reason).toBe('decrypt_failed')
  })

  test('while Key Vault cannot be asked, the version read last keeps wrapping (up to a day); a disabled version is refused', async () => {
    const name = 'stale-key'
    const keyId = azure.createKey(name)
    let now = Date.parse('2026-12-10T00:00:00Z')
    const p = new AzureKeyVaultKey(keyId, { credentials: credentials(), now: () => now })
    await p.wrap(dek(), 'org-key:az-stale:1')
    now += AZURE_KEY_VERSION_TTL_MS + 1000
    azure.failNext(KMS_ATTEMPTS, 503, ['get'])
    const w = await p.wrap(dek(), 'org-key:az-stale:1')
    expect(parseAzureEnvelope(w.ciphertext)?.version).toBe(azure.versionsOf(name)[0] as string)
    // disabled: wrapKey answers 403, the provider says so and reads the version again next time
    azure.disableVersion(name, azure.versionsOf(name)[0] as string)
    const f = await failure(p.wrap(dek(), 'org-key:az-stale:1'))
    expect([f.reason, f.code]).toEqual(['provider_unavailable', 'status_403_Forbidden'])
    const g = await failure(p.wrap(dek(), 'org-key:az-stale:1'))
    expect([g.reason, g.code]).toEqual(['provider_unavailable', 'key_disabled'])
  })

  test('one Entra token serves many calls (kept until five minutes before it expires)', async () => {
    const p = new AzureKeyVaultKey(AZ_A, { credentials: credentials() })
    const before = azure.tokenRequests
    await Promise.all(Array.from({ length: 20 }, (_, i) => p.wrap(dek(), `org-key:az-token:${i}`)))
    expect(azure.tokenRequests - before).toBe(1)
  })

  test('the configuration refuses PLATFORM_KMS_ENDPOINT, a versioned key id, and missing workload identity variables', () => {
    const problems = (env: Record<string, string>) => {
      try {
        loadConfig({ NEXGILE_ENV: 'test', DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db', ...env })
      } catch (err) {
        return String((err as Error).message)
      }
      return ''
    }
    expect(problems({ ...azureEnv(AZ_A), PLATFORM_KMS_ENDPOINT: azure.url })).toContain('PLATFORM_KMS_ENDPOINT: not for azure-key-vault')
    expect(problems(azureEnv(`${AZ_A}/0123456789abcdef0123456789abcdef`))).toContain('PLATFORM_KMS_KEY_ID: not a azure-key-vault key id')
    const { AZURE_CLIENT_ID: _c, ...noClient } = azureEnv(AZ_A)
    expect(problems(noClient)).toContain('AZURE_CLIENT_ID: required with azure-key-vault')
  })
})

describe('oci-vault beyond the contract', () => {
  test('OKE workload identity: one session token per key pair, a new one before it expires, and a refused token is replaced once', async () => {
    let now = Date.now()
    const credentials = okeWorkloadIdentity({ proxymuxUrl: oci.proxymuxUrl, tokenFile: saTokenFile, now: () => now })
    const p = new OciVaultKey(OCI_A, { cryptoEndpoint: oci.url, credentials })
    const startTokens = oci.sessionTokens
    const key = dek()
    const w = await p.wrap(key, 'org-key:oke:1')
    await Promise.all(Array.from({ length: 10 }, () => p.unwrap(w, 'org-key:oke:1')))
    expect(oci.sessionTokens - startTokens).toBe(1)
    // the stand-in's tokens live 20 minutes; past 15 a new one is had
    now += 16 * 60_000
    await p.unwrap(w, 'org-key:oke:1')
    expect(oci.sessionTokens - startTokens).toBe(2)
    // back to the real clock, where the second token is fresh; revoked: 401, a new token, the call succeeds
    now = Date.now()
    await p.unwrap(w, 'org-key:oke:1')
    expect(oci.sessionTokens - startTokens).toBe(2)
    oci.expireTokens()
    const refusedBefore = oci.refusedSignatures
    expect(Buffer.from(await p.unwrap(w, 'org-key:oke:1')).equals(Buffer.from(key))).toBe(true)
    expect(oci.refusedSignatures - refusedBefore).toBe(1)
    expect(oci.sessionTokens - startTokens).toBe(3)
  })

  test('a service account token the proxymux refuses is provider_unavailable credentials_proxymux_status_401, never the token', async () => {
    const wrong = join(dir, 'sa-wrong')
    writeFileSync(wrong, 'eyJ.wrong-service-account-token')
    const p = new OciVaultKey(OCI_A, { cryptoEndpoint: oci.url, credentials: okeWorkloadIdentity({ proxymuxUrl: oci.proxymuxUrl, tokenFile: wrong }) })
    const f = await failure(p.wrap(dek(), 'org-key:oke-wrong:1'))
    expect([f.reason, f.code]).toEqual(['provider_unavailable', 'credentials_proxymux_status_401'])
    expect(f.text).not.toContain('eyJ.wrong-service-account-token')
    const outside = new OciVaultKey(OCI_A, { cryptoEndpoint: oci.url, credentials: okeWorkloadIdentity({ tokenFile: wrong }) })
    const saved = process.env.KUBERNETES_SERVICE_HOST
    delete process.env.KUBERNETES_SERVICE_HOST
    try {
      expect((await failure(outside.wrap(dek(), 'org-key:oke-wrong:1'))).code).toBe('credentials_not_in_kubernetes')
    } finally {
      if (saved !== undefined) process.env.KUBERNETES_SERVICE_HOST = saved
    }
  })

  test('a config file session (security_token_file) is read again when the CLI rewrites it', async () => {
    // a session key pair, registered by minting a token at the proxymux the way `oci session authenticate` gets one
    const session = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const mint = async () => {
      const res = await fetch(oci.proxymuxUrl, {
        method: 'POST',
        headers: { authorization: `Bearer ${oci.serviceAccountToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ podKey: session.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') }),
      })
      return (JSON.parse(Buffer.from((await res.json()) as string, 'base64').toString('utf8')) as { token: string }).token.slice(3)
    }
    const keyFile = join(dir, 'session_key.pem')
    writeFileSync(keyFile, session.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string)
    const token = join(dir, 'session-token')
    writeFileSync(token, await mint())
    const file = join(dir, 'oci-session-config')
    writeFileSync(file, ['[conformance]', `key_file=${keyFile}`, `security_token_file=${token}`, 'region=us-ashburn-1', ''].join('\n'))
    const p = new OciVaultKey(OCI_A, { cryptoEndpoint: oci.url, credentials: ociConfigFileCredentials({ file, profile: 'conformance' }) })
    const key = dek()
    const w = await p.wrap(key, 'org-key:session:1')
    oci.expireTokens()
    await Bun.sleep(20)
    writeFileSync(token, await mint())
    expect(Buffer.from(await p.unwrap(w, 'org-key:session:1')).equals(Buffer.from(key))).toBe(true)
  })

  test('the configuration needs the crypto endpoint, an OCID, and refuses config-file auth in production', () => {
    const problems = (env: Record<string, string>, nexgileEnv = 'test') => {
      try {
        loadConfig({ NEXGILE_ENV: nexgileEnv, DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db', ...env })
      } catch (err) {
        return String((err as Error).message)
      }
      return ''
    }
    const { PLATFORM_KMS_ENDPOINT: _e, ...noEndpoint } = ociEnv(OCI_A)
    expect(problems(noEndpoint)).toContain("PLATFORM_KMS_ENDPOINT: required with oci-vault: the vault's crypto endpoint")
    expect(problems(ociEnv('ocid1.vault.oc1.iad.abc.def'))).toContain('PLATFORM_KMS_KEY_ID: not a oci-vault key id')
    expect(problems({ ...ociEnv(OCI_A), PLATFORM_KMS_ENDPOINT: 'https://abc-crypto.kms.us-ashburn-1.oraclecloud.com' }, 'production')).toContain('PLATFORM_KMS_OCI_AUTH: production signs with OKE workload identity')
  })
})

describe('moving from local to a KMS', () => {
  test('a KMS chain unwraps rows of the local master keys in PLATFORM_MASTER_KEYS_PREVIOUS and wraps only with the KMS', async () => {
    const local = new LocalKeyProvider(new Uint8Array(Buffer.from(TEST_MASTER_KEY, 'base64')))
    const key = dek()
    const old = await local.wrap(key, 'org-key:migrate:1')
    const chain = fromConfig({ ...gcpEnv(GCP_A), PLATFORM_MASTER_KEYS_PREVIOUS: TEST_MASTER_KEY })
    expect(chain.knows(old.kekId)).toBe(true)
    expect(chain.kekIds()).toEqual([GCP_A, old.kekId])
    expect(Buffer.from(await chain.unwrap(old, 'org-key:migrate:1')).equals(Buffer.from(key))).toBe(true)
    expect((await chain.wrap(key, 'org-key:migrate:1')).kekId).toBe(GCP_A)
  })

  test('PLATFORM_MASTER_KEY next to a KMS provider stops startup, pointing at PLATFORM_MASTER_KEYS_PREVIOUS', () => {
    let message = ''
    try {
      loadConfig({ NEXGILE_ENV: 'test', DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db', ...gcpEnv(GCP_A), PLATFORM_MASTER_KEY: TEST_MASTER_KEY })
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toContain('PLATFORM_MASTER_KEY: the gcp-kms provider keeps its key in the cloud')
    expect(message).toContain('PLATFORM_MASTER_KEYS_PREVIOUS')
    expect(message).not.toContain(TEST_MASTER_KEY)
  })

  test('PLATFORM_KMS_* next to the local provider stops startup (a typo guard)', () => {
    let message = ''
    try {
      loadConfig({ NEXGILE_ENV: 'test', DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db', PLATFORM_MASTER_KEY: TEST_MASTER_KEY, PLATFORM_KMS_KEY_ID: GCP_A })
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toContain('PLATFORM_KMS_KEY_ID: only for a KMS key provider')
  })
})
