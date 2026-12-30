/**
 * Requests signed as AWS asks for it (Signature Version 4, https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html), for services that speak S3 and for the interface
 * of IAM. The SDK of S3 has no users and no keys, so both kinds of request are written here, in one way.
 */
import { createHash, createHmac } from 'node:crypto'

export interface Access {
  accessKeyId: string
  secretAccessKey: string
}

const encoded = (text: string): string => encodeURIComponent(text).replace(/[!'()*]/g, (one) => `%${one.charCodeAt(0).toString(16).toUpperCase()}`)
/** Of a path, the slashes stay. */
export const encodedPath = (path: string): string => path.split('/').map(encoded).join('/')
export const encodedQuery = (query: Record<string, string>): string => Object.entries(query).map(([name, value]) => [encoded(name), encoded(value)] as const).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, value]) => `${name}=${value}`).join('&')

const sha256 = (body: string | Uint8Array): string => createHash('sha256').update(body).digest('hex')
const hmac = (key: string | Uint8Array, text: string): Buffer => createHmac('sha256', key).update(text).digest()

interface Scope {
  service: 's3' | 'iam'
  region: string
  now: Date
}
const stampOf = (now: Date): string => now.toISOString().replace(/[-:]|\.\d{3}/g, '')

function signature(canonical: string, { secretAccessKey }: Access, { service, region, now }: Scope): { scope: string; signature: string } {
  const stamp = stampOf(now)
  const scope = `${stamp.slice(0, 8)}/${region}/${service}/aws4_request`
  const key = [region, service, 'aws4_request'].reduce<Uint8Array>((before, part) => hmac(before, part), hmac(`AWS4${secretAccessKey}`, stamp.slice(0, 8)))
  return { scope, signature: hmac(key, ['AWS4-HMAC-SHA256', stamp, scope, sha256(canonical)].join('\n')).toString('hex') }
}

/** The headers with which it is sent, all but `host`. `path` is encoded already. */
export function signedHeaders(request: { method: string; host: string; path: string; query?: Record<string, string>; headers?: Record<string, string>; body?: string }, access: Access, scope: Scope): Record<string, string> {
  const hash = sha256(request.body ?? '')
  const headers: Record<string, string> = { ...request.headers, 'x-amz-date': stampOf(scope.now), ...(scope.service === 's3' && { 'x-amz-content-sha256': hash }) }
  const all = Object.entries({ ...headers, host: request.host }).map(([name, value]) => [name.toLowerCase(), value.trim()] as const).sort(([a], [b]) => (a < b ? -1 : 1))
  const names = all.map(([name]) => name).join(';')
  const made = signature([request.method, request.path, encodedQuery(request.query ?? {}), ...all.map(([name, value]) => `${name}:${value}`), '', names, hash].join('\n'), access, scope)
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${access.accessKeyId}/${made.scope}, SignedHeaders=${names}, Signature=${made.signature}` }
}

/** An address that gives one file to whoever has it, for so many seconds. */
export function signedAddress({ origin, path, query = {}, seconds }: { origin: string; path: string; query?: Record<string, string>; seconds: number }, access: Access, scope: Omit<Scope, 'service'>): string {
  const of = { ...scope, service: 's3' as const }
  const all = {
    ...query, 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${access.accessKeyId}/${stampOf(scope.now).slice(0, 8)}/${scope.region}/s3/aws4_request`, 'X-Amz-Date': stampOf(scope.now),
    'X-Amz-Expires': String(seconds), 'X-Amz-SignedHeaders': 'host',
  }
  const made = signature(['GET', path, encodedQuery(all), `host:${new URL(origin).host}`, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n'), access, of)
  return `${origin}${path}?${encodedQuery(all)}&X-Amz-Signature=${made.signature}`
}
