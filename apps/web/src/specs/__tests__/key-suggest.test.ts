/**
 * SPC-16 step 4: the key New project suggests from the name, and how the key field follows the name until the person
 * types a key of their own.
 */
import { describe, expect, test } from 'bun:test'
import { isOwnLetters, SPEC_OWN_LETTERS, SPEC_PROJECT_KEY_PATTERN } from '@nexgile/platform-client'
import { keyAfterKeyInput, keyAfterNameChange, keyFault, normaliseKeyInput, ownLettersWords, suggestProjectKey } from '../key-suggest'
import { en } from './fixtures'

describe('suggestProjectKey', () => {
  test('the first letters of the words, upper case: "Nexgile Checkout" gives NC', () => {
    expect(suggestProjectKey('Nexgile Checkout')).toBe('NC')
    expect(suggestProjectKey('Größe Øresund')).toBe('GO')
    expect(suggestProjectKey('  nexgile   checkout  ')).toBe('NC')
    expect(suggestProjectKey('Customer self-service portal')).toBe('CSSP')
  })

  test('at most 6 letters', () => {
    expect(suggestProjectKey('a b c d e f g h')).toBe('ABCDEF')
    expect(suggestProjectKey('One Two Three Four Five Six Seven')).toBe('OTTFFS')
  })

  test('one word gives its first three characters; a short one all of it', () => {
    expect(suggestProjectKey('Payments')).toBe('PAY')
    expect(suggestProjectKey('qa')).toBe('QA')
    expect(suggestProjectKey('Q2')).toBe('Q2')
  })

  test('accents are dropped and other characters separate words', () => {
    expect(suggestProjectKey('Élodie Über-Plan')).toBe('EUP')
    expect(suggestProjectKey('ça_va: très bien!')).toBe('CVTB')
  })

  test('words before the first one starting with a letter are skipped (a key starts with a letter)', () => {
    expect(suggestProjectKey('2026 roadmap')).toBe('ROA')
    expect(suggestProjectKey('2026 product roadmap')).toBe('PR')
    expect(suggestProjectKey('Web 2 launch')).toBe('W2L')
  })

  test('nothing usable gives no key', () => {
    for (const name of ['', '   ', '!!!', '2026', 'x', '数据平台', '🚀 🚀', '<img src=x onerror=alert(1)>'.slice(0, 1)]) {
      expect(suggestProjectKey(name)).toBe('')
    }
  })

  test('letters of the app give way to the next ones of the name: TC-1 is a test case in every project', () => {
    const names: Array<[name: string, key: string]> = [
      ['Ticket Center', 'TIC'], ['Tax Calculator', 'TAC'], ['Order Portal', 'ORP'], ['Customer Relations', 'CUR'], ['Food Basket', 'FOB'], ['The Holiday Mailer', 'THHM'],
      ['Bugs', 'BUGS'], ['Global Orders and Logistics', 'GLOAL'],
      // a word of one letter has no more: the next word, else a number
      ['T Center', 'TCE'], ['T C', 'TC2'], ['tc', 'TC2'], ['Bug', 'BUG2'],
    ]
    expect(names.map(([name]) => [name, suggestProjectKey(name)])).toEqual(names)
    // more words than the three letters, or a number behind them, are no letters of the app
    expect(['Ticket Center Europe', 'Ticket Center 2'].map(suggestProjectKey)).toEqual(['TCE', 'TC2'])
  })

  test('whatever it suggests is a key SPC-01 accepts', () => {
    for (const name of ['Nexgile Checkout', 'a b', 'Payments', 'Ünïcödé thing', '<img src=x onerror=alert(1)>', 'O\'Brien & Co', 'A'.repeat(500)]) {
      const key = suggestProjectKey(name)
      if (key !== '') expect(SPEC_PROJECT_KEY_PATTERN.test(key)).toBe(true)
    }
    // every name of two to four words of one to three letters that could give the letters of the app
    for (const own of Object.keys(SPEC_OWN_LETTERS)) {
      for (const rest of ['', 'a', 'ab', 'zz', '1', 'é']) {
        const key = suggestProjectKey([...own].map((letter) => letter + rest).join(' '))
        expect({ own, rest, isKey: SPEC_PROJECT_KEY_PATTERN.test(key), isOwn: isOwnLetters(key) }).toEqual({ own, rest, isKey: true, isOwn: false })
      }
    }
  })
})

describe('letters that the app uses itself', () => {
  test('are a fault of their own, and a sentence says what has them', () => {
    for (const key of Object.keys(SPEC_OWN_LETTERS)) {
      expect(keyFault(key)).toBe('own')
      const words = ownLettersWords(key)!
      expect(words.values).toEqual({ key })
      expect(en(words.key, words.values)).toContain(`${key}-1, ${key}-2`)
    }
    expect(new Set(Object.keys(SPEC_OWN_LETTERS).map((key) => ownLettersWords(key)!.key)).size).toBe(Object.keys(SPEC_OWN_LETTERS).length)
    for (const key of ['NEX', 'TC2', 'tc', '', 'AC', 'REQ', 'constructor', 'toString']) expect(ownLettersWords(key)).toBeNull()
  })
})

describe('the key field', () => {
  test('follows the name until the person types a key', () => {
    let field = { value: '', edited: false }
    field = keyAfterNameChange(field, 'Nexgile')
    expect(field).toEqual({ value: 'NEX', edited: false })
    field = keyAfterNameChange(field, 'Nexgile Checkout')
    expect(field).toEqual({ value: 'NC', edited: false })
    field = keyAfterKeyInput('chk')
    expect(field).toEqual({ value: 'CHK', edited: true })
    expect(keyAfterNameChange(field, 'Something else')).toEqual({ value: 'CHK', edited: true })
  })

  test('a key the person empties follows the name again from its next change', () => {
    const emptied = keyAfterKeyInput('')
    expect(emptied).toEqual({ value: '', edited: false })
    expect(keyAfterNameChange(emptied, 'Nexgile Checkout')).toEqual({ value: 'NC', edited: false })
  })

  test('typed keys are upper case, without spaces, at most 6 characters', () => {
    expect(normaliseKeyInput('ne x')).toBe('NEX')
    expect(normaliseKeyInput('abcdefghij')).toBe('ABCDEF')
    expect(normaliseKeyInput(' nc ')).toBe('NC')
    expect(normaliseKeyInput('ＫＡＳ２')).toBe('KAS2')
  })

  test('keyFault: required, invalid, or fine', () => {
    expect(keyFault('')).toBe('required')
    expect(keyFault('N')).toBe('invalid')
    expect(keyFault('1AB')).toBe('invalid')
    expect(keyFault('NE-X')).toBe('invalid')
    expect(keyFault('ABCDEFG')).toBe('invalid')
    expect(keyFault('NC')).toBeUndefined()
    expect(keyFault('NEX2')).toBeUndefined()
  })
})
