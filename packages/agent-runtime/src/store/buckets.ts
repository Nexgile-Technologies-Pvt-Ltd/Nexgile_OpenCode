/**
 * The object stores that are asked over the network: a bucket that speaks S3, and a container of Azure Blob Storage. Each call goes through
 * the `fetch` of the program, which knows the company's proxy and certificate authorities, and is signed for itself alone.
 */
import { createHash } from 'node:crypto'
import { joined } from '../bytes/index.ts'
import { type AwsCredentials, encoded, encodedPath, encodedQuery, signedForAws } from '../http/aws.ts'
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
  /** The SHA-256 of the body in hex, when somebody has counted it already. */
  digest?: string
  /** With the MD5 of the body (`wantsMd5`). */
  hasMd5?: boolean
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
  /** Where it is asked: a wrong region, or an account that there is not, is seen in it. */
  host: string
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
  /**
   * A bucket can ask for the MD5 of what it gets, for example one that lets nobody change what was written. It says so with the first refusal. The others
   * do without: counting it takes longer than all the rest of writing a file, and the line or the signature already sees that nothing was changed on the way.
   */
  private wantsMd5 = false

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
    let hasMd5 = call.body !== undefined && this.wantsMd5
    for (let attempt = 1; ; attempt++) {
      const last = attempt >= TRIES
      let answer: Answer
      try {
        answer = await this.once({ ...call, hasMd5 }, again)
      } catch (err) {
        // the reader of an identity says in its own words what is missing, and which setting that is
        if (err instanceof AccessProblem) throw new StoreError('unreachable', `The object store (${name}) cannot be asked: ${err.message}`, { cause: err, objectStore: err.message })
        // The second time nobody is there, and not only an old connection cut. A step has its own time, and has to know it before that is over
        if (last || (err instanceof Silent && attempt > 1)) {
          const why = codeOfFault(err)
          throw new StoreError('unreachable', `The object store (${name}) cannot be reached at ${this.service.host} (${why}).`, { cause: err, objectStore: why })
        }
        await Bun.sleep(FIRST_WAIT_MS * 2 ** attempt)
        continue
      }
      const { status, code } = answer
      if (status < 300 || (status === 404 && code === this.service.missing)) {
        this.wantsMd5 ||= hasMd5
        return answer
      }
      if (status === 400 && call.body !== undefined && !hasMd5) {
        // not one of its tries, and with the same token
        hasMd5 = true
        again = false
        attempt--
        continue
      }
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
      const bytes = joined(parts)
      return { status: response.status, bytes, code: response.ok ? null : codeOfAnswer(response, bytes) }
    }
    try {
      within(this.silenceMs + (call.body?.byteLength ?? 0) / SLOWEST_LINE.bytesPerMs)
      return await Promise.race([work(), silent])
    } finally {
      clearTimeout(timer)
    }
  }

  async put(key: string, bytes: Uint8Array, digest?: string): Promise<void> {
    await this.ask({ method: 'PUT', key: this.prefix + assertKey(key), body: bytes as Uint8Array<ArrayBuffer>, ...(digest !== undefined && { digest }) }, 'to write')
  }

  async get(key: string): Promise<Uint8Array | null> {
    const { status, bytes } = await this.ask({ method: 'GET', key: this.prefix + assertKey(key) }, 'to read')
    return status === 404 ? null : bytes
  }

  async delete(key: string): Promise<void> {
    await this.ask({ method: 'DELETE', key: this.prefix + assertKey(key) }, 'to delete')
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

const md5 = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('base64')

// ---- S3

export interface S3ObjectsOptions extends BucketOptions {
  bucket: string
  /** Without it Amazon's own address for the region. */
  endpoint?: string
  region?: string
  /** Asked for each call. Rejects with `AccessProblem`. */
  credentials: () => Promise<AwsCredentials>
  /** A folder in the bucket, when it is shared with something else. */
  prefix?: string
  now?: () => Date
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
        host: base.host,
        missing: 'NoSuchKey',
        keyElement: 'Key',
        listQuery: (under) => ({ 'list-type': '2', 'max-keys': '1000', prefix: under }),
        async send({ method, key, query, body, digest, hasMd5 }, _again, signal) {
          const path = `${root}/${encodedPath(key)}`
          const headers: Record<string, string> = body ? { 'content-type': 'application/octet-stream', ...(hasMd5 && { 'content-md5': md5(body) }) } : {}
          const { host: _, ...signed } = signedForAws({ method, host: base.host, path, query, headers, body, ...(digest !== undefined && { bodyDigest: digest }) }, await credentials(), { service: 's3', region, now: now() })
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
        host: new URL(address).host,
        missing: 'BlobNotFound',
        keyElement: 'Name',
        listQuery: (under) => ({ restype: 'container', comp: 'list', maxresults: '1000', prefix: under }),
        async send({ method, key, query, body, hasMd5 }, again, signal) {
          last = await token(again ? last : null)
          const headers = { authorization: `Bearer ${last}`, 'x-ms-version': AZURE_VERSION, ...(body ? { 'content-type': 'application/octet-stream', ...(hasMd5 && { 'content-md5': md5(body) }), 'x-ms-blob-type': 'BlockBlob' } : {}) }
          return send(`${address.replace(/\/+$/, '')}/${encoded(container)}${key === '' ? '' : `/${encodedPath(key)}`}${query ? `?${encodedQuery(query)}` : ''}`, { method, headers, body, redirect: 'manual', signal })
        },
      },
      silenceMs,
      prefix,
    )
  }
}
