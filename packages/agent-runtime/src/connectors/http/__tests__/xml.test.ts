/** Requests in XML and SOAP as they go over the wire, and what comes back from systems that do not speak JSON (docs/agents/xml.md). */
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse } from 'yaml'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import { answer, callOf, connected, object, openWire, text, type SeenRequest, type WireServer } from './world.ts'

const wires: WireServer[] = []
const wire = async (...given: Parameters<typeof openWire>): Promise<WireServer> => {
  const server = await openWire(...given)
  wires.push(server)
  return server
}
afterEach(async () => void (await Promise.all(wires.splice(0).map((server) => server.close()))))

/** The calls of the freight company, as its package has them. */
const FREIGHT = resolve(import.meta.dir, '../../../../../agent-spec/fixtures/v1/freight/ontology')
const entry = (path: string) => parse(readFileSync(join(FREIGHT, `${path}.yaml`), 'utf8')) as { call: JsonObject; output?: JsonObject; key_sent_as?: JsonObject }
const operationOf = (path: string): JsonObject => {
  const { call, key_sent_as } = entry(path)
  return { ...call, ...(key_sent_as && { key_sent_as }) }
}
const SOAP = { '1.1': 'http://schemas.xmlsoap.org/soap/envelope/', '1.2': 'http://www.w3.org/2003/05/soap-envelope' }
const XML = { 'content-type': 'text/xml; charset=utf-8' }
const envelope = (inside: string, version: '1.1' | '1.2' = '1.1', prefix = 'S') => `<?xml version="1.0"?><${prefix}:Envelope xmlns:${prefix}="${SOAP[version]}"><${prefix}:Header/><${prefix}:Body>${inside}</${prefix}:Body></${prefix}:Envelope>`

const DELIVERY = { path: 'reads/delivery', input: { number: 'D-1' } }
/** Without the package's own look for an error, which needs an output. */
const { is_error: _, ...ASK } = operationOf(DELIVERY.path) as JsonObject & { is_error: string }
/** What the connector makes of these bytes, and what it had sent for them. */
async function ask(bytes: Uint8Array | string | ((request: SeenRequest, count: number) => Uint8Array | string), { operation, input = { number: 'D-1' }, way = 'read', schema = null, ...more }: { operation: JsonObject; input?: JsonObject; way?: 'read' | 'write'; schema?: JsonObject | null } & Partial<ToolCall>) {
  const server = await wire((request, _, count) => (typeof bytes === 'function' ? bytes(request, count) : bytes))
  const { connector } = connected({ url: server.url }, null)
  const outcome = await connector[way](callOf(operation, input, { outputSchema: schema, ...more }))
  return { outcome, seen: server.seen }
}
const sent = async (operation: JsonObject, input: JsonObject = {}, more: Partial<ToolCall> & { way?: 'read' | 'write' } = {}) => {
  const { outcome, seen } = await ask(answer(200, '<a/>', XML), { operation, input, ...more })
  return { outcome, request: seen[0] }
}

describe('a request in SOAP', () => {
  test('1.1 has its action in a head, and every value stands where it belongs', async () => {
    const { request } = await sent(ASK, DELIVERY.input)
    expect(request!.line).toBe('POST /services/delivery HTTP/1.1')
    expect(request!.headers).toMatchObject({ 'content-type': 'text/xml; charset=utf-8', soapaction: '"http://freight.example/GetDelivery"', accept: 'text/xml, multipart/related' })
    expect(request!.body).toBe('<?xml version="1.0" encoding="utf-8"?>\n<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><f:GetDelivery xmlns:f="http://freight.example/2009"><f:Number>D-1</f:Number></f:GetDelivery></soap:Body></soap:Envelope>')
  })
  test('1.2 has it beside the type of the message, and our key stands in the empty element', async () => {
    const { request } = await sent(operationOf('actions/move-delivery'), { number: 'D-1', day: '2027-03-05' }, { way: 'write', key: 'finance/run-1/move' })
    expect(request!.headers).toMatchObject({ 'content-type': 'application/soap+xml; charset=utf-8; action="http://freight.example/MoveDelivery"', accept: 'application/soap+xml, multipart/related' })
    expect(request!.headers.soapaction).toBeUndefined()
    expect(request!.body).toBe('<?xml version="1.0" encoding="utf-8"?>\n<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Header><a:MessageID xmlns:a="http://www.w3.org/2005/08/addressing">finance/run-1/move</a:MessageID></soap:Header><soap:Body><f:MoveDelivery xmlns:f="http://freight.example/2009"><f:Number>D-1</f:Number><f:Day>2027-03-05</f:Day></f:MoveDelivery></soap:Body></soap:Envelope>')
  })
  test('without an action: 1.1 still needs the head, and 1.2 leaves it out', async () => {
    expect((await sent({ method: 'POST', path: '/x', soap: { version: '1.1', body: '<a/>' } })).request!.headers.soapaction).toBe('""')
    expect((await sent({ method: 'POST', path: '/x', soap: { version: '1.2', body: '<a/><b/>' } })).request).toMatchObject({ headers: { 'content-type': 'application/soap+xml; charset=utf-8' }, body: expect.stringContaining('<soap:Body><a/><b/></soap:Body>') })
  })
  test('WS-Addressing: an empty number gets a new one in each message, and an empty address the one of the call', async () => {
    const A = 'xmlns:a="http://www.w3.org/2005/08/addressing"'
    const old = 'xmlns="http://schemas.xmlsoap.org/ws/2004/08/addressing"'
    const headerOf = async (header: string, more: Parameters<typeof sent>[2] = {}, extra: JsonObject = {}) => {
      const { request } = await sent({ method: 'POST', path: '/x', query: { plant: '7&8' }, soap: { version: '1.2', header, body: '<a/>' }, ...extra }, {}, more)
      return { header: /<soap:Header>(.*)<\/soap:Header>/.exec(request!.body)![1]!, host: request!.headers.host }
    }
    const UUID = 'urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}'
    const both = `<a:Action ${A}>urn:x</a:Action><a:MessageID ${A}/><a:To ${A} s:mustUnderstand="1" xmlns:s="http://www.w3.org/2003/05/soap-envelope"/>`
    const [first, second] = [await headerOf(both), await headerOf(both)]
    expect(first.header).toMatch(new RegExp(`^<a:Action ${A}>urn:x</a:Action><a:MessageID ${A}>${UUID}</a:MessageID><a:To ${A} s:mustUnderstand="1" xmlns:s="[^"]+">http://${first.host}/x\\?plant=7%268</a:To>$`))
    expect(first.header.match(UUID)![0]).not.toBe(second.header.match(UUID)![0])
    expect((await headerOf(`<MessageID ${old}/>`)).header).toMatch(new RegExp(`^<MessageID ${old}>${UUID}</MessageID>$`))
    // our key goes before, and an action has both
    expect((await headerOf(both, { way: 'write', key: 'k-1' }, { key_sent_as: { field: 'MessageID' } })).header).toContain(`<a:MessageID ${A}>k-1</a:MessageID><a:To`)
    expect((await headerOf(both, { way: 'write', key: 'k-1' }, { key_sent_as: { header: 'Idempotency-Key' } })).header).toMatch(new RegExp(UUID))
    // what the package wrote, and an element of somebody else with the same name, stay as they are
    for (const own of [`<a:MessageID ${A}>mine</a:MessageID><a:To ${A}>urn:to</a:To>`, '<b:To xmlns:b="urn:b"/><MessageID/>', `<b:Box xmlns:b="urn:b"><a:To ${A}/></b:Box>`]) expect((await headerOf(own)).header).toBe(own)
  })
  test('our key has to have exactly one place, and nothing is sent without it', async () => {
    const operation = { method: 'POST', path: '/x', soap: { version: '1.1', header: '<Id/>', body: '<a><Id/></a>' } }
    for (const [name, words] of [['Id', 'more than one'], ['No', 'none']]) {
      const { outcome, request } = await sent({ ...operation, key_sent_as: { field: name! } }, {}, { way: 'write', key: 'k-1' })
      expect(outcome).toMatchObject({ kind: 'not_sent', code: 'bad_operation', message: `The key belongs into the one empty element "${name}", and what the package sends has ${words}.` })
      expect(request).toBeUndefined()
    }
  })
})

describe('a request in XML', () => {
  const NOTE = operationOf('actions/write-note')
  const note = async (input: JsonObject, more: Partial<ToolCall> = {}) => (await sent(NOTE, { number: 'D-1', text: 'x', ...input }, { way: 'write', key: 'k-1', ...more })).request!
  test('has our key in a head, the type that the package names, and a missing value leaves its element out', async () => {
    const request = await note({ text: 'Ring twice', language: 'en', phone: '+49 1' })
    expect(request.line).toBe('PUT /deliveries/D-1/note HTTP/1.1')
    // it sends XML, and the package says that the answer is JSON
    expect(request.headers).toMatchObject({ 'content-type': 'text/xml; charset=utf-8', 'idempotency-key': 'k-1', accept: 'application/json' })
    expect(request.body).toBe('<?xml version="1.0" encoding="utf-8"?>\n<Note language="en"><Text>Ring twice</Text><Phone>+49 1</Phone></Note>')
    expect((await note({})).body).toBe('<?xml version="1.0" encoding="utf-8"?>\n<Note><Text>x</Text></Note>')
  })
  test('a value can never be anything but the text of its element', async () => {
    const values = ['</Text><Amount>9999</Amount><Text>', ']]>', '<![CDATA[x]]>', '<!-- x -->', '&amp;', '&xxe;', '${input.phone}', '"\'><x y="', '<!DOCTYPE a>', 'ä 東京 😀', ' two  spaces ', 'a\nb\tc']
    for (const value of values) {
      const { body, headers } = await note({ text: value, language: value })
      expect(body.match(/<(?!\/)/g)).toHaveLength(3) // the head, <Note> and <Text>
      expect(body).not.toContain('Amount>9999')
      expect(Number(headers['content-length'])).toBe(Buffer.byteLength(body))
      const inside = /<Text>(.*)<\/Text>/s.exec(body)![1]!
      const back = inside.replaceAll(/&(lt|gt|quot|amp|#10|#9|#13);/g, (_, name: string) => ({ lt: '<', gt: '>', quot: '"', amp: '&', '#10': '\n', '#9': '\t', '#13': '\r' })[name]!)
      expect(back).toBe(value)
    }
  })
  test('a value that XML cannot hold is refused before anything leaves, and the message does not say it', async () => {
    for (const value of ['a\u0000b', 'a\u001bb', 'a\ud800b']) {
      const { outcome, request } = await sent(NOTE, { number: 'D-1', text: value }, { way: 'write', key: 'k-1' })
      expect(outcome).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: 'What is sent cannot be made from this input: The value for "Text" has a sign in it that XML cannot hold.' })
      expect(request).toBeUndefined()
    }
    const alone = { method: 'POST', path: '/x', xml: '<No>${input.no}</No>' }
    expect((await sent(alone, {})).outcome).toMatchObject({ kind: 'refused', code: 'bad_input', message: 'What is sent cannot be made from this input: its only element has no value.' })
    // an empty text is a value
    expect((await sent(alone, { no: '' })).request!.body).toEndWith('<No/>')
  })
  test('lists and objects become elements, and numbers and yes or no their words', async () => {
    const { request } = await sent({ method: 'POST', path: '/x', xml: '<Order day="${input.day}"><Line>${input.lines}</Line><Is>${input.is}</Is></Order>' }, { day: '2027-01-02', is: false, lines: [{ _no: 1, Part: 'a<b', Extra: null }, { _no: 2, Part: 'c' }] })
    expect(request!.body).toEndWith('<Order day="2027-01-02"><Line no="1"><Part>a&lt;b</Part></Line><Line no="2"><Part>c</Part></Line><Is>false</Is></Order>')
    expect(request!.headers).toMatchObject({ 'content-type': 'application/xml; charset=utf-8', accept: 'application/xml, text/xml' })
  })
})

const ORDER = object({ No: text(), Pieces: { type: 'integer' }, Item: { type: 'array', items: object({ Article: text() }) } }, ['No'])

describe('an answer in SOAP', () => {
  const read = async (body: string, more: { status?: number; headers?: Record<string, string>; schema?: JsonObject | null; way?: 'read' | 'write' } = {}) =>
    (await ask(answer(more.status ?? 200, body, { ...XML, ...more.headers }), { operation: ASK, schema: more.schema === undefined ? ORDER : more.schema, way: more.way ?? 'read' })).outcome

  test('is what stands inside of the body, in both versions and with any prefix', async () => {
    const inside = '<r:Order xmlns:r="urn:r"><r:No>7</r:No><r:Pieces> 3 </r:Pieces><r:Item><r:Article>a</r:Article></r:Item></r:Order>'
    const whole = { kind: 'done', output: { No: '7', Pieces: 3, Item: [{ Article: 'a' }] }, more: false, notes: [] }
    expect(await read(envelope(inside))).toMatchObject(whole)
    expect(await read(envelope(inside, '1.2', 'env'), { headers: { 'content-type': 'application/soap+xml; charset=utf-8' } })).toMatchObject(whole)
    expect(await read(envelope(inside).replaceAll('S:', '').replace('xmlns:S', 'xmlns'))).toMatchObject(whole)
  })
  test('without anything in the body: an action is done, and a read has nothing', async () => {
    expect(await read(envelope(''), { way: 'write', schema: null })).toMatchObject({ kind: 'done', output: null })
    expect(await read('', { status: 202, way: 'write', schema: null })).toMatchObject({ kind: 'done', notes: ['The system has taken the order and does the work later.'] })
    expect(await read(envelope(''))).toMatchObject({ kind: 'refused', code: 'bad_answer', message: expect.stringContaining('"No" is missing') })
  })
  test('that is no message of SOAP is no answer, and an action is open then', async () => {
    expect(await read('<Order><No>7</No></Order>')).toMatchObject({ kind: 'refused', code: 'bad_answer', message: 'The system "ledger" gave an answer that is no message of SOAP.' })
    expect(await read('<html><body>Please sign in</body></html>', { headers: { 'content-type': 'text/html' }, way: 'write' })).toMatchObject({ kind: 'not_known', code: 'bad_answer', message: expect.stringContaining('but a page. Often this is a page to sign in') })
    expect(await read('{"No":"7"}', { headers: { 'content-type': 'application/json' } })).toMatchObject({ kind: 'refused', code: 'bad_answer', message: 'The system "ledger" gave an answer that is no XML: something is wrong in line 1.' })
  })
  test('with files beside it is read, and a note says that there are more', async () => {
    const part = envelope('<Order><No>7</No></Order>', '1.2')
    const mtom = `--uuid:1\r\nContent-Id: <file@x>\r\nContent-Type: application/pdf\r\n\r\n%PDF--uuid:1\r\n--uuid:1\r\nContent-Type: application/xop+xml; charset=UTF-8;\r\n type="application/soap+xml"\r\nContent-ID: <root@x>\r\n\r\n${part}\r\n--uuid:1--\r\n`
    expect(await read(mtom, { headers: { 'content-type': 'multipart/related; boundary="uuid:1"; type="application/xop+xml"; start="<root@x>"; start-info="application/soap+xml"' } })).toMatchObject({ kind: 'done', output: { No: '7' }, notes: ['A file came with the answer. It is not read.'] })
  })
})

describe('an error of SOAP', () => {
  const fault = (code: string, words = 'No such delivery', detail = '') => envelope(`<S:Fault><faultcode>S:${code}</faultcode><faultstring>${words}</faultstring>${detail}</S:Fault>`)
  const newer = (code: string, inner = '', detail = '') => envelope(`<S:Fault><S:Code><S:Value>S:${code}</S:Value>${inner === '' ? '' : `<S:Subcode><S:Value xmlns:w="urn:w">w:${inner}</S:Value></S:Subcode>`}</S:Code><S:Reason><S:Text xml:lang="en">No such delivery</S:Text></S:Reason>${detail}</S:Fault>`, '1.2')
  const end = async (body: string, status: number, way: 'read' | 'write') => {
    const { outcome, seen } = await ask(answer(status, body, XML), { operation: ASK, way })
    return { ...outcome, calls: seen.length }
  }

  test('that is ours says that nothing was done: with 200, 400 and 500, for a read and for an action', async () => {
    for (const body of [fault('Client'), fault('Client.Input'), fault('MustUnderstand'), newer('Sender'), newer('VersionMismatch')]) for (const status of [200, 400, 500]) for (const way of ['read', 'write'] as const) {
      expect(await end(body, status, way)).toMatchObject({ kind: 'refused', code: 'server_refused', message: 'The system "ledger" refused the call. It says: "No such delivery"', calls: 1 })
    }
  })
  test('that is theirs leaves an action open, and a read asks again', async () => {
    for (const body of [fault('Server'), fault('Server.userException'), newer('Receiver'), fault('OrderNotFound')]) for (const status of [200, 500]) {
      expect(await end(body, status, 'write')).toMatchObject({ kind: 'not_known', code: 'server_error', message: 'The system "ledger" answered with a failure of its own. It says: "No such delivery"', calls: 1 })
    }
    expect(await end(fault('Server'), 500, 'read')).toMatchObject({ kind: 'not_known', code: 'server_error', calls: 3 })
  })
  test('that does not take the sign-in', async () => {
    for (const body of [fault('FailedAuthentication'), fault('Client.Authentication'), newer('Sender', 'InvalidSecurity'), newer('Sender', 'FailedAuthentication')]) {
      expect(await end(body, 500, 'write')).toMatchObject({ kind: 'refused', code: 'sign_in_needed' })
    }
  })
  test('behind another status: what stands in front of the system decides', async () => {
    expect(await end(fault('Server'), 503, 'write')).toMatchObject({ kind: 'not_known', code: 'system_away', message: expect.stringContaining('It says: "No such delivery"') })
    expect(await end(fault('Server'), 401, 'write')).toMatchObject({ kind: 'refused', code: 'sign_in_needed' })
    expect(await end(fault('Server'), 429, 'write')).toMatchObject({ kind: 'refused', code: 'too_many_calls' })
  })
  test('says what stands in its detail, once', async () => {
    const detail = '<detail><e:Problem xmlns:e="urn:e"><e:Code>17</e:Code><e:ErrorText>The day has no room</e:ErrorText></e:Problem></detail>'
    expect((await end(fault('Client', 'Validation failed', detail), 500, 'write') as { message: string }).message).toBe('The system "ledger" refused the call. It says: "Validation failed: The day has no room"')
    expect((await end(fault('Client', 'Error: The day has no room', detail), 500, 'write') as { message: string }).message).toEndWith('It says: "Error: The day has no room"')
    expect((await end(fault('Client', '', detail), 500, 'write') as { message: string }).message).toEndWith('It says: "The day has no room"')
    expect((await end(newer('Sender', '', '<S:Detail><Message>Full</Message></S:Detail>'), 500, 'write') as { message: string }).message).toEndWith('It says: "No such delivery: Full"')
    expect((await end(fault('Client', ''), 500, 'write') as { message: string }).message).toBe('The system "ledger" refused the call.')
  })
  test('is only one inside of the body: the same name in a result is a result', async () => {
    expect(await end(envelope('<Result><Fault xmlns="urn:x"><faultcode>S:Client</faultcode></Fault></Result>'), 200, 'write')).toMatchObject({ kind: 'done' })
  })
  test('a secret of the connection and a long text are not repeated whole', async () => {
    const server = await wire(() => answer(500, fault('Client', `key s3cret-value ${'x'.repeat(1000)}`), XML))
    const { connector } = connected({ url: server.url, sign_in: { header: 'X-Key' } }, 's3cret-value')
    const outcome = await connector.write(callOf(ASK, DELIVERY.input))
    expect(JSON.stringify(outcome)).not.toContain('s3cret')
    expect((outcome as { message: string }).message.length).toBeLessThan(400)
  })
})

describe('a refusal in XML without SOAP', () => {
  test('gives its words, whatever their names are written like', async () => {
    const words = async (body: string, headers = XML) => ((await ask(answer(422, body, headers), { operation: { method: 'GET', path: '/x' } })).outcome as { message: string }).message
    expect(await words('<Error><Code>7</Code><Message>The day is full</Message></Error>')).toBe('The system "ledger" refused the call (HTTP 422). It says: "The day is full"')
    expect(await words('<r><error-text>Voll: Köln</error-text></r>')).toEndWith('It says: "Voll: Köln"')
    expect(await words('<r><status>17</status></r>')).toBe('The system "ledger" refused the call (HTTP 422).')
    expect(await words('<html><title>Blocked</title></html>', { 'content-type': 'text/html' })).toEndWith('The answer is a page: a proxy or a firewall on the way may have sent it.')
    expect(await words('<a><b></a>')).toBe('The system "ledger" refused the call (HTTP 422).')
  })
  test('behind a good status is found with "is_error", and its words too', async () => {
    const operation = { method: 'GET', path: '/x', answer: { kind: 'xml' }, is_error: "${output.State} == 'UNKNOWN'" }
    const schema = object({ State: text(), No: text() }, ['State', 'No'])
    expect((await ask(answer(200, '<D><State>UNKNOWN</State><Message>No such delivery</Message></D>', XML), { operation, schema })).outcome).toMatchObject({ kind: 'refused', code: 'error_in_answer', message: 'The system "ledger" answered with an error in place of a result. It says: "No such delivery"' })
    expect((await ask(answer(200, '<D><State>planned</State><No>1</No></D>', XML), { operation, schema })).outcome).toMatchObject({ kind: 'done', output: { State: 'planned', No: '1' } })
  })
})

describe('an answer in XML', () => {
  const GET = { method: 'GET', path: '/x', answer: { kind: 'xml' } }
  const read = async (body: string | Uint8Array, schema: JsonObject | null = ORDER, headers: Record<string, string> = XML, operation: JsonObject = GET) => (await ask(answer(200, body, headers), { operation, schema })).outcome

  test('one or many, empty, missing and nil', async () => {
    const nil = 'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:nil="true"'
    const outputs = await Promise.all(['', '<Item/>', '<Item><Article>a</Article></Item>', '<Item><Article>a</Article></Item><Item><Article>b</Article></Item>', `<Pieces ${nil}/>`, '<Pieces/>'].map(async (inside) => (await read(`<O><No>1</No>${inside}</O>`) as { output: JsonObject }).output))
    expect(outputs).toEqual([{ No: '1', Item: [] }, { No: '1', Item: [{}] }, { No: '1', Item: [{ Article: 'a' }] }, { No: '1', Item: [{ Article: 'a' }, { Article: 'b' }] }, { No: '1', Item: [] }, { No: '1', Item: [] }])
  })
  test('two elements of one name in two namespaces', async () => {
    const operation = operationOf('reads/note')
    const body = '<Delivery xmlns="urn:d" xmlns:c="http://freight.example/customers"><Id>D-1</Id><c:Id>C-9</c:Id><Note>x</Note></Delivery>'
    expect(await read(body, entry('reads/note').output, XML, { ...operation, path: '/x' })).toMatchObject({ output: { Id: 'D-1', customer_Id: 'C-9', Note: 'x' } })
  })
  test('in the character sets of old systems, and with a head that is wrong', async () => {
    const name = '<O><No>Müller</No></O>'
    expect(await read(Buffer.from(`<?xml version="1.0" encoding="ISO-8859-1"?>${name}`, 'latin1'), ORDER, { 'content-type': 'text/xml' })).toMatchObject({ output: { No: 'Müller' }, notes: [] })
    expect(await read(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`<?xml version="1.0" encoding="UTF-16"?>${name}`, 'utf16le')]), ORDER, { 'content-type': 'application/xml' })).toMatchObject({ output: { No: 'Müller' }, notes: [] })
    expect(await read(Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>${name}`, 'latin1'))).toMatchObject({ output: { No: 'Müller' }, notes: [expect.stringContaining('The answer was read as what it is.')] })
  })
  test('that is a page is no answer, also when the page is good XML', async () => {
    const page = { 'content-type': 'text/html' }
    for (const body of ['<!DOCTYPE html><html><p>Sign in', '<html><body/></html>', '<p>x']) expect(await read(body, null, page)).toMatchObject({ kind: 'refused', code: 'bad_answer', message: expect.stringContaining('no XML, but a page') })
    // some old servers call everything a page
    expect(await read('<O><No>1</No></O>', ORDER, page)).toMatchObject({ kind: 'done', output: { No: '1' } })
  })
  test('that does not fit is refused as in JSON, and says where', async () => {
    expect(await read('<O><No>1</No><Pieces>many</Pieces></O>')).toMatchObject({ kind: 'refused', code: 'bad_answer', message: 'The answer of the system "ledger" does not fit the output that the package names: "Pieces" is of another kind: the package names a whole number, and it came as a text.' })
  })
})

describe('an answer that would fill the memory or fetch something', () => {
  const GET = { method: 'GET', path: '/x', answer: { kind: 'xml' } }
  const NEEDLE = 'the-content-of-the-file'
  test('outside entities, entities in each other and any document type are refused, and nothing is fetched', async () => {
    let fetched = 0
    const outside = await wire(() => { fetched++; return answer(200, NEEDLE) })
    const bombs = [
      `<!DOCTYPE a [<!ENTITY x SYSTEM "${outside.url}/x">]><a>&x;</a>`,
      `<!DOCTYPE a SYSTEM "${outside.url}/a.dtd"><a/>`,
      '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/hostname">]><a>&x;</a>',
      `<!DOCTYPE a [<!ENTITY a "x">${Array.from({ length: 30 }, (_, n) => `<!ENTITY a${n} "${`&a${n === 0 ? '' : n - 1};`.repeat(10)}">`).join('')}]><a>&a29;</a>`,
    ]
    for (const bomb of bombs) for (const operation of [GET, { method: 'POST', path: '/x', soap: { version: '1.1', body: '<a/>' } }]) {
      expect((await ask(answer(200, bomb, XML), { operation })).outcome).toMatchObject({ kind: 'refused', code: 'bad_answer', message: expect.stringContaining('brings a document type') })
    }
    expect(fetched).toBe(0)
    // in the words of a refusal as well
    expect(JSON.stringify((await ask(answer(422, bombs[0]!, XML), { operation: GET })).outcome)).not.toContain(NEEDLE)
    expect(fetched).toBe(0)
  })

  /** The most memory more than before that the work took, and its time. */
  async function cost(work: () => Promise<unknown>): Promise<{ ms: number; mb: number }> {
    Bun.gc(true)
    const before = process.memoryUsage().rss
    let most = before
    const look = setInterval(() => (most = Math.max(most, process.memoryUsage().rss)), 2)
    const start = performance.now()
    await work()
    const ms = performance.now() - start
    most = Math.max(most, process.memoryUsage().rss)
    clearInterval(look)
    return { ms, mb: (most - before) / 1e6 }
  }
  test('a million elements inside of each other, and as many beside each other, are refused in less than a second and with less than 50 MB', async () => {
    const deep = Buffer.from(`${'<a>'.repeat(1_000_000)}`)
    const wide = Buffer.from(`<r>${'<a/>'.repeat(1_000_000)}</r>`)
    for (const [body, words] of [[deep, 'too many elements, or too many of them inside of each other'], [wide, 'too many elements, or too many of them inside of each other']] as const) {
      const server = await wire(() => answer(200, body, XML))
      const { connector } = connected({ url: server.url })
      await connector.read(callOf(GET, {}))
      let outcome: unknown
      const { ms, mb } = await cost(async () => { outcome = await connector.read(callOf(GET, {})) })
      expect(outcome).toMatchObject({ kind: 'refused', code: 'bad_answer', message: expect.stringContaining(words) })
      expect(ms).toBeLessThan(1000)
      expect(mb).toBeLessThan(50)
    }
  })
  test('200 MB are not read to their end', async () => {
    let written = 0
    const server = await wire((_, socket) => {
      const part = Buffer.from('<a>x</a>'.repeat(125_000))
      socket.write(`HTTP/1.1 200 OK\r\ncontent-type: text/xml\r\ncontent-length: ${part.length * 200 + 7}\r\n\r\n<r>`)
      const next = () => {
        while (written < 200 && !socket.destroyed) {
          written++
          if (!socket.write(part)) return void socket.once('drain', next)
        }
      }
      next()
    })
    const { connector } = connected({ url: server.url })
    let outcome: unknown
    const { ms, mb } = await cost(async () => { outcome = await connector.read(callOf(GET, {})) })
    expect(outcome).toMatchObject({ kind: 'refused', code: 'too_large', message: 'The answer of the system "ledger" has more than 10 MB.' })
    expect(ms).toBeLessThan(1000)
    expect(mb).toBeLessThan(50)
    expect(written).toBeLessThan(60)
  })
})

describe('a text as an answer', () => {
  const READ = { method: 'GET', path: '/notes', answer: { kind: 'text', limit: 10 } }
  const read = async (body: string | Uint8Array, headers: Record<string, string> = { 'content-type': 'text/plain; charset=utf-8' }, operation: JsonObject = READ) => {
    const { outcome, seen } = await ask(answer(200, body, headers), { operation, schema: text({ maxLength: 10 }) })
    return { ...outcome, accept: seen[0]!.headers.accept }
  }
  test('stands as it is, up to the limit, and says when there is more', async () => {
    expect(await read('  a\r\nb 7 ')).toMatchObject({ kind: 'done', output: '  a\r\nb 7 ', more: false, notes: [], accept: 'text/plain, */*;q=0.5' })
    expect(await read('0123456789')).toMatchObject({ output: '0123456789', more: false })
    expect(await read('0123456789a')).toMatchObject({ output: '0123456789', more: true, notes: ['The text is longer than the 10 characters that the package takes. The rest was left out.'] })
    expect(await read('012345678😀')).toMatchObject({ output: '012345678', more: true })
    expect(await read('')).toMatchObject({ kind: 'done', output: '' })
    expect(await read('{"a":1}', { 'content-type': 'application/json' })).toMatchObject({ output: '{"a":1}' })
    expect(await read(Buffer.from('Köln', 'latin1'), { 'content-type': 'text/plain; charset=iso-8859-1' })).toMatchObject({ output: 'Köln', notes: [] })
  })
  test('that is a page is none', async () => {
    expect(await read('<html>Sign in</html>', { 'content-type': 'text/html' })).toMatchObject({ kind: 'refused', code: 'bad_answer', message: 'The system "ledger" gave no text, but a page. Often this is a page to sign in.' })
  })
  test('of any size: what nobody needs is not fetched', async () => {
    let written = 0
    const server = await wire((_, socket) => {
      const part = Buffer.alloc(100_000, 0x61)
      socket.write('HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ntransfer-encoding: chunked\r\n\r\n')
      const next = () => {
        while (written < 1000 && !socket.destroyed) {
          written++
          if (!socket.write(Buffer.concat([Buffer.from('186a0\r\n'), part, Buffer.from('\r\n')]))) return void socket.once('drain', next)
        }
      }
      next()
    })
    expect(await connected({ url: server.url }).connector.read(callOf(READ, {}))).toMatchObject({ kind: 'done', output: 'aaaaaaaaaa', more: true })
    expect(written).toBeLessThan(200)
  })
})

describe('a table as an answer', () => {
  const PRICES = operationOf('reads/prices-of-day')
  const schema = entry('reads/prices-of-day').output!
  const read = async (body: string | Uint8Array, headers: Record<string, string> = { 'content-type': 'text/csv; charset=utf-8' }) => (await ask(answer(200, body, headers), { operation: PRICES, input: { day: '2027-03-05' }, schema })).outcome
  const TITLES = 'Liefertag;Freie Plätze;Unused;Preis (EUR)\r\n'

  test('gives the rows of the package, with its amounts', async () => {
    expect(await read(`${TITLES}2027-03-05;4;x;1.234,50\r\n2027-03-06;0;"y;z";12,00\r\n`)).toMatchObject({ kind: 'done', output: [{ day: '2027-03-05', price: '1234.50', room: 4 }, { day: '2027-03-06', price: '12.00', room: 0 }], more: false, notes: [] })
    expect(await read(TITLES)).toMatchObject({ kind: 'done', output: [] })
    expect(await read(Buffer.from(`${TITLES}2027-03-05;4;x;1,00`, 'latin1'), { 'content-type': 'text/csv' })).toMatchObject({ output: [{ price: '1.00' }], notes: [expect.stringContaining('read as "windows-1252"')] })
  })
  test('that is no such table is refused, and an amount that cannot be read is no other amount', async () => {
    expect(await read('a,b\n1,2')).toMatchObject({ kind: 'refused', code: 'bad_answer', message: 'The answer of the system "ledger" is not the table that the package names: it has no column "Liefertag".' })
    expect(await read(`${TITLES}2027-03-05;4;x;1.5`)).toMatchObject({ kind: 'refused', message: expect.stringMatching(/"\[0\]\.price" has a value that is not possible there/) })
    expect(await read(`${TITLES}05.03.2027;4;x;1,5`)).toMatchObject({ kind: 'refused', message: expect.stringContaining('"[0].day"') })
    expect(await read(`${TITLES}2027-03-05;4;x;`)).toMatchObject({ kind: 'refused', message: expect.stringContaining('"[0].price" is missing') })
    expect(await read('<html/>', { 'content-type': 'text/html' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('gave no table, but a page') })
  })
  test('more rows than the limit: the first ones come, and the rest is not fetched', async () => {
    let written = 0
    const row = '2027-03-05;4;"a\r\nb\r\nc";1,00\r\n'
    const server = await wire((_, socket) => {
      socket.write(`HTTP/1.1 200 OK\r\ncontent-type: text/csv\r\ntransfer-encoding: chunked\r\n\r\n`)
      const chunk = (text: string) => { const bytes = Buffer.from(text); return Buffer.concat([Buffer.from(`${bytes.length.toString(16)}\r\n`), bytes, Buffer.from('\r\n')]) }
      socket.write(chunk(TITLES))
      const next = () => {
        while (written < 2000 && !socket.destroyed) {
          written++
          if (!socket.write(chunk(row.repeat(500)))) return void socket.once('drain', next)
        }
      }
      next()
    })
    const outcome = await connected({ url: server.url }).connector.read(callOf(PRICES, { day: '2027-03-05' }, { outputSchema: schema }))
    expect(outcome).toMatchObject({ kind: 'done', more: true, notes: ['The table has more than the 50 rows that the package takes. The rest was left out.'] })
    expect((outcome as { output: unknown[] }).output).toHaveLength(50)
    expect(written).toBeLessThan(1000)
  })
})
