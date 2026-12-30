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

  private async ask(method: string, key: string, { query = {}, body, from = 0, none = [] }: { query?: Record<string, string>; body?: Uint8Array<ArrayBuffer>; from?: number; none?: readonly number[] } = {}): Promise<Response> {
    const { endpoint, name, region, ...access } = this.of
    const base = new URL(endpoint)
    const path = `${base.pathname.replace(/\/+$/, '')}/${encodedPath(name)}/${encodedPath(key)}`
    for (let attempt = 1; ; attempt++) {
      const { host: _, ...headers } = signedForAws({ method, host: base.host, path, query, ...(body && { body }) }, access, { service: 's3', region, now: this.now() })
      const answer = await this.send(`${base.origin}${path}${Object.keys(query).length > 0 ? `?${encodedQuery(query)}` : ''}`, { method, headers: { ...headers, ...(from > 0 && { range: `bytes=${from}-` }) }, ...(body && { body }), redirect: 'manual' }).catch((err: unknown) => {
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

  /** A file of any size, piece by piece. When the line breaks, it goes on where it was. */
  async *stream(key: string): AsyncGenerator<Uint8Array> {
    let at = 0
    for (let broken = 0; ; ) {
      const answer = await this.ask('GET', key, { from: at })
      if (at > 0 && answer.status !== 206) throw new BucketProblem('The bucket gives no part of a file')
      try {
        for await (const piece of answer.body as unknown as AsyncIterable<Uint8Array>) {
          at += piece.byteLength
          broken = 0
          yield piece
        }
        return
      } catch (err) {
        if (++broken >= TRIES) throw new BucketProblem('The bucket ended in the middle of a file', { cause: err })
        await Bun.sleep(200 * 2 ** broken)
      }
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
