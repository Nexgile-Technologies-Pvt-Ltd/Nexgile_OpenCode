/** What the page says about files, in both languages. */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import type { FileProblem } from '../sending.ts'
import { aboutFileOfCase, limitsText, problemOfCode, problemOfFile, recognisedText, standingOf } from '../words.ts'

const MB = 1024 * 1024
const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const INVOICE = { types: ['application/pdf', 'image/*', EXCEL, 'application/vnd.ms-excel'], most: 25 * MB }
const [en, de] = [textsOf('en'), textsOf('de')]

test('what a field takes stands there as people say it, each kind once', () => {
  expect(limitsText(en, INVOICE, 1)).toBe('A PDF, a picture, or an Excel file · up to 25 MB')
  expect(limitsText(de, INVOICE, 30)).toBe('Ein PDF, ein Bild oder eine Excel-Datei · bis 25 MB · höchstens 30 Dateien')
  expect(limitsText(en, { types: null, most: 10_000_000 }, Infinity)).toBe('Any file that is no program · up to 10 MB')
  expect(limitsText(en, { types: ['application/x-made-up'], most: 1500 }, 1)).toBe('Application/x-made-up · up to 2 kB')
})

describe('why a file is not taken', () => {
  test('names what to take instead', () => {
    expect(problemOfFile(en, { problem: 'kind', size: 5 }, INVOICE)).toBe('This kind of file is not taken. Take a PDF, a picture, or an Excel file.')
    expect(problemOfFile(de, { problem: 'kind', size: 5 }, { ...INVOICE, types: ['video/*'] })).toBe('Diese Art von Datei wird nicht angenommen. Nehmen Sie einen Film.')
    expect(problemOfFile(en, { problem: 'kind', size: 5 }, { types: null, most: 5 })).toBe('This file holds a program, and none is taken here.')
    expect(problemOfFile(en, { problem: 'too_large', size: 31_400_000 }, INVOICE)).toBe('This file has 31.4 MB. At most 25 MB are taken here.')
    expect(problemOfFile(de, { problem: 'too_large', size: 31_400_000 }, INVOICE)).toContain('31,4 MB')
  })

  test('is a sentence of its own for every reason', () => {
    const all: FileProblem[] = ['empty', 'too_large', 'kind', 'two_kinds', 'unreadable', 'name', 'virus', 'changed', 'not_looked_at', 'not_taken', 'lost', 'used', 'gone', 'too_many', 'may_not', 'way', 'other']
    for (const texts of [en, de]) {
      const said = all.map((problem) => problemOfFile(texts, { problem, size: 5 }, INVOICE))
      expect(new Set(said).size).toBe(all.length)
      for (const text of said) expect(text).toMatch(/\.$/)
    }
  })

  test('comes from the code of the field when the Runtime says it', () => {
    expect(['file_unknown', 'file_not_whole', 'file_used', 'file_kind', 'file_too_large', 'file_new_one', 'constructor'].map(problemOfCode)).toEqual(['gone', 'lost', 'used', 'kind', 'too_large', 'other', 'other'])
  })
})

describe('a file of a case', () => {
  const [PDF, JPEG] = ['application/pdf', 'image/jpeg']
  const read = (pages: number, words: number, unsure = 0, unread = 0) => ({ pages, words, unsure, unread })
  const file = { type: JPEG, size: 177_221, recognised: null, hasPassword: false, state: 'ready' as const, hasPictures: true }

  test('has something for a person to do, or was read, or neither is known', () => {
    expect([null, read(1, 55, 1), read(1, 55), read(0, 0, 0, 1), read(0, 0)].map((recognised) => standingOf({ recognised, state: 'ready' }))).toEqual([null, 'look', 'read', 'look', 'read'])
    expect(standingOf({ recognised: read(1, 55, 1), state: 'refused' })).toBeNull()
  })

  test.each([
    ['a photo with one word to check', JPEG, read(1, 55, 1), 'Text recognised, 98% sure · 1 word to check', 'Text erkannt, 98 % sicher · 1 Wort zu prüfen'],
    ['a photo that is sure', JPEG, read(1, 55), 'Text recognised', 'Text erkannt'],
    ['a scan', PDF, read(3, 400), 'Scan, 3 pages, text recognised', 'Scan, 3 Seiten, Text erkannt'],
    ['a scan of one page', PDF, read(1, 40), 'Scan, 1 page, text recognised', 'Scan, 1 Seite, Text erkannt'],
    ['a scan with a page that nobody could read', PDF, read(2, 1000, 1, 1), 'Scan, 3 pages, text recognised, 99% sure · 1 word to check · 1 page could not be read', 'Scan, 3 Seiten, Text erkannt, 99 % sicher · 1 Wort zu prüfen · 1 Seite konnte nicht gelesen werden'],
    ['handwriting', JPEG, read(0, 0, 0, 1), '1 page could not be read', '1 Seite konnte nicht gelesen werden'],
    ['a photo of nothing', JPEG, read(1, 0), 'No text stands on it', 'Es steht kein Text darauf'],
  ])('%s says what was read in it', (_, type, recognised, inEnglish, inGerman) => {
    expect([recognisedText(en, { type, recognised }), recognisedText(de, { type, recognised })?.replace(/\u00a0/g, ' ')]).toEqual([inEnglish, inGerman])
  })

  test('that nobody has read says what it is, and why nobody can', () => {
    expect(aboutFileOfCase(en, file)).toBe('Picture · 177 kB · no agent has read it yet')
    expect(aboutFileOfCase(en, { ...file, type: PDF })).toBe('PDF · 177 kB')
    expect(aboutFileOfCase(en, { ...file, type: PDF, hasPassword: true })).toBe('PDF · 177 kB · opens only with a password')
    expect(aboutFileOfCase(en, { ...file, hasPictures: false })).toBe('Picture · 177 kB')
    expect(aboutFileOfCase(en, { ...file, state: 'refused' })).toBe('Was refused. Nobody gets it.')
    expect(aboutFileOfCase(en, { ...file, state: 'waiting' })).toBe('Is being looked at')
    expect(aboutFileOfCase(en, { ...file, recognised: read(1, 55) })).toBe('Text recognised')
  })
})
