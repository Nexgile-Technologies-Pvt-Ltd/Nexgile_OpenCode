/** Reading a file: JSON and YAML, versions, broken and hostile files, and references. */
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { processorTime } from '../../__tests__/processor-time.ts'
import { follow, MOST_CHARACTERS, MOST_CHARACTERS_OF_YAML, partOf, readApiFile, textOfFile, type Fields } from '../file.ts'
import { draftFromOpenApi, operationsIn } from '../index.ts'
import { answers, at, draftsOf, fileOf, group, json, pointsOf, problemsOf, READ_AT, ref } from './api.ts'

const text = { type: 'string' }
const code = (file: string) => { const read = readApiFile(file); return read.ok ? read.file.version : read.code }

describe('the text in the bytes of a file', () => {
  const bytes = (...given: (string | number[])[]) => Uint8Array.from(given.flatMap((one) => (typeof one === 'string' ? [...new TextEncoder().encode(one)] : one)))
  const wide = (words: string, isLittle: boolean) => [...words].flatMap((letter) => { const code = letter.charCodeAt(0); return isLittle ? [code & 255, code >> 8] : [code >> 8, code & 255] })
  const says = 'title: Größe in €'

  test.each([
    ['UTF-8', bytes(says)],
    ['UTF-8 with a mark in front', bytes([0xef, 0xbb, 0xbf], says)],
    ['UTF-16 of Windows', bytes([0xff, 0xfe], wide(says, true))],
    ['UTF-16 the other way round', bytes([0xfe, 0xff], wide(says, false))],
    ['the letters of Western Europe', bytes('title: Gr', [0xf6, 0xdf], 'e in ', [0x80])],
  ])('%s', (_form, given) => { expect(textOfFile(given)).toBe(says) })

  test('an empty file is an empty text, and tabs and line ends stay', () => {
    expect(textOfFile(bytes())).toBe('')
    expect(textOfFile(bytes('a:\r\n\tb\f\n'))).toBe('a:\r\n\tb\f\n')
  })

  test.each([
    ['a picture', bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])],
    ['a packed file', bytes('PK', [3, 4, 20, 0, 0, 0, 8, 0])],
    ['a text with a zero', bytes('{"openapi":"3.1.0"}', [0])],
    ['half a letter of UTF-16', bytes([0xff, 0xfe, 0x7b, 0, 0x22])],
    ['UTF-16 without its mark', bytes(wide('{}', true))],
  ])('%s is none', (_what, given) => { expect(textOfFile(given)).toBeNull() })
})

describe('which files can be read', () => {
  test('OpenAPI 3.0 and 3.1, as JSON and as YAML, also with a mark of the byte order in front', () => {
    expect(code('{"openapi":"3.0.3","paths":{}}')).toBe('3.0.3')
    expect(code('\uFEFF{"openapi":"3.1.0"}')).toBe('3.1.0')
    expect(code('openapi: 3.1.1\npaths: {}\n')).toBe('3.1.1')
    // YAML makes a number of it.
    expect(code('openapi: 3.0\n')).toBe('3')
    expect(code('swagger: 2.0\n')).toBe('2.0')
    expect(code('{"swagger":"2.0","paths":{}}')).toBe('2.0')
  })

  test.each([
    ['', 'empty'], [' \n\t', 'empty'], ['{"openapi": "3.1.0"', 'not_readable'], ['a: b: c', 'not_readable'], ['<html><body>Sign in</body></html>', 'not_openapi'], ['just words', 'not_openapi'], ['[]', 'not_openapi'], ['null', 'not_openapi'],
    ['{"asyncapi":"3.0.0"}', 'not_openapi'], ['{"openapi":true}', 'not_openapi'], ['{"swagger":"1.2"}', 'other_version'], ['{"openapi":"2.0"}', 'other_version'], ['{"openapi":"4.0.0"}', 'other_version'], ['{"openapi":"3.1.0 and more"}', 'other_version'],
  ])('%p is refused as %p', (file, wanted) => { expect(code(file)).toBe(wanted) })

  test('a web page that was saved instead of the file is called one', () => {
    for (const page of ['<!DOCTYPE html><html><body><a style="color: red">API: x</a></body></html>', ' \n<html lang="en"><p>a: b: c</p></html>']) {
      expect(readApiFile(page)).toEqual({ ok: false, code: 'not_readable', message: 'This file is neither JSON nor YAML. It is a web page. The page has a link to the file, or a button that downloads it.' })
    }
  })

  test('says what is wrong in words, with the place of a mistake in YAML', () => {
    const read = readApiFile('openapi: 3.1.0\npaths: {a: [}\n')
    expect(read).toMatchObject({ ok: false, code: 'not_readable' })
    expect((read as { message: string }).message).toMatch(/^This file is neither JSON nor YAML\. .+ \(at character \d+\)$/)
    expect((readApiFile('{"swagger":"1.2"}') as { message: string }).message).toContain('version 1.2')
    expect((readApiFile('<html><body>Sign in</body></html>') as { message: string }).message).toBe('This file does not describe a service: it is no OpenAPI file, no Postman collection and no cURL command.')
  })

  test('refuses what is too large before it reads it', () => {
    const begun = processorTime()
    expect(code(`{"openapi":"3.1.0","a":"${'x'.repeat(MOST_CHARACTERS)}"}`)).toBe('too_large')
    expect(code(`openapi: 3.1.0\na: ${'x'.repeat(MOST_CHARACTERS_OF_YAML)}`)).toBe('too_large')
    expect(processorTime() - begun).toBeLessThan(2_000)
  })

  test('a small YAML file of aliases that would become gigabytes as text stays small', async () => {
    const lines = ['a0: &a0 {type: object, properties: {x: {type: string}, y: {type: string}}}']
    for (let level = 1; level < 40; level++) lines.push(`a${level}: &a${level} {type: object, properties: {${Array.from({ length: 9 }, (_, index) => `p${index}: *a${level - 1}`).join(', ')}}}`)
    const file = `openapi: 3.1.0\ninfo: {title: t, version: '1'}\n${lines.join('\n')}\npaths:\n  /a:\n    get:\n      responses: {'200': {content: {application/json: {schema: *a39}}}}\n`
    const begun = processorTime()
    const drafts = await draftsOf(file)
    expect(processorTime() - begun).toBeLessThan(2_000)
    expect(pointsOf(drafts, 'list-a').map(({ code: one }) => one)).toContain('too_deep')
    expect(problemsOf(drafts.finds)).toEqual([])
  })

  test('a value that stands inside itself, and one that is 100,000 levels deep, end in an answer', async () => {
    const inside = await draftFromOpenApi({ text: 'openapi: 3.1.0\npaths:\n  /a:\n    get:\n      responses: {"200": {content: {application/json: {schema: &s {type: object, properties: {again: *s, id: {type: string}}}}}}}\n', ref: 'x', connection: 'x', readAt: READ_AT })
    expect(inside.ok && problemsOf(inside.finds)).toEqual([])
    expect(inside.ok && at(inside, 'GET /a')['output']).toMatchObject({ properties: { id: text } })
    const deep = `{"openapi":"3.1.0","paths":{"/a":{"get":{"responses":{"200":{"content":{"application/json":{"schema":${'{"type":"array","items":'.repeat(100_000)}{}${'}'.repeat(100_000)}}}}}}}}}`
    const read = await draftFromOpenApi({ text: deep, ref: 'x', connection: 'x', readAt: READ_AT })
    expect(read.ok || read.code === 'not_readable').toBe(true)
  })

  test('names that every object of JavaScript has are names like all others', async () => {
    const file = `{"openapi":"3.1.0","info":{"title":"t"},"paths":{"/constructor":{"get":{"operationId":"toString","responses":{"200":{"content":{"application/json":{"schema":{"type":"object","properties":{"__proto__":{"type":"string"},"hasOwnProperty":{"type":"string"},"constructor":{"type":"object","properties":{"id":{"type":"string"}}}}}}}}}},"__proto__":{"get":{}}},"/__proto__":{"get":{"responses":{}}}}}`
    const drafts = await draftsOf(file)
    expect(drafts.counts.reads).toBe(2)
    expect(problemsOf(drafts.finds)).toEqual([])
    expect(({} as Record<string, unknown>)['type']).toBeUndefined()
    expect(partOf({}, { $ref: '#/constructor' }).ok).toBe(false)
    expect(follow({}, '#/toString')).toEqual({ ok: false, missing: { ref: '#/toString', why: 'not_there' } })
  })
})

describe('references', () => {
  const root: Fields = { components: { schemas: { A: { type: 'string' }, 'with/slash': { type: 'integer' }, ü: { type: 'boolean' }, B: { $ref: '#/components/schemas/A' }, X: { $ref: '#/components/schemas/Y' }, Y: { $ref: '#/components/schemas/X' }, C: { $ref: '#/components/schemas/A', description: 'more' } } }, list: [1, { two: 2 }] }

  test('are followed inside the file, over several steps and with special characters', () => {
    const value = (address: string) => { const found = follow(root, address); return found.ok ? found.value : found.missing.why }
    expect(value('#/components/schemas/B')).toEqual({ type: 'string' })
    expect(value('#/components/schemas/with~1slash')).toEqual({ type: 'integer' })
    expect(value('#/components/schemas/%C3%BC')).toEqual({ type: 'boolean' })
    expect(value('#/list/1/two')).toBe(2)
    expect(value('#/list/9')).toBe('not_there')
    expect(value('#/list/-1')).toBe('not_there')
    expect(value('#anchor')).toBe('not_there')
    // Words beside a reference are not lost.
    expect(value('#/components/schemas/C')).toEqual({ $ref: '#/components/schemas/A', description: 'more' })
    expect(partOf(root, { $ref: '#/components/schemas/C' })).toEqual({ ok: true, part: { type: 'string', description: 'more' } })
  })

  test('that lead back to themselves end', () => {
    expect(follow(root, '#/components/schemas/X')).toMatchObject({ ok: false, missing: { why: 'circle' } })
    expect(partOf(root, { $ref: '#/components/schemas/X' })).toMatchObject({ ok: false })
  })

  describe('to another file or to an address', () => {
    const fetching = spyOn(globalThis, 'fetch')
    beforeEach(() => { fetching.mockClear() })
    afterEach(() => { expect(fetching).not.toHaveBeenCalled() })

    test.each([
      ['https://example.com/schemas.json#/Invoice', 'is an address. Nothing is loaded from the network'],
      ['//example.com/schemas.json', 'is an address. Nothing is loaded from the network'],
      ['file:///etc/passwd', 'is an address. Nothing is loaded from the network'],
      ['./schemas/invoice.yaml#/Invoice', 'is in another file'],
      ['../../../../etc/passwd', 'is in another file'],
      ['#/components/schemas/Nobody', 'is not in this file'],
    ])('%p in every place where one can stand: nothing is loaded, and the draft says what is missing', async (address, says) => {
      const away = { $ref: address }
      const drafts = await draftsOf(fileOf({
        '/whole': away,
        '/field': { get: answers(group({ id: text, customer: away })) },
        '/answer': { get: { responses: { 200: away } } },
        '/schema': { get: answers(away) },
        '/parameter/{id}': { get: { parameters: [away], ...answers(group({ id: text })) } },
        '/body': { post: { requestBody: away, ...answers(group({ id: text })) } },
        '/sent': { post: { requestBody: { required: true, ...json(group({ amount: text, customer: away })) } } },
      }))
      // A whole path is missing.
      expect(drafts.leftOut).toHaveLength(1)
      expect(drafts.leftOut[0]).toMatchObject({ place: '/whole', code: 'missing_part' })
      expect(drafts.leftOut[0]!.text).toContain(says)
      expect(drafts.leftOut[0]!.text).toContain(JSON.stringify(address))
      // One field is missing: the others stay.
      expect(at(drafts, 'GET /field')['output']).toEqual(group({ id: text }) as object)
      expect(pointsOf(drafts, 'list-field', 'missing_part')).toMatchObject([{ kind: 'warning', field: 'output', text: `The description of \`customer\` is not in this file (${address}). The draft leaves it out.` }])
      // The answer is missing: the draft asks, and does not make one up.
      for (const place of ['GET /answer', 'GET /schema']) { expect(at(drafts, place)).not.toHaveProperty('output'); expect(pointsOf(drafts, at(drafts, place).id, 'answer_unknown')).toMatchObject([{ kind: 'question' }]) }
      expect(pointsOf(drafts, 'get-parameter', 'parameter_missing')[0]!.text).toContain(says)
      expect(pointsOf(drafts, 'create-body', 'body_unknown')).toMatchObject([{ kind: 'question', risk: 'middle' }])
      // A field that has to be sent is missing: that is no small thing.
      expect(pointsOf(drafts, 'create-sent', 'missing_part')).toMatchObject([{ risk: 'middle', text: expect.stringContaining('The service needs it, so add it before anybody uses this.') }])
      expect(problemsOf(drafts.finds)).toEqual([])
    })
  })

  test('in circles: the draft goes once around and says where it stopped', async () => {
    const drafts = await draftsOf(fileOf({ '/people/{id}': { get: answers(ref('Person')) }, '/people': { get: answers({ type: 'array', items: ref('Person') }) } }, {
      components: { schemas: { Person: group({ id: text, manager: ref('Person'), team: ref('Team') }, ['id']), Team: group({ name: text, members: { type: 'array', items: ref('Person') } }) } },
    }))
    expect(at(drafts, 'GET /people/{id}')['output']).toEqual({ type: 'object', properties: { id: text, team: { type: 'object', properties: { name: text }, required: ['name'] } }, required: ['id'] })
    expect(pointsOf(drafts, 'get-person', 'circle')).toMatchObject([{ text: '`manager` and `team.members[]` would hold the same shape inside itself again. The draft leaves them out.' }])
    expect(problemsOf(drafts.finds)).toEqual([])
  })
})

test('the list for the choice says the same refusals, and an empty service is no draft', async () => {
  expect(operationsIn('')).toMatchObject({ ok: false, code: 'empty' })
  expect(await draftFromOpenApi({ text: fileOf({}), ref: 'x', connection: 'x', readAt: READ_AT })).toMatchObject({ ok: false, code: 'nothing_there' })
  expect(await draftFromOpenApi({ text: '{"openapi":"3.1.0"}', ref: 'x', connection: 'x', readAt: READ_AT })).toMatchObject({ ok: false, code: 'nothing_there' })
})
