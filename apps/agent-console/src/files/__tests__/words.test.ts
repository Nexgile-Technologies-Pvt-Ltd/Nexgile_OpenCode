/** What the page says about files, in both languages. */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/index.ts'
import type { FileProblem } from '../sending.ts'
import { limitsText, problemOfCode, problemOfFile } from '../words.ts'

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
