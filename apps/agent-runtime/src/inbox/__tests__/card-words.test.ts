import { describe, expect, test } from 'bun:test'
import { askedOnCard, refusedOnCard, roleOnCard } from '../cards/words.ts'

describe('why a card did not take what somebody wrote', () => {
  test('the words of the area, or of a check of the company, stand there in place of ours', () => {
    expect(refusedOnCard('de', { code: 'content_refused', details: { say: 'Rufen Sie uns an: 0800 123.' } })).toBe('Rufen Sie uns an: 0800 123.')
    expect(refusedOnCard('en', { code: 'content_refused', details: { say: 'No\u202E orders' } })).toBe('No[U+202E] orders')
  })

  test('without them, the reason has a sentence in the language of the card', () => {
    const plain = { code: 'content_refused' as const, details: { problems: [] } }
    expect(refusedOnCard('en', plain)).toMatch(/rules of this area/)
    expect(refusedOnCard('de', plain)).not.toBe(refusedOnCard('en', plain))
    expect(refusedOnCard('en', { code: 'not_asked' })).toMatch(/[.]$/)
  })
})

describe('who is asked', () => {
  const person = 'person:01a2c148-6956-7626-8272-efe6521528eb'
  test('a role stands there as words, and a stand-in reads their own', () => {
    expect(askedOnCard('en', { role: 'finance-lead', standIn: 'finance-head', you: { asStandIn: false } })).toBe('finance lead is asked')
    expect(askedOnCard('de', { role: 'finance-lead', standIn: 'finance-head', you: { asStandIn: true } })).toBe('Gefragt ist finance head')
  })
  test('when one person is asked, no card shows their number (#2104)', () => {
    expect(askedOnCard('en', { role: person, standIn: 'it-lead', you: { asStandIn: false } })).toBeNull()
    expect(askedOnCard('en', { role: person, standIn: 'it-lead', you: { asStandIn: true } })).toBe('it lead is asked')
    expect(askedOnCard('en', { role: null, standIn: null, you: { asStandIn: false } })).toBeNull()
    expect([roleOnCard('en', person), roleOnCard('de', person)]).toEqual(['the person who was asked', 'die gefragte Person'])
  })
})
