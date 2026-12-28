/** What was read of a made-up invoice beside what is printed on it, for the test and for bench/read-invoices.ts. */
import type { PageRead } from '../read-page.ts'

export interface Invoice {
  file: string
  angle: number
  lang: 'de' | 'en'
  /** Every line of text as it was printed. */
  texts: string[]
  number: string
  date: string
  sum: string
  iban: string
  rows: string[][]
}

export interface Field {
  name: 'number' | 'date' | 'sum'
  wanted: string
  read: string | null
  isRight: boolean
  isSure: boolean
}

const LABELS = { number: ['Invoice number', 'Rechnungsnummer'], date: ['Date', 'Datum'], sum: ['Total', 'Gesamtbetrag'] } as const

/** The value of a field is the text behind its name, in the same line. */
export function fieldsOf(page: PageRead, invoice: Invoice): Field[] {
  const lines = page.lines.map((cells) => cells.flat())
  return (['number', 'date', 'sum'] as const).map((name) => {
    const wanted = name !== 'sum' ? invoice[name] : invoice.lang === 'de' ? `${invoice.sum} EUR` : `EUR ${invoice.sum}`
    for (const label of LABELS[name]) {
      const words = label.split(' ')
      const line = lines.find((own) => words.every((word, i) => own[i]?.text === word) && own.length > words.length)
      if (!line) continue
      const value = line.slice(words.length)
      const read = value.map(({ text }) => text).join(' ')
      return { name, wanted, read, isRight: read === wanted, isSure: value.every(({ isSure }) => isSure) }
    }
    return { name, wanted, read: null, isRight: false, isSure: false }
  })
}

/** The words that stand on the page nowhere like that. */
export function wrongWords(page: PageRead, invoice: Invoice): { text: string; isSure: boolean }[] {
  const printed = new Set(invoice.texts.flatMap((text) => text.split(' ')))
  return page.lines.flat(2).filter(({ text }) => !printed.has(text)).map(({ text, isSure }) => ({ text, isSure }))
}

export const textOf = (page: PageRead): string => page.lines.map((cells) => cells.map((cell) => cell.map(({ text }) => text).join(' ')).join(' | ')).join('\n')
