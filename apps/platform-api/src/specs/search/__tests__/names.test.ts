/** SPC-14: names, keys, half typed and mistyped words of a search, without a database. */
import { describe, expect, test } from 'bun:test'
import { lastWord } from '../../../text-search/store.ts'
import { corrected, lettersApart, wordsOfTitles } from '../instead.ts'
import { typedKey } from '../named.ts'
import { canBeName, isName, namesSpec, plainName } from '../names.ts'
import { keyTyped } from '../query.ts'

describe('names', () => {
  test('every typed word from the beginning of a word on, with and without accents', () => {
    for (const typed of ['winter', 'winter rel', 'release winter', 'rel']) expect(namesSpec('Winter  Release', typed)).toBe(true)
    for (const typed of ['inter', 'winter sale', 'elease']) expect(namesSpec('Winter Release', typed)).toBe(false)
    for (const typed of ['größe', 'groesse', 'grosse', 'gro']) expect(namesSpec('Größe', typed)).toBe(true)
    for (const typed of ['größe', 'groesse', 'grosse']) expect(namesSpec('GROESSE', typed)).toBe(typed !== 'grosse')
    expect(namesSpec('invoices_2024-final.pdf', '2024 final')).toBe(true)
    expect(namesSpec('invoices_2024-final.pdf', 'pdf')).toBe(true)
    expect(isName('Winter  release', plainName('“Winter release”'))).toBe(true)
    expect(isName('Café', plainName('cafe'))).toBe(true)
    expect(isName('Winter releases', 'winter release')).toBe(false)
    expect(isName('', '')).toBe(false)
  })

  test('two letters mean a name only in a script without spaces', () => {
    expect([canBeName('ab'), canBeName('abc'), canBeName('送信'), canBeName('送'), canBeName('')]).toEqual([false, true, true, false, false])
  })

  test('keys', () => {
    expect(typedKey(' "FB-12" ')).toEqual({ kind: 'feedback', number: 12 })
    expect(typedKey('thm 3')).toEqual({ kind: 'theme', number: 3 })
    expect(typedKey('cr4')).toEqual({ kind: 'change_request', number: 4 })
    expect(typedKey('BUG-7')).toEqual({ kind: 'test_bug', number: 7 })
    for (const text of ['FB', 'FB-0', 'FB-012', 'AB-1', 'FB-1234567890', 'FB-1 basket', '']) expect(typedKey(text)).toBeNull()
    expect(keyTyped('shop 5', ['SHOP'])).toBe('SHOP-5')
    expect(keyTyped('tc 3', [])).toBe('TC-3')
    expect(keyTyped('op 1', [])).toBe('OP-1')
    // only a key of theirs: "step 5" is two words
    for (const text of ['step 5', 'shop 05', 'shop  5', 'shop 5 days', 'shop']) expect(keyTyped(text, ['SHOP'])).toBeNull()
    expect(keyTyped('shop-5', [])).toBe('SHOP-5')
  })
})

describe('the last word, half typed', () => {
  test('is one of letters or digits, not in quotes, excluded or alone a letter', () => {
    expect(lastWord('clear baskets af')).toEqual({ before: 'clear baskets', begun: 'af' })
    expect(lastWord('af')).toEqual({ before: '', begun: 'af' })
    expect(lastWord('"clear baskets" af')).toEqual({ before: '"clear baskets"', begun: 'af' })
    expect(lastWord('basket or cart')).toEqual({ before: '', begun: 'cart' })
    expect(lastWord('check-out')).toEqual({ before: 'check-', begun: 'out' })
    expect(lastWord('größ')).toEqual({ before: '', begun: 'größ' })
    for (const text of ['', 'a', 'clear a', '"clear bask', '"clear"', 'basket -ca', 'basket -check-ou', 'basket or', 'basket!', '請求']) expect(lastWord(text)).toBeNull()
  })
})

describe('mistyped words', () => {
  test('letters missing, added, changed and in the place of each other', () => {
    expect(lettersApart('invoice', 'invoice', 1)).toBe(0)
    expect(lettersApart('invoise', 'invoice', 1)).toBe(1)
    expect(lettersApart('worng', 'wrong', 1)).toBe(1)
    expect(lettersApart('adress', 'address', 1)).toBe(1)
    expect(lettersApart('basket', 'baskets', 1)).toBe(1)
    expect(lettersApart('suggstoins', 'suggestions', 2)).toBe(2)
    expect(lettersApart('payment', 'refund', 1)).toBe(2)
  })

  const words = wordsOfTitles(['Pay by invoice', 'The total is wrong', 'Invoice address', 'Address suggestions', 'Größe der Schuhe', 'Card and cart', 'Cart'])
  test('the query with the word as a title has it; filters, keys, excluded and short words stay', () => {
    expect(corrected('invoise', words)).toBe('invoice')
    expect(corrected('project:SHOP Total is worng', words)).toBe('project:SHOP Total is wrong')
    expect(corrected('"adress sugestions"', words)).toBe('"address suggestions"')
    expect(corrected('grösse invoise', words)).toBe('grösse invoice')
    expect(corrected('invoise -adress SHOP-5', words)).toBe('invoice -adress SHOP-5')
    // the more usual one of two that are as near
    expect(corrected('carx', words)).toBe('cart')
  })
  test('nothing for a word that is known, still being typed, near none, or beside one that is near none', () => {
    for (const q of ['invoice', 'invoi', 'suggest', 'quokka', 'invoise quokka', 'tha', '', 'project:SHOP', '送信する', '%%% ___']) expect(corrected(q, words)).toBeNull()
    expect(corrected('invoise', new Map())).toBeNull()
    expect(corrected('invoise quokka', words, { keepsUnknown: true })).toBe('invoice quokka')
    expect(corrected('quokka', words, { keepsUnknown: true })).toBeNull()
  })
})
