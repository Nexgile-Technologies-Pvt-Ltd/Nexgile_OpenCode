import { describe, expect, test } from 'bun:test'
import { holdsWords } from '../find-words'

describe('holdsWords', () => {
  test('every word, in any order and over several texts, without case, accents and apostrophes', () => {
    expect(holdsWords('invoice check', 'Check an invoice', '')).toBe(true)
    expect(holdsWords('  lyon   RECLAMATION ', 'Réclamation', 'The plant in Lyon')).toBe(true)
    expect(holdsWords("o'connor", 'Letters of O’Connor')).toBe(true)
    expect(holdsWords('invoice refund', 'Check an invoice')).toBe(false)
  })
  test('letters that another keyboard has differently, each way round, and signs that nobody sees', () => {
    for (const [query, text] of [['gross', 'Groß'], ['GROSS', 'Maß und Größe'], ['größe', 'Groesse GROSSE'], ['soren', 'Søren Łukasz'], ['lukasz', 'Søren Łukasz'], ['10-20', '10–20 Tage'], ['"a"', '„A“'], ['zusage', 'Zu\u00ADsage']] as const) {
      expect([query, holdsWords(query, text)]).toEqual([query, true])
    }
    expect(holdsWords('gros', 'Grüße')).toBe(false)
  })
  test('no words find everything; two texts do not run together into a word', () => {
    expect([holdsWords('', 'x'), holdsWords(' \t ', '')]).toEqual([true, true])
    expect(holdsWords('ab', 'a', 'b')).toBe(false)
  })
  test('languages without spaces and right-to-left ones', () => {
    expect([holdsWords('发票', '检查发票'), holdsWords('الفاتورة', 'فحص الفاتورة'), holdsWords('청구서', '청구서 확인')]).toEqual([true, true, true])
  })
})
