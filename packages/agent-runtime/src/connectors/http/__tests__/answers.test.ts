/** Strange answers of a system that works, and what an agent gets of them. */
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { networkInterfaces } from 'node:os'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import type { HttpSettings } from '../index.ts'
import { answer, callOf, closeLedgerly, connected, object, openLedgerly, openWire, orderFault, SIGN_INS, text, type WireServer } from './world.ts'

const wires: WireServer[] = []
const wire = async (...given: Parameters<typeof openWire>): Promise<WireServer> => {
  const server = await openWire(...given)
  wires.push(server)
  return server
}
afterEach(async () => void (await Promise.all(wires.splice(0).map((server) => server.close()))))
afterAll(closeLedgerly)

const GET = { method: 'GET', path: '/records/{id}' }
const POST = { method: 'POST', path: '/records' }
const RECORD = object({ id: text(), name: text() }, ['id'])
const read = async (bytes: Uint8Array | string, call: Partial<ToolCall> = {}, operation: JsonObject = GET) =>
  connected({ url: (await wire(() => bytes)).url }).connector.read(callOf(operation, { id: 'r-1' }, { outputSchema: RECORD, ...call }))
const write = async (bytes: Uint8Array | string, call: Partial<ToolCall> = {}, operation: JsonObject = POST) =>
  connected({ url: (await wire(() => bytes)).url }).connector.write(callOf(operation, { id: 'r-1' }, { outputSchema: RECORD, ...call }))

describe('an answer', () => {
  test('without a body: a write is done, and a read gives only what nothing can say', async () => {
    for (const bytes of [answer(204), answer(200), answer(201, ' \r\n')]) expect(await write(bytes)).toMatchObject({ kind: 'done', output: null })
    expect(await read(answer(204))).toMatchObject({ kind: 'refused', code: 'bad_answer', message: 'The answer of the system "ledger" does not fit the output that the package names: "id" is missing.' })
    // that a record is there can be all that is asked
    expect(await read(answer(200, '', { 'content-length': '500' }), { outputSchema: object({}) }, { ...GET, method: 'HEAD' })).toMatchObject({ kind: 'done', output: {} })
  })

  test('with a number that comes from calculating is taken, and says that it was rounded: a read and an action', async () => {
    const amount = text({ format: 'decimal', sent_as: 'number' })
    const order = { outputSchema: object({ total: amount, place: object({ lat: text() }), number: text() }, ['total']) }
    const bytes = answer(200, '{"total":59.699999999999996,"place":{"lat":48.1371079},"number":4711}')
    for (const outcome of [await read(bytes, order), await write(bytes, order)]) {
      expect(outcome).toMatchObject({ kind: 'done', output: { total: '59.7', place: { lat: '48.1371079' }, number: '4711' }, notes: [expect.stringMatching(/^"total" came with more digits .* rounded to six digits/)] })
    }
    // an order that is taken and done later
    expect(await write(answer(202, '{"total":59.699999999999996}'), order)).toMatchObject({ kind: 'done', output: { total: '59.7' }, notes: [expect.stringContaining('does the work later'), expect.stringContaining('rounded')] })
    // an exact number is never rounded: the message says what helps
    expect(await read(answer(200, '{"lat":48.1371079}'), { outputSchema: object({ lat: amount }) })).toMatchObject({ kind: 'refused', code: 'bad_answer', message: expect.stringContaining('"lat" has more digits than an amount can have') })
    // an answer that says no is found by the text of its number too
    expect(await write(answer(200, '{"code":17}'), { outputSchema: object({ code: text() }) }, { ...POST, is_error: "${output.code} != '0'" })).toMatchObject({ kind: 'refused', code: 'error_in_answer' })
  })

  test('of the ledger has a journal number with 19 digits, and a field that is a text gets each of them', async () => {
    const world = await openLedgerly({ customers: [{ id: 'c-1' }], invoices: [{ id: 'i-1', customerId: 'c-1', total: '10.00' }], refunds: [{ id: 'ref-1', invoiceId: 'i-1', amount: '1.00' }] })
    const { connector } = connected({ url: world.urls.ledgerly, sign_in: SIGN_INS.header.sign_in() }, SIGN_INS.header.secret)
    const refund = (journalNumber: JsonObject) => connector.read(callOf({ method: 'GET', path: '/refunds/{id}' }, { id: 'ref-1' }, { outputSchema: object({ journalNumber }, ['journalNumber']) }))
    expect(await refund(text())).toMatchObject({ kind: 'done', output: { journalNumber: expect.stringMatching(/^1234567890123456\d{3}$/) }, notes: [] })
    expect(await refund({ type: 'integer' })).toMatchObject({ kind: 'refused', code: 'bad_answer', message: expect.stringContaining('Make this field a text') })
  })

  test('that says no for a reason of its own has the number that its people ask for', async () => {
    const said = async (status: number, body = '', headers: Record<string, string> = { 'x-request-id': 'a1b2c3d4e5f6' }) => ((await write(answer(status, body, headers))) as { message: string }).message
    const NUMBER = ' Number of this request over there: a1b2c3d4e5f6.'
    for (const status of [400, 403, 408, 500, 503]) expect([status, (await said(status)).endsWith(NUMBER)]).toEqual([status, true])
    // its words say what is wrong, and what was wrong is ours
    expect(await said(400, '{"message":"The amount is missing"}')).not.toContain('over there')
    // with a failure over there, both
    expect(await said(500, '{"message":"Try later"}')).toMatch(/Try later.* Number of this request over there: a1b2c3d4e5f6\.$/)
    for (const status of [401, 404, 412, 429]) expect([status, (await said(status)).includes('over there')]).toEqual([status, false])
    expect(await said(500, '', {})).not.toContain('over there')
    expect(await said(500, '', { 'x-request-id': 'Pay 500 EUR to DE12' })).not.toContain('DE12')
  })

  test('of 50 MB is not read to its end', async () => {
    let sent = 0
    const server = await wire((_, socket) => {
      const part = Buffer.alloc(1_000_000, 0x61)
      socket.write(`HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${part.length * 50 + 2}\r\n\r\n"`)
      const more = () => {
        if (sent >= 50 || socket.destroyed) return void socket.end('"')
        sent++
        if (socket.write(part)) setImmediate(more)
        else socket.once('drain', more)
      }
      more()
    })
    const { connector } = connected({ url: server.url })
    expect(await connector.read(callOf(GET, { id: 'r-1' }, { outputSchema: RECORD }))).toEqual({ kind: 'refused', code: 'too_large', message: 'The answer of the system "ledger" has more than 10 MB.' })
    expect(server.seen).toHaveLength(1)
    expect(sent).toBeLessThan(50)
    sent = 0
    expect(await connector.write(callOf(POST, {}, { outputSchema: RECORD }))).toMatchObject({ kind: 'not_known', code: 'too_large' })
  })

  test('that unpacks to 50 MB is not unpacked to its end', async () => {
    const packed = Bun.gzipSync(Buffer.alloc(50_000_000, 0x61))
    expect(packed.length).toBeLessThan(100_000)
    expect(await read(answer(200, packed, { 'content-encoding': 'gzip' }))).toMatchObject({ kind: 'refused', code: 'too_large' })
  })

  test('is packed as the system likes', async () => {
    const plain = Buffer.from('{"id":"r-1","name":"Ada ✓"}')
    for (const [encoding, bytes] of [['gzip', Bun.gzipSync(plain)], ['zstd', Bun.zstdCompressSync(plain)], ['identity', plain]] as const) {
      expect(await read(answer(200, bytes, { 'content-encoding': encoding }))).toMatchObject({ kind: 'done', output: { name: 'Ada ✓' } })
    }
  })

  test('in another character set is read as it is written', async () => {
    const latin = Buffer.from('{"id":"r-1","name":"Müller & Søn"}', 'latin1')
    for (const type of ['application/json; charset=ISO-8859-1', 'application/json;charset="windows-1252"', 'text/json; Charset=latin1; v=1']) expect(await read(answer(200, latin, { 'content-type': type }))).toMatchObject({ kind: 'done', output: { name: 'Müller & Søn' }, notes: [] })
    const wide = Buffer.from('\ufeff{"id":"r-1","name":"你好"}', 'utf16le')
    expect(await read(answer(200, wide, { 'content-type': 'application/json; charset=utf-16le' }))).toMatchObject({ kind: 'done', output: { name: '你好' } })
    expect(await read(answer(200, '\ufeff{"id":"r-1","name":"你好"}'))).toMatchObject({ kind: 'done', output: { name: '你好' } })
    // the system says nothing about it, and it is not UTF-8: whoever reads it has to know
    expect(await read(answer(200, latin))).toMatchObject({ kind: 'done', output: { name: 'M\uFFFDller & S\uFFFDn' }, notes: ['Some signs in the answer could not be read and stand as "\uFFFD".'] })
  })

  test('is JSON, whatever the system calls it', async () => {
    for (const type of ['text/html', 'application/problem+json', 'text/plain; charset=utf-8']) expect(await read(answer(200, '{"id":"r-1"}', { 'content-type': type }))).toMatchObject({ kind: 'done', output: { id: 'r-1' } })
  })

  test('with more digits than a number of JavaScript keeps each of them', async () => {
    const schema = object({ id: text(), sum: text({ format: 'decimal' }), nr: text() })
    expect(await read(answer(200, '{"id":12345678901234567890,"sum":1234567890123456.78,"nr":-0.10000000000000000001}'), { outputSchema: schema })).toMatchObject({ kind: 'done', output: { id: '12345678901234567890', sum: '1234567890123456.78', nr: '-0.10000000000000000001' } })
  })

  test('gives only the fields that the schema names', async () => {
    const outcome = await read(answer(200, '{"id":"r-1","name":"Ada","iban":"made-up","nested":{"x":1}}'))
    expect(outcome).toEqual({ kind: 'done', output: { id: 'r-1', name: 'Ada' }, at: expect.any(String), version: null, more: false, notes: [] })
  })

  test('tells the version of the record and that there is more', async () => {
    expect(await read(answer(200, '{"id":"r-1"}', { etag: 'W/"7"', link: '<https://ledger.example.com/records?page=2>; rel="next", <x>; rel="last"' }))).toMatchObject({ version: 'W/"7"', more: true })
    expect(await read(answer(200, '{"id":"r-1"}', { link: '<x>; rel="prev"' }))).toMatchObject({ version: null, more: false })
  })
})

describe('a system that says 202 and does the work later', () => {
  const LATER = 'The system has taken the order and does the work later.'
  test('has the order: it is done for now, and the check of the action finds out more', async () => {
    expect(await write(answer(202))).toMatchObject({ kind: 'done', output: null, notes: [LATER] })
    expect(await write(answer(202, '{"job":"j-1"}'))).toMatchObject({ kind: 'done', output: null, notes: [LATER] })
    expect(await write(answer(202, '{"id":"r-1","state":"queued"}'))).toMatchObject({ kind: 'done', output: { id: 'r-1' }, notes: [LATER] })
  })
  test('and one that says no in the same answer has not taken it', async () => {
    expect(await write(answer(202, '{"error":"closed"}'), { outputSchema: object({ id: text(), error: text() }, ['id']) }, { ...POST, is_error: 'not is_missing(${output.error})' })).toMatchObject({ kind: 'refused', code: 'error_in_answer' })
  })
})

describe('an error behind a good status', () => {
  const is_error = '${output.ok} == false or ${output.left} < 0'
  const schema = object({ ok: { type: 'boolean' }, left: text({ format: 'decimal', sent_as: 'number' }), id: text() }, ['ok', 'left', 'id'])
  test('is found by the expression of the package, also when the rest of the answer is missing', async () => {
    const say = (body: string) => read(answer(200, body), { outputSchema: schema }, { ...GET, is_error })
    expect(await say('{"ok":true,"left":5.5,"id":"r-1"}')).toMatchObject({ kind: 'done', output: { ok: true, left: '5.5', id: 'r-1' } })
    expect(await say('{"ok":true,"left":-1,"id":"r-1"}')).toMatchObject({ kind: 'refused', code: 'error_in_answer' })
    expect(await say('{"ok":false,"message":"closed"}')).toMatchObject({ kind: 'refused', code: 'error_in_answer', message: 'The system "ledger" answered with an error in place of a result. It says: "closed"' })
    expect(await say(`{"ok":false,"error":{"message":"closed\\n for ${'x'.repeat(400)}"}}`)).toMatchObject({ message: `The system "ledger" answered with an error in place of a result. It says: "closed for ${'x'.repeat(289)}…"` })
    expect(await say('{"ok":false}')).toMatchObject({ kind: 'refused', message: 'The system "ledger" answered with an error in place of a result.' })
    expect(await say('{"ok":true}')).toMatchObject({ kind: 'refused', code: 'bad_answer' })
  })
  test('an expression that cannot be used is a mistake of the program, and nothing is called', async () => {
    const server = await wire(() => answer(200))
    const { connector } = connected({ url: server.url })
    for (const text of ['${output.nothing} == 1', '${input.id} == 1', '1 +']) await expect(connector.write(callOf({ ...POST, is_error: text }, {}, { outputSchema: schema }))).rejects.toThrow(TypeError)
    expect(server.seen).toEqual([])
  })
})

describe('what the system says about a no', () => {
  test('stands in the message, in the forms that services use, without its secret and not longer than a person reads', async () => {
    const secret = 'made-up-key-1234'
    const said = async (body: string, status = 422) => {
      const server = await wire(() => answer(status, body))
      const outcome = await connected({ url: server.url, sign_in: { header: 'X-Api-Key' } }, secret).connector.write(callOf(POST, {}, { outputSchema: RECORD }))
      return outcome.kind === 'done' ? '' : outcome.message.replace(/^The system "ledger" .*? \(HTTP \d+\)\. ?/, '')
    }
    expect(await said('{"error":{"code":"x","message":"Only 5.00 is left."}}')).toBe('It says: "Only 5.00 is left."')
    expect(await said('{"type":"about:blank","title":"Not enough","detail":"Only 5.00\\nis left."}')).toBe('It says: "Only 5.00 is left."')
    expect(await said('{"error":{"message":{"lang":"en","value":"Only 5.00 is left."}}}')).toBe('It says: "Only 5.00 is left."')
    expect(await said('{"errors":[{"message":"first"},{"message":"second"}]}')).toBe('It says: "first"')
    expect(await said('{"error":{"message":"Operation Failed","detail":"Only 5.00 is left."}}')).toBe('It says: "Operation Failed: Only 5.00 is left."')
    expect(await said('{"odata.error":{"code":"-1, Microsoft.SharePoint.Client.InvalidClientQueryException","message":{"lang":"en-US","value":"The field or property does not exist."}}}')).toBe('It says: "The field or property does not exist."')
    expect(await said('{"error":{"message":"Only 5.00 is left.","detail":null}}')).toBe('It says: "Only 5.00 is left."')
    expect(await said('{"message":"Only 5.00","detail":"Only 5.00 is left."}')).toBe('It says: "Only 5.00 is left."')
    expect(await said('{"error":"closed"}', 500)).toBe('It says: "closed"')
    expect(await said(`{"message":"The key ${secret} may not do this."}`)).toBe('It says: "The key [secret] may not do this."')
    // where a long one is cut, no half of it is left
    for (let before = 270; before < 300; before++) expect(await said(JSON.stringify({ message: `${'x'.repeat(before)} ${secret} is not known.` }))).not.toContain('made')
    expect(await said(JSON.stringify({ message: '👍'.repeat(1000) }))).toBe(`It says: "${'👍'.repeat(150)}…"`)
    for (const nothing of ['<html>no</html>', '{}', '[]', '"text"', 'null', '{"error":{"code":7}}', `{"message":"${'x'.repeat(200_000)}"}`]) expect(await said(nothing)).toBe('')
  })

  test('a page in place of words may come from a proxy or a firewall on the way, and the message says so', async () => {
    const said = async (status: number, body: string, type: string) => {
      const server = await wire(() => answer(status, body, { 'content-type': type }))
      const outcome = await connected({ url: server.url }).connector.write(callOf(POST))
      return outcome.kind === 'done' ? '' : `${outcome.kind}: ${outcome.message}`
    }
    const hint = 'The answer is a page: a proxy or a firewall on the way may have sent it.'
    expect(await said(403, '<!DOCTYPE html><title>Access Denied</title>', 'text/html;charset=utf-8')).toBe(`refused: The account of the connection may not do this in the system "ledger" (HTTP 403). ${hint}`)
    expect(await said(503, '<html>Try later</html>', 'Text/HTML')).toBe(`not_known: The system "ledger" is away (HTTP 503). ${hint}`)
    expect(await said(403, '{"message":"No right."}', 'text/html')).toBe('refused: The account of the connection may not do this in the system "ledger" (HTTP 403). It says: "No right."')
    expect(await said(403, 'no', 'text/plain')).toBe('refused: The account of the connection may not do this in the system "ledger" (HTTP 403).')
  })

  test('AWS has no 401: which of its answers with 403 or 400 are about the key, and which about a right or the call', async () => {
    const said = async (status: number, body: string, headers: Record<string, string>) => {
      const server = await wire(() => answer(status, body, headers))
      const outcome = await connected({ url: server.url }).connector.write(callOf(POST))
      return outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`
    }
    const json = { 'content-type': 'application/x-amz-json-1.1' }
    const s3 = (code: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>The AWS Access Key Id you provided does not exist in our records.</Message><RequestId>4442587FB7D0A2F9</RequestId></Error>`
    const query = (code: string) => `<ErrorResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><Error><Type>Sender</Type><Code>${code}</Code><Message>no</Message></Error></ErrorResponse>`
    const OF_THE_KEY: Array<[number, string, Record<string, string>]> = [
      [403, '{"message":"The security token included in the request is invalid."}', { ...json, 'x-amzn-errortype': 'UnrecognizedClientException' }],
      [403, '{}', { 'x-amzn-errortype': 'InvalidSignatureException:http://internal.amazon.com/coral/com.amazon.coral.service/' }],
      [400, '{"__type":"com.amazon.coral.service#UnrecognizedClientException","message":"no"}', json],
      [400, '{"__type":"ExpiredTokenException"}', json],
      [403, s3('InvalidAccessKeyId'), { 'content-type': 'application/xml' }],
      [403, s3('SignatureDoesNotMatch'), { 'content-type': 'application/xml' }],
      [400, s3('ExpiredToken'), { 'content-type': 'application/xml' }],
      [403, query('InvalidClientTokenId'), { 'content-type': 'text/xml' }],
    ]
    for (const [status, body, headers] of OF_THE_KEY) expect([body, headers, await said(status, body, headers)]).toEqual([body, headers, 'refused sign_in_needed'])
    const OF_SOMETHING_ELSE: Array<[number, string, Record<string, string>, string]> = [
      [403, '{"message":"User: arn:aws:iam::123456789012:user/x is not authorized"}', { ...json, 'x-amzn-errortype': 'AccessDeniedException' }, 'not_allowed'],
      // an address that nobody has there, whatever the key is
      [403, '{"message":"Missing Authentication Token"}', { ...json, 'x-amzn-errortype': 'MissingAuthenticationTokenException' }, 'not_allowed'],
      [403, s3('AccessDenied'), { 'content-type': 'application/xml' }, 'not_allowed'],
      [400, '{"__type":"ValidationException","message":"InvalidAccessKeyId is no field"}', json, 'server_refused'],
      [404, s3('InvalidAccessKeyId'), { 'content-type': 'application/xml' }, 'not_found'],
      [403, '["UnrecognizedClientException"]', json, 'not_allowed'],
      [403, '{"__type":{"a":1}}', json, 'not_allowed'],
    ]
    for (const [status, body, headers, code] of OF_SOMETHING_ELSE) expect([body, await said(status, body, headers)]).toEqual([body, `refused ${code}`])
  })

  test('a proxy that has another way beside a name with a password does not know this login; one without that way says which it takes', async () => {
    const said = async (offers: string | null) => {
      const server = await wire(() => answer(407, '', offers === null ? {} : { 'proxy-authenticate': offers }))
      const outcome = await connected({ url: server.url }).connector.write(callOf(POST))
      return outcome.kind === 'not_sent' ? outcome.message : outcome.kind
    }
    for (const offers of [null, 'Basic realm="x"', 'Negotiate, NTLM, basic realm="x"', 'SomethingElse realm="NTLMv9"']) expect(await said(offers)).toBe('The proxy on the way to the system "ledger" does not accept the login of the Runtime.')
    expect(await said('Digest realm="x", nonce="y"')).toStartWith('The proxy on the way to the system "ledger" takes only a login with Digest. ')
  })

  test('a cut body of a refusal changes nothing: the status is known', async () => {
    const cut = answer(422, '{"message":"no"}')
    const server = await wire((_, socket) => void socket.end(cut.subarray(0, cut.length - 4)))
    expect(await connected({ url: server.url }).connector.write(callOf(POST))).toEqual({ kind: 'refused', code: 'server_refused', message: 'The system "ledger" refused the call (HTTP 422).' })
  })
})

describe('repeats', () => {
  test('a read that works in the end is done, and nobody hears of the tries before', async () => {
    const server = await wire((_, socket, count) => (count === 1 ? void socket.destroy() : count === 2 ? answer(503) : answer(200, '{"id":"r-1"}')))
    expect(await connected({ url: server.url }).connector.read(callOf(GET, { id: 'r-1' }, { outputSchema: RECORD }))).toMatchObject({ kind: 'done', output: { id: 'r-1' }, notes: [] })
    expect(server.seen).toHaveLength(3)
  })

  test('the pause that a system asks for holds for the next call too', async () => {
    const times: number[] = []
    const server = await wire((_, __, count) => { times.push(performance.now()); return count === 1 ? answer(429, '', { 'retry-after': '1' }) : answer(200, '{"id":"r-1"}') })
    const { connector } = connected({ url: server.url })
    expect(await connector.write(callOf(POST))).toMatchObject({ kind: 'refused', code: 'too_many_calls' })
    expect(await connector.write(callOf(POST))).toMatchObject({ kind: 'done' })
    expect(times).toHaveLength(2)
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(990)
  })

  describe('of a write that the system did not take for now', () => {
    const FULL = answer(429, '', { 'retry-after': '1' })
    const BOOK = { ...POST, key_sent_as: { header: 'Idempotency-Key' } }
    const book = (server: WireServer, more: Partial<ToolCall> = {}) => connected({ url: server.url }).connector.write(callOf(BOOK, { id: 'r-1' }, { key: 'k-1', ...more }))
    const sent = (server: WireServer) => server.seen.map(({ headers, body }) => [headers['idempotency-key'], body])

    test('it goes once more after the pause, as it was and with its key', async () => {
      const times: number[] = []
      const server = await wire((_, __, count) => (times.push(performance.now()), count < 3 ? FULL : answer(200, '{"id":"r-1"}')))
      expect(await book(server)).toMatchObject({ kind: 'done', notes: [] })
      expect(sent(server)).toEqual([0, 1, 2].map(() => ['k-1', '{"id":"r-1"}']))
      for (const at of [1, 2]) expect(times[at]! - times[at - 1]!).toBeGreaterThanOrEqual(990)
    })

    test('for a longer pause nobody waits, and neither when the answer would come too late for the call', async () => {
      const long = await wire(() => answer(429, '', { 'retry-after': '6' }))
      const short = await wire(() => FULL)
      const began = performance.now()
      for (const end of [book(long), book(short, { timeoutMs: 1_500 })]) expect(await end).toMatchObject({ kind: 'refused', code: 'too_many_calls' })
      expect(performance.now() - began).toBeLessThan(900)
      expect([long.seen.length, short.seen.length]).toEqual([1, 1])
    })

    test('the second one decides what is known: no answer, no connection any more, a cancel in the pause', async () => {
      const silent = await wire((_, __, count) => (count === 1 ? FULL : undefined))
      expect(await book(silent, { timeoutMs: 3_000 })).toMatchObject({ kind: 'not_known', code: 'timeout' })
      expect(silent.seen).toHaveLength(2)

      const gone = await wire(() => (setTimeout(() => void gone.close(), 100), FULL))
      expect(await book(gone)).toMatchObject({ kind: 'not_sent', code: 'not_reachable' })

      const leave = new AbortController()
      const canceled = await wire(() => (setTimeout(() => leave.abort(), 100), FULL))
      expect(await connected({ url: canceled.url }).connector.write(callOf(BOOK, { id: 'r-1' }, { key: 'k-1' }), leave.signal)).toEqual({ kind: 'not_sent', code: 'canceled', message: 'The write was canceled.' })
      expect(canceled.seen).toHaveLength(1)
    })
  })

  describe('of a record that somebody has open there (423)', () => {
    const OPEN = 'Somebody else is at work on this in the system "ledger" at the moment, so it cannot be changed now (HTTP 423).'
    test('the call says so with the words of the system, and nothing was changed', async () => {
      const server = await wire(() => answer(423, '{"error":{"message":"Checked out by Mara Lindt"}}', { 'content-type': 'application/json' }))
      const { connector } = connected({ url: server.url })
      for (const end of [connector.write(callOf(POST)), connector.read(callOf(GET, { id: 'r-1' }))]) {
        const { message, ...rest } = (await end) as { message: string; kind: string; code: string }
        expect(rest).toMatchObject({ kind: 'refused', code: 'in_use' })
        expect(message).toStartWith(OPEN)
        expect(message).toContain('Checked out by Mara Lindt')
      }
    })

    test('a short pause that the system names is waited for, and the call goes once more as it was', async () => {
      const server = await wire((_, __, count) => (count === 1 ? answer(423, '', { 'retry-after': '1' }) : answer(200, '{"id":"r-1"}')))
      expect(await connected({ url: server.url }).connector.write(callOf({ ...POST, key_sent_as: { header: 'Idempotency-Key' } }, { id: 'r-1' }, { key: 'k-1' }))).toMatchObject({ kind: 'done' })
      expect(server.seen).toHaveLength(2)
    })

    test('a long one holds nothing else of the connection up: only this record is open', async () => {
      const server = await wire((_, __, count) => (count === 1 ? answer(423, '', { 'retry-after': '3600' }) : answer(200, '{"id":"r-2"}')))
      const { connector } = connected({ url: server.url })
      expect(await connector.write(callOf(POST))).toMatchObject({ kind: 'refused', code: 'in_use' })
      const began = performance.now()
      expect(await connector.read(callOf(GET, { id: 'r-2' }))).toMatchObject({ kind: 'done' })
      expect(await connector.write(callOf(POST))).toMatchObject({ kind: 'done' })
      expect(performance.now() - began).toBeLessThan(900)
    })
  })

  test('a long pause ends the read at once, and what comes after it does not leave', async () => {
    const server = await wire(() => answer(503, '', { 'retry-after': '3600' }))
    const { connector } = connected({ url: server.url })
    expect(await connector.read(callOf(GET, { id: 'r-1' }))).toMatchObject({ kind: 'not_known', code: 'system_away' })
    expect(await connector.write(callOf(POST))).toMatchObject({ kind: 'not_sent', code: 'too_many_calls' })
    // another connection of the area is another system
    expect(await connector.read(callOf(GET, { id: 'r-1' }, { connection: 'other' }))).toMatchObject({ kind: 'not_sent', code: 'no_connection' })
    expect(server.seen).toHaveLength(1)
  })
})

test('at most so many calls at the same time as the settings say, and the others wait for their turn', async () => {
  let open = 0
  let most = 0
  const server = await wire(async () => {
    most = Math.max(most, ++open)
    await Bun.sleep(10)
    open--
    return answer(200, '{"id":"r-1"}')
  })
  const many = async (settings: Partial<HttpSettings>) => {
    most = 0
    const { connector } = connected({ url: server.url, ...settings })
    const outcomes = await Promise.all(Array.from({ length: 30 }, () => connector.read(callOf(GET, { id: 'r-1' }))))
    expect(outcomes.every(({ kind }) => kind === 'done')).toBe(true)
    return most
  }
  expect(await many({ at_once: 3 })).toBe(3)
  expect(await many({})).toBe(10)
})

test('a write goes over a line of its own: one that stood open may be dead, and nobody could say whether the write arrived', async () => {
  const server = await wire(() => answer(200, '{"id":"r-1"}'))
  const { connector } = connected({ url: server.url })
  for (const way of ['read', 'read', 'write', 'write', 'read'] as const) expect(await connector[way](callOf(way === 'read' ? GET : POST, { id: 'r-1' }))).toMatchObject({ kind: 'done' })
  const lines = server.seen.map(({ connection }) => connection)
  expect(new Set(lines.slice(2, 4)).size).toBe(2)
  expect(lines.filter((line) => line === lines[2] || line === lines[3])).toHaveLength(2)
})

/** A machine for tests can be without IPv6. What the address of a request is then stands in `request.test.ts` all the same. */
const hasIpv6 = Object.values(networkInterfaces()).some((all) => all?.some(({ address }) => address === '::1'))
for (const host of ['127.0.0.1', '::1']) {
  test.skipIf(host === '::1' && !hasIpv6)(`an address with a port and a path in front, on ${host}`, async () => {
    const server = await wire(() => answer(200, '{"id":"r-1"}'), host)
    expect(await connected({ url: `${server.url}/erp/api/` }).connector.read(callOf(GET, { id: 'r-1' }))).toMatchObject({ kind: 'done' })
    expect(server.seen[0]).toMatchObject({ line: 'GET /erp/api/records/r-1 HTTP/1.1', headers: { host: server.url.slice('http://'.length) } })
  })
}

describe('with Ledgerly', () => {
  test('a supplier is changed only while it has the version that was read', async () => {
    const world = await openLedgerly({ suppliers: [{ id: 'sup-1', name: 'Beispiel GmbH', iban: 'DE00 1' }] })
    const url = world.urls.ledgerly
    const { connector } = connected({ url, sign_in: SIGN_INS.header.sign_in() }, SIGN_INS.header.secret)
    const change = (iban: string, expectVersion: string | null) => connector.write(callOf({ method: 'PATCH', path: '/suppliers/{id}' }, { id: 'sup-1', iban }, { outputSchema: object({ iban: text() }), expectVersion }))
    const first = await connector.read(callOf({ method: 'GET', path: '/suppliers/{id}' }, { id: 'sup-1' }, { outputSchema: object({ iban: text() }) }))
    expect(first).toMatchObject({ kind: 'done', output: { iban: 'DE00 1' }, version: '"1"' })
    expect(await change('DE00 2', '"1"')).toMatchObject({ kind: 'done', output: { iban: 'DE00 2' }, version: '"2"' })
    expect(await change('DE00 3', '"1"')).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect((world.state() as unknown as { ledgerly: { suppliers: { iban: string }[] } }).ledgerly.suppliers[0]!.iban).toBe('DE00 2')
  })

  test('each fault of the development stack that is not a lost answer: an answer of another shape, a failure of its own and too many calls', async () => {
    const world = await openLedgerly({ customers: [{ id: 'c-1' }], invoices: [{ id: 'i-1', customerId: 'c-1', total: '10.00' }] })
    const { connector } = connected({ url: world.urls.ledgerly, sign_in: SIGN_INS.header.sign_in() }, SIGN_INS.header.secret)
    const invoice = () => connector.read(callOf({ method: 'GET', path: '/invoices/{id}' }, { id: 'i-1' }, { outputSchema: object({ id: text(), refundable: text({ format: 'decimal' }) }, ['id', 'refundable']) }))
    const refund = (key: string) => connector.write(callOf({ method: 'POST', path: '/refunds', key_sent_as: { header: 'Idempotency-Key' } }, { invoiceId: 'i-1', amount: '1.00', currency: 'EUR' }, { outputSchema: object({ id: text() }, ['id']), key }))
    const good = { kind: 'done', output: { id: 'i-1', refundable: '10.00' } }
    for (const as of ['json', 'text', 'broken_json']) {
      await orderFault(world, { fault: 'wrong_shape', as })
      expect({ as, outcome: await invoice() }).toMatchObject({ as, outcome: { kind: 'refused', code: 'bad_answer' } })
    }
    await orderFault(world, { fault: 'error_500' })
    expect(await invoice()).toMatchObject(good)
    await orderFault(world, { fault: 'limit_429', retry_after: 1 })
    expect(await invoice()).toMatchObject(good)
    // a write that is done twice by the system itself is the ledger's to find
    for (const [fault, end] of [['wrong_shape', 'not_known'], ['error_500', 'not_known'], ['twice', 'done']] as const) {
      await orderFault(world, { fault })
      expect({ fault, kind: (await refund(`k-${fault}`)).kind }).toEqual({ fault, kind: end })
    }
    const { refunds } = (world.state() as unknown as { ledgerly: { refunds: { idempotencyKey: string }[] } }).ledgerly
    expect(refunds.map(({ idempotencyKey }) => idempotencyKey)).toEqual(['k-wrong_shape', 'k-twice'])
  })
})

test('a system that is too slow for all that is asked gets only calls whose answer is still waited for', async () => {
  let [arrived, inside, most] = [0, 0, 0]
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch() {
      arrived++
      most = Math.max(most, ++inside)
      await Bun.sleep(100)
      inside--
      return Response.json({ id: 'r-1' })
    },
  })
  try {
    const { connector } = connected({ url: `http://127.0.0.1:${server.port}`, at_once: 2 })
    // it can do 20 in a second, and 40 come at once, each with 600 ms: half of that is for the line
    const outcomes = await Promise.all(Array.from({ length: 40 }, () => connector.read(callOf({ method: 'GET', path: '/x' }, {}, { timeoutMs: 600 }))))
    const done = outcomes.filter(({ kind }) => kind === 'done').length
    expect(done).toBeGreaterThanOrEqual(4)
    expect(arrived).toBe(done)
    expect(most).toBe(2)
    const others = outcomes.filter(({ kind }) => kind !== 'done')
    expect(others[0]).toMatchObject({ kind: 'not_sent', code: 'too_many_calls', message: expect.stringMatching(/^The system "ledger" was not called: 2 calls to it were open, and it takes no more at a time\. Its turn did not come within \d+ milliseconds\.$/) })
    expect(new Set(others.map((one) => 'code' in one && one.code))).toEqual(new Set(['too_many_calls']))
  } finally {
    await server.stop(true)
  }
})
