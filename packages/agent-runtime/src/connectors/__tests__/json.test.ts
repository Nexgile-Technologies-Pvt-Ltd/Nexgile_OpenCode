/** Answers of systems: every digit of a number, and a stream in pieces. */
import { describe, expect, test } from 'bun:test'
import { fitted, outputSchemaOf } from '../output.ts'
import { CallFailure, networkFailure, outcomeOf } from '../failure.ts'
import { readJson, textOf } from '../json.ts'

describe('a number in an answer', () => {
  test('stays a number when JavaScript holds each of its digits', () => {
    for (const text of ['0', '-0.5', '120.10', '1e3', '9007199254740991', '0.000001', '1.0000000000000000', '100000000000000000000', '-12345678901234.5']) expect({ text, value: readJson(text) }).toEqual({ text, value: Number(text) })
  })

  test('becomes its text when a digit would be lost, so that no amount changes silently', () => {
    for (const text of ['1234567890123456.78', '9007199254740993', '0.12345678901234567890', '1e400', '1e-400', '-99999999999999999.99', '123456789012345678901e-3']) expect({ text, value: readJson(text) }).toEqual({ text, value: text })
    expect(readJson('{"rows":[{"amount":1234567890123456.78,"count":2}]}')).toEqual({ rows: [{ amount: '1234567890123456.78', count: 2 }] })
  })

  test('is the exact amount that the package names', () => {
    const schema = outputSchemaOf({ type: 'object', properties: { amount: { type: 'string', format: 'decimal', sent_as: 'number' } } })
    expect(fitted(schema, readJson('{"amount":1234567890123456.78}')!, 'the system')).toEqual({ amount: '1234567890123456.78' })
    expect(fitted(schema, readJson('{"amount":120.10}')!, 'the system')).toEqual({ amount: '120.1' })
  })

  test('a text that is no JSON is no value', () => {
    for (const text of ['', '{', '{"a":1', 'NaN', "{'a':1}"]) expect(readJson(text)).toBeUndefined()
  })
})

test('a value that goes deeper than anything here looks is none, and one that does not is read', () => {
  const nested = (levels: number) => `${'[{"a":'.repeat(levels / 2)}1.0${'}]'.repeat(levels / 2)}`
  expect(JSON.stringify(readJson(nested(200)))).toBe(nested(200).replace('1.0', '1'))
  for (const levels of [202, 20_000, 1_000_000]) expect([levels, readJson(nested(levels))]).toEqual([levels, undefined])
})

describe('an answer that does not fit', () => {
  const problem = (schema: Parameters<typeof outputSchemaOf>[0], value: Parameters<typeof fitted>[1]) => {
    try {
      return fitted(outputSchemaOf(schema), value, 'the system')
    } catch (error) {
      return (error as CallFailure).message
    }
  }

  test('is described by its place and never by its value', () => {
    const schema = { type: 'object', properties: { rows: { type: 'array', items: { type: 'object', properties: { state: { type: 'string', enum: ['open', 'paid'] }, sum: { type: 'string', format: 'decimal' } }, required: ['state'] } } } }
    expect(problem(schema, { rows: [{ state: 'open' }, { state: 'Secret of Ada' }] })).toBe('The answer of the system does not fit the output that the package names: "rows[1].state" has a value that is not possible there.')
    expect(problem(schema, { rows: [{}] })).toContain('"rows[0].state" is missing')
    expect(problem(schema, { rows: [{ state: 'open', sum: 'Ada' }] })).not.toContain('Ada')
    expect(problem(schema, 'Ada')).toBe('The answer of the system does not fit the output that the package names: it is of another kind.')
  })

  test('a schema of another kind is a mistake of the program', () => {
    expect(() => outputSchemaOf({ type: 'object', properties: {}, additionalProperties: false })).toThrow(TypeError)
  })
})

describe('the text of an answer', () => {
  const stream = (...parts: Uint8Array[]) => new ReadableStream<Uint8Array>({ start: (c) => { for (const part of parts) c.enqueue(part); c.close() } })
  const read = async (body: ReadableStream<Uint8Array> | null, maxBytes = 1_000_000) => {
    let text = ''
    for await (const part of textOf(body, { maxBytes, system: 'the system' })) text += part
    return text
  }

  test('is whole when a character is cut in two', async () => {
    const bytes = new TextEncoder().encode('Grüße ✓ 你好 👍')
    for (let cut = 0; cut <= bytes.length; cut++) expect(await read(stream(bytes.subarray(0, cut), bytes.subarray(cut)))).toBe('Grüße ✓ 你好 👍')
    expect(await read(null)).toBe('')
  })

  test('has a limit', async () => {
    const million = new Uint8Array(1_000_000).fill(97)
    expect((await read(stream(million))).length).toBe(1_000_000)
    const failure = await read(stream(million, new Uint8Array(1))).catch((error: CallFailure) => error)
    expect(failure).toMatchObject({ kind: 'unusable', code: 'too_large', message: 'The answer of the system has more than 1 MB.' })
  })
})

describe('a failure on the way', () => {
  const kindOf = (code: string) => networkFailure(Object.assign(new TypeError('fetch failed'), { cause: { code } }), 'the system').kind

  test('only a call that is proven to have stayed here was not sent', () => {
    for (const code of ['ECONNREFUSED', 'ConnectionRefused', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'FailedToOpenSocket', 'EMFILE', 'ENFILE', 'ENOBUFS', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID']) expect({ code, kind: kindOf(code) }).toEqual({ code, kind: 'not_sent' })
    for (const code of ['ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ConnectionClosed', 'UND_ERR_SOCKET', '', 'something else: ECONNREFUSED']) expect({ code, kind: kindOf(code) }).toEqual({ code, kind: 'not_known' })
  })

  test('a proxy that opens no way has not let anything out, and one that wants another login says so', () => {
    const refused = (status: string) => networkFailure(Object.assign(new Error(`Proxy refused to open a tunnel: ${status}`), { code: 'ERR_PROXY_TUNNEL' }), 'the system')
    expect(refused('407 Proxy Authentication Required')).toMatchObject({ kind: 'not_sent', code: 'proxy_refused', mayPass: false })
    expect(refused('502 Bad Gateway')).toMatchObject({ kind: 'not_sent', code: 'not_reachable', mayPass: true, message: 'The proxy opens no way to the system (HTTP 502).' })
  })

  test('an answer that cannot be used gives nothing to a read, and leaves a write open', () => {
    const failure = new CallFailure('unusable', 'bad_answer', 'the system says no')
    expect(outcomeOf(failure, 'read')).toEqual({ kind: 'refused', code: 'bad_answer', message: 'The system says no' })
    expect(outcomeOf(failure, 'write').kind).toBe('not_known')
    expect(outcomeOf(new CallFailure('refused', 'a', 'b'), 'write').kind).toBe('refused')
  })
})
