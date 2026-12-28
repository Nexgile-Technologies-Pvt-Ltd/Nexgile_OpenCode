/** The head of a Markdown file: what is one, what its title is, and that nothing of a text without one is lost. */
import { expect, test } from 'bun:test'
import { splitHead } from '../head.ts'

const split = (text: string) => {
  const { title, body } = splitHead(new TextEncoder().encode(text))
  return [title, new TextDecoder().decode(body)]
}

test('a head goes, and its title stays', () => {
  expect(split('---\ntitle: Late orders\ntags:\n  - refund\n- x\n# a remark\n---\n\n# Late\n')).toEqual(['Late orders', '\n# Late\n'])
  expect(split('\uFEFF---\r\nid: x\r\ntitle: "Rückgabe: Größe 5" \r\n---\r\nText')).toEqual(['Rückgabe: Größe 5', 'Text'])
  expect(split("---\ntitle: 'It''s late'\n---")).toEqual(["It's late", ''])
  expect(split('---\ntitle: "The \\"small\\" limits"\n---\nx')).toEqual(['The "small" limits', 'x'])
  expect(split('---\ntitle: Late orders # for the shop\n---\nx')).toEqual(['Late orders', 'x'])
  expect(split(`---\ntitle: ${'ü'.repeat(300)}\n---\nx`)).toEqual(['ü'.repeat(200), 'x'])
})

test('a title that is none is left out, and the head goes all the same', () => {
  for (const title of ['', '|\n  several lines', '[a, b]', '{ en: x }', '""']) expect(split(`---\nid: x\ntitle: ${title}\n---\nText`)).toEqual([null, 'Text'])
})

test('two lines that divide a text are no head', () => {
  for (const text of ['---\nWe refund 80 euros.\n---\nMore', '---\n---\nx', '---\n\n---\nx', '# Title\n---\nid: x\n---\n', '---\nid: x\nNobody ends it', ' ---\nid: x\n---\n', '', '---', `---\n${'a: b\n'.repeat(20_000)}---\nx`]) expect(split(text)).toEqual([null, text])
})

test('the other lines are the fields of the document, also with a name of several words', () => {
  const fieldsOf = (text: string) => splitHead(new TextEncoder().encode(text)).fields
  expect(fieldsOf('---\ntitle: Late orders\ncountry: [DE, AT]\nvalid from: 2027-01-31\ngültig: ja\n---\nText')).toEqual({ country: ['DE', 'AT'], 'valid from': ['2027-01-31'], gültig: ['ja'] })
  expect(split('---\nvalid from: 2027-01-31\n---\nText')).toEqual([null, 'Text'])
  for (const text of ['---\nPlease note: we are closed\n---\nMore', '---\nAll of this is for you: read it\n---\n', 'Text']) expect([split(text), fieldsOf(text)]).toEqual([[null, text], {}])
})
