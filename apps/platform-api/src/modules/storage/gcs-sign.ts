/**
 * Google Cloud Storage V4 signed URLs (`GOOG4-RSA-SHA256`), for the `gcs` driver (PLT-19 step 2). The process has no
 * private key (workload identity): `gcs-store.ts` has the service account sign the string built here through the IAM
 * Credentials `signBlob` call, as Google's own libraries do on GKE. The canonical request follows Google's V4 signing
 * process; `__tests__/gcs-sign.test.ts` checks it against Google's published conformance vectors.
 */
import { createHash } from 'node:crypto'

export interface V4Request {
  method: 'GET' | 'PUT'
  /** The origin browsers use (`https://storage.googleapis.com`, or an emulator's). */
  origin: string
  bucket: string
  object: string
  /** The service account email the signature is made with. */
  email: string
  now: Date
  expiresInSeconds: number
  /** Headers the request must carry exactly (besides `host`), signed. */
  headers?: Record<string, string>
  /** Query parameters signed into the URL (`response-content-disposition`, `generation` …). */
  query?: Record<string, string>
}

/** The longest a V4 signed URL may live (7 days). */
export const V4_MAX_EXPIRES_SECONDS = 604_800

/** RFC 3986 percent-encoding: everything but A-Z a-z 0-9 - . _ ~. */
export function rfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}

/** `20190201T090000Z` */
function stamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/** A header value as signed: trimmed, inner runs of spaces and tabs as one space. */
function canonicalValue(v: string): string {
  return v.trim().replace(/[ \t]+/g, ' ')
}

/**
 * The canonical request, the string the service account signs, and the URL without its signature. Path style
 * (`/<bucket>/<object>`), slashes in the object name kept; the payload is `UNSIGNED-PAYLOAD`.
 */
export function v4Parts(r: V4Request): { canonicalRequest: string; stringToSign: string; unsignedUrl: string } {
  if (!Number.isInteger(r.expiresInSeconds) || r.expiresInSeconds < 1 || r.expiresInSeconds > V4_MAX_EXPIRES_SECONDS) {
    throw new RangeError('gcs: a signed URL lives 1 second to 7 days')
  }
  const origin = new URL(r.origin)
  const datetime = stamp(r.now)
  const date = datetime.slice(0, 8)
  const scope = `${date}/auto/storage/goog4_request`
  const headers = new Map<string, string>([['host', origin.host]])
  for (const [k, v] of Object.entries(r.headers ?? {})) headers.set(k.toLowerCase(), canonicalValue(v))
  const names = [...headers.keys()].sort()
  const signedHeaders = names.join(';')
  const query: Array<[string, string]> = [
    ['X-Goog-Algorithm', 'GOOG4-RSA-SHA256'],
    ['X-Goog-Credential', `${r.email}/${scope}`],
    ['X-Goog-Date', datetime],
    ['X-Goog-Expires', String(r.expiresInSeconds)],
    ['X-Goog-SignedHeaders', signedHeaders],
    ...Object.entries(r.query ?? {}),
  ]
  const canonicalQuery = query
    .map(([k, v]) => [rfc3986(k), rfc3986(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
  const path = `/${rfc3986(r.bucket)}/${r.object.split('/').map(rfc3986).join('/')}`
  const canonicalHeaders = names.map((n) => `${n}:${headers.get(n)}\n`).join('')
  const canonicalRequest = [r.method, path, canonicalQuery, canonicalHeaders, signedHeaders, 'UNSIGNED-PAYLOAD'].join('\n')
  const stringToSign = ['GOOG4-RSA-SHA256', datetime, scope, createHash('sha256').update(canonicalRequest).digest('hex')].join('\n')
  return { canonicalRequest, stringToSign, unsignedUrl: `${origin.origin}${path}?${canonicalQuery}` }
}

/** The signed URL: `unsignedUrl` with the hex of the signature over `stringToSign`. */
export async function signV4(r: V4Request, sign: (stringToSign: string) => Promise<Uint8Array>): Promise<string> {
  const { stringToSign, unsignedUrl } = v4Parts(r)
  const signature = await sign(stringToSign)
  return `${unsignedUrl}&X-Goog-Signature=${Buffer.from(signature).toString('hex')}`
}
