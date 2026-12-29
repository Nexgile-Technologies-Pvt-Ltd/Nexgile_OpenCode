import { zipSync } from 'fflate'
import { expect, test } from 'bun:test'
import { openPdf } from '@nexgile/file-readers/pdf'
import { p, table } from '@nexgile/file-readers/testing/word-file'
import { plainPages, wordsOf } from '../plain-pages.ts'

const letter = (body: string): Uint8Array => zipSync({ 'word/document.xml': new TextEncoder().encode(`<w:document><w:body>${body}</w:body></w:document>`) })

test('the words of a letter, with a line for each paragraph and for each row of a table', () => {
  expect(wordsOf(letter(p('Dear Kern & Sons,') + table([['Order', 'Our amount'], ['4500001049, 10', '7,200.00']])))).toBe('Dear Kern & Sons,\nOrder Our amount \n4500001049, 10 7,200.00 \n')
})

test('long lines are broken between two words, and what does not fit on a page comes on the next one', async () => {
  const text = [`We would pay 8,736.98 € “at once” ${'and not later '.repeat(8)}(see order)`, ...Array.from({ length: 40 }, (_, at) => `Line ${at + 1}`)].join('\n')
  const file = await openPdf(plainPages(text))
  expect(file.total).toBe(2)
  const parts = (await Array.fromAsync(file.parts(1))).map((part) => part?.markdown ?? '')
  expect(parts[0]).toContain('We would pay 8,736.98 EUR "at once" and not later')
  expect(parts[0]).toContain('(see order)')
  expect(parts[1]).toContain('Line 40')
})
