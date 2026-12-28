/** Yardly keeps to the documents of SOAP 1.1 and 1.2, does each numbered message once, and sends files in the character sets of old systems. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { DEV_YARDLY, startFakeBusiness, type FakeBusiness, type YardlyState } from '../fake-business.ts'
import { NotXml, readXmlStrictly } from '../fake-business/xml.ts'

let business: FakeBusiness
beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
})
afterAll(async () => business.stop())

const F = 'xmlns:f="http://freight.example/2009"'
const SPACE = { '1.1': 'http://schemas.xmlsoap.org/soap/envelope/', '1.2': 'http://www.w3.org/2003/05/soap-envelope' }
const envelope = (version: '1.1' | '1.2', body: string, header = '') => `<s:Envelope xmlns:s="${SPACE[version]}">${header && `<s:Header>${header}</s:Header>`}<s:Body>${body}</s:Body></s:Envelope>`
const id = (value: string) => `<a:MessageID xmlns:a="http://www.w3.org/2005/08/addressing">${value}</a:MessageID>`
const move = (number: string, day: string) => `<f:MoveDelivery ${F}><f:Number>${number}</f:Number><f:Day>${day}</f:Day></f:MoveDelivery>`
const state = (from: { state(): { yardly: unknown } } = business) => from.state().yardly as YardlyState

async function send(path: string, init: RequestInit = {}, base = business.urls.yardly) {
  const response = await fetch(base + path, { ...init, headers: { 'x-api-key': DEV_YARDLY.apiKey, ...(init.headers as Record<string, string>) } })
  return { status: response.status, type: response.headers.get('content-type'), bytes: new Uint8Array(await response.clone().arrayBuffer()), text: await response.text() }
}
const read = (body: string, headers: Record<string, string> = {}) => send('/services/delivery', { method: 'POST', body, headers: { 'content-type': 'text/xml; charset=utf-8', soapaction: '"http://freight.example/GetDelivery"', ...headers } })
const plan = (body: string, action = 'MoveDelivery', base = business.urls.yardly) => send('/services/planning', { method: 'POST', body, headers: { 'content-type': `application/soap+xml; charset=utf-8; action="http://freight.example/${action}"` } }, base)

describe('SOAP', () => {
  it('reads a delivery in 1.1, in ISO-8859-1', async () => {
    const got = await read(envelope('1.1', `<f:GetDelivery ${F}><f:Number>D-4701</f:Number></f:GetDelivery>`))
    expect([got.status, got.type]).toEqual([200, 'text/xml; charset=ISO-8859-1'])
    expect(got.text).toContain('<f:State>planned</f:State><f:Weight unit="kg">12.50</f:Weight><f:Item><f:Article>ART-10</f:Article><f:Pieces>1</f:Pieces></f:Item></f:GetDeliveryResponse>')
  })
  it('moves one in 1.2, once for each MessageID', async () => {
    const world = business.openWorld({ yardly: { deliveries: [{ number: 'D-1' }] } })
    const first = await plan(envelope('1.2', move('D-1', '2027-04-01'), id('m-1')), 'MoveDelivery', world.urls.yardly)
    const again = await plan(envelope('1.2', move('D-1', '2027-04-01'), id('m-1')), 'MoveDelivery', world.urls.yardly)
    expect([first.status, again.text]).toEqual([200, first.text])
    const other = await plan(envelope('1.2', move('D-1', '2027-04-02'), id('m-1')), 'MoveDelivery', world.urls.yardly)
    expect([other.status, other.text]).toEqual([400, expect.stringContaining('was used for another message')])
    expect(state(world).moves.map(({ from, to, messageId }) => [from, to, messageId])).toEqual([['2027-03-01', '2027-04-01', 'm-1']])
    // without a number, each message is a move
    await plan(envelope('1.2', move('D-1', '2027-04-03')), 'MoveDelivery', world.urls.yardly)
    await plan(envelope('1.2', move('D-1', '2027-04-03')), 'MoveDelivery', world.urls.yardly)
    expect(state(world).moves).toHaveLength(3)
    expect((await plan(envelope('1.2', `<f:CancelMove ${F}><f:Number>D-1</f:Number></f:CancelMove>`), 'CancelMove', world.urls.yardly)).text).toContain('<f:Day>2027-04-03</f:Day>')
    world.close()
  })
  it.each([
    ['another version', () => plan(envelope('1.1', move('D-4701', '2027-04-01'))), 500, 'VersionMismatch'],
    ['another content type', () => read(envelope('1.1', ''), { 'content-type': 'application/json' }), 415, 'text/xml'],
    ['no SOAPAction', () => read(envelope('1.1', `<f:GetDelivery ${F}><f:Number>1</f:Number></f:GetDelivery>`), { soapaction: '""' }), 500, 'does not belong'],
    ['the action of another operation', () => plan(envelope('1.2', move('D-4701', '2027-04-01')), 'CancelMove'), 400, 'does not belong'],
    ['elements in another order', () => plan(envelope('1.2', `<f:MoveDelivery ${F}><f:Day>2027-04-01</f:Day><f:Number>D-4701</f:Number></f:MoveDelivery>`)), 400, 'in this order'],
    ['an element that nobody knows', () => plan(envelope('1.2', move('D-4701', '2027-04-01').replace('</f:MoveDelivery>', '<f:Free>1</f:Free></f:MoveDelivery>'))), 400, 'in this order'],
    ['another namespace', () => read(envelope('1.1', '<GetDelivery><Number>1</Number></GetDelivery>')), 500, 'no operation'],
    ['two messages', () => plan(envelope('1.2', move('D-4701', '2027-04-01').repeat(2))), 400, 'one message'],
    ['a head that has to be understood', () => plan(envelope('1.2', move('D-4701', '2027-04-01'), '<x:Pay xmlns:x="urn:x" s:mustUnderstand="true"/>')), 500, 'MustUnderstand'],
    ['an empty MessageID', () => plan(envelope('1.2', move('D-4701', '2027-04-01'), id(''))), 400, 'MessageID is empty'],
    ['a delivery that is on its way', () => plan(envelope('1.2', move('D-4707', '2027-04-01'))), 400, 'NOT_PLANNED'],
    ['a message that is cut off', () => plan(envelope('1.2', move('D-4701', '2027-04-01')).slice(0, -20)), 400, 'cannot be read'],
    ['no sign-in', () => send('/services/planning', { method: 'POST', headers: { 'x-api-key': 'another' } }), 401, 'does not know'],
  ])('refuses %s', async (_, ask, status, words) => {
    const before = state()
    const got = await ask()
    expect([got.status, got.text]).toEqual([status, expect.stringContaining(words)])
    expect(state()).toEqual(before)
  })
  it('describes both services', async () => {
    for (const path of ['/services/delivery?wsdl', '/services/planning?WSDL']) {
      const response = await fetch(business.urls.yardly + path)
      const root = readXmlStrictly(await response.text())
      expect([response.status, root.name, root.ns]).toEqual([200, 'definitions', 'http://schemas.xmlsoap.org/wsdl/'])
    }
  })
  it('fails and answers late as ordered', async () => {
    const world = business.openWorld({ yardly: { deliveries: [{ number: 'D-1' }] } })
    await fetch(`${world.url}/_dev/faults`, { method: 'POST', body: JSON.stringify({ fault: 'lost_answer', system: 'yardly' }) })
    await expect(plan(envelope('1.2', move('D-1', '2027-04-01'), id('m-1')), 'MoveDelivery', world.urls.yardly)).rejects.toThrow()
    expect(state(world).moves).toHaveLength(1)
    await fetch(`${world.url}/_dev/faults`, { method: 'POST', body: JSON.stringify({ fault: 'error_500', system: 'yardly' }) })
    expect((await plan(envelope('1.2', move('D-1', '2027-04-02'), id('m-2')), 'MoveDelivery', world.urls.yardly)).text).toContain('<faultcode>s:Server</faultcode>')
    expect(state(world).moves).toHaveLength(1)
    world.close()
  })
})

describe('the rest of it', () => {
  it('has two elements called Id in two namespaces, and takes a note once for each key', async () => {
    expect((await send('/deliveries/D-4701')).text).toContain('<c:Id>C-100</c:Id>')
    const note = (text: string) => send('/deliveries/D-4701/note', { method: 'PUT', body: `<Note><Text>${text}</Text></Note>`, headers: { 'content-type': 'text/xml', 'idempotency-key': 'k-1' } })
    expect([(await note('a')).text, (await note('a')).text, (await note('b')).status]).toEqual(['{"ok":true,"notes":1}', '{"ok":true,"notes":1}', 409])
    expect(state().notes).toHaveLength(1)
  })
  it('sends its files in the character sets of old programs', async () => {
    const prices = await send('/export/prices.csv?day=2027-03-05')
    expect([prices.type, new TextDecoder('windows-1252').decode(prices.bytes)]).toEqual(['text/csv; charset=windows-1252', 'Liefertag;Preis (EUR);Freie Plätze\r\n2027-03-05;"2.172,50";8\r\n'])
    expect(new TextDecoder('windows-1252').decode((await send('/notes/D-4702.txt')).bytes)).toBe('Tor ist hinter dem Haus.\r\nGrüße an Köln: Schlüssel für 5 € Pfand.\r\n')
    expect((await send('/export/stops', { method: 'POST', body: '<Stops><Day>2027-03-05</Day></Stops>' })).text.split('\n')[0]).toBe('D-4705\tMalmö\t11')
  })
})

describe('the strict reader', () => {
  it.each(['', '<a>', '<a></b>', '<a/><b/>', '<a>&</a>', '<a>&nbsp;</a>', '<a b="1" b="2"/>', '<x:a/>', '<!DOCTYPE a><a/>', '<a>]]></a>', '<a b=1/>', '<a>\u0001</a>', 'a<a/>'])('refuses %p', source => {
    expect(() => readXmlStrictly(source)).toThrow(NotXml)
  })
  it('gives names, namespaces, attributes and texts', () => {
    expect(readXmlStrictly('<?xml version="1.0"?>\n<a xmlns="u:1" xmlns:p="u:2" p:x="1" y="&lt;"><!-- no --><p:b>&#x20AC;<![CDATA[<&]]></p:b></a>\n')).toEqual({ ns: 'u:1', name: 'a', attributes: { '{u:2}x': '1', y: '<' }, text: '', children: [{ ns: 'u:2', name: 'b', attributes: {}, children: [], text: '€<&' }] })
  })
})
