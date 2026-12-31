/** JSON as somebody looks at it: nothing of a number is lost, and a beginning is shown as far as it goes. */
import { describe, expect, test } from 'bun:test'
import { type JsonNode, readableJson, readJson, readJsonLines, sayPlace } from '../index.ts'

const plain = (node: JsonNode): unknown =>
  node.kind === 'object' ? { ...Object.fromEntries(node.fields.map(({ name, value }) => [name, plain(value)])), ...(node.isCut && { '…': true }) } : node.kind === 'list' ? [...node.entries.map(plain), ...(node.isCut ? ['…'] : [])] : node.raw

describe('a tree', () => {
  test('has each value as it is written', () => {
    const read = readJson(' {"a": 9007199254740993.10, "b\\u0022": [true, null, "ö </script>"], "c": {}, "d": [] , "a": -1e5}\n')!
    expect(read.isWhole).toBe(true)
    expect(read.root).toMatchObject({ kind: 'object', isCut: false, fields: [{ name: 'a', value: { kind: 'number', raw: '9007199254740993.10' } }, { name: 'b"' }, { name: 'c', value: { kind: 'object', fields: [] } }, { name: 'd', value: { kind: 'list', entries: [] } }, { name: 'a', value: { raw: '-1e5' } }] })
    expect([readJson('"a"'), readJson('12'), readJson('null')].map((one) => one!.root)).toEqual([{ kind: 'text', raw: '"a"' }, { kind: 'number', raw: '12' }, { kind: 'null', raw: 'null' }])
  })

  test('of a text that ends too early shows what is whole, wherever it ends', () => {
    const text = '{"name":"Shoe \\u00e4 \\"x\\"","sizes":[{"size":41,"left":true},{"size":42,"left":null}],"price":-12.50}'
    const whole = plain(readJson(text)!.root)
    for (let end = 1; end < text.length; end++) {
      const read = readJson(text.slice(0, end))
      expect({ end, isWhole: read?.isWhole }).toEqual({ end, isWhole: false })
      const values = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(values) : typeof value === 'object' && value !== null ? Object.values(value).flatMap(values) : typeof value === 'string' && value !== '…' ? [value] : [])
      for (const one of values(plain(read!.root))) expect(values(whole)).toContain(one)
    }
    expect(plain(readJson(text.slice(0, text.indexOf('"size":42')))!.root)).toEqual({ name: '"Shoe \\u00e4 \\"x\\""', sizes: [{ size: '41', left: 'true', }, { '…': true }, '…'], '…': true })
  })

  test('is none of what is no JSON', () => {
    for (const text of ['', 'hello', '{a:1}', "{'a':1}", '{"a":1} x', '[1,]', '{"a" 1}', '{"a":01}', '[1 2]', '"a\nb"', '['.repeat(1_000) + ']'.repeat(1_000)]) expect({ text: text.slice(0, 20), read: readJson(text) }).toEqual({ text: text.slice(0, 20), read: null })
  })

  test('of lines is a list, and the last line may be cut off', () => {
    expect(plain(readJsonLines('{"a":1}\n\n{"a":2}\n')!.root)).toEqual([{ a: '1' }, { a: '2' }])
    expect(readJsonLines('')).toEqual({ root: { kind: 'list', entries: [], isCut: false }, isWhole: true })
    expect(readJsonLines('{"a":1}\n{"a":')).toMatchObject({ isWhole: false, root: { entries: [{ kind: 'object' }], isCut: true } })
    expect(readJsonLines('{"a":1}\n{"a":\n{"a":3}\n')).toBeNull()
  })
})

describe('the readable form', () => {
  test('is the same as that of JSON.stringify, and each number keeps its digits', () => {
    for (const value of [{ a: 1, b: [1, { c: 'x: {y}, [z] "q" \\' }], d: {}, e: [], f: [[]] }, [], {}, 'a', 5, [[], {}]]) {
      expect(readableJson(JSON.stringify(value))).toBe(JSON.stringify(value, null, 2))
      expect(readableJson(JSON.stringify(value, null, 2))).toBe(JSON.stringify(value, null, 2))
    }
    expect(readableJson('{"a":9007199254740993.10}')).toBe('{\n  "a": 9007199254740993.10\n}')
    expect(readableJson('{"a":1}\n{"a":2}\n')).toBe('{\n  "a": 1\n}\n{\n  "a": 2\n}')
  })
})

test('a place is said as a program writes it', () => {
  expect([[], ['articles', 2, 'total'], [0, 'a b', 'c'], ['x-y']].map(sayPlace)).toEqual(['', 'articles[2].total', '[0]["a b"].c', '["x-y"]'])
})
