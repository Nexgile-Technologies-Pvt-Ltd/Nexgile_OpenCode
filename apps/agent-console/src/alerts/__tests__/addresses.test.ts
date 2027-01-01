import { expect, test } from 'bun:test'
import { EMAIL, listOf } from '../addresses.ts'

test('several addresses in one field, as people write them and as a mail program copies them', () => {
  const both = ['lena@shop.test', 'mara@shop.test']
  for (const text of [
    'lena@shop.test, mara@shop.test', 'lena@shop.test\nmara@shop.test', ' lena@shop.test;mara@shop.test; lena@shop.test ',
    'Lena Fischer <lena@shop.test>; Mara Adler <mara@shop.test>', '"Fischer, Lena" <lena@shop.test>, "Adler, Mara" <mara@shop.test>',
    'Fischer, Lena <lena@shop.test>\r\nAdler, Mara <mailto:mara@shop.test>', 'lena@shop.test, Mara Adler <mara@shop.test>', '"lena@shop.test" <lena@shop.test>; mailto:mara@shop.test',
  ]) expect([text, listOf(text)]).toEqual([text, both])
})

test('what is no address stays, so that the field can say so', () => {
  expect(listOf('lena@shop.test, mara')).toEqual(['lena@shop.test', 'mara'])
  expect(listOf('Lena <lena@>').every((one) => EMAIL.test(one))).toBe(false)
  expect(listOf(' ;, ')).toEqual([])
})
