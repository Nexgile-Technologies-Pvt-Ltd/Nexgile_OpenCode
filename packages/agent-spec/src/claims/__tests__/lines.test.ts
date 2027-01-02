import { describe, expect, test } from 'bun:test'
import { askLinesOf, linesOf, type CheckedTexts } from '../index.ts'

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
      { kind: 'tool', title: 'Orders', tool: 'orders.read', receipt: 'r1', place: 'order 7', quote: null, document: null, state: null },
      { kind: 'document', title: 'Refund rules', tool: null, receipt: null, place: 'page 3', quote: 'Up to EUR 500.00 nobody is asked.', document: { page: 'p1', version: 'v2', address: '/library/p1' }, state: null },
    ])
  })

  test('whether a sentence says that something was done, and how that stood', () => {
    const done: CheckedTexts = { texts: [{ field: '', text: 'I have paid it.' }], sentences: [{ field: '', start: 0, end: 15, is: 'none', missing: [], by: [0], says: 'it waits', deed: 'did' }], passages: [{ source: 0, place: '', quote: 'number: R-1' }], sources: [{ kind: 'action', title: 'Pay', tool: 'action:pay', receipt: 'a1', state: 'open' }] }
    expect(linesOf(done)).toMatchObject([{ deed: 'did', by: [{ title: 'Pay', state: 'open' }] }])
    expect(lineOf('## Refund').deed).toBeNull()
  })

  test('what was asked, with the sentences that deal with it, and without those that nobody knows', () => {
    const texts = [{ field: 'letter', text: '- It comes on **Friday**. Kind regards' }]
    const sentences = [{ field: 'letter', start: 0, end: 25, is: 'nothing' as const, missing: [], by: [] }]
    const asked = [{ quote: '> Where  is it?', says: 'where it is', is: 'answered' as const, by: [0, 7] }, { quote: null, says: 'send the invoice', is: 'left_out' as const, by: [] }]
    expect(askLinesOf({ texts, sentences, asked })).toEqual([{ quote: 'Where is it?', says: 'where it is', is: 'answered', by: ['It comes on Friday.'] }, { quote: null, says: 'send the invoice', is: 'left_out', by: [] }])
    expect(askLinesOf({ texts, sentences })).toEqual([])
  })

  test('what no source says, and what they say instead', () => {
    expect(lineOf('## Refund', { is: 'none', missing: ['500'], says: 'It is 400.' })).toMatchObject({ is: 'none', missing: ['500'], says: 'It is 400.' })
    expect(lineOf('## Refund').says).toBe('')
  })

  test('a field that is gone leaves an empty line, and the others keep theirs', () => {
    expect(linesOf({ texts: [], sentences: [{ field: 'letter', start: 0, end: 5, is: 'held', missing: [], by: [] }], passages, sources })).toEqual([{ field: 'letter', text: '', is: 'held', missing: [], says: '', deed: null, by: [] }])
  })
})
