import { describe, expect, test } from 'bun:test'
import { linesOf, type CheckedTexts } from '../index.ts'

const answer = '## Refund\n- **500 euros** are `paid` back.\n12. It takes\n   five days.\n> 123456) stays'
const at = (words: string): { start: number; end: number } => ({ start: answer.indexOf(words), end: answer.indexOf(words) + words.length })
const sources: CheckedTexts['sources'] = [
  { kind: 'document', title: 'Refund rules', tool: null, receipt: null, document: { page: 'p1', version: 'v2', address: '/library/p1' } },
  { kind: 'tool', title: 'Orders', tool: 'orders.read', receipt: 'r1' },
]
const passages: CheckedTexts['passages'] = [{ source: 0, place: 'page 3', quote: 'Up to EUR 500.00 nobody is asked.' }, { source: 1, place: 'order 7', quote: null }, { source: 9, place: 'nowhere', quote: null }]
const lineOf = (words: string, more: Partial<CheckedTexts['sentences'][number]> = {}) => linesOf({ texts: [{ field: '', text: answer }], sentences: [{ field: '', ...at(words), is: 'held', missing: [], by: [], ...more }], passages, sources })[0]!

describe('the sentences as a person reads them', () => {
  test('without the marks of headings, lists, quotes and bold words, and in one line', () => {
    expect(lineOf('## Refund').text).toBe('Refund')
    expect(lineOf('- **500 euros** are `paid` back.').text).toBe('500 euros are paid back.')
    expect(lineOf('12. It takes\n   five days.').text).toBe('It takes five days.')
    // a number of more than three digits is none of a list
    expect(lineOf('> 123456) stays').text).toBe('123456) stays')
    for (const head of ['# ', '###### ', '1. ', '123) ', '* ', '• ', '> - '])
      expect(linesOf({ texts: [{ field: 'letter', text: `${head}Paid.` }], sentences: [{ field: 'letter', start: 0, end: head.length + 5, is: 'held', missing: [], by: [] }], passages, sources })[0]!.text).toBe('Paid.')
    for (const head of ['####### ', '1234. '])
      expect(linesOf({ texts: [{ field: 'letter', text: `${head}Paid.` }], sentences: [{ field: 'letter', start: 0, end: head.length + 5, is: 'held', missing: [], by: [] }], passages, sources })[0]!.text).toBe(`${head}Paid.`)
  })

  test('with the places that say it, and without those that nobody knows', () => {
    expect(lineOf('## Refund', { by: [1, 0, 2, 7] }).by).toEqual([
      { kind: 'tool', title: 'Orders', tool: 'orders.read', receipt: 'r1', place: 'order 7', quote: null, document: null },
      { kind: 'document', title: 'Refund rules', tool: null, receipt: null, place: 'page 3', quote: 'Up to EUR 500.00 nobody is asked.', document: { page: 'p1', version: 'v2', address: '/library/p1' } },
    ])
  })

  test('what no source says, and what they say instead', () => {
    expect(lineOf('## Refund', { is: 'none', missing: ['500'], says: 'It is 400.' })).toMatchObject({ is: 'none', missing: ['500'], says: 'It is 400.' })
    expect(lineOf('## Refund').says).toBe('')
  })

  test('a field that is gone leaves an empty line, and the others keep theirs', () => {
    expect(linesOf({ texts: [], sentences: [{ field: 'letter', start: 0, end: 5, is: 'held', missing: [], by: [] }], passages, sources })).toEqual([{ field: 'letter', text: '', is: 'held', missing: [], says: '', by: [] }])
  })
})
