import { expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import { hidden } from '../content.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const sign = (text: string) => text.replaceAll('Ada Example', '[name 1]')
const hide = <Made extends Json>(made: Made): Made => JSON.parse(sign(JSON.stringify(made))) as Made
const written = (text: string, name = 'orders.json') => new TextDecoder().decode(hidden({ hide }, { output: '', errors: '', files: [{ name, bytes: bytes(text) }] }).files[0]!.bytes)

test('a file with a hidden value in it keeps each digit of its numbers, and a text with the same digits stays a text', () => {
  expect(written('{"id":1234567890123456789,"id_str":"1234567890123456789","of":"Ada Example","lines":[{"price":1234567890123456.78,"count":2}]}'))
    .toBe('{"id":1234567890123456789,"id_str":"1234567890123456789","of":"[name 1]","lines":[{"price":1234567890123456.78,"count":2}]}')
  expect(written('{"Ada Example":{"id":1234567890123456789}}')).toBe('{"[name 1]":{"id":1234567890123456789}}')
})

test('a file in which nothing is hidden stays as it was, sign for sign', () => {
  for (const text of ['{ "id": 1234567890123456789, "price": 12.50 }', '[1e400]', 'no JSON, Ada']) expect(written(text)).toBe(text)
})
