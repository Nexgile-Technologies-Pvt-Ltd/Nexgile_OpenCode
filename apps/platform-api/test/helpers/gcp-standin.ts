/**
 * Stand-ins for the `gcs` driver's tests (PLT-19): the GKE metadata server and IAM Credentials `signBlob` (signing
 * with an RSA key made for this process, never written anywhere), and a small Cloud Storage with what fake-gcs-server
 * lacks: versioned buckets whose generations are deleted one by one, and V4 signed URLs that are checked (signature,
 * expiry, signed headers, `x-goog-content-length-range`, `response-content-*`). It also misbehaves on request
 * (`behave`), for what a real service is not made to do in a test.
 */
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign as rsaSign, verify as rsaVerify } from 'node:crypto'
import { v4Parts } from '../../src/modules/storage/gcs-sign.ts'

export const STANDIN_EMAIL = 'platform-api@stand-in-project.iam.gserviceaccount.com'

export interface CredentialsStandIn {
  origin: string
  /** Tokens handed out (never printed: tests only compare them). */
  tokens: string[]
  /** String-to-sign payloads signed, in order. */
  signed: string[]
  publicKey: ReturnType<typeof createPublicKey>
  /** The next token answer: a status to answer instead, or a lifetime in seconds. */
  nextToken: { status?: number; expiresIn?: number } | null
  stop(): void
}

/** The metadata server (`/computeMetadata/v1/...`) and IAM Credentials (`:signBlob`) on one local port. */
export function startCredentialsStandIn(): CredentialsStandIn {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const state: CredentialsStandIn = {
    origin: '',
    tokens: [],
    signed: [],
    publicKey: createPublicKey(publicKey.export({ type: 'spki', format: 'pem' })),
    nextToken: null,
    stop: () => server.stop(true),
  }
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      if (url.pathname.startsWith('/computeMetadata/v1/instance/service-accounts/default/')) {
        if (req.headers.get('metadata-flavor') !== 'Google') return new Response('missing Metadata-Flavor', { status: 403 })
        if (url.pathname.endsWith('/email')) return new Response(STANDIN_EMAIL)
        if (url.pathname.endsWith('/token')) {
          const next = state.nextToken
          state.nextToken = null
          if (next?.status) return new Response('stand-in refusal', { status: next.status })
          const token = `standin-${randomBytes(16).toString('hex')}`
          state.tokens.push(token)
          return Response.json({ access_token: token, expires_in: next?.expiresIn ?? 3599, token_type: 'Bearer' })
        }
      }
      const m = /^\/v1\/projects\/-\/serviceAccounts\/([^/]+):signBlob$/.exec(url.pathname)
      if (m && req.method === 'POST') {
        if (decodeURIComponent(m[1] as string) !== STANDIN_EMAIL) return Response.json({ error: { code: 404 } }, { status: 404 })
        const bearer = req.headers.get('authorization')?.replace(/^Bearer /, '')
        if (!bearer || !state.tokens.includes(bearer)) return Response.json({ error: { code: 401 } }, { status: 401 })
        const { payload } = (await req.json()) as { payload: string }
        const bytes = Buffer.from(payload, 'base64')
        state.signed.push(bytes.toString())
        return Response.json({ keyId: 'stand-in', signedBlob: rsaSign('sha256', bytes, privateKey).toString('base64') })
      }
      return new Response('not found', { status: 404 })
    },
  })
  state.origin = `http://127.0.0.1:${server.port}`
  return state
}

interface StoredObject {
  name: string
  generation: string
  bytes: Uint8Array
  contentType: string
  live: boolean
}

export type GcsMisbehaviour =
  /** The next resumable chunk is acknowledged 1 KiB short of what was sent. */
  | 'short_ack'
  /** The next resumable session is on another origin. */
  | 'session_elsewhere'
  /** The next request answers 503 with a JSON error naming the reason `backendError`. */
  | 'backend_error'

export interface GcsStandIn {
  origin: string
  /** Bucket name → versioned. */
  buckets: Map<string, boolean>
  /** The rest of a bucket's resource (`iamConfiguration`, `encryption`, `lifecycle`, `cors`), for the bucket check. */
  bucketSettings: Map<string, Record<string, unknown>>
  /** Buckets anonymous callers may read (an anonymous request is otherwise answered 401). */
  publicBuckets: Set<string>
  /** Requests seen: method, path (no query), the query's keys, whether it carried a token the credentials handed out. */
  seen: Array<{ method: string; path: string; query: string[]; authorised: boolean }>
  behave(next: GcsMisbehaviour): void
  /** Every generation (live or not) of a bucket. */
  generations(bucket: string): Array<{ name: string; generation: string; live: boolean }>
  stop(): void
}

/**
 * Cloud Storage as the driver uses it: the JSON API (media and resumable uploads, metadata, `alt=media` with ranges and
 * generations, listings with `versions`, deletes by generation, `compose`) and the XML API for signed PUT and GET.
 * Listings answer `pageSize` items a page, so paging is exercised.
 */
export function startGcsStandIn(creds: CredentialsStandIn, opts: { pageSize?: number } = {}): GcsStandIn {
  const pageSize = opts.pageSize ?? 3
  const objects = new Map<string, StoredObject[]>() // `${bucket}/${name}` → generations, oldest first
  const sessions = new Map<string, { bucket: string; name: string; contentType: string; chunks: Uint8Array[]; kept: number }>()
  let gen = 1_700_000_000_000_000
  let misbehaviour: GcsMisbehaviour[] = []
  const state: GcsStandIn = {
    origin: '',
    buckets: new Map(),
    bucketSettings: new Map(),
    publicBuckets: new Set(),
    seen: [],
    behave: (next) => misbehaviour.push(next),
    generations: (bucket) =>
      [...objects.entries()].filter(([k]) => k.startsWith(`${bucket}/`)).flatMap(([, list]) => list.map((o) => ({ name: o.name, generation: o.generation, live: o.live }))),
    stop: () => server.stop(true),
  }
  const take = (kind: GcsMisbehaviour) => {
    const i = misbehaviour.indexOf(kind)
    if (i < 0) return false
    misbehaviour = misbehaviour.filter((_, j) => j !== i)
    return true
  }
  const gcsError = (status: number, reason: string) => Response.json({ error: { code: status, message: `stand-in ${reason}`, errors: [{ reason, message: 'm' }] } }, { status })
  const resource = (bucket: string, o: StoredObject) => ({
    kind: 'storage#object',
    name: o.name,
    bucket,
    generation: o.generation,
    size: String(o.bytes.byteLength),
    contentType: o.contentType,
    etag: createHash('md5').update(o.bytes).digest('base64'),
    ...(o.live ? {} : { timeDeleted: new Date().toISOString() }),
  })
  const write = (bucket: string, name: string, bytes: Uint8Array, contentType: string): StoredObject => {
    const k = `${bucket}/${name}`
    const versioned = state.buckets.get(bucket) === true
    const list = (objects.get(k) ?? []).filter((o) => versioned || !o.live)
    for (const o of list) o.live = false
    const o = { name, generation: String(++gen), bytes, contentType, live: true }
    objects.set(k, [...(versioned ? list : []), o])
    return o
  }
  const live = (bucket: string, name: string) => objects.get(`${bucket}/${name}`)?.find((o) => o.live)
  const byGeneration = (bucket: string, name: string, generation: string | null) =>
    generation ? objects.get(`${bucket}/${name}`)?.find((o) => o.generation === generation) : live(bucket, name)
  const media = (o: StoredObject, rangeHeader: string | null, extra: Record<string, string> = {}): Response => {
    const size = o.bytes.byteLength
    const headers = { 'x-goog-generation': o.generation, 'content-type': o.contentType, ...extra }
    const m = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader ?? '')
    if (!m) return new Response(o.bytes, { headers })
    const first = Number(m[1])
    if (first >= size) return new Response(null, { status: 416 })
    const last = Math.min(Number(m[2]), size - 1)
    return new Response(o.bytes.subarray(first, last + 1), { status: 206, headers: { ...headers, 'content-range': `bytes ${first}-${last}/${size}` } })
  }

  /** The XML API with a V4 signed URL: recomputes the string to sign and checks it with the public key. */
  async function signedRequest(req: Request, url: URL, bucket: string, name: string): Promise<Response> {
    const q = url.searchParams
    const signature = q.get('X-Goog-Signature')
    const datetime = q.get('X-Goog-Date') ?? ''
    const expires = Number(q.get('X-Goog-Expires'))
    const signedHeaders = (q.get('X-Goog-SignedHeaders') ?? '').split(';')
    const at = Date.UTC(+datetime.slice(0, 4), +datetime.slice(4, 6) - 1, +datetime.slice(6, 8), +datetime.slice(9, 11), +datetime.slice(11, 13), +datetime.slice(13, 15))
    if (!signature || Number.isNaN(at)) return new Response('<Error><Code>MissingSecurityHeader</Code></Error>', { status: 400 })
    if (Date.now() > at + expires * 1000) return new Response('<Error><Code>ExpiredToken</Code></Error>', { status: 400 })
    const headers: Record<string, string> = {}
    for (const h of signedHeaders) if (h !== 'host') headers[h] = req.headers.get(h) ?? ''
    const query: Record<string, string> = {}
    for (const [k, v] of q) if (!k.startsWith('X-Goog-')) query[k] = v
    const { stringToSign } = v4Parts({
      method: req.method as 'GET' | 'PUT',
      origin: url.origin,
      bucket,
      object: name,
      email: (q.get('X-Goog-Credential') ?? '').split('/')[0] as string,
      now: new Date(at),
      expiresInSeconds: expires,
      headers,
      query,
    })
    if (!rsaVerify('sha256', Buffer.from(stringToSign), creds.publicKey, Buffer.from(signature, 'hex'))) return new Response('<Error><Code>SignatureDoesNotMatch</Code></Error>', { status: 403 })
    if (req.method === 'PUT') {
      const bytes = new Uint8Array(await req.arrayBuffer())
      const range = /^(\d+),(\d+)$/.exec(req.headers.get('x-goog-content-length-range') ?? '')
      if (range && (bytes.byteLength < Number(range[1]) || bytes.byteLength > Number(range[2]))) return new Response('<Error><Code>EntityTooLarge</Code></Error>', { status: 400 })
      write(bucket, name, bytes, req.headers.get('content-type') ?? 'application/octet-stream')
      return new Response(null, { status: 200 })
    }
    const o = byGeneration(bucket, name, q.get('generation'))
    if (!o) return new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 })
    const extra: Record<string, string> = {}
    if (q.get('response-content-disposition')) extra['content-disposition'] = q.get('response-content-disposition') as string
    if (q.get('response-content-type')) extra['content-type'] = q.get('response-content-type') as string
    return media(o, null, extra)
  }

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      const bearer = req.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
      state.seen.push({ method: req.method, path: url.pathname, query: [...url.searchParams.keys()], authorised: creds.tokens.includes(bearer) })
      if (take('backend_error')) return gcsError(503, 'backendError')
      const q = url.searchParams
      // XML API (signed URLs): /<bucket>/<object>
      const xml = /^\/([a-z0-9._-]+)\/(.+)$/.exec(url.pathname)
      if (q.has('X-Goog-Signature') && xml) {
        if (!state.buckets.has(xml[1] as string)) return new Response('<Error><Code>NoSuchBucket</Code></Error>', { status: 404 })
        return signedRequest(req, url, xml[1] as string, decodeURIComponent(xml[2] as string))
      }
      // An anonymous request to a public bucket (XML API: /<bucket> lists it, /<bucket>/<object> reads one).
      if (!bearer && state.publicBuckets.has(url.pathname.split('/')[1] ?? '')) return new Response('<ListBucketResult/>', { status: 200 })
      if (!creds.tokens.includes(bearer)) return gcsError(401, 'required')
      const bucketOnly = /^\/storage\/v1\/b\/([^/]+)$/.exec(url.pathname)
      if (bucketOnly && req.method === 'GET') {
        const bucket = decodeURIComponent(bucketOnly[1] as string)
        if (!state.buckets.has(bucket)) return gcsError(404, 'notFound')
        return Response.json({ kind: 'storage#bucket', name: bucket, versioning: { enabled: state.buckets.get(bucket) === true }, ...state.bucketSettings.get(bucket) })
      }
      // Resumable session chunks.
      const sessionId = q.get('upload_id')
      if (sessionId && url.pathname.startsWith('/upload/')) {
        const s = sessions.get(sessionId)
        if (!s) return gcsError(404, 'notFound')
        if (req.method === 'DELETE') {
          sessions.delete(sessionId)
          return new Response(null, { status: 499 })
        }
        const bytes = new Uint8Array(await req.arrayBuffer())
        const cr = /^bytes (?:(\d+)-(\d+)|\*)\/(\d+|\*)$/.exec(req.headers.get('content-range') ?? '')
        if (!cr) return gcsError(400, 'invalid')
        if (cr[1] !== undefined && Number(cr[1]) !== s.kept) return gcsError(400, 'invalid')
        let keep = bytes
        if (take('short_ack') && bytes.byteLength > 1024) keep = bytes.subarray(0, bytes.byteLength - 1024)
        s.chunks.push(keep)
        s.kept += keep.byteLength
        if (cr[3] !== '*' && s.kept === Number(cr[3])) {
          sessions.delete(sessionId)
          const all = new Uint8Array(s.kept)
          let at = 0
          for (const c of s.chunks) {
            all.set(c, at)
            at += c.byteLength
          }
          return Response.json(resource(s.bucket, write(s.bucket, s.name, all, s.contentType)))
        }
        return new Response(null, { status: 308, headers: s.kept > 0 ? { range: `bytes=0-${s.kept - 1}` } : {} })
      }
      const upload = /^\/upload\/storage\/v1\/b\/([^/]+)\/o$/.exec(url.pathname)
      if (upload && req.method === 'POST') {
        const bucket = decodeURIComponent(upload[1] as string)
        if (!state.buckets.has(bucket)) return gcsError(404, 'notFound')
        if (q.get('uploadType') === 'media') {
          const o = write(bucket, q.get('name') as string, new Uint8Array(await req.arrayBuffer()), req.headers.get('content-type') ?? 'application/octet-stream')
          return Response.json(resource(bucket, o))
        }
        if (q.get('uploadType') === 'resumable') {
          const meta = (await req.json()) as { name: string; contentType: string }
          const id = randomBytes(12).toString('hex')
          sessions.set(id, { bucket, name: meta.name, contentType: meta.contentType, chunks: [], kept: 0 })
          const origin = take('session_elsewhere') ? 'http://127.0.0.2:9' : state.origin
          return new Response(null, { headers: { location: `${origin}/upload/storage/v1/b/${encodeURIComponent(bucket)}/o?uploadType=resumable&upload_id=${id}` } })
        }
      }
      const compose = /^\/storage\/v1\/b\/([^/]+)\/o\/([^/]+)\/compose$/.exec(url.pathname)
      if (compose && req.method === 'POST') {
        const bucket = decodeURIComponent(compose[1] as string)
        const body = (await req.json()) as { sourceObjects: Array<{ name: string; generation?: string }>; destination?: { contentType?: string } }
        if (body.sourceObjects.length > 32) return gcsError(400, 'invalid')
        const parts: Uint8Array[] = []
        for (const s of body.sourceObjects) {
          const o = byGeneration(bucket, s.name, s.generation ?? null)
          if (!o) return gcsError(404, 'notFound')
          parts.push(o.bytes)
        }
        const all = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0))
        let at = 0
        for (const p of parts) {
          all.set(p, at)
          at += p.byteLength
        }
        return Response.json(resource(bucket, write(bucket, decodeURIComponent(compose[2] as string), all, body.destination?.contentType ?? 'application/octet-stream')))
      }
      const one = /^\/storage\/v1\/b\/([^/]+)\/o\/([^/]+)$/.exec(url.pathname)
      if (one) {
        const bucket = decodeURIComponent(one[1] as string)
        const name = decodeURIComponent(one[2] as string)
        if (!state.buckets.has(bucket)) return gcsError(404, 'notFound')
        if (req.method === 'DELETE') {
          const k = `${bucket}/${name}`
          const g = q.get('generation')
          const list = objects.get(k) ?? []
          const target = g ? list.find((o) => o.generation === g) : list.find((o) => o.live)
          if (!target) return gcsError(404, 'notFound')
          // With a generation (or in a bucket without versions) the object is gone for good; without one in a
          // versioned bucket the live object becomes non-current.
          if (g || state.buckets.get(bucket) !== true) objects.set(k, list.filter((o) => o !== target))
          else target.live = false
          return new Response(null, { status: 204 })
        }
        const o = byGeneration(bucket, name, q.get('generation'))
        if (!o) return gcsError(404, 'notFound')
        return q.get('alt') === 'media' ? media(o, req.headers.get('range')) : Response.json(resource(bucket, o))
      }
      const list = /^\/storage\/v1\/b\/([^/]+)\/o$/.exec(url.pathname)
      if (list) {
        const bucket = decodeURIComponent(list[1] as string)
        if (!state.buckets.has(bucket)) return gcsError(404, 'notFound')
        const prefix = q.get('prefix') ?? ''
        const versions = q.get('versions') === 'true'
        const all = [...objects.entries()]
          .filter(([k]) => k.startsWith(`${bucket}/${prefix}`))
          .flatMap(([, l]) => l.filter((o) => versions || o.live))
          .sort((a, b) => (a.name === b.name ? Number(a.generation) - Number(b.generation) : a.name < b.name ? -1 : 1))
        // As GCS, a page token names where the last page ended, so objects deleted meanwhile shift nothing.
        const after = q.get('pageToken') ? (JSON.parse(Buffer.from(q.get('pageToken') as string, 'base64url').toString()) as [string, string]) : null
        const rest = after ? all.filter((o) => o.name > after[0] || (o.name === after[0] && Number(o.generation) > Number(after[1]))) : all
        const size = Math.min(pageSize, Number(q.get('maxResults') ?? 1000))
        const page = rest.slice(0, size)
        const last = page[page.length - 1]
        const token = rest.length > size && last ? Buffer.from(JSON.stringify([last.name, last.generation])).toString('base64url') : null
        return Response.json({ kind: 'storage#objects', ...(page.length ? { items: page.map((o) => resource(bucket, o)) } : {}), ...(token ? { nextPageToken: token } : {}) })
      }
      return gcsError(404, 'notFound')
    },
  })
  state.origin = `http://127.0.0.1:${server.port}`
  return state
}
