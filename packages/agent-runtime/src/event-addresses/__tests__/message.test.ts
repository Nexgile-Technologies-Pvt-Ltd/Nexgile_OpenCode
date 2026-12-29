/** Reading a message in the three forms in which systems write it, and finding a place in it. */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/json.ts'
import { isReadable, readMessage } from '../message.ts'
import { placeInBody, reachedIn, readPlace, valueIn } from '../place.ts'

const read = (type: string | null, text: string | Uint8Array) => readMessage(type, typeof text === 'string' ? Buffer.from(text) : text)

describe('a message', () => {
  test('as JSON, also with a type that says more, with none, and with "a text"', () => {
    for (const type of ['application/json', 'application/json; charset=utf-8', 'APPLICATION/JSON', 'application/cloudevents+json', 'text/plain', null, '']) expect(read(type, '{"a":1}')).toEqual({ ok: true, form: 'json', body: { a: 1 } })
    expect(read('application/json', '[1,"x",null]')).toEqual({ ok: true, form: 'json', body: [1, 'x', null] })
  })
  test('as a form: every value is a text, and a name twice is a list', () => {
    expect(read('application/x-www-form-urlencoded', 'command=%2Frefund&text=a+b%20c&tag=1&tag=2&empty=')).toEqual({ ok: true, form: 'form', body: { command: '/refund', text: 'a b c', tag: ['1', '2'], empty: '' } })
  })
  test('as a form with JSON in the one field "payload", as GitHub and Slack send it', () => {
    expect(read('application/x-www-form-urlencoded', `payload=${encodeURIComponent('{"action":"opened"}')}`)).toMatchObject({ body: { action: 'opened' } })
    expect(read('application/x-www-form-urlencoded', `payload=${encodeURIComponent('{"action":"opened"}')}&other=1`)).toMatchObject({ body: { payload: '{"action":"opened"}', other: '1' } })
    expect(read('application/x-www-form-urlencoded', 'payload=no+json')).toMatchObject({ body: { payload: 'no json' } })
  })
  test('as XML: the outermost name stays, and prefixes go', () => {
    expect(read('text/xml', '<o:order xmlns:o="urn:x" kind="return"><o:id>7</o:id><o:line>a</o:line><o:line>b</o:line></o:order>')).toEqual({ ok: true, form: 'xml', body: { order: { _kind: 'return', id: '7', line: ['a', 'b'] } } })
    expect(read(null, '  <a>1</a>')).toEqual({ ok: true, form: 'xml', body: { a: '1' } })
    expect(read('application/soap+xml', Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><a>Gr\u00fc\u00dfe</a>', 'latin1'))).toMatchObject({ body: { a: 'Grüße' } })
  })
  test('what cannot be read says why', () => {
    expect(read('application/json', '')).toEqual({ ok: false, why: 'empty' })
    expect(read('application/json', '  \n')).toEqual({ ok: false, why: 'empty' })
    expect(read('application/json', '{"a":')).toEqual({ ok: false, why: 'not_json' })
    expect(read('application/json', '<a/>')).toEqual({ ok: false, why: 'not_json' })
    expect(read('text/xml', '<a><b></a>')).toEqual({ ok: false, why: 'not_xml' })
    expect(read('application/json', new Uint8Array([0x7b, 0xff, 0x7d]))).toEqual({ ok: false, why: 'not_text' })
    for (const type of ['multipart/form-data; boundary=x', 'image/png', 'application/octet-stream', 'text/html']) expect([isReadable(type), read(type, 'x')]).toEqual([false, { ok: false, why: 'other_type' }])
  })
  test('XML that brings rules of its own is refused: nothing is read from this machine, and nothing grows', () => {
    expect(read('text/xml', '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>')).toEqual({ ok: false, why: 'not_xml' })
    expect(read('text/xml', '<!DOCTYPE a [<!ENTITY x "xxxxxxxxxx"><!ENTITY y "&x;&x;&x;&x;">]><a>&y;</a>')).toEqual({ ok: false, why: 'not_xml' })
  })
  test('one that is a hundred thousand levels deep holds nobody up', () => {
    const began = performance.now()
    expect(read('application/json', '['.repeat(100_000) + ']'.repeat(100_000)).ok).toBe(false)
    expect(read('text/xml', '<a>'.repeat(100_000)).ok).toBe(false)
    expect(performance.now() - began).toBeLessThan(1_000)
  })
  test('names that every object has are fields like others', () => {
    for (const [type, text] of [['application/json', '{"__proto__":{"admin":true},"constructor":"x"}'], ['application/x-www-form-urlencoded', '__proto__=x&constructor=y']] as const) {
      const found = read(type, text)
      expect(found.ok && Object.keys(found.body as object)).toEqual(['__proto__', 'constructor'])
      expect((found as unknown as { body: { admin?: boolean } }).body.admin).toBeUndefined()
    }
    expect(({} as { admin?: boolean }).admin).toBeUndefined()
  })
})

describe('a place', () => {
  const body: Json = { customer: { id: 'C-1', 'e-mail': 'a@acme.test', '@odata.type': '#x', 'a.b': 1, 'say "x"': 2 }, items: [{ sku: 'A' }, { sku: 'B' }], none: null }
  test('every place that is written for a message is read as the same one', () => {
    for (const way of [[], ['customer', 'id'], ['customer', 'e-mail'], ['customer', '@odata.type'], ['customer', 'a.b'], ['customer', 'say "x"'], ['items', 1, 'sku'], ['', 'ä', '1', '__proto__']]) expect(readPlace(placeInBody(way))).toEqual({ of: 'body', way })
    expect(['customer', 'id'].length && placeInBody(['customer', 'id'])).toBe('body.customer.id')
    expect(placeInBody(['items', 0, '@odata.type'])).toBe('body.items[0]["@odata.type"]')
  })
  test('the value there', () => {
    const at = (text: string) => {
      const place = readPlace(text)
      return place?.of === 'body' ? valueIn(body, place.way) : 'no place'
    }
    expect([at('body.customer.id'), at('body.customer["a.b"]'), at('body.items[1].sku'), at('body.none')]).toEqual(['C-1', 1, 'B', null])
    expect(['body.nothing', 'body.customer.id.more', 'body.items[7]', 'body.items.sku', 'body.none.more', 'body.toString', 'body.items.length', 'body.customer.__proto__', 'body.constructor.name'].map(at)).toEqual(Array(9).fill(undefined))
    expect(at('body')).toEqual(body)
  })
  test('of a header, by its name in small letters, and what the event says of itself', () => {
    expect(readPlace('headers.X-Shop')).toEqual({ of: 'headers', name: 'x-shop' })
    expect(['event', 'id', 'at'].map(readPlace)).toEqual([{ of: 'event' }, { of: 'id' }, { of: 'at' }])
  })
  test('what is none', () => {
    for (const text of ['', 'customer.id', 'body.', 'body..id', 'body[', 'body[x]', 'body["x"', 'body.items[-1]', 'body.a b', 'bodyx', 'headers.', 'headers.a b', 'headers.ä', 'event.x', `body.${'a'.repeat(600)}`, `body${'.a'.repeat(31)}`, 'body["\\x"]']) expect(readPlace(text)).toBeNull()
  })
  test('how far a way goes', () => {
    expect([reachedIn(body, ['customer', 'number']), reachedIn(body, ['order', 'id']), reachedIn(body, ['customer', 'id']), reachedIn(body, ['none', 'x'])]).toEqual([['customer'], [], ['customer', 'id'], ['none']])
  })
})
