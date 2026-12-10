/**
 * RUN-23 (#584): the access tokens the runner mints for `bearer` grants. A cached source hands out one token until
 * five minutes before it expires, mints once for requests that come together, keeps a refusal for a minute (a
 * revoked credential fails fast with its reason, no retry loop) but not a passing error, and drops a token the provider
 * answered 401 to. A Google service account key
 * is minted with the JWT bearer grant, checked by a stand-in token endpoint with the account's public key; a key Google
 * refuses, another kind of JSON and a key naming another token endpoint are refusals that say what to do. A Microsoft
 * Foundry service principal is minted with the client credentials grant, checked by a stand-in Entra ID; an expired or
 * deleted secret is a refusal with Entra ID's first sentence, without its trace lines or the secret.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { startFakeAnthropicServer, type FakeAnthropicServer } from '../../../../electron/e2e/support/fake-anthropic-server.ts'
import { startFakeEntra, type FakeEntra } from '../../__tests__/helpers/fake-entra.ts'
import { GOOGLE_TOKEN_URI, startFakeGoogle, type FakeGoogle } from '../../__tests__/helpers/fake-google.ts'
import { withStandIns } from '../stand-ins.ts'
import { cachedTokenSource, CredentialRefused, entraClientCredentialsMint, googleServiceAccountMint, parseGoogleServiceAccountKey, REFRESH_MARGIN_MS, REFUSAL_KEPT_MS, type MintedToken } from '../token-sources.ts'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PRIVATE_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString()
const EMAIL = 'run23-tests@my-project-1.iam.gserviceaccount.com'
const keyJson = (extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'service_account', project_id: 'my-project-1', private_key_id: 'k1', private_key: PRIVATE_PEM, client_email: EMAIL, token_uri: GOOGLE_TOKEN_URI, ...extra })

describe('cachedTokenSource', () => {
  it('hands out one token until five minutes before it expires, then mints again', async () => {
    let clock = 1_000_000
    let mints = 0
    const source = cachedTokenSource(async () => ({ token: `t${++mints}`, expiresAt: clock + 60 * 60_000 }), { now: () => clock })
    expect(await source.token()).toBe('t1')
    clock += 60 * 60_000 - REFRESH_MARGIN_MS - 1
    expect(await source.token()).toBe('t1')
    clock += 2
    expect(await source.token()).toBe('t2')
    expect(mints).toBe(2)
  })

  it('mints once for requests that come together', async () => {
    let mints = 0
    let release = (_: MintedToken) => {}
    const source = cachedTokenSource(() => { mints++; return new Promise<MintedToken>(resolve => { release = resolve }) })
    const all = Promise.all([source.token(), source.token(), source.token()])
    release({ token: 'once', expiresAt: Date.now() + 3_600_000 })
    expect(await all).toEqual(['once', 'once', 'once'])
    expect(mints).toBe(1)
  })

  it('keeps a refusal for a minute, so a revoked credential fails fast; a passing error is not kept', async () => {
    let clock = 5_000_000
    let mints = 0
    let answer: 'refuse' | 'fail' | 'ok' = 'refuse'
    const source = cachedTokenSource(async () => {
      mints++
      if (answer === 'refuse') throw new CredentialRefused('revoked')
      if (answer === 'fail') throw new Error('network')
      return { token: 'fresh', expiresAt: clock + 3_600_000 }
    }, { now: () => clock })
    await expect(source.token()).rejects.toThrow('revoked')
    await expect(source.token()).rejects.toBeInstanceOf(CredentialRefused)
    expect(mints).toBe(1)
    clock += REFUSAL_KEPT_MS + 1
    answer = 'fail'
    await expect(source.token()).rejects.toThrow('network')
    await expect(source.token()).rejects.toThrow('network')
    expect(mints).toBe(3)
    answer = 'ok'
    expect(await source.token()).toBe('fresh')
  })

  it('drops a token the provider refused (the next request mints again), but not one already replaced', async () => {
    let mints = 0
    const source = cachedTokenSource(async () => ({ token: `t${++mints}`, expiresAt: Date.now() + 3_600_000 }))
    expect(await source.token()).toBe('t1')
    source.invalidate('t1')
    expect(await source.token()).toBe('t2')
    // A second request that held t1 reports it too: t2 stays
    source.invalidate('t1')
    expect(await source.token()).toBe('t2')
    expect(mints).toBe(2)
  })
})

describe('Google service account keys', () => {
  let google: FakeGoogle
  let googleFetch: typeof fetch

  beforeAll(async () => {
    google = await startFakeGoogle({ clientEmail: EMAIL, publicKeyPem: PUBLIC_PEM, projectId: 'my-project-1', location: 'europe-west4' })
    googleFetch = withStandIns(fetch, new Map([['oauth2.googleapis.com', google.url]]))
  })

  afterAll(async () => {
    await google.close()
  })

  it('mints an access token with the JWT bearer grant, which the token endpoint checks with the account\'s public key', async () => {
    const mint = googleServiceAccountMint(parseGoogleServiceAccountKey(keyJson()), { fetch: googleFetch })
    const before = Date.now()
    const minted = await mint()
    expect(minted.token).toBe(google.issued.at(-1)!)
    expect(minted.expiresAt).toBeGreaterThanOrEqual(before + 3_599_000)
    expect(google.tokenRequests.at(-1)).toEqual({ granted: true })
  })

  it('a key signed by another private key, or a clock far off, is refused by Google: a refusal that says to paste a current key', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const wrongKey = googleServiceAccountMint(parseGoogleServiceAccountKey(keyJson({ private_key: other })), { fetch: googleFetch })
    const error = await wrongKey().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(CredentialRefused)
    expect((error as Error).message).toBe('Google refused the connection\'s service account key (invalid_grant: Invalid JWT Signature.). The key may have been deleted or its account disabled: paste a current key in the connection.')
    expect((error as Error).message).not.toContain('PRIVATE KEY')
    const late = googleServiceAccountMint(parseGoogleServiceAccountKey(keyJson()), { fetch: googleFetch, now: () => Date.now() - 10 * 60_000 })
    await expect(late()).rejects.toBeInstanceOf(CredentialRefused)
  })

  it('Google unreachable or failing is a passing error, not a refusal', async () => {
    const down = googleServiceAccountMint(parseGoogleServiceAccountKey(keyJson()), { fetch: (async () => { throw new TypeError('fetch failed') }) as unknown as typeof fetch })
    const error = await down().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(CredentialRefused)
    const busy = googleServiceAccountMint(parseGoogleServiceAccountKey(keyJson()), { fetch: (async () => new Response('busy', { status: 503 })) as unknown as typeof fetch })
    expect(await busy().catch((e: unknown) => e)).not.toBeInstanceOf(CredentialRefused)
  })

  it('refuses what is not a service account key the cloud can use, naming what to paste and never the key', () => {
    const refusal = (json: string) => {
      try {
        parseGoogleServiceAccountKey(json)
        return null
      } catch (error) {
        expect(error).toBeInstanceOf(CredentialRefused)
        expect((error as Error).message).not.toContain('PRIVATE KEY')
        return (error as Error).message
      }
    }
    expect(refusal('{not json')).toContain('not valid JSON')
    expect(refusal(JSON.stringify({ type: 'authorized_user', client_id: 'x', client_secret: 'y', refresh_token: 'z' }))).toContain('not a gcloud sign-in')
    expect(refusal(keyJson({ client_email: '' }))).toContain('no client_email or private_key')
    expect(refusal(keyJson({ private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n' }))).toContain('not a valid key')
    expect(refusal(keyJson({ token_uri: 'https://attacker.example/token' }))).toBe('The connection\'s service account key sends its sign-in to https://attacker.example/token, not to Google (https://oauth2.googleapis.com/token).')
    expect(refusal(keyJson())).toBeNull()
    expect(parseGoogleServiceAccountKey(keyJson({ token_uri: undefined }))).toMatchObject({ clientEmail: EMAIL, tokenUri: GOOGLE_TOKEN_URI, privateKeyId: 'k1' })
  })
})

describe('Microsoft Foundry service principals (Entra ID)', () => {
  const PRINCIPAL = { tenantId: '3d1b2c4e-5f60-4a7b-8c9d-0e1f2a3b4c5d', clientId: '0f6a3c3e-1b2d-4c5e-8f90-123456789abc', clientSecret: ['run23', 'Q~', 'x'.repeat(32)].join('') }
  let anthropic: FakeAnthropicServer
  let entra: FakeEntra
  let entraFetch: typeof fetch

  beforeAll(async () => {
    anthropic = await startFakeAnthropicServer('echo unused')
    entra = await startFakeEntra({ principal: PRINCIPAL, anthropic })
    entraFetch = withStandIns(fetch, new Map([['login.microsoftonline.com', entra.url]]))
  })

  afterAll(async () => {
    await entra.close()
    await anthropic.close()
  })

  it('mints an access token for Azure AI services with the client credentials grant', async () => {
    const before = Date.now()
    const minted = await entraClientCredentialsMint(PRINCIPAL, { fetch: entraFetch })()
    expect(minted.token).toBe(entra.issued.at(-1)!)
    expect(minted.expiresAt).toBeGreaterThanOrEqual(before + 3_599_000)
    expect(entra.tokenRequests.at(-1)).toEqual({ granted: true })
  })

  it('a wrong secret, an unknown app or tenant is refused with Entra ID\'s first sentence: no trace lines, never the secret', async () => {
    const refusal = async (principal: typeof PRINCIPAL) => {
      const error = await entraClientCredentialsMint(principal, { fetch: entraFetch })().catch((e: unknown) => e)
      expect(error).toBeInstanceOf(CredentialRefused)
      const message = (error as Error).message
      expect(message).not.toContain(principal.clientSecret)
      expect(message).not.toContain('Trace ID')
      return message
    }
    expect(await refusal({ ...PRINCIPAL, clientSecret: 'another-secret' })).toBe(`Microsoft Entra ID refused the connection's service principal (invalid_client: AADSTS7000215: Invalid client secret provided.). Its client secret may have expired or been deleted: paste a current one in the connection.`)
    expect(await refusal({ ...PRINCIPAL, clientId: '11111111-2222-3333-4444-555555555555' })).toContain('(unauthorized_client: AADSTS700016: Application with identifier \'11111111-2222-3333-4444-555555555555\' was not found in the directory.)')
    expect(await refusal({ ...PRINCIPAL, tenantId: 'contoso.onmicrosoft.com' })).toContain('(invalid_request: AADSTS90002: Tenant \'contoso.onmicrosoft.com\' not found.)')
  })

  it('Entra ID unreachable or failing is a passing error, not a refusal', async () => {
    const down = entraClientCredentialsMint(PRINCIPAL, { fetch: (async () => { throw new TypeError('fetch failed') }) as unknown as typeof fetch })
    expect(await down().catch((e: unknown) => e)).not.toBeInstanceOf(CredentialRefused)
    const busy = entraClientCredentialsMint(PRINCIPAL, { fetch: (async () => new Response('busy', { status: 503 })) as unknown as typeof fetch })
    expect(await busy().catch((e: unknown) => e)).not.toBeInstanceOf(CredentialRefused)
  })

  it('an expired secret: Entra ID\'s reason (last, as it changes what the stand-in answers)', async () => {
    const own = await startFakeEntra({ principal: PRINCIPAL, anthropic })
    try {
      own.refuse('expired')
      const ownFetch = withStandIns(fetch, new Map([['login.microsoftonline.com', own.url]]))
      const error = await entraClientCredentialsMint(PRINCIPAL, { fetch: ownFetch })().catch((e: unknown) => e)
      expect(error).toBeInstanceOf(CredentialRefused)
      expect((error as Error).message).toBe(`Microsoft Entra ID refused the connection's service principal (invalid_client: AADSTS7000222: The provided client secret keys for app '${PRINCIPAL.clientId}' are expired.). Its client secret may have expired or been deleted: paste a current one in the connection.`)
    } finally {
      await own.close()
    }
  })
})
