/**
 * Stand-ins of the cloud key services PLT-20's providers call, for tests and local runs: Cloud KMS (with the GKE
 * metadata server's token), Azure Key Vault (with Entra's token endpoint for workload identity) and OCI Vault's crypto
 * endpoint (with OKE's proxymux for workload identity). Each speaks the service's REST API as its documentation
 * describes it, checks what the real service checks (the bearer token, OCI's request signature, CRC32C checksums,
 * the API version, the algorithm, the key and version), and does real cryptography: AES-256-GCM per key version for
 * Cloud KMS and OCI Vault (the associated data bound), RSA-OAEP-256 per key version for Key Vault. A ciphertext of one
 * key does not open under another, and changed bytes are refused.
 *
 * Each also counts calls, can fail the next calls with a status (retries), can rotate a key (a new current version,
 * the old ones still decrypting) and can disable a version. Real-service runs are OPS-17's conformance runs.
 */
import { createCipheriv, createDecipheriv, createHash, createPublicKey, generateKeyPairSync, privateDecrypt, publicEncrypt, randomBytes, randomUUID, verify as rsaVerify, constants, type KeyObject } from 'node:crypto'
import { crc32c } from '../../src/modules/keys/gcp-kms.ts'

type Server = ReturnType<typeof Bun.serve>

interface AesVersion {
  id: string
  key: Uint8Array
  enabled: boolean
}

function seal(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): { iv: Uint8Array; ct: Uint8Array; tag: Uint8Array } {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  c.setAAD(aad)
  const ct = Buffer.concat([c.update(plaintext), c.final()])
  return { iv, ct, tag: c.getAuthTag() }
}

function open(key: Uint8Array, iv: Uint8Array, ct: Uint8Array, tag: Uint8Array, aad: Uint8Array): Uint8Array | null {
  try {
    const d = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
    d.setAAD(aad)
    d.setAuthTag(tag)
    return new Uint8Array(Buffer.concat([d.update(ct), d.final()]))
  } catch {
    return null
  }
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64')
const fromB64 = (s: unknown): Uint8Array | null => (typeof s === 'string' && /^[A-Za-z0-9+/_-]*={0,2}$/.test(s) ? new Uint8Array(Buffer.from(s, s.includes('-') || s.includes('_') ? 'base64url' : 'base64')) : null)

/** Faults to inject: the next `count` calls of a kind answer `status`. */
interface Faults {
  failNext(count: number, status: number, ops?: readonly string[]): void
}

function faultQueue() {
  let left = 0
  let status = 503
  let ops: readonly string[] | null = null
  return {
    failNext(count: number, s: number, o?: readonly string[]) {
      left = count
      status = s
      ops = o ?? null
    },
    take(op: string): number | null {
      if (left <= 0 || (ops && !ops.includes(op))) return null
      left -= 1
      return status
    },
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Cloud KMS

export interface GcpKmsStandIn extends Faults {
  /** Base URL: the metadata server (GCE_METADATA_HOST is its host:port) and Cloud KMS (PLATFORM_KMS_ENDPOINT). */
  url: string
  host: string
  /** A crypto key's name; created with one primary version. */
  createKey(name: string): string
  /** A new primary version of `name`; the old ones still decrypt. Answers the version's name. */
  rotate(name: string): string
  disableVersion(versionName: string): void
  enableVersion(versionName: string): void
  /** Calls to Cloud KMS (not the metadata server). */
  calls: number
  /** The next encrypt answer carries a wrong `ciphertextCrc32c` (an answer changed on the way). */
  corruptNextAnswer(): void
  close(): Promise<void>
}

export function startGcpKmsStandIn(): GcpKmsStandIn {
  const tokens = new Set<string>()
  const keys = new Map<string, { versions: AesVersion[]; primary: number }>()
  const faults = faultQueue()
  let corrupt = false
  const err = (code: number, status: string, message: string) => Response.json({ error: { code, message, status } }, { status: code })
  const state = {
    calls: 0,
  }
  const versionOf = (name: string) => {
    const [keyName, v] = name.split('/cryptoKeyVersions/')
    const key = keys.get(keyName as string)
    return key?.versions.find((x) => x.id === v) ?? null
  }
  const server: Server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      if (url.pathname === '/computeMetadata/v1/instance/service-accounts/default/token') {
        if (req.headers.get('metadata-flavor') !== 'Google') return new Response('Missing Metadata-Flavor:Google header', { status: 403 })
        const token = `ya29.standin-${randomUUID()}`
        tokens.add(token)
        return Response.json({ access_token: token, expires_in: 3599, token_type: 'Bearer' })
      }
      const m = /^\/v1\/(projects\/[^:]+\/cryptoKeys\/[^:/]+):(encrypt|decrypt)$/.exec(url.pathname)
      if (!m || req.method !== 'POST') return err(404, 'NOT_FOUND', 'Not found')
      state.calls += 1
      const failing = faults.take(m[2] as string)
      if (failing) return err(failing, failing === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', 'The service is currently unavailable.')
      const auth = req.headers.get('authorization') ?? ''
      if (!auth.startsWith('Bearer ') || !tokens.has(auth.slice(7))) return err(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials.')
      const name = m[1] as string
      const key = keys.get(name)
      if (!key) return err(404, 'NOT_FOUND', `CryptoKey ${name} not found.`)
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
      if (!body) return err(400, 'INVALID_ARGUMENT', 'Invalid JSON payload received.')
      const aad = fromB64(body.additionalAuthenticatedData ?? '') ?? new Uint8Array(0)
      if (body.additionalAuthenticatedDataCrc32c !== undefined && Number(body.additionalAuthenticatedDataCrc32c) !== crc32c(aad)) {
        return err(400, 'INVALID_ARGUMENT', 'The checksum in field additional_authenticated_data_crc32c did not match the data in field additional_authenticated_data.')
      }
      if (m[2] === 'encrypt') {
        const plaintext = fromB64(body.plaintext)
        if (!plaintext || plaintext.length === 0 || plaintext.length > 65536) return err(400, 'INVALID_ARGUMENT', 'plaintext is required and at most 64 KiB.')
        if (body.plaintextCrc32c !== undefined && Number(body.plaintextCrc32c) !== crc32c(plaintext)) {
          return err(400, 'INVALID_ARGUMENT', 'The checksum in field plaintext_crc32c did not match the data in field plaintext.')
        }
        const version = key.versions[key.primary] as AesVersion
        if (!version.enabled) return err(400, 'FAILED_PRECONDITION', `${name}/cryptoKeyVersions/${version.id} is not enabled, current state is: DISABLED.`)
        const s = seal(version.key, plaintext, aad)
        const vid = Buffer.alloc(4)
        vid.writeUInt32BE(Number(version.id))
        const ciphertext = new Uint8Array(Buffer.concat([vid, s.iv, s.ct, s.tag]))
        const crc = corrupt ? (crc32c(ciphertext) + 1) >>> 0 : crc32c(ciphertext)
        corrupt = false
        return Response.json({
          name: `${name}/cryptoKeyVersions/${version.id}`,
          ciphertext: b64(ciphertext),
          ciphertextCrc32c: String(crc),
          verifiedPlaintextCrc32c: body.plaintextCrc32c !== undefined,
          verifiedAdditionalAuthenticatedDataCrc32c: body.additionalAuthenticatedDataCrc32c !== undefined,
          protectionLevel: 'HSM',
        })
      }
      const ciphertext = fromB64(body.ciphertext)
      if (!ciphertext || ciphertext.length === 0) return err(400, 'INVALID_ARGUMENT', 'ciphertext is required.')
      if (body.ciphertextCrc32c !== undefined && Number(body.ciphertextCrc32c) !== crc32c(ciphertext)) {
        return err(400, 'INVALID_ARGUMENT', 'The checksum in field ciphertext_crc32c did not match the data in field ciphertext.')
      }
      const invalid = () => err(400, 'INVALID_ARGUMENT', 'Decryption failed: the ciphertext is invalid.')
      if (ciphertext.length < 4 + 12 + 16) return invalid()
      const vid = String(Buffer.from(ciphertext.subarray(0, 4)).readUInt32BE())
      const version = key.versions.find((v) => v.id === vid)
      if (!version) return invalid()
      if (!version.enabled) return err(400, 'FAILED_PRECONDITION', `${name}/cryptoKeyVersions/${vid} is not enabled, current state is: DISABLED.`)
      const plain = open(version.key, ciphertext.subarray(4, 16), ciphertext.subarray(16, ciphertext.length - 16), ciphertext.subarray(ciphertext.length - 16), aad)
      if (!plain) return invalid()
      return Response.json({ plaintext: b64(plain), plaintextCrc32c: String(crc32c(plain)), usedPrimary: key.versions[key.primary]?.id === vid, protectionLevel: 'HSM' })
    },
  })
  const url = `http://127.0.0.1:${server.port}`
  return {
    url,
    host: `127.0.0.1:${server.port}`,
    get calls() {
      return state.calls
    },
    set calls(n: number) {
      state.calls = n
    },
    createKey(name) {
      keys.set(name, { versions: [{ id: '1', key: new Uint8Array(randomBytes(32)), enabled: true }], primary: 0 })
      return name
    },
    rotate(name) {
      const key = keys.get(name)
      if (!key) throw new Error('no such key')
      const id = String(key.versions.length + 1)
      key.versions.push({ id, key: new Uint8Array(randomBytes(32)), enabled: true })
      key.primary = key.versions.length - 1
      return `${name}/cryptoKeyVersions/${id}`
    },
    disableVersion(versionName) {
      const v = versionOf(versionName)
      if (!v) throw new Error('no such version')
      v.enabled = false
    },
    enableVersion(versionName) {
      const v = versionOf(versionName)
      if (!v) throw new Error('no such version')
      v.enabled = true
    },
    corruptNextAnswer() {
      corrupt = true
    },
    failNext: faults.failNext,
    async close() {
      await server.stop(true)
    },
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Azure Key Vault

interface RsaVersion {
  id: string
  privateKey: KeyObject
  publicKey: KeyObject
  enabled: boolean
}

export interface AzureKeyVaultStandIn extends Faults {
  /** Base URL: Entra's token endpoint (AZURE_AUTHORITY_HOST) and the vault (key ids `<url>/keys/<name>`). */
  url: string
  tenantId: string
  clientId: string
  /** The federated token the stand-in accepts (what AKS writes to AZURE_FEDERATED_TOKEN_FILE). */
  federatedToken: string
  /** A key's versionless id; created with one version. */
  createKey(name: string): string
  /** A new current version; the old ones still unwrap. Answers the version. */
  rotate(name: string): string
  disableVersion(name: string, version: string): void
  versionsOf(name: string): string[]
  /** Calls to the vault (not Entra). */
  calls: number
  tokenRequests: number
  close(): Promise<void>
}

export function startAzureKeyVaultStandIn(): AzureKeyVaultStandIn {
  const tenantId = randomUUID()
  const clientId = randomUUID()
  const federatedToken = `eyJ.standin-federated.${randomUUID()}`
  const tokens = new Map<string, string>()
  const keys = new Map<string, RsaVersion[]>()
  const faults = faultQueue()
  const state = { calls: 0, tokenRequests: 0 }
  const kvErr = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status })
  const newVersion = (): RsaVersion => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    return { id: randomUUID().replace(/-/g, ''), privateKey, publicKey, enabled: true }
  }
  let base = ''
  const server: Server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      if (req.method === 'POST' && url.pathname === `/${tenantId}/oauth2/v2.0/token`) {
        state.tokenRequests += 1
        const form = new URLSearchParams(await req.text())
        if (form.get('grant_type') !== 'client_credentials' || form.get('client_assertion_type') !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer') {
          return Response.json({ error: 'invalid_request', error_codes: [900144] }, { status: 400 })
        }
        if (form.get('client_id') !== clientId) return Response.json({ error: 'unauthorized_client', error_codes: [700016] }, { status: 400 })
        if (form.get('client_assertion') !== federatedToken) return Response.json({ error: 'invalid_client', error_codes: [700213] }, { status: 401 })
        const token = `eyJ.standin-access.${randomUUID()}`
        tokens.set(token, form.get('scope') ?? '')
        return Response.json({ token_type: 'Bearer', expires_in: 3599, access_token: token })
      }
      const m = /^\/keys\/([A-Za-z0-9-]+)(?:\/([A-Za-z0-9]+))?(?:\/(wrapkey|unwrapkey))?$/.exec(url.pathname)
      if (!m) return kvErr(404, 'NotFound', 'Not found')
      state.calls += 1
      const op = m[3] ?? 'get'
      const failing = faults.take(op)
      if (failing) return kvErr(failing, failing === 429 ? 'Throttled' : 'ServiceUnavailable', 'The service is unavailable.')
      if (url.searchParams.get('api-version') !== '7.4') return kvErr(400, 'BadParameter', 'The specified version is not supported.')
      const auth = req.headers.get('authorization') ?? ''
      const scope = tokens.get(auth.replace(/^Bearer /, ''))
      if (!auth.startsWith('Bearer ') || scope === undefined) return kvErr(401, 'Unauthorized', 'AKV10000: Request is missing a Bearer or PoP token.')
      if (scope !== 'https://vault.azure.net/.default') return kvErr(401, 'Unauthorized', 'AKV10022: Invalid audience.')
      const name = m[1] as string
      const versions = keys.get(name)
      if (!versions) return kvErr(404, 'KeyNotFound', `A key with (name/id) ${name} was not found in this key vault.`)
      if (op === 'get') {
        if (req.method !== 'GET' || m[2]) return kvErr(405, 'MethodNotAllowed', 'Method not allowed')
        const current = versions[versions.length - 1] as RsaVersion
        const jwk = current.publicKey.export({ format: 'jwk' }) as { n: string; e: string }
        return Response.json({ key: { kid: `${base}/keys/${name}/${current.id}`, kty: 'RSA-HSM', key_ops: ['wrapKey', 'unwrapKey'], n: jwk.n, e: jwk.e }, attributes: { enabled: current.enabled, recoveryLevel: 'Recoverable' } })
      }
      if (req.method !== 'POST' || !m[2]) return kvErr(405, 'MethodNotAllowed', 'Method not allowed')
      const version = versions.find((v) => v.id === m[2])
      if (!version) return kvErr(404, 'KeyNotFound', `A key with (name/id) ${name}/${m[2]} was not found in this key vault.`)
      if (!version.enabled) return kvErr(403, 'Forbidden', 'Operation is not allowed on a disabled key.')
      const body = (await req.json().catch(() => null)) as { alg?: unknown; value?: unknown } | null
      if (body?.alg !== 'RSA-OAEP-256') return kvErr(400, 'BadParameter', 'Invalid algorithm.')
      const value = fromB64(body.value)
      if (!value) return kvErr(400, 'BadParameter', 'Property value is invalid.')
      const kid = `${base}/keys/${name}/${version.id}`
      if (op === 'wrapkey') {
        const wrapped = publicEncrypt({ key: version.publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, value)
        return Response.json({ kid, value: Buffer.from(wrapped).toString('base64url') })
      }
      try {
        const plain = privateDecrypt({ key: version.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, value)
        return Response.json({ kid, value: Buffer.from(plain).toString('base64url') })
      } catch {
        return kvErr(400, 'BadParameter', 'Unwrap failed: the value is invalid for this key.')
      }
    },
  })
  base = `http://127.0.0.1:${server.port}`
  return {
    url: base,
    tenantId,
    clientId,
    federatedToken,
    get calls() {
      return state.calls
    },
    set calls(n: number) {
      state.calls = n
    },
    get tokenRequests() {
      return state.tokenRequests
    },
    set tokenRequests(n: number) {
      state.tokenRequests = n
    },
    createKey(name) {
      keys.set(name, [newVersion()])
      return `${base}/keys/${name}`
    },
    rotate(name) {
      const v = newVersion()
      keys.get(name)?.push(v)
      return v.id
    },
    disableVersion(name, version) {
      const v = keys.get(name)?.find((x) => x.id === version)
      if (!v) throw new Error('no such version')
      v.enabled = false
    },
    versionsOf(name) {
      return (keys.get(name) ?? []).map((v) => v.id)
    },
    failNext: faults.failNext,
    async close() {
      await server.stop(true)
    },
  }
}

// ---------------------------------------------------------------------------------------------------------------
// OCI Vault

export interface OciVaultStandIn extends Faults {
  /** The crypto endpoint (PLATFORM_KMS_ENDPOINT). */
  url: string
  /** OKE's proxymux, `<url>/resourcePrincipalSessionTokens`. */
  proxymuxUrl: string
  /** The service account token the proxymux accepts. */
  serviceAccountToken: string
  /** Registers an API key (`tenancy/user/fingerprint`) and answers the private key for a config file. */
  addApiKey(keyId: string): KeyObject
  /** A key's OCID; created with one version. */
  createKey(): string
  rotate(keyOcid: string): string
  disableKey(keyOcid: string): void
  /** Session tokens minted so far; `expireTokens` makes every one of them refused (401). */
  sessionTokens: number
  expireTokens(): void
  /** Lifetime of minted session tokens (seconds). */
  tokenSeconds: number
  calls: number
  /** Requests refused for their signature (401). */
  refusedSignatures: number
  close(): Promise<void>
}

export function startOciVaultStandIn(): OciVaultStandIn {
  const serviceAccountToken = `eyJ.standin-sa.${randomUUID()}`
  const signers = new Map<string, KeyObject>()
  const keys = new Map<string, { versions: AesVersion[]; enabled: boolean }>()
  const faults = faultQueue()
  const state = { calls: 0, sessionTokens: 0, refusedSignatures: 0, tokenSeconds: 1200 }
  const ociErr = (status: number, code: string, message: string) => Response.json({ code, message }, { status })
  let host = ''

  /** Checks OCI's request signature (draft-cavage, RSA-SHA256) the way the service does. */
  const verifySignature = (req: Request, url: URL, body: string): boolean => {
    const auth = req.headers.get('authorization') ?? ''
    const fields = new Map<string, string>()
    for (const m of auth.replace(/^Signature /, '').matchAll(/([a-zA-Z]+)="([^"]*)"/g)) fields.set(m[1] as string, m[2] as string)
    if (!auth.startsWith('Signature ') || fields.get('version') !== '1' || fields.get('algorithm') !== 'rsa-sha256') return false
    const key = signers.get(fields.get('keyId') ?? '')
    if (!key) return false
    const names = (fields.get('headers') ?? '').split(' ')
    const required = ['date', '(request-target)', 'host', 'content-length', 'content-type', 'x-content-sha256']
    if (!required.every((h) => names.includes(h))) return false
    const date = Date.parse(req.headers.get('date') ?? '')
    if (!Number.isFinite(date) || Math.abs(Date.now() - date) > 5 * 60_000) return false
    if (req.headers.get('host') !== host) return false
    if (req.headers.get('x-content-sha256') !== createHash('sha256').update(body).digest('base64')) return false
    if (req.headers.get('content-length') !== String(Buffer.byteLength(body))) return false
    const lines = names.map((n) => (n === '(request-target)' ? `(request-target): ${req.method.toLowerCase()} ${url.pathname}${url.search}` : `${n}: ${req.headers.get(n) ?? ''}`))
    try {
      return rsaVerify('sha256', Buffer.from(lines.join('\n')), key, Buffer.from(fields.get('signature') ?? '', 'base64'))
    } catch {
      return false
    }
  }

  /** The associated data as the service binds it: the map's entries sorted by key. */
  const aadOf = (value: unknown): Uint8Array => {
    if (value === undefined || value === null) return new Uint8Array(0)
    const entries = Object.entries(value as Record<string, string>).sort(([a], [b]) => (a < b ? -1 : 1))
    return new TextEncoder().encode(JSON.stringify(entries))
  }

  const server: Server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      if (req.method === 'POST' && url.pathname === '/resourcePrincipalSessionTokens') {
        if (req.headers.get('authorization') !== `Bearer ${serviceAccountToken}`) return new Response('Unauthorized', { status: 401 })
        const body = (await req.json().catch(() => null)) as { podKey?: unknown } | null
        let pod: KeyObject
        try {
          pod = createPublicKey({ key: Buffer.from(String(body?.podKey ?? ''), 'base64'), format: 'der', type: 'spki' })
        } catch {
          return new Response('Bad podKey', { status: 400 })
        }
        state.sessionTokens += 1
        const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
        const jwt = `${enc({ alg: 'RS256', kid: 'standin' })}.${enc({ sub: 'workload', exp: Math.floor(Date.now() / 1000) + state.tokenSeconds, jti: randomUUID() })}.${Buffer.from(randomBytes(32)).toString('base64url')}`
        signers.set(`ST$${jwt}`, pod)
        return new Response(JSON.stringify(Buffer.from(JSON.stringify({ token: `ST$${jwt}` })).toString('base64')), { headers: { 'content-type': 'application/json' } })
      }
      const m = /^\/20180608\/(encrypt|decrypt)$/.exec(url.pathname)
      if (!m || req.method !== 'POST') return ociErr(404, 'NotAuthorizedOrNotFound', 'Not found')
      state.calls += 1
      const failing = faults.take(m[1] as string)
      if (failing) return ociErr(failing, failing === 429 ? 'TooManyRequests' : 'InternalServerError', 'The service is unavailable.')
      const text = await req.text()
      if (!verifySignature(req, url, text)) {
        state.refusedSignatures += 1
        return ociErr(401, 'NotAuthenticated', 'The required information to complete authentication was not provided or was incorrect.')
      }
      let body: Record<string, unknown>
      try {
        body = JSON.parse(text) as Record<string, unknown>
      } catch {
        return ociErr(400, 'InvalidParameter', 'Invalid JSON.')
      }
      const keyId = typeof body.keyId === 'string' ? body.keyId : ''
      const key = keys.get(keyId)
      if (!key) return ociErr(404, 'NotAuthorizedOrNotFound', 'Authorization failed or requested resource not found.')
      if (!key.enabled) return ociErr(409, 'IncorrectState', 'The key is disabled.')
      const aad = aadOf(body.associatedData)
      if (m[1] === 'encrypt') {
        const plaintext = fromB64(body.plaintext)
        if (!plaintext || plaintext.length === 0 || plaintext.length > 4096) return ociErr(400, 'InvalidParameter', 'plaintext must be 1 to 4096 bytes.')
        const version = key.versions[key.versions.length - 1] as AesVersion
        const s = seal(version.key, plaintext, aad)
        const vid = Buffer.alloc(4)
        vid.writeUInt32BE(key.versions.length - 1)
        return Response.json({ ciphertext: b64(Buffer.concat([vid, s.iv, s.ct, s.tag])), keyId, keyVersionId: version.id, encryptionAlgorithm: 'AES_256_GCM' })
      }
      const ciphertext = fromB64(body.ciphertext)
      const invalid = () => ociErr(400, 'InvalidParameter', 'Decryption failed: the ciphertext or associated data is invalid for this key.')
      if (!ciphertext || ciphertext.length < 4 + 12 + 16) return invalid()
      const version = key.versions[Buffer.from(ciphertext.subarray(0, 4)).readUInt32BE()]
      if (!version) return invalid()
      const plain = open(version.key, ciphertext.subarray(4, 16), ciphertext.subarray(16, ciphertext.length - 16), ciphertext.subarray(ciphertext.length - 16), aad)
      if (!plain) return invalid()
      return Response.json({ plaintext: b64(plain), plaintextChecksum: String(Bun.hash.crc32(plain)), keyId, keyVersionId: version.id, encryptionAlgorithm: 'AES_256_GCM' })
    },
  })
  host = `127.0.0.1:${server.port}`
  const url = `http://${host}`
  return {
    url,
    proxymuxUrl: `${url}/resourcePrincipalSessionTokens`,
    serviceAccountToken,
    get calls() {
      return state.calls
    },
    set calls(n: number) {
      state.calls = n
    },
    get sessionTokens() {
      return state.sessionTokens
    },
    set sessionTokens(n: number) {
      state.sessionTokens = n
    },
    get refusedSignatures() {
      return state.refusedSignatures
    },
    set refusedSignatures(n: number) {
      state.refusedSignatures = n
    },
    get tokenSeconds() {
      return state.tokenSeconds
    },
    set tokenSeconds(n: number) {
      state.tokenSeconds = n
    },
    addApiKey(keyId) {
      const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
      signers.set(keyId, publicKey)
      return privateKey
    },
    createKey() {
      const ocid = `ocid1.key.oc1.iad.standin${randomUUID().replace(/-/g, '').slice(0, 12)}.${randomUUID().replace(/-/g, '')}`
      keys.set(ocid, { versions: [{ id: `ocid1.keyversion.oc1.iad.${randomUUID().replace(/-/g, '')}`, key: new Uint8Array(randomBytes(32)), enabled: true }], enabled: true })
      return ocid
    },
    rotate(keyOcid) {
      const key = keys.get(keyOcid)
      if (!key) throw new Error('no such key')
      const id = `ocid1.keyversion.oc1.iad.${randomUUID().replace(/-/g, '')}`
      key.versions.push({ id, key: new Uint8Array(randomBytes(32)), enabled: true })
      return id
    },
    disableKey(keyOcid) {
      const key = keys.get(keyOcid)
      if (key) key.enabled = false
    },
    expireTokens() {
      for (const id of [...signers.keys()]) if (id.startsWith('ST$')) signers.delete(id)
    },
    failNext: faults.failNext,
    async close() {
      await server.stop(true)
    },
  }
}
