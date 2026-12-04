/**
 * `storage.ts check` on Oracle Cloud (PLT-19 step 4): the `s3` driver talks to OCI's S3 Compatibility API, which does
 * not report public access or lifecycle rules, so with `NEXGILE_CLOUD=oci` the rows are read from OCI's own Object
 * Storage API (`GetBucket`, `GetObjectLifecyclePolicy`), signed with an API key of the OCI CLI's config file
 * (`OCI_CLI_CONFIG_FILE`, profile `OCI_CLI_PROFILE`). The namespace and region come from the S3 Compatibility
 * endpoint (`<namespace>.compat.objectstorage.<region>.oraclecloud.com`). The key's user needs `BUCKET_READ` on both
 * buckets (`inspect buckets` and `read buckets` in a policy, docs/cloud/object-storage.md).
 *
 * - `versioning`: `Enabled` for `objects`, not for `exports`. `public_access_block`: `NoPublicAccess`.
 * - `anonymous_access`: an anonymous listing and read of the native API are refused (OCI answers a private bucket
 *   with 404 `BucketNotFound`, which is told apart from a readable bucket's 404 `ObjectNotFound`).
 * - `encryption`: a Vault key (`kmsKeyId`). `lifecycle`: incomplete multipart uploads aborted after 1 day (both);
 *   `objects`: previous versions deleted after 35 days; `exports`: objects deleted after 8 days.
 * - `cors`: OCI Object Storage has no CORS setting in either API, so the row asks the S3 Compatibility endpoint
 *   browsers use what a browser asks before an upload (a preflight from PLATFORM_PUBLIC_URL's origin) and reports
 *   whether it is allowed.
 */
import { createPrivateKey, sign as rsaSign, type KeyObject } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { NexgileEnv } from '../../config.ts'
import type { CheckLevel, CheckLine } from './bucket-check.ts'
import { MARKER_KEY, type BucketName } from './object-store.ts'

/** An API key of the OCI CLI's config file: who signs, and with what. */
export interface OciApiKey {
  tenancy: string
  user: string
  fingerprint: string
  key: KeyObject
}

/** Where OCI's bucket is, from the S3 Compatibility endpoint. */
export function ociLocation(s3Endpoint: string | null): { namespace: string; region: string } | null {
  if (!s3Endpoint) return null
  let host: string
  try {
    host = new URL(s3Endpoint).hostname
  } catch {
    return null
  }
  const m = /^([a-z0-9]{1,64})\.compat\.objectstorage\.([a-z0-9-]{1,40})\.(?:oraclecloud\.com|oci\.customer-oci\.com)$/.exec(host)
  return m ? { namespace: m[1] as string, region: m[2] as string } : null
}

/**
 * The API key of `profile` in an OCI CLI config file (`user`, `fingerprint`, `tenancy`, `key_file`, `pass_phrase`).
 * The problem names the file and the field, never a value.
 */
export async function readOciApiKey(file: string, profile: string): Promise<OciApiKey | { problem: string }> {
  const path = file.replace(/^~(?=\/)/, homedir())
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return { problem: `the OCI CLI config file ${file} cannot be read (OCI_CLI_CONFIG_FILE)` }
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
  const missing = ['user', 'fingerprint', 'tenancy', 'key_file'].filter((k) => !fields.get(k))
  if (missing.length > 0) return { problem: `the profile [${profile}] of ${file} has no ${missing.join(', ')} (OCI_CLI_PROFILE)` }
  const keyFile = (fields.get('key_file') as string).replace(/^~(?=\/)/, homedir())
  try {
    const pem = await readFile(keyFile, 'utf8')
    const passphrase = fields.get('pass_phrase')
    const key = createPrivateKey(passphrase ? { key: pem, passphrase } : pem)
    return { tenancy: fields.get('tenancy') as string, user: fields.get('user') as string, fingerprint: fields.get('fingerprint') as string, key }
  } catch {
    return { problem: `the key_file of the profile [${profile}] of ${file} is not a readable private key` }
  }
}

/** The headers of a GET signed as OCI's API (draft-cavage HTTP signatures: `date`, `(request-target)`, `host`). */
export function ociSignedHeaders(apiKey: OciApiKey, url: URL, date: Date): Record<string, string> {
  const headers = { date: date.toUTCString(), host: url.host }
  const signingString = [`date: ${headers.date}`, `(request-target): get ${url.pathname}${url.search}`, `host: ${headers.host}`].join('\n')
  const signature = rsaSign('sha256', Buffer.from(signingString), apiKey.key).toString('base64')
  return {
    ...headers,
    authorization: `Signature version="1",keyId="${apiKey.tenancy}/${apiKey.user}/${apiKey.fingerprint}",algorithm="rsa-sha256",headers="date (request-target) host",signature="${signature}"`,
  }
}

export interface OciBucketCheckOptions {
  buckets: Readonly<Record<BucketName, string>>
  /** OBJECT_STORAGE_ENDPOINT: OCI's S3 Compatibility endpoint. */
  s3Endpoint: string | null
  /** The endpoint browsers send signed requests to (OBJECT_STORAGE_PUBLIC_ENDPOINT, else the S3 one). */
  publicEndpoint: string | null
  /** The native API (default `https://objectstorage.<region>.oraclecloud.com`; tests). */
  nativeEndpoint?: string
  publicOrigin: string
  env: NexgileEnv
  apiKey: OciApiKey | { problem: string }
  fetch?: typeof fetch
  now?: () => Date
}

interface OciBucket {
  versioning?: string
  publicAccessType?: string
  kmsKeyId?: string | null
}
interface OciLifecycleRule {
  name?: string
  action?: string
  target?: string
  timeAmount?: number
  timeUnit?: string
  isEnabled?: boolean
  objectNameFilter?: { inclusionPrefixes?: string[] | null; inclusionPatterns?: string[] | null; exclusionPatterns?: string[] | null } | null
}

export async function checkOciBuckets(opts: OciBucketCheckOptions): Promise<CheckLine[]> {
  const f = opts.fetch ?? fetch
  const now = opts.now ?? (() => new Date())
  const lenient = opts.env === 'development'
  const devSoft: CheckLevel = lenient ? 'warning' : 'error'
  const lines: CheckLine[] = []
  const roles = ['objects', 'exports'] as const
  const location = ociLocation(opts.s3Endpoint)
  const setupProblem = !location
    ? 'OBJECT_STORAGE_ENDPOINT is not OCI\'s S3 Compatibility endpoint (https://<namespace>.compat.objectstorage.<region>.oraclecloud.com)'
    : 'problem' in opts.apiKey
      ? opts.apiKey.problem
      : null
  if (setupProblem || !location || 'problem' in opts.apiKey) {
    for (const role of roles) lines.push({ level: 'error', bucket: opts.buckets[role], setting: 'exists', detail: `cannot read the bucket settings: ${setupProblem}` })
    return lines
  }
  const apiKey = opts.apiKey
  const native = (opts.nativeEndpoint ?? `https://objectstorage.${location.region}.oraclecloud.com`).replace(/\/+$/, '')
  const bucketPath = (bucket: string) => `${native}/n/${encodeURIComponent(location.namespace)}/b/${encodeURIComponent(bucket)}`
  const read = async <T>(url: string): Promise<{ ok: true; body: T } | { ok: false; status: number; code: string }> => {
    try {
      const u = new URL(url)
      const res = await f(u, { headers: ociSignedHeaders(apiKey, u, now()), signal: AbortSignal.timeout(10_000) })
      if (res.status === 200) return { ok: true, body: (await res.json()) as T }
      const body = (await res.json().catch(() => null)) as { code?: unknown } | null
      return { ok: false, status: res.status, code: typeof body?.code === 'string' && /^[A-Za-z0-9_.]{1,64}$/.test(body.code) ? body.code : `status_${res.status}` }
    } catch {
      return { ok: false, status: 0, code: 'unreachable' }
    }
  }

  for (const role of roles) {
    const bucket = opts.buckets[role]
    const add = (setting: CheckLine['setting'], level: CheckLevel, detail: string) => lines.push({ level, bucket, setting, detail })

    const b = await read<OciBucket>(bucketPath(bucket))
    if (!b.ok) {
      add('exists', 'error', b.status === 404 ? `the ${role} bucket does not exist in namespace ${location.namespace} (or the API key may not read it)` : `the ${role} bucket cannot be read (${b.code})`)
      continue
    }
    add('exists', 'ok', `the ${role} bucket answers`)

    const versioning = b.body.versioning ?? 'Disabled'
    if (role === 'objects') add('versioning', versioning === 'Enabled' ? 'ok' : 'error', versioning === 'Enabled' ? 'Enabled' : `must be Enabled (is ${versioning})`)
    else add('versioning', versioning === 'Enabled' ? 'error' : 'ok', versioning === 'Enabled' ? 'must be off for short-lived objects (is Enabled)' : `off (${versioning})`)

    const access = b.body.publicAccessType ?? 'not set'
    add('public_access_block', access === 'NoPublicAccess' ? 'ok' : 'error', access === 'NoPublicAccess' ? 'NoPublicAccess' : `public access must be NoPublicAccess (is ${access})`)

    const results: string[] = []
    let open = false
    for (const url of [`${bucketPath(bucket)}/o`, `${bucketPath(bucket)}/o/${MARKER_KEY}`]) {
      try {
        const res = await f(url, { signal: AbortSignal.timeout(10_000) })
        const body = (await res.json().catch(() => null)) as { code?: unknown } | null
        const code = typeof body?.code === 'string' ? body.code : ''
        // A private bucket is "not found" to a stranger; a readable one says the object is.
        const refused = res.status === 401 || res.status === 403 || (res.status === 404 && code === 'BucketNotFound')
        if (!refused) open = true
        results.push(code ? `${res.status} ${code}` : String(res.status))
      } catch {
        open = true
        results.push('no answer')
      }
    }
    add('anonymous_access', open ? 'error' : 'ok', open ? `anonymous requests got ${results.join(' and ')}, expected a refusal` : 'anonymous listing and read are refused')

    const kms = b.body.kmsKeyId
    add('encryption', kms ? 'ok' : devSoft, kms ? `Vault key ${kms}` : 'no Vault key (Oracle-managed keys only)')

    const policy = await read<{ items?: OciLifecycleRule[] }>(`${bucketPath(bucket)}/l`)
    if (!policy.ok && policy.status !== 404) add('lifecycle', devSoft, `cannot be read (${policy.code})`)
    else {
      const rules = (policy.ok ? (policy.body.items ?? []) : []).filter((r) => r.isEnabled !== false)
      const days = (r: OciLifecycleRule) => (r.timeUnit === 'DAYS' ? (r.timeAmount ?? Infinity) : r.timeUnit === 'YEARS' ? (r.timeAmount ?? Infinity) * 365 : Infinity)
      const whole = (r: OciLifecycleRule) => (r.objectNameFilter?.inclusionPrefixes ?? []).length === 0 && (r.objectNameFilter?.inclusionPatterns ?? []).length === 0 && (r.objectNameFilter?.exclusionPatterns ?? []).length === 0
      const missing: string[] = []
      if (!rules.some((r) => r.target === 'multipart-uploads' && r.action === 'ABORT' && days(r) <= 1)) missing.push('abort incomplete multipart uploads after 1 day')
      if (role === 'objects' && !rules.some((r) => r.target === 'previous-object-versions' && r.action === 'DELETE' && days(r) <= 35 && whole(r))) missing.push('delete previous versions after 35 days')
      if (role === 'exports' && !rules.some((r) => r.target === 'objects' && r.action === 'DELETE' && days(r) <= 8 && whole(r))) missing.push('delete objects after 8 days')
      add('lifecycle', missing.length === 0 ? 'ok' : devSoft, missing.length === 0 ? `${rules.length} rules enabled` : policy.ok ? `missing: ${missing.join('; ')}` : `no lifecycle policy (missing: ${missing.join('; ')})`)
    }

    // No CORS setting to read: what a browser is answered before an upload (and, for exports, a download) is checked.
    const target = `${(opts.publicEndpoint ?? opts.s3Endpoint ?? '').replace(/\/+$/, '')}/${encodeURIComponent(bucket)}/${MARKER_KEY}`
    const want = role === 'objects' ? ['PUT'] : ['PUT', 'GET']
    const problems: string[] = []
    for (const method of want) {
      try {
        const res = await f(target, {
          method: 'OPTIONS',
          headers: { origin: opts.publicOrigin, 'access-control-request-method': method, 'access-control-request-headers': 'content-type' },
          signal: AbortSignal.timeout(10_000),
        })
        await res.arrayBuffer().catch(() => undefined)
        const origin = res.headers.get('access-control-allow-origin')
        const methods = (res.headers.get('access-control-allow-methods') ?? '').toUpperCase().split(/\s*,\s*/)
        const headers = (res.headers.get('access-control-allow-headers') ?? '').toLowerCase().split(/\s*,\s*/)
        if (!res.ok || (origin !== opts.publicOrigin && origin !== '*')) problems.push(`a ${method} from ${opts.publicOrigin} is not allowed (preflight ${res.status}, no matching Access-Control-Allow-Origin)`)
        else if (!methods.includes(method) && !methods.includes('*')) problems.push(`the preflight does not allow ${method}`)
        else if (!headers.includes('content-type') && !headers.includes('*')) problems.push('the preflight does not allow the content-type header')
      } catch {
        problems.push(`the S3 Compatibility endpoint did not answer a ${method} preflight`)
      }
    }
    add('cors', problems.length === 0 ? 'ok' : 'error', problems.length === 0 ? `browsers may ${want.join(' and ')} from ${opts.publicOrigin} (preflight allowed; OCI has no CORS setting to read)` : problems.join('; '))
  }
  return lines
}
