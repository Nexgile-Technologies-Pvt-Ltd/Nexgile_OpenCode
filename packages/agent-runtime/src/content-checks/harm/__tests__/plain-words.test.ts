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

  test('in each word: a sentence of digits is one of letters', () => {
    expect(read('1 w1ll f1nd y0u, 4nd y0ur c4r t00!')).toBe('i will find you , and your car too !')
    expect(read('H3lp m3, 1 h4v3 t0 p4y')).toBe('help me , i have to pay')
    expect(writtenOf(plainWordsOf('W1r k0mm3n am M0nt4g'))).toBe('Wir kommen am Montag')
  })

  test('in each word is not seen in numbers of parts, sizes, times and codes', () => {
    for (const text of ['Please send X5T and 4GH to the shop in Graz', 'The A4 and A3 paper, 5 kg, is in room B14', 'From 10am to 5pm, or 7pm', 'On the 1st, 3rd and 5th of May', 'H34 X71 M50 are 10 each', '0.5 l3 and 1,5 l4', 'Invoice 4711-A3 of 1.3.2026', 'see http://a1b.test/x7y3 or m4x@acme.test', 'a B2B shop with 24h of help', 'The MP3 and MP4 files of the 3D film are there', '1 of 3']) {
      expect(writtenOf(plainWordsOf(text)).replace(/\W/g, ''), text).toBe(writtenOf(text.split(' ').flatMap((word) => plainWordsOf(word))).replace(/\W/g, ''))
    }
  })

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
