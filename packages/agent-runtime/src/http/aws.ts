/** The signature that the services of AWS ask for. https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html */
import { createHash, createHmac } from 'node:crypto'

export interface AwsCredentials {
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
}

export interface AwsRequest {
  method: string
  host: string
  /** As it stands in the address: every sign that needs it is written with `%`. */
  path: string
  /** A name can come more than once, and then these are pairs. */
  query?: Record<string, string> | readonly (readonly [string, string])[]
  headers?: Record<string, string>
  body?: Uint8Array | string
  /** SHA-256 of the body in hexadecimal digits, from whoever has it already: a file is not read twice into the memory. */
  bodyDigest?: string
}

/** Everything but letters, digits and `-._~`. */
export const encoded = (text: string): string => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
export const encodedPath = (path: string): string => path.split('/').map(encoded).join('/')
/** In the order that the signature wants: by name, and then by value. */
export const encodedQuery = (query: NonNullable<AwsRequest['query']>): string =>
  (Array.isArray(query) ? (query as readonly (readonly [string, string])[]) : Object.entries(query as Record<string, string>))
    .map(([name, value]) => [encoded(name), encoded(value)] as const)
    .sort(([a, one], [b, other]) => (a === b ? (one < other ? -1 : one > other ? 1 : 0) : a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`)
    .join('&')

const sha256 = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex')

/** The headers of a request with its signature. `service` is the name that AWS signs with, such as `s3` or `bedrock`. */
export function signedForAws(request: AwsRequest, { accessKeyId, secretAccessKey, sessionToken }: AwsCredentials, { service, region, now }: { service: string; region: string; now: Date }): Record<string, string> {
  const isS3 = service === 's3'
  const digest = request.bodyDigest ?? sha256(request.body ?? '')
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, '')
  const scope = `${time.slice(0, 8)}/${region}/${service}/aws4_request`
  const headers: Record<string, string> = { ...request.headers, host: request.host, ...(isS3 && { 'x-amz-content-sha256': digest }), 'x-amz-date': time, ...(sessionToken === undefined ? {} : { 'x-amz-security-token': sessionToken }) }
  const names = Object.keys(headers).sort()
  // S3 signs the path as it is sent. Every other service signs it with its `%` written once more, and takes two slashes for one
  const path = isS3 ? request.path : encodedPath(request.path.replace(/\/{2,}/g, '/'))
  const canonical = [request.method, path, encodedQuery(request.query ?? {}), ...names.map((name) => `${name}:${headers[name]!.trim().replace(/ {2,}/g, ' ')}`), '', names.join(';'), digest].join('\n')
  const key = [time.slice(0, 8), region, service, 'aws4_request'].reduce<string | Buffer>((secret, part) => createHmac('sha256', secret).update(part).digest(), `AWS4${secretAccessKey}`)
  const signature = createHmac('sha256', key).update(['AWS4-HMAC-SHA256', time, scope, sha256(canonical)].join('\n')).digest('hex')
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope},SignedHeaders=${names.join(';')},Signature=${signature}` }
}
