import { expect, test } from 'bun:test'
import { FIELD_LIMITS } from '../../documents/index.ts'
import { fieldsOfHead } from '../index.ts'

test('texts, numbers, days and lists are fields, each as it was written', () => {
  expect(fieldsOfHead('title: Late orders\ncountry: NO\nlanguages: [de, en]\nvalid from: 2027-01-31\nversion: 1.10\nurgent: true\nfor:\n  - shop\n  - "head office"\nGültig: ja # until June\n')).toEqual({
    country: ['NO'], languages: ['de', 'en'], 'valid from': ['2027-01-31'], version: ['1.10'], urgent: ['true'], for: ['shop', 'head office'], Gültig: ['ja'],
  })
})

test('a mapping "fields", as a document of a package has it, stands for what is in it', () => {
  expect(fieldsOfHead('id: x\nfields:\n  country: [DE, AT]\n  language: de')).toEqual({ id: ['x'], country: ['DE', 'AT'], language: ['de'] })
})

test('what nothing can be compared with is left out, and the others stay', () => {
  const long = 'x'.repeat(FIELD_LIMITS.value + 1)
  expect(fieldsOfHead(`author:\n  name: Ada\nabout: |\n  one\n  two\nempty:\nlist: []\nmixed: [a, { b: c }]\nlong: ${long}\n"1st": x\n? [a]\n: b\nother: &x y\nsame: *x\ncountry: DE`)).toEqual({ other: ['y'], country: ['DE'] })
  expect(Object.keys(fieldsOfHead(Array.from({ length: 40 }, (_, i) => `field${i}: x`).join('\n')))).toHaveLength(FIELD_LIMITS.fields)
  expect(fieldsOfHead(`many: [${Array.from({ length: 51 }, (_, i) => i).join(', ')}]`)).toEqual({})
})

test('a head that is no YAML has no fields', () => {
  for (const head of ['', 'just a text', '- a\n- b', 'a: b: c', 'a: [b', '"', 'a: "\\ud800"', '%YAML 9.9']) expect(fieldsOfHead(head)).toEqual({})
})
