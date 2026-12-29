import { describe, expect, test } from 'bun:test'
import { refusedOnCard } from '../cards/words.ts'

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
