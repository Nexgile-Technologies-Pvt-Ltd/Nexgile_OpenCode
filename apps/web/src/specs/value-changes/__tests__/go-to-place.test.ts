/** SOU-3: **Look** finds the sentence of a place in the text as it is now, by its words. */
import { describe, expect, test } from 'bun:test'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { rangeOfPlace } from '../go-to-place'
import { place } from './cases'

const schema = specSchema('feature')
const found = (markdown: string, over: Parameters<typeof place>[0] = {}) => {
  const doc = schema.nodeFromJSON(parseSpecMarkdown(markdown, 'feature').doc)
  const range = rangeOfPlace(doc, place(over))
  return range && { words: doc.textBetween(range.from, range.to), block: doc.resolve(range.from).parent.textContent }
}
const TWO = '# Approval\n\nAt most 5,000 rows in one file.\n\n## Limits\n\nAn invoice up to 5,000 euros needs one approval.\n'

describe('the words of a place', () => {
  test('its own sentence, not another one with the same number', () => {
    expect(found(TWO)).toEqual({ words: '5,000', block: 'An invoice up to 5,000 euros needs one approval.' })
    expect(found(TWO, { sentence: 'At most 5,000 rows in one file.' })?.block).toBe('At most 5,000 rows in one file.')
  })
  test('after it was changed, the new words', () => {
    expect(found(TWO.replace('up to 5,000', 'up to 10,000'), { state: 'changed' })).toEqual({ words: '10,000', block: 'An invoice up to 10,000 euros needs one approval.' })
  })
  test('through bold words, in a list and in a table', () => {
    expect(found('# A\n\n- An invoice up to **5,000** euros needs one approval.\n')?.words).toBe('5,000')
    expect(found('# A\n\n| Limit | Who |\n| --- | --- |\n| 5,000 euros | one person |\n', { sentence: '5,000 euros' })).toEqual({ words: '5,000', block: '5,000 euros' })
  })
  test('a sentence that somebody wrote anew is found by the words beside the value', () => {
    expect(found('# A\n\nOnce more: an invoice up to 5,000 euros needs one signature.\n')?.words).toBe('5,000')
  })
  test('nothing where the value is gone, and in an empty text', () => {
    expect(found('# A\n\nNothing is said here.\n')).toBeNull()
    expect(found('')).toBeNull()
  })
})
