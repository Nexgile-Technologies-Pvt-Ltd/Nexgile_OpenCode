import { describe, expect, test } from 'bun:test'
import { TASK_START_FIELD_MAX, TASK_START_FIELDS_TOTAL_MAX } from '@nexgile/shared/threads/task-starts'
import { fieldsOf, hidden, idOf, readContent, readForm, runFields, titleOf, valueAt, type Content, type Read } from '../message.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const read = (type: string | null, text: string): Read => readContent(type, bytes(text))
const content = (value: unknown): Content => ({ kind: 'json', value })
const taken = (r: Read): Content => {
  if (!r.ok) throw new Error(r.problem)
  return r.content
}

describe('what a message is read as', () => {
  test('JSON by its type, by any +json type, and by what it is when nothing names a type', () => {
    for (const type of ['application/json', 'application/json; charset=utf-8', 'application/vnd.any+json', 'Application/JSON', null]) expect(read(type, '{"a":1}')).toEqual({ ok: true, content: { kind: 'json', value: { a: 1 } } })
    for (const [text, value] of [['"only a text"', 'only a text'], ['[1,2]', [1, 2]], ['null', null], ['5', 5]] as const) expect(read('application/json', text)).toEqual({ ok: true, content: { kind: 'json', value } })
  })
  test('an empty message is one too', () => {
    for (const type of ['application/json', 'text/plain', 'application/x-www-form-urlencoded', null]) expect(read(type, '')).toEqual({ ok: true, content: { kind: 'empty', value: null } })
  })
  test('a form: names that come twice are a list, and a JSON in `payload` is the message', () => {
    expect(taken(read('application/x-www-form-urlencoded', 'a=1&b=x+y&a=2'))).toEqual({ kind: 'form', value: { a: ['1', '2'], b: 'x y' } })
    expect(taken(read('application/x-www-form-urlencoded', `payload=${encodeURIComponent('{"action":"opened"}')}`))).toEqual({ kind: 'json', value: { action: 'opened' } })
    expect(taken(read('application/x-www-form-urlencoded', 'payload=just+words'))).toEqual({ kind: 'form', value: { payload: 'just words' } })
  })
  test('a form with a file: its name and size, never what is in it', async () => {
    const form = new FormData()
    form.append('subject', 'Broken door')
    form.append('picture', new File(['the inside of the file'], 'door.png', { type: 'image/png' }))
    const res = new Response(form)
    const got = await readForm(res.headers.get('content-type')!, new Uint8Array(await res.arrayBuffer()))
    expect(taken(got).value).toEqual({ subject: 'Broken door', picture: 'door.png (a file with 22 bytes; it is not kept)' })
    expect(await readForm('multipart/form-data', bytes('no form'))).toMatchObject({ ok: false, code: 'bad_request' })
  })
  test('XML and YAML are text', () => {
    expect(taken(read('application/xml', '<a/>'))).toEqual({ kind: 'text', value: '<a/>' })
  })
  test('text as it came, also one that is no UTF-8 when its type says so', () => {
    expect(taken(read('text/plain', 'Zürich ✓'))).toEqual({ kind: 'text', value: 'Zürich ✓' })
    expect(taken(readContent('text/plain; charset=iso-8859-1', new Uint8Array([0x5a, 0xfc])))).toEqual({ kind: 'text', value: 'Zü' })
    expect(taken(readContent('application/json', new Uint8Array([0xff, 0xfe, ...new Uint8Array(new Uint16Array([...'{"a":"ü"}'].map((c) => c.charCodeAt(0))).buffer)])))).toEqual({ kind: 'json', value: { a: 'ü' } })
  })
  test('what it cannot be read as says why', () => {
    expect(read('application/json', '{"a":')).toEqual({ ok: false, code: 'bad_request', problem: 'The message is not valid JSON.' })
    expect(read('application/pdf', '%PDF')).toMatchObject({ ok: false, code: 'unsupported_media_type' })
    expect(read('image/png', 'x')).toMatchObject({ ok: false, code: 'unsupported_media_type' })
    expect(readContent('text/plain', new Uint8Array([0xc3, 0x28]))).toMatchObject({ ok: false, code: 'bad_request' })
  })
  test('64 levels are read, 65 are not, and a bracket inside a text is no level', () => {
    const deep = (n: number) => '['.repeat(n) + ']'.repeat(n)
    expect(read('application/json', deep(64)).ok).toBe(true)
    expect(read('application/json', deep(65))).toMatchObject({ ok: false, code: 'message_refused' })
    expect(read('application/json', JSON.stringify({ a: '['.repeat(500), b: '\\"[' })).ok).toBe(true)
    expect(read('application/json', '['.repeat(200_000))).toMatchObject({ ok: false, code: 'message_refused' })
  })
  test('a number that a program cannot keep stays as it was written', () => {
    expect(taken(read('application/json', '{"id":12345678901234567890,"n":[1.10,-3e2,9007199254740993],"s":"12345678901234567890"}')).value).toEqual({ id: '12345678901234567890', n: [1.1, -300, '9007199254740993'], s: '12345678901234567890' })
  })
})

describe('keys are hidden before anything is kept', () => {
  test('by what they look like and by the name they stand under, at any depth, and nothing else', () => {
    const token = `ghp_${'a1B2'.repeat(9)}`
    const got = hidden(content({ token: 'abc', nested: [{ 'api-key': 5, note: `use ${token} now` }], password: '', secret: true, title: 'Crash in checkout', keyboard: 'qwerty', count: 3 }))
    const text = JSON.stringify(got.value)
    expect(text).not.toContain(token)
    expect(text).not.toContain('abc')
    expect(got.value).toMatchObject({ password: '', secret: true, title: 'Crash in checkout', keyboard: 'qwerty', count: 3 })
    expect((got.value as { nested: Array<Record<string, unknown>> }).nested[0]!['api-key']).not.toBe(5)
  })
  test('in a text and in a form too', () => {
    const key = `sk-${'Ab12'.repeat(10)}`
    expect(String(hidden({ kind: 'text', value: `line one\npassword: hunter2hunter2\n${key}` }).value)).not.toMatch(/hunter2|sk-Ab12/)
    expect(JSON.stringify(hidden({ kind: 'form', value: { access_token: 'x', words: 'hello' } }).value)).toBe(JSON.stringify({ access_token: (hidden({ kind: 'form', value: { access_token: 'x' } }).value as { access_token: string }).access_token, words: 'hello' }))
  })
  test('the names that every object has are fields like others', () => {
    const got = hidden(taken(read('application/json', '{"__proto__":{"admin":true},"constructor":"c"}')))
    expect(({} as { admin?: boolean }).admin).toBeUndefined()
    expect(valueAt(got, '__proto__.admin')).toBe('true')
    expect(valueAt(got, 'toString')).toBeUndefined()
  })
})

describe('the fields of a run', () => {
  const alarm = content({ title: 'Checkout is slow', labels: { service: 'shop', 'app.kubernetes.io/name': 'web' }, alerts: [{ value: 3 }, { value: 7 }], tags: ['a', 'b'], empty: null })
  test('each by its way: names with dots, places in a list, short lists in one line', () => {
    expect(valueAt(alarm, 'labels.service')).toBe('shop')
    expect(valueAt(alarm, 'labels.app.kubernetes.io/name')).toBe('web')
    expect(valueAt(alarm, 'alerts.1.value')).toBe('7')
    expect(valueAt(alarm, 'tags')).toBe('a, b')
    expect(valueAt(alarm, 'labels')).toBe('{"service":"shop","app.kubernetes.io/name":"web"}')
    expect(valueAt(alarm, 'nothing.here')).toBeUndefined()
  })
  test('those that the instructions ask for come first and always, the others as they were picked', () => {
    const names = (picked: string[] | null, uses: string[] = []) => runFields(alarm, uses, picked).fields.map((f) => f.name)
    expect(names(null)[0]).toBe('title')
    expect(names(null).length).toBeGreaterThan(5)
    expect(names(['tags'], ['labels.service'])).toEqual(['labels.service', 'tags'])
    expect(names([], ['title'])).toEqual(['title'])
    expect(names([])).toEqual([])
    expect(runFields(alarm, ['who'], ['title']).missing).toEqual(['who'])
  })
  test('one that is too long is cut and says so, and all together have a limit too', () => {
    const long = runFields(content({ text: 'x'.repeat(TASK_START_FIELD_MAX + 50) }), [], null).fields[0]!
    expect(long.value.length).toBeLessThanOrEqual(TASK_START_FIELD_MAX)
    expect(long.cut).toBeTruthy()
    const many = runFields(content(Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`f${i}`, 'y'.repeat(500)]))), [], null)
    expect(many.fields.reduce((sum, f) => sum + f.value.length, 0)).toBeLessThanOrEqual(TASK_START_FIELDS_TOTAL_MAX)
    expect(many.left).toBeGreaterThan(0)
  })
  test('a text is the field `text`, and a letter is never cut in half', () => {
    expect(runFields({ kind: 'text', value: 'Good morning' }, ['text'], null).fields).toEqual([{ name: 'text', value: 'Good morning' }])
    const value = runFields({ kind: 'text', value: `${'x'.repeat(TASK_START_FIELD_MAX - 1)}😀 and more` }, [], null).fields[0]!.value
    expect(value.isWellFormed()).toBe(true)
  })
  test('the list of fields to pick from stops at its limit', () => {
    const got = fieldsOf(content(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${i}`, i]))), 10)
    expect([got.fields.length, got.left]).toEqual([10, 20])
  })
})

describe('a message that somebody wrote to hold the server up', () => {
  // 256 KB, the most that an address takes. Before, each of them took between twelve seconds and some minutes, and nobody else was answered meanwhile
  const KB = 250_000
  const long = (part: string) => part.repeat(Math.ceil(KB / part.length))
  test.each([
    ['one name a hundred thousand times', 'application/x-www-form-urlencoded', long('&=')],
    ['beginnings of keys', 'text/plain', long('sk-')],
    ['names of passwords', 'text/plain', long('password:')],
    ['beginnings of keys in JSON', 'application/json', JSON.stringify({ a: long('glpat-'), b: 1 })],
  ])('is read in a moment: %s', (_name, type, text) => {
    const began = performance.now()
    const got = hidden(taken(read(type, text)))
    titleOf(got)
    runFields(got, [], null)
    expect(performance.now() - began).toBeLessThan(3_000)
  })
})

describe('the first words and the id', () => {
  test('a title from the usual names, in one line', () => {
    expect(titleOf(content({ issue: { title: 'Login fails\non Safari' } }))).toBe('Login fails')
    expect(titleOf(content({ title: '', message: 'Disk full' }))).toBe('Disk full')
    expect(titleOf({ kind: 'text', value: '\n\n  First line \nsecond' })).toBe('First line')
    expect(titleOf({ kind: 'empty', value: null })).toBeNull()
  })
  const none = new Headers()
  test('from the headers that tools send, else from where the person says', () => {
    expect(idOf(null, new Headers({ 'idempotency-key': 'k1' }), content({}))).toBe('k1')
    expect(idOf(null, new Headers({ 'x-github-delivery': 'g1' }), content({}))).toBe('g1')
    expect(idOf(null, none, content({ id: 'evt_1' }))).toBeNull()
    expect(idOf(null, new Headers({ 'stripe-signature': 't=1,v1=0' }), content({ id: 'evt_1' }))).toBe('evt_1')
    // the id of the setting, the same for every message, unless it is the tool that means the message with it
    expect(idOf(null, new Headers({ 'x-webhook-id': '7' }), content({}))).toBeNull()
    expect(idOf(null, new Headers({ 'x-webhook-id': '7', 'x-pagerduty-signature': 'v1=0' }), content({}))).toBe('7')
    expect(idOf({ in: 'field', name: 'alert.id' }, new Headers({ 'idempotency-key': 'k1' }), content({ alert: { id: 9 } }))).toBe('9')
    expect(idOf({ in: 'header', name: 'X-Mine' }, new Headers({ 'x-mine': ' m ' }), content({}))).toBe('m')
    expect(idOf({ in: 'header', name: 'not a header name' }, none, content({}))).toBeNull()
    expect(idOf({ in: 'field', name: 'id' }, none, content({ id: null }))).toBeNull()
    expect(idOf({ in: 'field', name: 'id' }, none, content({ id: '' }))).toBeNull()
  })
})
