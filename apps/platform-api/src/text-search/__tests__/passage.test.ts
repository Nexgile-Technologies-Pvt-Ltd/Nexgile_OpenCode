/** LNG-2: the configurations a passage is read with. */
import { describe, expect, test } from 'bun:test'
import { fileLanguages, passageLanguages, plainEnglish, readPassage } from '../passage.ts'

const DE = 'Alle Rechnungen werden zehn Jahre lang im Archiv der Buchhaltung aufbewahrt und danach gelöscht. '
const EN = 'All invoices are kept in the archive of the accounting team for ten years and are deleted after that. '
const none = { whole: null, org: [] } as const

describe('readPassage', () => {
  test('a long passage is read by its own language, whatever the file is', () => {
    expect(readPassage(DE.repeat(3), { whole: 'en', org: [] }).configs).toEqual(['german'])
    expect(readPassage(EN.repeat(3), { whole: 'de', org: ['german'] }).configs).toEqual(['english'])
  })

  test("a short one by its file's, with its own beside it when that is certain", () => {
    expect(readPassage('Rechnung 17', { whole: 'de', org: [] }).configs).toEqual(['german'])
    expect(readPassage('The invoice is kept for ten years.', { whole: 'de', org: [] }).configs).toEqual(['german', 'english'])
  })

  test('half English and half German is read as both', () => {
    expect(readPassage(`${EN}\n\n${DE}`, none).configs.toSorted()).toEqual(['english', 'german'])
    expect(readPassage(`${EN.repeat(4)}\n\n${DE}`, none).configs.toSorted()).toEqual(['english', 'german'])
  })

  test('not certain: English, and the other languages of the organisation for a short text', () => {
    expect(readPassage('Rechnungsexport', none).configs).toEqual(['english'])
    expect(readPassage('Rechnungsexport', { whole: null, org: ['french', 'german', 'simple'] }).configs).toEqual(['english', 'french', 'german'])
    expect(readPassage('AB-12 '.repeat(500), { whole: null, org: ['german'] }).configs).toEqual(['english'])
  })

  test('the language a person chose, and only that', () => {
    expect(readPassage(EN.repeat(3), { chosen: 'de', whole: 'en', org: [] }).configs).toEqual(['german'])
    expect(readPassage('請求書', { chosen: 'en', whole: null, org: [] })).toEqual({ configs: ['english'], plain: ' ', runs: "'請求':1 '求書':2 '書':3" })
  })

  test('Japanese: as written, with its pairs', () => {
    const r = readPassage('請求書はAPIで送る', none)
    expect(r.configs).toEqual(['simple'])
    expect(r.plain!.trim()).toBe('API')
    expect(r.runs).toContain("'請求':1")
    expect(plainEnglish(r)).toBe(false)
  })

  test('English alone needs only the column it always had', () => {
    expect(plainEnglish(readPassage(EN, none))).toBe(true)
    expect(plainEnglish(readPassage('RE-2024-17', none))).toBe(true)
    expect(plainEnglish(readPassage(DE, none))).toBe(false)
    expect(plainEnglish(readPassage(`${EN} 請求書`, none))).toBe(false)
  })
})

describe('fileLanguages', () => {
  test('the most frequent first, without one found in fewer than a tenth of the passages', () => {
    const de = DE.repeat(3)
    const en = EN.repeat(3)
    expect(fileLanguages([de, de, en], 'de')).toEqual(['de', 'en'])
    expect(fileLanguages([...Array.from({ length: 19 }, () => de), en], 'de')).toEqual(['de'])
    expect(fileLanguages(['Kurz.', 'Kurz.'], 'de')).toEqual(['de'])
    expect(fileLanguages(['AB-12'], null)).toEqual([])
    expect(fileLanguages([], null)).toEqual([])
  })
})

test('passageLanguages of an empty passage', () => {
  expect(passageLanguages('', null)).toEqual([])
})
