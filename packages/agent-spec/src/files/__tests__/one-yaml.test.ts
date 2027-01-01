/** A YAML file beside a package (USE-9): read with the same care, and written again without touching what nobody changed. */
import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { readYamlFile, yamlFileOf } from '../index.ts'
import { decorate, randomFrom, randomValue } from './random.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const text = (file: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(file)
const SCHEMA = z.strictObject({ id: z.string(), title: z.string(), list: z.array(z.string()).optional() })

describe('reading', () => {
  test('the value, and where a problem of it stands', () => {
    const read = readYamlFile(bytes('\uFEFFid: a\r\ntitle: yes\r\nlist:\r\n  - "012"\r\n'))
    expect([read.value, read.problems]).toEqual([{ id: 'a', title: 'yes', list: ['012'] }, []])
    expect(read.place({ path: ['list', 0], code: 'wrong_value', message: 'x' })).toMatchObject({ line: 4, column: 5, message: 'x' })
    expect(read.place({ path: ['nothing'], code: 'missing', message: 'x' })).toMatchObject({ line: 1, column: 1 })
  })
  test.each([['a: 1\na: 2\n', 2], ['a: &x 1\nb: *x\n', 1], ['a: [1\n', 2], ['--- 1\n--- 2\n', 2]])('%j is not read, and says where', (words, line) => {
    const { value, problems } = readYamlFile(bytes(words))
    expect([value, problems[0]?.line]).toEqual([undefined, line])
  })
  test('a word that YAML reads as something else: a problem with its line', () => {
    expect(readYamlFile(bytes('a:\n  - 012\n')).problems).toMatchObject([{ path: ['a', 0], line: 2, code: 'wrong_type' }])
  })
  test('a file that is no text', () => {
    const { value, problems, place } = readYamlFile(new Uint8Array([0xff, 0xfe, 0x00, 0xd8]))
    expect([value, problems[0]?.line, place({ path: [], code: 'missing', message: 'x' }).line]).toEqual([undefined, 1, 1])
  })
})

describe('writing', () => {
  test('the fields in the order of the schema', () => expect(text(yamlFileOf({ title: 'yes', list: ['a'], id: 'x' }, SCHEMA))).toBe('id: x\ntitle: "yes"\nlist: [a]\n'))
  test('what is there stays: comments, line ends and the byte order mark', () => {
    const before = '\uFEFF# ours\r\ntitle: A # short\r\nid: x\r\n'
    expect(text(yamlFileOf({ id: 'x', title: 'A' }, SCHEMA, bytes(before)))).toBe(before)
    expect(text(yamlFileOf({ id: 'x', title: 'B' }, SCHEMA, bytes(before)))).toBe(before.replace('title: A', 'title: B'))
  })
  test('a file that nobody can read is written new', () => expect(text(yamlFileOf({ id: 'x', title: 'A' }, SCHEMA, new Uint8Array([0xff, 0xfe, 0x00, 0xd8])))).toBe('id: x\ntitle: A\n'))
  test('whatever it says, and however somebody laid it out', () => {
    const random = randomFrom(11)
    for (let n = 0; n < 300; n++) {
      const value = { a: randomValue(random), b: randomValue(random) }
      const file = yamlFileOf(value, undefined)
      expect(readYamlFile(file).value).toEqual(value)
      const decorated = decorate(random, text(file), (words) => Bun.deepEquals(readYamlFile(bytes(words)).value, value))
      const next = { ...value, b: randomValue(random) }
      expect(readYamlFile(yamlFileOf(next, undefined, bytes(decorated))).value).toEqual(next)
    }
  })
})
