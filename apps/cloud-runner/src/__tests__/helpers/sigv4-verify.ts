/**
 * RUN-23 tests: checks an AWS Signature Version 4 the way AWS does, written from AWS's description of the algorithm
 * ("Create a signed AWS API request", IAM user guide) and not with the library the key proxy signs with, so a mistake
 * in how the proxy uses that library shows here. Used by the proxy's unit tests and the Bedrock stand-in.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export interface SigV4Expectation {
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
  region: string
  service: string
  /** How far the request's time may be from now (default 5 minutes). */
  skewMs?: number
}

export interface ReceivedRequest {
  method: string
  /** The path as it came on the wire (still percent-encoded). */
  rawPath: string
  query: URLSearchParams
  /** Header names in lower case. */
  headers: Record<string, string>
  body: Uint8Array
}

export type SigV4Verdict = { ok: true; signedHeaders: string[] } | { ok: false; reason: string }

const hex = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest()

/** RFC 3986 encoding: everything but A-Z a-z 0-9 - _ . ~ */
function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}

/** The canonical URI of a non-S3 service: the normalized path, each segment encoded again (so `%3A` is `%253A`). */
function canonicalUri(rawPath: string): string {
  const segments: string[] = []
  for (const segment of rawPath.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') segments.pop()
    else segments.push(segment)
  }
  const path = `/${segments.join('/')}${segments.length > 0 && rawPath.endsWith('/') ? '/' : ''}`
  return path.split('/').map(uriEncode).join('/')
}

function canonicalQuery(query: URLSearchParams): string {
  return [...query].map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort(([ak, av], [bk, bv]) => ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0)
    .map(([k, v]) => `${k}=${v}`).join('&')
}

export function verifySigV4(req: ReceivedRequest, want: SigV4Expectation, now: Date = new Date()): SigV4Verdict {
  const auth = req.headers.authorization ?? ''
  const match = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/([^/]+)\/aws4_request, ?SignedHeaders=([a-z0-9;-]+), ?Signature=([0-9a-f]{64})$/.exec(auth)
  if (!match) return { ok: false, reason: 'no SigV4 authorization header' }
  const [, keyId, day, region, service, signedList, signature] = match as unknown as string[]
  if (keyId !== want.accessKeyId) return { ok: false, reason: 'another access key id' }
  if (region !== want.region) return { ok: false, reason: `signed for region ${region}` }
  if (service !== want.service) return { ok: false, reason: `signed for service ${service}` }
  const amzDate = req.headers['x-amz-date'] ?? ''
  if (!/^\d{8}T\d{6}Z$/.test(amzDate) || amzDate.slice(0, 8) !== day) return { ok: false, reason: 'x-amz-date missing or not the scope\'s day' }
  const at = Date.UTC(+amzDate.slice(0, 4), +amzDate.slice(4, 6) - 1, +amzDate.slice(6, 8), +amzDate.slice(9, 11), +amzDate.slice(11, 13), +amzDate.slice(13, 15))
  if (Math.abs(at - now.getTime()) > (want.skewMs ?? 5 * 60_000)) return { ok: false, reason: 'request time too far from now' }
  const signedHeaders = signedList!.split(';')
  for (const required of ['host', 'x-amz-date', ...(want.sessionToken ? ['x-amz-security-token'] : [])]) {
    if (!signedHeaders.includes(required)) return { ok: false, reason: `${required} is not signed` }
  }
  if (want.sessionToken && req.headers['x-amz-security-token'] !== want.sessionToken) return { ok: false, reason: 'another session token' }
  if (!want.sessionToken && req.headers['x-amz-security-token'] !== undefined) return { ok: false, reason: 'a session token that was not expected' }
  for (const name of signedHeaders) {
    if (req.headers[name] === undefined) return { ok: false, reason: `signed header ${name} not sent` }
  }
  const canonicalHeaders = signedHeaders.map(name => `${name}:${req.headers[name]!.trim().replace(/\s+/g, ' ')}\n`).join('')
  const canonicalRequest = [req.method, canonicalUri(req.rawPath), canonicalQuery(req.query), canonicalHeaders, signedList, hex(req.body)].join('\n')
  const scope = `${day}/${region}/${service}/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, hex(canonicalRequest)].join('\n')
  const key = hmac(hmac(hmac(hmac(`AWS4${want.secretAccessKey}`, day!), region!), service!), 'aws4_request')
  const expected = createHmac('sha256', key).update(stringToSign).digest()
  if (!timingSafeEqual(expected, Buffer.from(signature!, 'hex'))) return { ok: false, reason: 'signature does not match' }
  return { ok: true, signedHeaders }
}

/** The parts of a Bun request `verifySigV4` reads (the raw path from the request line, before any decoding). */
export async function receivedRequest(req: Request): Promise<ReceivedRequest> {
  const url = new URL(req.url)
  const body = req.method === 'GET' || req.method === 'HEAD' ? new Uint8Array() : new Uint8Array(await req.arrayBuffer())
  return { method: req.method, rawPath: url.pathname, query: url.searchParams, headers: Object.fromEntries([...req.headers].map(([k, v]) => [k.toLowerCase(), v])), body }
}
