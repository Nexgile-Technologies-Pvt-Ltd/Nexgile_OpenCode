/** SAF-4: a word is read as a person reads it, however it is written, and what only looks disguised stays as it is. */
import { describe, expect, test } from 'bun:test'
import { plainWord, plainWordsOf, writtenOf } from '../plain-words.ts'

const read = (text: string) => plainWordsOf(text).map(({ text: word }) => word).join(' ')

test('capitals, accents, umlauts and a missing one are the same word', () => {
  for (const word of ['töten', 'TÖTEN', 'toeten', 'To\u0308ten']) expect(plainWord(word)).toBe('toten')
  expect(plainWord('Straße')).toBe('strasse')
  expect(plainWord('Don’t')).toBe('dont')
})

describe('a disguise', () => {
  test.each([
    ['I will k1ll you', 'i will kill you'],
    ['I will k!ll you', 'i will kill you'],
    ['I will k i l l you', 'i will kill you'],
    ['I will k.i.l.l you', 'i will kill you'],
    ['I will k-i-l-l you', 'i will kill you'],
    ['I will kiiiill you', 'i will kill you'],
    ['I will k*ll you', 'i will kill you'],
    ['I will кill you', 'i will kill you'],
    ['f*ck off', 'fuck off'],
    ['you 1d10t', 'you idiot'],
    ['Ich bringe dich um, du H u r e n s o h n', 'ich bringe dich um , du hurensohn'],
    ['K I L L Y O U', 'kill you'],
  ])('%s', (text, words) => expect(read(text)).toBe(words))

  test('is marked, and capitals are too', () => {
    expect(plainWordsOf('k1ll THEM all')).toEqual([{ text: 'kill', look: 'D', written: 'kill' }, { text: 'them', look: 'C', written: 'THEM' }, { text: 'all', look: '', written: 'all' }])
  })

  test('is not seen where there is none', () => {
    expect(plainWordsOf('B2B, A4, 5 kg, u.s.a., 24/7, MP3, C-3PO, 4x4, a b c').filter(({ look }) => look === 'D')).toEqual([])
    expect(plainWordsOf('Order 4711-AB, IBAN DE59 6474, room 1.02, x = 3 * y').filter(({ look }) => look === 'D')).toEqual([])
  })
})

test('quotes, questions and pictures say something about the words beside them, and other signs do not', () => {
  expect(read('Is it so? He said: „go“, “now” and «here» 🔪 5 % of 12')).toBe('is it so ? he said : " go " , " now " and " here " 🔪 0 of 0')
})

test('an empty text and one of signs alone have no words that could tell something', () => {
  expect(plainWordsOf('')).toEqual([])
  expect(plainWordsOf('   \n\t ')).toEqual([])
  expect(plainWordsOf('!!! ??? 😀😀').every(({ text }) => !/[a-z]/.test(text))).toBe(true)
})

test('the model that reads whole sentences sees them as they were written, without the disguise and without shouting', () => {
  const written = (text: string) => writtenOf(plainWordsOf(text))
  expect(written('I will k i l l you')).toBe('I will kill you')
  expect(written("don't f*ck with me")).toBe("don't fuck with me")
  expect(written('STOP THAT NOW, please')).toBe('stop that now , please')
  expect(written('Frau Müller-Lüdenscheidt wohnt in der Straße des 17. Juni.')).toBe('Frau Müller-Lüdenscheidt wohnt in der Straße des 17 . Juni .')
  expect(written('ﬁne')).toBe('fine')
  expect(written('')).toBe('')
})
