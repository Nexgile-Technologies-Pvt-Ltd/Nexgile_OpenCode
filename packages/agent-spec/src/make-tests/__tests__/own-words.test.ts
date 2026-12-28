/** What a test made of something that happened leaves out, because a model words it anew each time. */
import { describe, expect, test } from 'bun:test'
import { SaidByOthers } from '../index.ts'

const others = (...said: Parameters<SaidByOthers['add']>[0][]): SaidByOthers => {
  const all = new SaidByOthers()
  for (const one of said) all.add(one)
  return all
}

describe('a text of an input', () => {
  test('is the own word of the model when nobody else has said it, whatever the spaces and the case', () => {
    const all = others({ letter: 'The lamp  arrived\nbroken.', lines: [{ note: 'Pay it back soon' }] }, null, 7)
    expect(all.isOwn('The customer is sad')).toBe(true)
    expect(all.isOwn('the lamp arrived broken')).toBe(false)
    expect(all.isOwn(' Pay it back ')).toBe(false)
  })
  test('that is a number, a moment, a choice or a single word is never one', () => {
    for (const text of ['INV-1', '120.00', '2027-03-01T08:00:00Z', 'broken', '', '  ', '12 30']) expect([text, others().isOwn(text)]).toEqual([text, false])
  })
})

describe('the input for a test', () => {
  const all = others('Please pay INV-1 back, it came broken')
  test('is without the fields that hold own words, at any depth, and with all others', () => {
    expect(all.sameAgain({ invoiceId: 'INV-1', amount: 120, isNew: true, none: null, reason: 'it came broken', note: 'A sad story', lines: [{ text: 'Another story' }], tags: ['INV-1'] }))
      .toEqual({ invoiceId: 'INV-1', amount: 120, isNew: true, none: null, reason: 'it came broken', tags: ['INV-1'] })
    expect(all.sameAgain({})).toEqual({})
  })
  test('can leave out something else too', () => {
    expect(all.sameAgain({ file: 'file-1', note: 'A sad story' }, (text) => text.startsWith('file-'))).toEqual({ note: 'A sad story' })
  })
})
