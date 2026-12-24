/**
 * The text of a contract in the editor and where a line of it is (DSI-1): without what a pending suggestion would
 * insert, with what one would take away; the numbers of the gutter; the range a finding is underlined at.
 */
import { expect, test } from 'bun:test'
import { specSchema } from '@nexgile/spec-editor'
import { N } from '@nexgile/spec-editor/nodes'
import { gutterText, lineStarts, rangeAt, rangeOfLine, settledText } from '../text'

const schema = specSchema('contract')
type Part = string | { text: string; mark: string }

const docOf = (...parts: Part[]) =>
  schema.nodeFromJSON({
    type: N.doc,
    content: [{ type: N.specSource, content: parts.map((part) => (typeof part === 'string' ? { type: 'text', text: part } : { type: 'text', text: part.text, marks: [{ type: part.mark, attrs: { suggestionId: '01a2273d-97a2-7000-9e62-000000000001' } }] })) }],
  })

const added = (text: string) => ({ text, mark: N.suggestionInsert })
const removed = (text: string) => ({ text, mark: N.suggestionDelete })

test('the text is the file as it stands: a proposed line is not in it, a line proposed to go still is', () => {
  const doc = docOf('a: 1\n', added('b: 2\n'), 'c: 3\n', removed('d: 4\n'), 'e: 5')
  const settled = settledText(doc)
  expect(settled.text).toBe('a: 1\nc: 3\nd: 4\ne: 5')
  // every character of the text is at its own place in the editor
  for (let at = 0; at < settled.text.length; at++) {
    const pos = settled.posAt(at)
    expect(doc.textBetween(pos, pos + 1)).toBe(settled.text[at]!)
  }
  expect(settledText(docOf()).text).toBe('')
  expect(settledText(docOf()).posAt(5)).toBe(1)
})

test('a line has its place; one with nothing in it, and one past the end, too', () => {
  const doc = docOf('a: 1\n', added('b: 2\n'), '  c: 3  \n\ne: 5')
  const settled = settledText(doc)
  const starts = lineStarts(settled.text)
  expect(starts).toEqual([0, 5, 14, 15])
  const at = (...where: [number, number?, number?]) => {
    const { from, to } = rangeOfLine(settled, starts, ...where)
    return doc.textBetween(from, to)
  }
  expect(at(1)).toBe('a: 1')
  expect(at(2)).toBe('c: 3')
  expect(at(3)).toBe('')
  expect(at(4)).toBe('e: 5')
  expect(at(99)).toBe('e: 5')
  expect(at(0)).toBe('a: 1')
  // the characters a finding names, cut at the end of the line; the whole line when they are past it
  expect(at(2, 3, 1)).toBe('c')
  expect(at(2, 6, 400)).toBe('3  ')
  expect(at(2, 90, 4)).toBe('c: 3')
})

test('a place in the text: the words of its line, not all of a file without lines', () => {
  const doc = docOf('a: 1\n', added('b: 2\n'), '    Order:\n      type: object')
  const at = (of: typeof doc, offset: number) => {
    const { from, to } = rangeAt(settledText(of), offset)
    return of.textBetween(from, to)
  }
  expect(at(doc, 5)).toBe('Order:')
  expect(at(doc, 16)).toBe('type: object')
  expect(at(doc, 9999)).toBe('')
  const packed = docOf(`{"components":{"schemas":{"Order":{"description":"${'x'.repeat(500)}"}}}}`)
  expect(at(packed, 26)).toStartWith('"Order":')
  expect(at(packed, 26)).toHaveLength(200)
})

test('the gutter counts the lines of the file; a line only a suggestion would add has no number', () => {
  expect(gutterText(docOf('a: 1\nb: 2').firstChild!)).toBe('1\n2')
  expect(gutterText(docOf('a: 1\n', added('x: 1\ny: 2\n'), 'b: 2').firstChild!)).toBe('1\n2\n\n')
  expect(gutterText(docOf().firstChild!)).toBe('1')
})
