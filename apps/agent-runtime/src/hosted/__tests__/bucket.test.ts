/** A large file out of the bucket: piece by piece, and never more of it in the memory than two pieces. */
import { expect, test } from 'bun:test'
import { Bucket, BucketProblem, PART_BYTES } from '../bucket.ts'

const OF = { endpoint: 'https://s3.example.test', region: 'eu-central-1', name: 'made-up', accessKeyId: 'made-up', secretAccessKey: 'made-up' }
/** Each byte says where it is, so that a piece at a wrong place is seen. */
const byteAt = (at: number): number => (at * 31 + Math.floor(at / 251)) % 256
const file = (size: number): Uint8Array => Uint8Array.from({ length: size }, (_, at) => byteAt(at))

/** As S3 answers a range: https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html */
function bucketWith(bytes: Uint8Array, { breaks = () => false, etag = () => '"one"', ranges = true }: { breaks?(nth: number): boolean; etag?(nth: number): string; ranges?: boolean } = {}) {
  const asked: string[] = []
  const send = (async (_: unknown, { headers }: { headers: Record<string, string> }) => {
    const { range = '', 'if-match': same } = headers
    asked.push(range)
    const nth = asked.length
    const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(range) ?? []
    if (same !== undefined && same !== etag(nth)) return new Response(null, { status: 412 })
    if (!ranges || from === undefined) return new Response(bytes)
    if (Number(from) >= bytes.byteLength) return new Response('<Error/>', { status: 416, headers: { 'content-range': `bytes */${bytes.byteLength}` } })
    const part = bytes.slice(Number(from), Number(to) + 1)
    const content = { etag: etag(nth), 'content-range': `bytes ${from}-${Number(from) + part.byteLength - 1}/${bytes.byteLength}` }
    if (!breaks(nth)) return new Response(part, { status: 206, headers: content })
    return new Response(new ReadableStream({ start: (c) => (c.enqueue(part.slice(0, 100)), c.error(new Error('the line broke'))) }), { status: 206, headers: content })
  }) as unknown as typeof fetch
  return { asked, bucket: new Bucket(OF, send) }
}
async function all(bucket: Bucket): Promise<Uint8Array> {
  return Buffer.concat(await Array.fromAsync(bucket.stream('base/data')))
}

test('a file of any size comes whole, also when it ends with a piece', async () => {
  for (const size of [0, 1, PART_BYTES - 1, PART_BYTES, PART_BYTES + 1, 2 * PART_BYTES]) {
    const bytes = file(size)
    expect(Buffer.compare(await all(bucketWith(bytes).bucket), bytes), String(size)).toBe(0)
  }
})

test('whoever reads slowly has two pieces in the memory, and not the file', async () => {
  const { asked, bucket } = bucketWith(new Uint8Array(6 * PART_BYTES))
  const pieces = bucket.stream('base/data')
  for (const seen of [2, 3, 4]) {
    await pieces.next()
    await Bun.sleep(30)
    expect(asked).toHaveLength(seen)
  }
  await pieces.return(undefined)
})

test('when the line breaks in the middle, it goes on where it was', async () => {
  const bytes = file(2 * PART_BYTES + 5)
  const { asked, bucket } = bucketWith(bytes, { breaks: (nth) => nth === 2 })
  expect(Buffer.compare(await all(bucket), bytes)).toBe(0)
  expect(asked).toEqual([0, 1, 1, 2].map((n) => `bytes=${n * PART_BYTES}-${(n + 1) * PART_BYTES - 1}`))
})

test('two files are never put together: another one at the same place, or a bucket without ranges, is refused', async () => {
  const bytes = file(PART_BYTES + 1)
  await expect(all(bucketWith(bytes, { etag: (nth) => (nth === 1 ? '"one"' : '"two"') }).bucket)).rejects.toBeInstanceOf(BucketProblem)
  await expect(all(bucketWith(bytes, { ranges: false }).bucket)).rejects.toBeInstanceOf(BucketProblem)
})
