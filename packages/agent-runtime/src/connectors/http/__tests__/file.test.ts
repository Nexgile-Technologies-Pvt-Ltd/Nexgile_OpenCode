/** Files by their address: which addresses are asked at all, with which sign-in, and what comes of a line that breaks. */
import { afterEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../contracts/index.ts'
import { nameIn } from '../file.ts'
import { type ComingFile, createFileFetcher, isBelow } from '../index.ts'
import { closedPort, openWire, type WireServer } from './world.ts'

const open: WireServer[] = []
const wire = async (...args: Parameters<typeof openWire>): Promise<WireServer> => { const server = await openWire(...args); open.push(server); return server }
afterEach(async () => { for (const server of open.splice(0)) await server.close() })

const answer = (body: string, more = ''): string => `HTTP/1.1 200 OK\r\ncontent-type: application/pdf\r\n${more}content-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`

/** What came of it: the outcome, and each file as it was taken. */
async function fetched(settings: JsonObject, address: string, secret: string | null = null) {
  const taken: Array<Pick<ComingFile, 'name' | 'type' | 'size'> & { text: string }> = []
  const fetchFile = createFileFetcher({ connectionOf: async (areaId, name) => (areaId === 'finance' && name === 'archive' ? { settings: { sign_in: 'none', ...settings }, secret } : null) })
  const result = await fetchFile({ areaId: 'finance', connection: 'archive', address }, async ({ name, type, size, bytes }) => {
    const one = { name, type, size, text: '' }
    taken.push(one)
    for await (const part of bytes) one.text += new TextDecoder().decode(part)
  })
  return { result, taken }
}

describe('which addresses lie below that of a connection', () => {
  const base = 'https://files.example.com/invoices'
  test('those in its folder', () => {
    for (const address of ['https://files.example.com/invoices/a.pdf', 'https://FILES.example.com:443/invoices/2026/a%20b.pdf?key=1#page', 'https://files.example.com/invoices/a..b/c', 'https://files.example.com/invoices/x/../a.pdf', 'https://files.example.com/invoices/2026%2F12%2Fa.pdf']) expect([address, isBelow(base, address)]).toEqual([address, true])
    expect(isBelow('https://files.example.com', 'https://files.example.com/a')).toBe(true)
    expect(isBelow('https://files.example.com/invoices/', 'https://files.example.com/invoices/a')).toBe(true)
  })
  test('and none that only looks like one', () => {
    for (const address of [
      '', 'a.pdf', '/invoices/a.pdf', 'file:///etc/passwd', 'data:text/plain,x', 'javascript:1', 'ftp://files.example.com/invoices/a',
      'http://files.example.com/invoices/a.pdf', 'https://files.example.com:8443/invoices/a.pdf', 'https://files.example.com.evil.test/invoices/a', 'https://evil.test/https://files.example.com/invoices/a',
      'https://files.example.com@evil.test/invoices/a', 'https://name:word@files.example.com/invoices/a', 'https://files.example.com\\@evil.test/invoices/a',
      'https://files.example.com/invoices', 'https://files.example.com/invoices-old/a.pdf', 'https://files.example.com/invoices/../salaries/a.pdf', 'https://files.example.com/invoices/%2e%2e/salaries/a.pdf',
      'https://files.example.com/invoices/..%2fsalaries%2fa.pdf', 'https://files.example.com/invoices/x/..%2f..%2fsalaries', 'https://files.example.com/invoices/..%5csalaries', 'https://files.example.com/invoices/%zz',
    ]) expect([address, isBelow(base, address)]).toEqual([address, false])
    expect(isBelow('no address', 'no address')).toBe(false)
  })
})

describe('a file by its address', () => {
  test('comes with the sign-in of the connection, and is not packed on its way', async () => {
    const { url, seen } = await wire(() => answer('%PDF-1.7', `content-disposition: attachment; filename="A 17.pdf"\r\n`))
    const { result, taken } = await fetched({ url: `${url}/invoices`, sign_in: { header: 'X-Api-Key' } }, `${url}/invoices/A-17?version=2`, 'key-1')
    expect(result).toEqual({ ok: true })
    expect(taken).toEqual([{ name: 'A 17.pdf', type: 'application/pdf', size: 8, text: '%PDF-1.7' }])
    expect(seen).toMatchObject([{ line: 'GET /invoices/A-17?version=2 HTTP/1.1', headers: { 'x-api-key': 'key-1', 'accept-encoding': 'identity' } }])
  })

  test('from another place is not asked for, and the sign-in goes nowhere', async () => {
    const [own, other] = [await wire(() => answer('own')), await wire(() => answer('other'))]
    expect((await fetched({ url: `${own.url}/invoices`, sign_in: 'bearer' }, `${other.url}/invoices/a`, 'key-1')).result).toMatchObject({ ok: false, code: 'other_address', mayPass: false })
    const moves = await wire(() => `HTTP/1.1 302 Found\r\nlocation: ${other.url}/a\r\ncontent-length: 0\r\n\r\n`)
    expect(await fetched({ url: moves.url, sign_in: 'bearer' }, `${moves.url}/a`, 'key-1')).toMatchObject({ result: { ok: false, code: 'redirected', mayPass: false }, taken: [] })
    expect([own.seen, other.seen]).toEqual([[], []])
  })

  test('whose size is not said, or is that of the packed one, says none', async () => {
    const chunked = await wire(() => 'HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n')
    expect((await fetched({ url: chunked.url }, `${chunked.url}/a`)).taken).toEqual([{ name: null, type: null, size: null, text: 'abcde' }])
    const packed = Bun.gzipSync(new TextEncoder().encode('abcde'))
    const gzip = await wire(() => new Uint8Array(Buffer.concat([Buffer.from(`HTTP/1.1 200 OK\r\ncontent-encoding: gzip\r\ncontent-length: ${packed.length}\r\n\r\n`), packed])))
    expect((await fetched({ url: gzip.url }, `${gzip.url}/a`)).taken).toMatchObject([{ size: null, text: 'abcde' }])
  })

  test('is asked for again when the line breaks in the middle, and when the system is away for a moment', async () => {
    const breaks = await wire((_, socket, count) => {
      if (count > 1) return answer('whole')
      socket.write('HTTP/1.1 200 OK\r\ncontent-length: 5\r\n\r\nwh')
      setTimeout(() => socket.destroy(), 20)
    })
    const { result, taken } = await fetched({ url: breaks.url }, `${breaks.url}/a`)
    expect(result).toEqual({ ok: true })
    expect(taken.at(-1)!.text).toBe('whole')
    expect(taken.length).toBeGreaterThan(1)
    const busy = await wire((_, __, count) => (count > 1 ? answer('whole') : 'HTTP/1.1 503 Service Unavailable\r\ncontent-length: 0\r\n\r\n'))
    expect((await fetched({ url: busy.url }, `${busy.url}/a`)).taken).toMatchObject([{ text: 'whole' }])
  })

  test('that does not come says whether it may come in a moment', async () => {
    const says = async (head: string) => {
      const { url } = await wire(() => `HTTP/1.1 ${head}\r\ncontent-length: 0\r\n\r\n`)
      return (await fetched({ url, sign_in: 'bearer' }, `${url}/a`, 'key-1')).result
    }
    expect(await says('404 Not Found')).toMatchObject({ code: 'not_found', mayPass: false })
    expect(await says('403 Forbidden')).toMatchObject({ code: 'not_allowed', mayPass: false })
    expect(await says('500 Internal Server Error')).toMatchObject({ mayPass: true })
    const nobody = `http://127.0.0.1:${await closedPort()}`
    expect((await fetched({ url: nobody }, `${nobody}/a`)).result).toMatchObject({ code: 'not_reachable', mayPass: true })
  })
})

test('the name that a system gives to a file', () => {
  expect(nameIn(null)).toBeNull()
  expect(nameIn('inline')).toBeNull()
  expect(nameIn('attachment; filename=a.pdf')).toBe('a.pdf')
  expect(nameIn('attachment; filename="a \\"b\\".pdf"')).toBe('a "b".pdf')
  expect(nameIn(`attachment; filename="Rechnung.pdf"; filename*=UTF-8''Rechnung%20f%C3%BCr%20Ada.pdf`)).toBe('Rechnung für Ada.pdf')
  expect(nameIn(`attachment; filename="Rechnung.pdf"; filename*=UTF-8''%zz`)).toBe('Rechnung.pdf')
})
