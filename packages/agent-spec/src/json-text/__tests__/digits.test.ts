import { expect, test } from 'bun:test'
import { isRawJson, parseJson, rawJson } from '../index.ts'

test('a number that JavaScript cannot hold is its text, and each other one the number', () => {
  const text = '{"id":1234567890123456789,"next":1234567890123456788,"id_str":"1234567890123456789","amount":[1234567890123456.78,12.50,-0,1e3],"most":9007199254740991,"more":9007199254740993}'
  expect(parseJson(text)).toEqual({
    id: '1234567890123456789', next: '1234567890123456788', id_str: '1234567890123456789', amount: ['1234567890123456.78', 12.5, -0, 1000], most: 9007199254740991, more: '9007199254740993',
  })
  expect(parseJson('1234567890123456789')).toBe('1234567890123456789')
})

test('the same as JSON.parse for everything else, also for what is no JSON', () => {
  for (const text of ['{"a":[1,2.5,null,true,"x"]}', '[]', '"1234567890123456789"', ' 7 ', '0.30000000000000004', '100000000000000000000']) expect([text, parseJson(text)]).toEqual([text, JSON.parse(text)])
  for (const text of ['', '{', '[1234567890123456789', '01234567890123456789', '{"a":1234567890123456789,}', '1234567890123456789x']) expect(() => parseJson(text)).toThrow(SyntaxError)
})

test('a number that a program has printed with 17 digits is the number that it has, and an amount that only looks like it is not', () => {
  for (const [text, value] of [['0.10000000000000001', 0.1], ['-4.3499999999999996', -4.35], ['9.9999999999999995e-08', 1e-7], ['9.9000000000000004', 9.9]] as const) expect([text, parseJson(text)]).toEqual([text, value])
  // the nearest number of JavaScript to it has fewer digits, and is not what 17 digits of that number say
  for (const text of ['95000000000000.001', '0.10000000000000003', '0.100000000000000001', '1234567890123.4567', '9007199254740993']) expect([text, String(parseJson(text))]).toEqual([text, text])
})

test('whoever writes it down again gets the number back, and knows which field it is in', () => {
  const names: string[] = []
  const read = parseJson('{"id":1234567890123456789,"id_str":"1234567890123456789","all":[1,12345678901234567.5]}', (digits, name) => {
    names.push(name)
    return rawJson(digits)
  }) as { id: unknown; id_str: unknown }
  expect([isRawJson(read.id), isRawJson(read.id_str), names]).toEqual([true, false, ['id', '1']])
  expect(JSON.stringify(read)).toBe('{"id":1234567890123456789,"id_str":"1234567890123456789","all":[1,12345678901234567.5]}')
})
