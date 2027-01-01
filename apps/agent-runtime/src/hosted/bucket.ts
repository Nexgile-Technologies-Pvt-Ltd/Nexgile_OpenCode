/** The customer's own bucket, as the machine of a hosted Runtime uses it for what is not the Runtime's work: an export is read out of it and written into it (RDY-6). */
import { encodedPath, encodedQuery, signedForAws } from '@nexgile/agent-runtime/http'
import type { Spec } from './settings.ts'

/** Smaller parts S3 refuses, except the last one. */
export const PART_BYTES = 8 * 1024 * 1024
const TRIES = 4

const plain = (xml: string): string => xml.replace(/&(amp|lt|gt|quot|apos|#x[\da-f]+|#\d+);/gi, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[name] ?? String.fromCodePoint(/^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1))))
const inside = (xml: string, name: string): string[] => [...xml.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map(([, text]) => plain(text!))

export class BucketProblem extends Error {
  override readonly name = 'BucketProblem'
  /** What it answered. Null: nothing. */
  readonly status: number | null
  constructor(message: string, options: ErrorOptions & { status?: number } = {}) {
    super(message, options)
    this.status = options.status ?? null
  }
}

export interface Listed {
  key: string
  bytes: number
  /** When it was written. */
  at: Date
}

export class Bucket {
  constructor(private readonly of: NonNullable<Spec['bucket']>, private readonly send: typeof fetch = fetch, private readonly now: () => Date = () => new Date()) {}

  private async ask(method: string, key: string, { query = {}, body, range, same, none = [] }: { query?: Record<string, string>; body?: Uint8Array<ArrayBuffer>; range?: readonly [from: number, to: number]; same?: string; none?: readonly number[] } = {}): Promise<Response> {
    const { endpoint, name, region, ...access } = this.of
    const base = new URL(endpoint)
    const path = `${base.pathname.replace(/\/+$/, '')}/${encodedPath(name)}/${encodedPath(key)}`
    for (let attempt = 1; ; attempt++) {
      const { host: _, ...headers } = signedForAws({ method, host: base.host, path, query, ...(body && { body }) }, access, { service: 's3', region, now: this.now() })
      const answer = await this.send(`${base.origin}${path}${Object.keys(query).length > 0 ? `?${encodedQuery(query)}` : ''}`, { method, headers: { ...headers, ...(range && { range: `bytes=${range[0]}-${range[1]}` }), ...(same !== undefined && { 'if-match': same }) }, ...(body && { body }), redirect: 'manual' }).catch((err: unknown) => {
        if (attempt >= TRIES) throw new BucketProblem('The bucket does not answer', { cause: err })
        return null
      })
      if (answer && (answer.ok || none.includes(answer.status))) return answer
      if (answer && !(answer.status === 429 || answer.status >= 500)) throw new BucketProblem(`The bucket refused ${method}: HTTP ${answer.status}`, { status: answer.status })
      if (attempt >= TRIES) throw new BucketProblem(`The bucket refused ${method}: HTTP ${answer?.status}`, { ...(answer && { status: answer.status }) })
      await answer?.body?.cancel()
      await Bun.sleep(200 * 2 ** attempt)
    }
  }

  async *list(prefix: string): AsyncGenerator<Listed> {
    let next: string | undefined
    do {
      const xml = await (await this.ask('GET', '', { query: { 'list-type': '2', 'max-keys': '1000', prefix, ...(next !== undefined && { 'continuation-token': next }) } })).text()
      for (const [, one] of xml.matchAll(/<Contents>(.*?)<\/Contents>/gs)) yield { key: inside(one!, 'Key')[0]!, bytes: Number(inside(one!, 'Size')[0]), at: new Date(inside(one!, 'LastModified')[0]!) }
      next = inside(xml, 'NextContinuationToken')[0]
    } while (next !== undefined && next !== '')
  }

  async read(key: string): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(await (await this.ask('GET', key)).arrayBuffer())
  }

  /** A small file at once. */
  async put(key: string, body: Uint8Array<ArrayBuffer>): Promise<void> {
    await (await this.ask('PUT', key, { body })).arrayBuffer()
  }

  /** Null: there is none. */
  async get(key: string): Promise<Uint8Array<ArrayBuffer> | null> {
    const answer = await this.ask('GET', key, { none: [404] })
    if (answer.status !== 404) return new Uint8Array(await answer.arrayBuffer())
    await answer.body?.cancel()
    return null
  }

  /**
   * A file of any size, piece by piece. Each piece is asked for by itself, and the next one while the last is worked on. An answer with the whole
   * file would lie in the memory of this program as fast as the line brings it, however slowly it is read: a database of 10 GB never came back so.
   */
  async *stream(key: string): AsyncGenerator<Uint8Array> {
    let first: string | null = null
    const part = async (from: number): Promise<{ bytes: Uint8Array; isLast: boolean }> => {
      for (let broken = 1; ; broken++) {
        // of an empty file, a bucket has no part
        const answer = await this.ask('GET', key, { range: [from, from + PART_BYTES - 1], none: from === 0 ? [416] : [], ...(first !== null && { same: first }) })
        if (answer.status === 416) {
          await answer.body?.cancel()
          return { bytes: new Uint8Array(0), isLast: true }
        }
        const [, begins, all] = /^bytes (\d+)-\d+\/(\d+)$/.exec(answer.headers.get('content-range') ?? '') ?? []
        if (answer.status !== 206 || Number(begins) !== from) throw new BucketProblem('The bucket gives no part of a file')
        first ??= answer.headers.get('etag')
        try {
          const bytes = new Uint8Array(await answer.arrayBuffer())
          const isLast = from + bytes.byteLength >= Number(all)
          if (isLast || bytes.byteLength === PART_BYTES) return { bytes, isLast }
          throw new Error('less came than was asked for')
        } catch (err) {
          if (broken >= TRIES) throw new BucketProblem('The bucket ended in the middle of a file', { cause: err })
          await Bun.sleep(200 * 2 ** broken)
        }
      }
    }
    for (let at = 0, now = part(0); ; ) {
      const { bytes, isLast } = await now
      at += bytes.byteLength
      if (!isLast) {
        now = part(at)
        // it is heard of when it is its turn
        now.catch(() => {})
      }
      if (bytes.byteLength > 0) yield bytes
      if (isLast) return
    }
  }

  /** Writes a file of any size, piece by piece. Nothing of it is there when it does not come to its end. */
  async write(key: string, pieces: AsyncIterable<Uint8Array>): Promise<void> {
    const id = inside(await (await this.ask('POST', key, { query: { uploads: '' } })).text(), 'UploadId')[0]
    if (!id) throw new BucketProblem('The bucket did not begin to take a file')
    const tags: string[] = []
    try {
      for await (const part of inParts(pieces, PART_BYTES)) {
        const answer = await this.ask('PUT', key, { query: { partNumber: String(tags.length + 1), uploadId: id }, body: part })
        await answer.arrayBuffer()
        tags.push(answer.headers.get('etag') ?? '')
      }
      const body = new TextEncoder().encode(`<CompleteMultipartUpload>${tags.map((tag, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${tag.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</ETag></Part>`).join('')}</CompleteMultipartUpload>`)
      // it can say 200 and then that it went wrong
      const said = await (await this.ask('POST', key, { query: { uploadId: id }, body })).text()
      if (said.includes('<Error>')) throw new BucketProblem('The bucket could not put the parts of a file together')
    } catch (err) {
      await this.ask('DELETE', key, { query: { uploadId: id } }).catch(() => {})
      throw err
    }
  }
}

/** The same bytes in parts of one size; the last one is smaller. Always at least one. */
export async function* inParts(pieces: AsyncIterable<Uint8Array>, size: number): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  let part = new Uint8Array(size)
  let filled = 0
  let any = false
  for await (const piece of pieces) {
    for (let at = 0; at < piece.byteLength; ) {
      const take = Math.min(size - filled, piece.byteLength - at)
      part.set(piece.subarray(at, at + take), filled)
      filled += take
      at += take
      if (filled < size) continue
      yield part
      any = true
      part = new Uint8Array(size)
      filled = 0
    }
  }
  if (filled > 0 || !any) yield part.slice(0, filled)
}
