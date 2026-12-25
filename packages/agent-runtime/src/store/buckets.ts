/**
 * The object stores that are asked over the network: a bucket that speaks S3, and a container of Azure Blob Storage. Each call goes through
 * the `fetch` of the program, which knows the company's proxy and certificate authorities, and is signed for itself alone.
 */
import { createHash, createHmac } from 'node:crypto'
import { StoreError } from './errors.ts'
import { assertKey, assertPrefix, checkByWriting, type ObjectStore } from './objects.ts'

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

const TRIES = 3
const FIRST_WAIT_MS = 200
/** Without a sign of life for so long, nobody is there. Whoever needs a value tries again later (`NotNow`), so nobody has to wait longer. */
const SILENCE_MS = 10_000
/** While something is sent, nobody sees how far it came: so slow a line still gets there. A value of a run or a release has a few megabytes at most. */
const SLOWEST_LINE = { bytesPerMs: 100 }
const DELETES_AT_ONCE = 20

interface Call {
  method: 'GET' | 'PUT' | 'DELETE'
  /** Of the object; the empty text for the bucket itself. */
  key: string
  query?: Record<string, string>
  body?: Uint8Array<ArrayBuffer>
}

interface Answer {
  status: number
  /** Why the service refused, in its own word, such as `AccessDenied`. */
  code: string | null
  bytes: Uint8Array
}

/** What a service has to be for the rest. */
interface Service {
  kind: 's3' | 'azure'
  name: string
  /** The words for "nothing is there"; every other 404 is a wrong setting. */
  missing: string
  listQuery(prefix: string): Record<string, string>
  /** The element of the list that holds a key. */
  keyElement: string
  /** `again`: the access of before was refused. */
  send(call: Call, again: boolean, signal: AbortSignal): Promise<Response>
}

export interface BucketOptions {
  fetch?: Fetch
  /** For how long the service may say nothing. */
  silenceMs?: number
}

class BucketObjects implements ObjectStore {
  private readonly prefix: string
  readonly kind: 's3' | 'azure'

  constructor(
    private readonly service: Service,
    private readonly silenceMs = SILENCE_MS,
    prefix?: string,
  ) {
    this.kind = service.kind
    this.prefix = prefix ? assertPrefix(prefix.endsWith('/') ? prefix : `${prefix}/`) : ''
  }

  private async ask(call: Call, what: string): Promise<Answer> {
    const { name } = this.service
    let again = false
    for (let attempt = 1; ; attempt++) {
      const last = attempt >= TRIES
      let answer: Answer
      try {
        answer = await this.once(call, again)
      } catch (err) {
        // the reader of an identity says in its own words what is missing, and which setting that is
        if (err instanceof AccessProblem) throw new StoreError('unreachable', `The object store (${name}) cannot be asked: ${err.message}`, { cause: err, objectStore: err.message })
        // The second time nobody is there, and not only an old connection cut. A step has its own time, and has to know it before that is over
        if (last || (err instanceof Silent && attempt > 1)) {
          const why = codeOfFault(err)
          throw new StoreError('unreachable', `The object store (${name}) cannot be reached (${why}).`, { cause: err, objectStore: why })
        }
        await Bun.sleep(FIRST_WAIT_MS * 2 ** attempt)
        continue
      }
      const { status, code } = answer
      if (status < 300 || (status === 404 && code === this.service.missing)) return answer
      again = status === 401
      if (last || !(again || status === 408 || status === 429 || status >= 500)) {
        const why = code ?? `HTTP ${status}`
        throw new StoreError('unreachable', `The object store (${name}) refused ${what}: ${why}.`, { objectStore: `${why}, asked ${what}` })
      }
      if (!again) await Bun.sleep(FIRST_WAIT_MS * 2 ** attempt)
    }
  }

  /** One request, for as long as the service gives a sign of life. */
  private async once(call: Call, again: boolean): Promise<Answer> {
    const over = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const within = (ms: number) => {
      clearTimeout(timer)
      timer = setTimeout(() => over.abort(new Silent(ms)), ms)
    }
    const silent = new Promise<never>((_, reject) => over.signal.addEventListener('abort', () => reject(over.signal.reason as Silent)))
    const work = async (): Promise<Answer> => {
      const response = await this.service.send(call, again, over.signal)
      const parts: Uint8Array[] = []
      // the types of a browser, with which the Console reads this file too, do not know that a body can be read so
      for await (const part of (response.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
        within(this.silenceMs)
        parts.push(part)
      }
      const bytes = new Uint8Array(Buffer.concat(parts))
      return { status: response.status, bytes, code: response.ok ? null : codeOfAnswer(response, bytes) }
    }
    try {
      within(this.silenceMs + (call.body?.byteLength ?? 0) / SLOWEST_LINE.bytesPerMs)
      return await Promise.race([work(), silent])
    } finally {
      clearTimeout(timer)
    }
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    await this.ask({ method: 'PUT', key: this.prefix + assertKey(key), body: bytes as Uint8Array<ArrayBuffer> }, 'to write')
  }

  async get(key: string): Promise<Uint8Array | null> {
    const { status, bytes } = await this.ask({ method: 'GET', key: this.prefix + assertKey(key) }, 'to read')
    return status === 404 ? null : bytes
  }

  async deleteUnder(prefix: string): Promise<number> {
    const { listQuery, keyElement, name } = this.service
    const query = listQuery(this.prefix + assertPrefix(prefix))
    let count = 0
    let before = ''
    for (;;) {
      // always the first page: what it named is gone in the next round
      const page = new TextDecoder().decode((await this.ask({ method: 'GET', key: '', query }, 'to list')).bytes)
      const keys = [...page.matchAll(new RegExp(`<${keyElement}>([^<]+)</${keyElement}>`, 'g'))].map((match) => plain(match[1]!))
      if (keys.length === 0) return count
      if (keys[0] === before) throw new StoreError('unreachable', `The object store (${name}) keeps what was deleted.`, { objectStore: 'keeps what was deleted' })
      before = keys[0]!
      for (let at = 0; at < keys.length; at += DELETES_AT_ONCE) {
        await Promise.all(keys.slice(at, at + DELETES_AT_ONCE).map((key) => this.ask({ method: 'DELETE', key }, 'to delete')))
      }
      count += keys.length
    }
  }

  check(): Promise<void> {
    return checkByWriting(this)
  }
}

/** Without an identity, or with one that the service does not know. The message says what to look at and holds no secret. */
export class AccessProblem extends Error {
  override readonly name = 'AccessProblem'
}

class Silent extends Error {
  override readonly name = 'Silent'
  constructor(ms: number) {
    super(`no answer for ${Math.round(ms / 1000)} seconds`)
  }
}

const WORD = /^\w{1,80}$/
function codeOfAnswer(response: Response, bytes: Uint8Array): string | null {
  const word = response.headers.get('x-ms-error-code') ?? /<Code>([^<]*)<\/Code>/.exec(new TextDecoder().decode(bytes.subarray(0, 10_000)))?.[1]
  return word && WORD.test(word) ? word : null
}
function codeOfFault(err: unknown): string {
  if (err instanceof Silent) return err.message
  const code = (err as { code?: unknown } | null)?.code
  return typeof code === 'string' && WORD.test(code) ? code : 'no connection'
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const plain = (xml: string): string => xml.replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => ENTITIES[name]!)

/** As both services sign it: everything but letters, digits and `-._~`. */
const encoded = (text: string): string => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
const encodedPath = (key: string): string => key.split('/').map(encoded).join('/')
const encodedQuery = (query: Record<string, string>): string =>
  Object.entries(query)
    .map(([name, value]) => `${encoded(name)}=${encoded(value)}`)
    .sort()
    .join('&')

/** A bucket or a container can ask for it, for example one that lets nobody change what was written. */
const md5 = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('base64')

// ---- S3

export interface S3Credentials {
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
}

export interface S3ObjectsOptions extends BucketOptions {
  bucket: string
  /** Without it Amazon's own address for the region. */
  endpoint?: string
  region?: string
  /** Asked for each call. Rejects with `AccessProblem`. */
  credentials: () => Promise<S3Credentials>
  /** A folder in the bucket, when it is shared with something else. */
  prefix?: string
  now?: () => Date
}

/** The headers of a request to S3 with its signature. https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html */
export function signedForS3(request: { method: string; host: string; path: string; query?: Record<string, string>; headers?: Record<string, string>; body?: Uint8Array }, { accessKeyId, secretAccessKey, sessionToken }: S3Credentials, region: string, now: Date): Record<string, string> {
  const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, '')
  const scope = `${time.slice(0, 8)}/${region}/s3/aws4_request`
  const headers: Record<string, string> = { ...request.headers, host: request.host, 'x-amz-content-sha256': sha256(request.body ?? ''), 'x-amz-date': time, ...(sessionToken === undefined ? {} : { 'x-amz-security-token': sessionToken }) }
  const names = Object.keys(headers).sort()
  const canonical = [request.method, request.path, encodedQuery(request.query ?? {}), ...names.map((name) => `${name}:${headers[name]}`), '', names.join(';'), headers['x-amz-content-sha256']].join('\n')
  const key = [time.slice(0, 8), region, 's3', 'aws4_request'].reduce<string | Buffer>((secret, part) => createHmac('sha256', secret).update(part).digest(), `AWS4${secretAccessKey}`)
  const signature = createHmac('sha256', key).update(['AWS4-HMAC-SHA256', time, scope, sha256(canonical)].join('\n')).digest('hex')
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope},SignedHeaders=${names.join(';')},Signature=${signature}` }
}

/** A bucket of a service that speaks S3. */
export class S3Objects extends BucketObjects {
  constructor({ bucket, endpoint, region = 'us-east-1', credentials, prefix, fetch: send = fetch, silenceMs, now = () => new Date() }: S3ObjectsOptions) {
    const amazon = `s3.${region}.amazonaws.com${region.startsWith('cn-') ? '.cn' : ''}`
    // the certificate of Amazon holds one name before its own, so a bucket with a dot stands in the path, as with every other service
    const base = new URL(endpoint ?? (bucket.includes('.') ? `https://${amazon}` : `https://${bucket}.${amazon}`))
    const root = endpoint === undefined && !bucket.includes('.') ? '' : `${base.pathname.replace(/\/+$/, '')}/${encoded(bucket)}`
    super(
      {
        kind: 's3',
        name: 'S3',
        missing: 'NoSuchKey',
        keyElement: 'Key',
        listQuery: (under) => ({ 'list-type': '2', 'max-keys': '1000', prefix: under }),
        async send({ method, key, query, body }, _again, signal) {
          const path = `${root}/${encodedPath(key)}`
          const headers: Record<string, string> = body ? { 'content-type': 'application/octet-stream', 'content-md5': md5(body) } : {}
          const { host: _, ...signed } = signedForS3({ method, host: base.host, path, query, headers, body }, await credentials(), region, now())
          return send(`${base.origin}${path}${query ? `?${encodedQuery(query)}` : ''}`, { method, headers: signed, body, redirect: 'manual', signal })
        },
      },
      silenceMs,
      prefix,
    )
  }
}

// ---- Azure

export interface AzureObjectsOptions extends BucketOptions {
  /** Of the storage account: `https://acme.blob.core.windows.net`. */
  address: string
  container: string
  /** A token of the identity of the Runtime. `refused`: this one was not accepted. Rejects with `AccessProblem`. */
  token: (refused: string | null) => Promise<string>
  prefix?: string
}

const AZURE_VERSION = '2023-11-03'

/** A container of Azure Blob Storage. https://learn.microsoft.com/rest/api/storageservices/blob-service-rest-api */
export class AzureObjects extends BucketObjects {
  constructor({ address, container, token, prefix, fetch: send = fetch, silenceMs }: AzureObjectsOptions) {
    let last: string | null = null
    super(
      {
        kind: 'azure',
        name: 'Azure Blob Storage',
        missing: 'BlobNotFound',
        keyElement: 'Name',
        listQuery: (under) => ({ restype: 'container', comp: 'list', maxresults: '1000', prefix: under }),
        async send({ method, key, query, body }, again, signal) {
          last = await token(again ? last : null)
          const headers = { authorization: `Bearer ${last}`, 'x-ms-version': AZURE_VERSION, ...(body ? { 'content-type': 'application/octet-stream', 'content-md5': md5(body), 'x-ms-blob-type': 'BlockBlob' } : {}) }
          return send(`${address.replace(/\/+$/, '')}/${encoded(container)}${key === '' ? '' : `/${encodedPath(key)}`}${query ? `?${encodedQuery(query)}` : ''}`, { method, headers, body, redirect: 'manual', signal })
        },
      },
      silenceMs,
      prefix,
    )
  }
}
