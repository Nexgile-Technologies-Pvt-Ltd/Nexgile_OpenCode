/**
 * A service, or a proxy before it, whose packed answer ends too early, though the connection says that it was all: the length is right, or the last part
 * came. Only the packing knows that something is missing, and it must be told: whoever reads on would take half of a list of records for the whole.
 * Bun up to 1.4 refuses such an answer by itself, 1.5.0 takes it (docs/ci.md, "Bun version").
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createServer, type Server } from 'node:net'
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib'
import { openNetwork } from '../index.ts'

const LINES = Array.from({ length: 5_000 }, (_, index) => `{"id":${index},"amount":${index * 37}}\n`).join('')
const PACKED: Record<string, Uint8Array> = { gzip: gzipSync(LINES), deflate: deflateSync(LINES), br: brotliCompressSync(LINES), zstd: Bun.zstdCompressSync(LINES) }

let server: Server
let address = ''
beforeAll(async () => {
  // the path says it all: /gzip/whole/length
  server = createServer((line) => {
    line.on('error', () => {})
    line.once('data', (asked) => {
      const [, packing, part, end] = /^GET \/(\w+)\/(\w+)\/(\w+) /.exec(asked.toString())!
      const bytes = part === 'whole' ? PACKED[packing!]! : PACKED[packing!]!.subarray(0, PACKED[packing!]!.length >> 1)
      line.write(`HTTP/1.1 200 OK\r\ncontent-type: application/x-ndjson\r\ncontent-encoding: ${packing}\r\nconnection: close\r\n`)
      if (end === 'length') return line.end(Buffer.concat([Buffer.from(`content-length: ${bytes.length}\r\n\r\n`), bytes]))
      line.end(Buffer.concat([Buffer.from(`transfer-encoding: chunked\r\n\r\n${bytes.length.toString(16)}\r\n`), bytes, Buffer.from('\r\n0\r\n\r\n')]))
    })
  })
  await new Promise<void>((open) => server.listen(0, '127.0.0.1', open))
  address = `http://127.0.0.1:${(server.address() as { port: number }).port}`
})
afterAll(() => void server.close())

describe.each(Object.keys(PACKED))('packed with %s', (packing) => {
  test.each(['length', 'parts'])('a whole answer is read, and half of one is refused: %s', async (end) => {
    const network = await openNetwork({ settings: { noProxy: [], insideHosts: [], otherProxies: [], certificates: [] }, secret: async () => '', readFile: async () => '', env: {} })
    const read = async (part: string) => (await network.fetch(`${address}/${packing}/${part}/${end}`)).text()
    expect(await read('whole')).toBe(LINES)
    await expect(read('half')).rejects.toThrow()
  })
})
