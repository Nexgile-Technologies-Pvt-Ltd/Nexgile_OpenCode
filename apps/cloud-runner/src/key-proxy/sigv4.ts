/**
 * RUN-23: AWS Signature Version 4 for the key proxy. An agent's Bedrock client signs its requests with placeholder
 * credentials: its access key id is the grant's token and its secret a fixed placeholder, so the signature proves
 * nothing and holds nothing. The proxy finds the token in the signature's credential scope, checks it like any other,
 * and signs the request again for the real host with the access keys from the runner's credential store.
 */
import { createHash, createHmac, type Hash, type Hmac } from 'node:crypto'
import { SignatureV4 } from '@smithy/signature-v4'

/** What the signer hashes: text or bytes. */
type SourceData = string | ArrayBuffer | ArrayBufferView

const bytesOf = (data: SourceData): string | Uint8Array =>
  typeof data === 'string' ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)

export interface AwsCredentials {
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
}

/** Headers the agent's signature put in: dropped before the request is signed again. */
export const SIGV4_REQUEST_HEADERS = ['authorization', 'x-amz-date', 'x-amz-security-token', 'x-amz-content-sha256'] as const

/** The access key id in a SigV4 `Authorization` header (`AWS4-HMAC-SHA256 Credential=<id>/<date>/<region>/…`), or null. */
export function sigV4AccessKeyId(authorization: string): string | null {
  const match = /^AWS4-HMAC-SHA256\s+Credential=([^/,\s]+)\//i.exec(authorization.trim())
  return match ? match[1]! : null
}

/**
 * The AWS region named in a host (`bedrock-runtime.eu-west-1.amazonaws.com`, a VPC endpoint
 * `vpce-1.bedrock-runtime.us-east-1.vpce.amazonaws.com`, `…-fips.us-gov-west-1…`), or null for a host that names none.
 */
export function awsRegionOfHost(host: string): string | null {
  const name = host.toLowerCase().replace(/:\d+$/, '')
  if (!/\.amazonaws\.com(?:\.cn)?$/.test(name)) return null
  return name.split('.').find(label => /^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$/.test(label)) ?? null
}

/** SHA-256 (or HMAC-SHA-256 with a secret) as the signer wants it. */
class NodeSha256 {
  private hash: Hash | Hmac
  constructor(private readonly secret?: SourceData) {
    this.hash = this.fresh()
  }

  private fresh(): Hash | Hmac {
    return this.secret === undefined ? createHash('sha256') : createHmac('sha256', bytesOf(this.secret))
  }

  update(data: SourceData): void {
    this.hash.update(bytesOf(data))
  }

  async digest(): Promise<Uint8Array> {
    return new Uint8Array(this.hash.digest())
  }

  reset(): void {
    this.hash = this.fresh()
  }
}

export interface SignAwsInput {
  method: string
  /** The upstream URL, with its query. */
  url: URL
  /** The headers the request goes with (none of `SIGV4_REQUEST_HEADERS`; no `host`, which is the URL's). */
  headers: Headers
  body?: ArrayBuffer
}

/**
 * The headers of `input` signed with `credentials` for `region` and `service`: every header it had, with
 * `authorization`, `x-amz-date` and, for temporary credentials, `x-amz-security-token`. `host` is signed (the URL's
 * host, which the fetch sends) but not returned.
 */
export async function signAwsRequest(input: SignAwsInput, opts: { credentials: AwsCredentials; region: string; service: string; now?: Date }): Promise<Headers> {
  const headers: Record<string, string> = { host: input.url.host }
  for (const [name, value] of input.headers) headers[name.toLowerCase()] = value
  const query: Record<string, string | string[]> = {}
  for (const [name, value] of input.url.searchParams) {
    const had = query[name]
    query[name] = had === undefined ? value : Array.isArray(had) ? [...had, value] : [had, value]
  }
  const signer = new SignatureV4({
    credentials: {
      accessKeyId: opts.credentials.accessKeyId,
      secretAccessKey: opts.credentials.secretAccessKey,
      ...(opts.credentials.sessionToken ? { sessionToken: opts.credentials.sessionToken } : {}),
    },
    region: opts.region,
    service: opts.service,
    sha256: NodeSha256,
    uriEscapePath: true,
  })
  const signed = await signer.sign({
    method: input.method,
    protocol: input.url.protocol,
    hostname: input.url.hostname,
    ...(input.url.port ? { port: Number(input.url.port) } : {}),
    path: input.url.pathname,
    query,
    headers,
    ...(input.body ? { body: new Uint8Array(input.body) } : {}),
  }, opts.now ? { signingDate: opts.now } : {})
  const out = new Headers()
  for (const [name, value] of Object.entries(signed.headers)) {
    if (name.toLowerCase() !== 'host') out.set(name, value)
  }
  return out
}
