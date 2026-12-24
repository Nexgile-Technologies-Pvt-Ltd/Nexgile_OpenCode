/** People's words in a table of Markdown come back as they were from our own reader, which makes published pages and PDFs. */
import { expect, test } from 'bun:test'
import { acceptedTree, documentTree, inlineText, parseSpecMarkdown } from '@nexgile/spec-editor'
import { table, words } from '../markdown-table.ts'

const WORDS = ['Kim | “Kimmy” Example', 'Geprüft 💳 <b>', 'Smith & Sons', 'A &lt; B', '&#124; &amp;', '[Shop](https://a.test)', '*all* _of_ ~~it~~ `x` #1', 'C:\\new', '<script>alert(1)</script>', '![x](y)']

test('the words of a cell are read as they were written', () => {
  const [block] = acceptedTree(documentTree(parseSpecMarkdown(table(['Name', 'Again'], WORDS.map((w) => [words(w), words(w)])), 'design').doc))
  if (block?.type !== 'table') throw new Error(`a ${block?.type} in place of a table`)
  expect(block.rows.slice(1).map((r) => r.cells.map((c) => inlineText(c.inline)))).toEqual(WORDS.map((w) => [w, w]))
})

test('what needs no backslash has none, so that a file is easy to read', () => {
  expect(words('Smith & Sons, 5 > 3 (Asia/Kolkata)')).toBe('Smith & Sons, 5 > 3 (Asia/Kolkata)')
  expect(words('two\nlines')).toBe('two lines')
})
