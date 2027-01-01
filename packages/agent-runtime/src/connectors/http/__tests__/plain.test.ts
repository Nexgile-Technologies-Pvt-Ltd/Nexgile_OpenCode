/** One request as a schedule says it (STP-6, #2174), against a server that sends every byte that a test writes down. */
import { $ } from 'bun'
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import { endedCertificate } from '../../../testing/ended-certificate.ts'
import { answer, callOf, closedPort, connected, openWire, type SeenRequest, type WireServer } from './world.ts'

let wire: WireServer | null = null
afterEach(async () => {
  await wire?.close()
  wire = null
})

const SECRET = 'made-up-stock-9f2kd83jx7'
const KEY = 'run-1'
interface Said {
  method?: string
  within?: number
  keyHeader?: string
  body?: string
  from?: number
  to?: number
  contains?: string
  headers?: Record<string, string>
}
async function called(reply: Parameters<typeof openWire>[0] | Uint8Array | string, path = '/stock/export', { method = 'POST', within = 5, keyHeader, body, from = 200, to = 299, contains, headers = {} }: Said = {}, settings: JsonObject = {}): Promise<ToolOutcome> {
  wire ??= await openWire(typeof reply === 'function' ? reply : () => reply)
  const { connector } = connected({ url: `${wire.url}/base`, sign_in: { header: 'X-Api-Key' }, ...settings } as never, SECRET)
  const changes = method !== 'GET' && method !== 'HEAD'
  const input = { method, path, headers: Object.entries(headers).map(([name, value]) => ({ name, value })), ...(body !== undefined && { body }), good_from: from, good_to: to, ...(contains !== undefined && { contains }) }
  const operation: JsonObject = { plain: { within }, ...(changes && { key_sent_as: keyHeader === undefined ? 'none' : { header: keyHeader } }) }
  return connector[changes ? 'write' : 'read'](callOf(operation, input, { ...(changes && keyHeader !== undefined && { key: KEY, attemptId: 'a-1' }), timeoutMs: within * 1000 }))
}
const only = (): SeenRequest => {
  expect(wire!.seen).toHaveLength(1)
  return wire!.seen[0]!
}

describe('a plain call', () => {
  test('sends what it says and nothing else, with the sign-in of the connection', async () => {
    const outcome = await called(answer(204), '/stock/export?day=2027-03-01&place=M%C3%BCnchen', { body: '{"day":"2027-03-01"}', headers: { 'X-Department': 'Lager' } })
    expect(outcome).toMatchObject({ kind: 'done', output: { status: 204, took_ms: expect.any(Number) }, heard: { status: 204, begins: null, isCut: false } })
    const { line, headers, body } = only()
    expect([line, body]).toEqual(['POST /base/stock/export?day=2027-03-01&place=M%C3%BCnchen HTTP/1.1', '{"day":"2027-03-01"}'])
    expect(headers).toMatchObject({ 'x-api-key': SECRET, 'x-department': 'Lager', 'content-type': 'application/json' })
    expect(headers).not.toHaveProperty('idempotency-key')
  })

  test('writes umlauts in a path as every browser does', async () => {
    await called(answer(200, '{}'), '/lager/größe?ort=Köln', { method: 'GET' })
    expect(only().line).toBe('GET /base/lager/gr%C3%B6%C3%9Fe?ort=K%C3%B6ln HTTP/1.1')
  })

  test('sends its key when the service can get it twice, and else none', async () => {
    await called(answer(200, '{}'), '/x', { keyHeader: 'Idempotency-Key', body: 'plain words' })
    expect(only().headers).toMatchObject({ 'idempotency-key': KEY, 'content-type': 'text/plain; charset=utf-8' })
  })

  test('works with every method, and a HEAD has no text', async () => {
    for (const method of ['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE']) expect(await called(({ line }) => (line.startsWith('HEAD') ? 'HTTP/1.1 200 OK\r\ncontent-length: 12\r\n\r\n' : answer(200, '{"a":1}')), '/x', { method })).toMatchObject({ kind: 'done', heard: { status: 200, begins: method === 'HEAD' ? null : '{"a":1}' } })
    expect(wire!.seen.map(({ line }) => line.split(' ')[0])).toEqual(['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE'])
  })

  test('shows the beginning of an answer, without what is secret in it', async () => {
    const outcome = await called(answer(200, JSON.stringify({ token: 'tok_made_up_91bd72', note: `the key is ${SECRET}`, exported: 12 })), '/x', { method: 'GET' })
    expect(outcome).toMatchObject({ heard: { begins: '{"token":"•••","note":"the key is •••","exported":12}' } })
    expect(JSON.stringify(outcome)).not.toMatch(/tok_made_up|9f2kd83jx7/)
  })
})

describe('an answer that is not the expected one', () => {
  test('is a mistake that a person looks at when it changed something, and only a failure when it reads', async () => {
    expect(await called(answer(200, '{"state":"queued"}'), '/x', { from: 204, to: 204 })).toMatchObject({ kind: 'not_known', code: 'unexpected_answer', heard: { status: 200, begins: '{"state":"queued"}' } })
    wire!.seen.length = 0
    const outcome = await called('', '/x', { method: 'GET', from: 204, to: 204 })
    expect(outcome).toMatchObject({ kind: 'refused', code: 'unexpected_answer' })
    // whoever sees the run and is no operator reads nothing of the answer
    expect((outcome as { message: string }).message).toContain('answered with the status 200, and 204 is expected')
    expect((outcome as { message: string }).message).not.toContain('queued')
  })

  test('is one without the words that belong in it', async () => {
    let said = ''
    const words = async (text: string, contains: string) => {
      said = text
      return (await called(() => answer(200, said), '/x', { method: 'GET', contains })).kind
    }
    expect([await words('{"state":"done"}', '"done"'), await words('{"state":"failed"}', '"done"'), await words('Gr\u00fc\u00dfe aus K\u00f6ln', 'Köln'), await words('', 'x')]).toEqual(['done', 'refused', 'done', 'refused'])
  })

  test('says by its status whether it happened', async () => {
    const codes: Array<[number, string, string]> = []
    let status = 0
    for (status of [400, 401, 403, 404, 409, 422, 429, 500, 503]) {
      const outcome = (await called(() => answer(status, '{"error":"no"}'), '/x')) as { kind: string; code: string }
      codes.push([status, outcome.kind, outcome.code])
    }
    expect(codes.map(([status, kind]) => `${status} ${kind}`)).toEqual(['400 refused', '401 refused', '403 refused', '404 refused', '409 refused', '422 refused', '429 refused', '500 not_known', '503 not_known'])
  })

  test('is tried again without a person when the service can get the call twice', async () => {
    const outcome = await called(answer(503, 'Service Unavailable', { 'content-type': 'text/plain' }), '/x', { keyHeader: 'Idempotency-Key' })
    expect(outcome).toMatchObject({ kind: 'refused', heard: { status: 503, begins: 'Service Unavailable' } })
    expect((outcome as { message: string }).message).toContain('may go out again with the same key')
  })

  test('can be another one than 200 to 299, when the schedule says so', async () => {
    expect(await called(answer(409, '{"error":"done already"}'), '/x', { from: 200, to: 409 })).toMatchObject({ kind: 'done', output: { status: 409 } })
  })
})

describe('a corner', () => {
  test('200 MB: only the beginning is fetched', async () => {
    let sent = 0
    const part = Buffer.alloc(1_000_000, 'x')
    const outcome = await called(async (_, socket) => {
      socket.write(`HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ncontent-length: 200000000\r\n\r\n`)
      for (; sent < 200 && !socket.destroyed; sent++) if (!socket.write(part)) await new Promise<void>((resolve) => void (socket.once('drain', resolve), socket.once('close', () => resolve())))
    }, '/export', { method: 'GET' })
    expect(outcome).toMatchObject({ kind: 'done', heard: { status: 200, isCut: true } })
    expect((outcome as { heard: { begins: string } }).heard.begins.length).toBeLessThanOrEqual(500)
    expect(sent).toBeLessThan(40)
  })

  test('no answer: it ends after its time, and what arrived before stands in the history', async () => {
    const begun = performance.now()
    const none = await called(() => undefined, '/x', { within: 1 })
    expect(none).toMatchObject({ kind: 'not_known', code: expect.any(String) })
    expect(none).not.toHaveProperty('heard')
    await wire!.close()
    wire = null
    const half = await called((_, socket) => void socket.write('HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ncontent-length: 100\r\n\r\nit begins'), '/x', { within: 1, method: 'GET' })
    expect(half).toMatchObject({ kind: 'not_known', code: 'timeout', heard: { status: 200, begins: 'it begins', isCut: true } })
    expect(performance.now() - begun).toBeLessThan(6000)
  })

  test('nobody listens: nothing has happened, and there is nothing to show', async () => {
    const outcome = await called('', '/x', {}, { url: `http://127.0.0.1:${await closedPort()}` })
    expect(outcome).toMatchObject({ kind: 'not_sent' })
    expect(outcome).not.toHaveProperty('heard')
  })

  test('a certificate that has run out: nothing is sent, and the history says why', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'old-certificate-'))
    const at = (name: string) => join(folder, name)
    await $`openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj /CN=127.0.0.1 -keyout ${at('key.pem')} -out ${at('asked.pem')}`.quiet()
    endedCertificate({ asked: at('asked.pem'), key: at('key.pem'), out: at('old.pem') })
    let asked = 0
    using server = Bun.serve({ port: 0, hostname: '127.0.0.1', tls: { cert: Bun.file(at('old.pem')), key: Bun.file(at('key.pem')) }, fetch: () => (asked++, new Response('no')) })
    const outcome = await called('', '/x', {}, { url: `https://127.0.0.1:${server.port}` })
    rmSync(folder, { recursive: true })
    expect(outcome).toMatchObject({ kind: 'not_sent', code: 'not_trusted', message: expect.stringContaining('CERT_HAS_EXPIRED') })
    expect(asked).toBe(0)
  })

  test('an answer that is no text, or in signs of long ago', async () => {
    expect(await called(answer(200, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]), { 'content-type': 'image/png' }), '/x', { method: 'GET' })).toMatchObject({ kind: 'done', heard: { begins: null } })
    await wire!.close()
    wire = null
    expect(await called(answer(200, Buffer.from('Gr\u00fc\u00dfe', 'latin1'), { 'content-type': 'text/plain; charset=iso-8859-1' }), '/x', { method: 'GET' })).toMatchObject({ kind: 'done', heard: { begins: 'Grüße' } })
    await wire!.close()
    wire = null
    expect(await called(answer(200, 'x', { 'content-type': 'text/plain; charset=made-up-9' }), '/x', { method: 'GET' })).toMatchObject({ kind: 'done', heard: { begins: null } })
  })

  test('a path that a rule of the area has changed never leads out of the address', async () => {
    for (const path of ['/../admin', '/%2e%2e/admin', '//elsewhere.example.com/x', 'https://elsewhere.example.com', '/a/..%2f..%2fb', '/a#b', 'x']) {
      const outcome = await called(answer(200), path)
      if (path !== '//elsewhere.example.com/x') expect(outcome).toMatchObject({ kind: 'not_sent', code: 'bad_input' })
    }
    // two slashes stay behind the address of the connection
    expect(wire?.seen.map(({ line }) => line) ?? []).toEqual(wire ? ['POST /base//elsewhere.example.com/x HTTP/1.1'] : [])
  })

  test('a redirect: to another host nothing goes, neither the call nor its secret', async () => {
    const other = await openWire(() => answer(200, '{}'))
    try {
      for (const status of [301, 302, 303, 307, 308]) {
        for (const method of ['GET', 'POST']) expect((await called(() => `HTTP/1.1 ${status} Moved\r\nlocation: ${other.url}/x\r\ncontent-length: 0\r\n\r\n`, '/x', { method })).kind).not.toBe('done')
        await wire!.close()
        wire = null
      }
      expect(other.seen).toEqual([])
    } finally {
      await other.close()
    }
  })
})
