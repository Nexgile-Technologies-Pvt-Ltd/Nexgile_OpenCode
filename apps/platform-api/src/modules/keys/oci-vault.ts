/**
 * The `oci-vault` key provider (PLT-20 M2): OCI Vault's `Encrypt` and `Decrypt` with an AES key of the environment's
 * virtual private vault, through its crypto endpoint's REST API. `NEXGILE_CLOUD=oci` makes it the default.
 *
 * - The key id (`kek_id`) is the key's OCID. `PLATFORM_KMS_ENDPOINT` is the vault's crypto endpoint
 *   (`https://<vault>-crypto.kms.<region>.oraclecloud.com`), which the OCID does not tell.
 * - The associated data is OCI's `associatedData` map `{ "nexgile:aad": <aad> }`, so a wrapped key copied to another
 *   row does not decrypt. The ciphertext names the key version that made it: Vault's yearly rotation (infra/tofu)
 *   needs nothing here while old versions stay enabled.
 * - Requests are signed as OCI's API wants (draft-cavage HTTP signatures, RSA-SHA256, over `date`,
 *   `(request-target)`, `host`, `content-length`, `content-type` and `x-content-sha256`). Who signs
 *   (`PLATFORM_KMS_OCI_AUTH`):
 *   - `workload-identity` (default, OKE): the pod's service account token is exchanged at OKE's proxymux
 *     (`https://$KUBERNETES_SERVICE_HOST:12250/resourcePrincipalSessionTokens`, trusted with the service account's CA)
 *     for a resource principal session token bound to a session key made here; requests are signed with that key and
 *     `ST$<token>`, and a new token is had five minutes before the old one expires. A policy such as
 *     `Allow any-user to use keys in compartment <c> where all { request.principal.type = 'workload',
 *     request.principal.namespace = '<ns>', request.principal.service_account = 'platform-api', target.key.id = '<key>' }`
 *     grants the key.
 *   - `config-file`: a profile of the OCI CLI's config file (`OCI_CLI_CONFIG_FILE`, `OCI_CLI_PROFILE`): an API key
 *     (`user`, `fingerprint`, `tenancy`, `key_file`) or a session (`security_token_file`, `key_file`, read again when
 *     the file changes), for engineers' machines and OPS-17's conformance runs.
 *
 * Failures: 400 on `Decrypt` is `decrypt_failed`; anything else (401, 403, 404, 409 for a disabled key, 429, no
 * answer) is `provider_unavailable` with the status and OCI's error code.
 */
import { createHash, createPrivateKey, generateKeyPairSync, randomUUID, sign as rsaSign, type KeyObject } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { b64, fetchCodeOf, fromB64, KMS_CALL_TIMEOUT_MS, kmsCall, safeCode, unavailableFor, type KmsRequest } from './kms-http.ts'
import { OCI_KEY_OCID } from './kms-ids.ts'
import { KeyUnavailableError, type KeyProvider, type WrappedKey } from './provider.ts'

export const OCI_KMS_API = '/20180608'
/** The associated data map's one key. */
export const OCI_CONTEXT_KEY = 'nexgile:aad'
export { OCI_KEY_OCID }
export const KUBERNETES_SA_TOKEN_FILE = '/var/run/secrets/kubernetes.io/serviceaccount/token'
export const KUBERNETES_SA_CA_FILE = '/var/run/secrets/kubernetes.io/serviceaccount/ca.crt'
export const OKE_PROXYMUX_PORT = 12250
/** A session token is replaced this long before it expires. */
const TOKEN_EARLY_MS = 5 * 60_000

export type OciAuth = 'workload-identity' | 'config-file'

/** Who signs a request: OCI's `keyId` and the private key. */
export interface OciSigningKey {
  keyId: string
  privateKey: KeyObject
}

export interface OciCredentials {
  signingKey(): Promise<OciSigningKey>
  /** Drops what is held, so the next call gets a new token (after a 401). */
  reset(): void
}

/** Credentials could not be had; `reason` is a short code (never a token, key or file content). */
export class OciCredentialError extends Error {
  constructor(readonly reason: string) {
    super(`oci credentials: ${reason}`)
    this.name = 'OciCredentialError'
  }
}

/** The headers of a request signed as OCI's API wants: a body's six headers, or a GET's three. */
export function ociSign(key: OciSigningKey, method: 'GET' | 'POST', url: URL, body: string | null, date: Date): Record<string, string> {
  const headers: Record<string, string> = { date: date.toUTCString(), host: url.host }
  const lines = [`date: ${headers.date}`, `(request-target): ${method.toLowerCase()} ${url.pathname}${url.search}`, `host: ${headers.host}`]
  let names = 'date (request-target) host'
  if (body !== null) {
    headers['content-length'] = String(Buffer.byteLength(body))
    headers['content-type'] = 'application/json'
    headers['x-content-sha256'] = createHash('sha256').update(body).digest('base64')
    lines.push(`content-length: ${headers['content-length']}`, `content-type: ${headers['content-type']}`, `x-content-sha256: ${headers['x-content-sha256']}`)
    names += ' content-length content-type x-content-sha256'
  }
  const signature = rsaSign('sha256', Buffer.from(lines.join('\n')), key.privateKey).toString('base64')
  headers.authorization = `Signature version="1",keyId="${key.keyId}",algorithm="rsa-sha256",headers="${names}",signature="${signature}"`
  return headers
}

/** `exp` of a JWT (seconds), or null. */
function jwtExpiry(token: string): number | null {
  const part = token.split('.')[1]
  if (!part) return null
  try {
    const exp = (JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as { exp?: unknown }).exp
    return typeof exp === 'number' && Number.isFinite(exp) ? exp : null
  } catch {
    return null
  }
}

export interface OkeWorkloadIdentityOptions {
  /** Default `https://$KUBERNETES_SERVICE_HOST:12250/resourcePrincipalSessionTokens`. */
  proxymuxUrl?: string
  tokenFile?: string
  caFile?: string
  fetch?: typeof fetch
  now?: () => number
  timeoutMs?: number
}

/** OKE workload identity: a resource principal session token from the proxymux, for a session key made here. */
export function okeWorkloadIdentity(options: OkeWorkloadIdentityOptions = {}): OciCredentials {
  const now = options.now ?? Date.now
  const f = options.fetch ?? fetch
  let held: { key: OciSigningKey; until: number } | null = null
  let pending: Promise<OciSigningKey> | null = null

  const exchange = async (): Promise<OciSigningKey> => {
    const host = process.env.KUBERNETES_SERVICE_HOST
    const url = options.proxymuxUrl ?? (host ? `https://${host.includes(':') ? `[${host}]` : host}:${OKE_PROXYMUX_PORT}/resourcePrincipalSessionTokens` : null)
    if (!url) throw new OciCredentialError('not_in_kubernetes')
    let saToken: string
    let ca: string | undefined
    try {
      saToken = (await readFile(options.tokenFile ?? KUBERNETES_SA_TOKEN_FILE, 'utf8')).trim()
    } catch {
      throw new OciCredentialError('service_account_token_unreadable')
    }
    if (url.startsWith('https:')) {
      try {
        ca = await readFile(options.caFile ?? KUBERNETES_SA_CA_FILE, 'utf8')
      } catch {
        throw new OciCredentialError('service_account_ca_unreadable')
      }
    }
    const session = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const podKey = session.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    let res: Response
    try {
      res = await f(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${saToken}`, 'content-type': 'application/json', 'opc-request-id': randomUUID() },
        body: JSON.stringify({ podKey }),
        signal: AbortSignal.timeout(options.timeoutMs ?? KMS_CALL_TIMEOUT_MS),
        ...(ca ? { tls: { ca } } : {}),
      } as RequestInit)
    } catch (err) {
      throw new OciCredentialError(`proxymux_${fetchCodeOf(err)}`)
    }
    const text = (await res.text().catch(() => '')).trim()
    if (res.status !== 200) throw new OciCredentialError(`proxymux_status_${res.status}`)
    // The answer is a JSON string holding base64 of `{"token":"ST$<jwt>"}` (OCI's SDKs read it the same way).
    let token = ''
    try {
      const inner = JSON.parse(Buffer.from(text.replace(/^"|"$/g, ''), 'base64').toString('utf8')) as { token?: unknown }
      if (typeof inner.token === 'string' && inner.token.startsWith('ST$')) token = inner.token.slice(3)
    } catch {
      token = ''
    }
    if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(token)) throw new OciCredentialError('proxymux_malformed')
    const exp = jwtExpiry(token)
    const until = exp ? exp * 1000 - TOKEN_EARLY_MS : now() + 10 * 60_000
    const key = { keyId: `ST$${token}`, privateKey: session.privateKey }
    held = { key, until }
    return key
  }

  return {
    async signingKey() {
      if (held && now() < held.until) return held.key
      pending ??= exchange().finally(() => {
        pending = null
      })
      return pending
    },
    reset() {
      held = null
    },
  }
}

/** The fields of `profile` in an OCI CLI config file. */
async function readProfile(file: string, profile: string): Promise<Map<string, string>> {
  let text: string
  try {
    text = await readFile(file.replace(/^~(?=\/)/, homedir()), 'utf8')
  } catch {
    throw new OciCredentialError('config_file_unreadable')
  }
  const fields = new Map<string, string>()
  let section = ''
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    const header = /^\[(.+)\]$/.exec(line)
    if (header) {
      section = header[1] as string
      continue
    }
    const kv = /^([a-z_]+)\s*=\s*(.*)$/.exec(line)
    if (kv && section === profile) fields.set(kv[1] as string, kv[2] as string)
  }
  return fields
}

/**
 * A profile of the OCI CLI's config file: an API key (`tenancy/user/fingerprint`), or a session token
 * (`security_token_file`, read again when it changes, as `oci session refresh` rewrites it).
 */
export function ociConfigFileCredentials(options: { file: string; profile: string }): OciCredentials {
  let held: { key: OciSigningKey; tokenFile: string | null; mtimeMs: number } | null = null

  const load = async (): Promise<OciSigningKey> => {
    const fields = await readProfile(options.file, options.profile)
    const keyFile = fields.get('key_file')
    if (!keyFile) throw new OciCredentialError('profile_has_no_key_file')
    let privateKey: KeyObject
    try {
      const pem = await readFile(keyFile.replace(/^~(?=\/)/, homedir()), 'utf8')
      const passphrase = fields.get('pass_phrase')
      privateKey = createPrivateKey(passphrase ? { key: pem, passphrase } : pem)
    } catch {
      throw new OciCredentialError('key_file_unreadable')
    }
    const tokenFile = fields.get('security_token_file')
    if (tokenFile) {
      const path = tokenFile.replace(/^~(?=\/)/, homedir())
      let token: string
      let mtimeMs: number
      try {
        token = (await readFile(path, 'utf8')).trim()
        mtimeMs = (await stat(path)).mtimeMs
      } catch {
        throw new OciCredentialError('security_token_file_unreadable')
      }
      if (!/^[A-Za-z0-9_.-]+$/.test(token)) throw new OciCredentialError('security_token_malformed')
      const key = { keyId: `ST$${token}`, privateKey }
      held = { key, tokenFile: path, mtimeMs }
      return key
    }
    const missing = ['tenancy', 'user', 'fingerprint'].filter((k) => !fields.get(k))
    if (missing.length > 0) throw new OciCredentialError(`profile_has_no_${missing.join('_')}`)
    const key = { keyId: `${fields.get('tenancy')}/${fields.get('user')}/${fields.get('fingerprint')}`, privateKey }
    held = { key, tokenFile: null, mtimeMs: 0 }
    return key
  }

  return {
    async signingKey() {
      if (held) {
        if (!held.tokenFile) return held.key
        const mtimeMs = await stat(held.tokenFile).then((s) => s.mtimeMs).catch(() => -1)
        if (mtimeMs === held.mtimeMs) return held.key
      }
      return load()
    },
    reset() {
      held = null
    },
  }
}

export interface OciVaultOptions {
  /** The vault's crypto endpoint (PLATFORM_KMS_ENDPOINT). */
  cryptoEndpoint: string
  credentials: OciCredentials
  fetch?: typeof fetch
  timeoutMs?: number
  now?: () => Date
}

/** One Vault key as a provider. */
export class OciVaultKey implements KeyProvider {
  readonly id = 'oci-vault'
  private readonly endpoint: string

  constructor(
    readonly keyOcid: string,
    private readonly options: OciVaultOptions,
  ) {
    if (!OCI_KEY_OCID.test(keyOcid)) throw new TypeError('OciVaultKey: the key id must be a key OCID (ocid1.key.…)')
    this.endpoint = options.cryptoEndpoint.replace(/\/+$/, '')
  }

  currentKekId(): string {
    return this.keyOcid
  }

  kekIds(): string[] {
    return [this.keyOcid]
  }

  knows(kekId: string): boolean {
    return kekId === this.keyOcid
  }

  private async send(op: 'encrypt' | 'decrypt', body: Record<string, unknown>) {
    const text = JSON.stringify(body)
    const url = new URL(`${this.endpoint}${OCI_KMS_API}/${op}`)
    const request = async (): Promise<KmsRequest> => {
      let key: OciSigningKey
      try {
        key = await this.options.credentials.signingKey()
      } catch (err) {
        throw new KeyUnavailableError('provider_unavailable', this.keyOcid, err instanceof OciCredentialError ? `credentials_${err.reason}`.slice(0, 64) : 'credentials_error')
      }
      return { method: 'POST', url: url.toString(), headers: ociSign(key, 'POST', url, text, this.options.now?.() ?? new Date()), body: text }
    }
    const call = () => kmsCall({ fetch: this.options.fetch, request, kekId: this.keyOcid, timeoutMs: this.options.timeoutMs ?? KMS_CALL_TIMEOUT_MS })
    let res = await call()
    if (res.status === 401) {
      // An expired or revoked session token: get a new one and try once more.
      this.options.credentials.reset()
      res = await call()
    }
    return res
  }

  async wrap(dek: Uint8Array, aad: string): Promise<WrappedKey> {
    const res = await this.send('encrypt', { keyId: this.keyOcid, plaintext: b64(dek), associatedData: { [OCI_CONTEXT_KEY]: aad } })
    if (res.status !== 200) throw unavailableFor(this.keyOcid, res.status, safeCode(res.json?.code))
    if (res.json?.keyId !== undefined && res.json.keyId !== this.keyOcid) throw new KeyUnavailableError('provider_unavailable', this.keyOcid, 'encrypt_other_key')
    const ciphertext = fromB64(res.json?.ciphertext)
    if (!ciphertext || ciphertext.length === 0) throw new KeyUnavailableError('provider_unavailable', this.keyOcid, 'encrypt_malformed')
    return { kekId: this.keyOcid, ciphertext, iv: new Uint8Array(0), tag: new Uint8Array(0) }
  }

  async unwrap(wrapped: WrappedKey, aad: string): Promise<Uint8Array> {
    if (wrapped.kekId !== this.keyOcid) throw new KeyUnavailableError('unknown_key', wrapped.kekId)
    if (wrapped.ciphertext.length === 0 || wrapped.iv.length !== 0 || wrapped.tag.length !== 0) throw new KeyUnavailableError('decrypt_failed')
    const res = await this.send('decrypt', { keyId: this.keyOcid, ciphertext: b64(wrapped.ciphertext), associatedData: { [OCI_CONTEXT_KEY]: aad } })
    if (res.status === 400) throw new KeyUnavailableError('decrypt_failed')
    if (res.status !== 200) throw unavailableFor(this.keyOcid, res.status, safeCode(res.json?.code))
    if (res.json?.keyId !== undefined && res.json.keyId !== this.keyOcid) throw new KeyUnavailableError('decrypt_failed')
    const plaintext = fromB64(res.json?.plaintext)
    if (!plaintext) throw new KeyUnavailableError('provider_unavailable', this.keyOcid, 'decrypt_malformed')
    return plaintext
  }
}
