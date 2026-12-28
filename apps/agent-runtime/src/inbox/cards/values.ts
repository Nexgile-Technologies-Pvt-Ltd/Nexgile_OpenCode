/** Values of a case as text on a card. A chat program has no pages of ours around them, so every sign that nobody sees is written out here. */
import type { AskCard, Language } from '@nexgile/agent-runtime/channels'
import { lookAlikes, nameOfSign, written } from '@nexgile/agent-spec/signs'
import { decimalIn, type Fields, moneyIn, type Row, rowsOf } from '@nexgile/agent-spec/values'
import { type CardWord, sayOnCard } from './words.ts'

/** What is more than this, nobody reads in a chat, and nobody shall say yes to what they have not read. The Console has all of it. */
export const MOST_CARD_ROWS = 20
export const LONGEST_VALUE = 300
export const MOST_OF_CARD = 3000

type CardRow = AskCard['rows'][number]
const LOCALE: Record<Language, string> = { en: 'en-GB', de: 'de-DE' }
const EMPTY = { list: 'empty_list', group: 'empty_group' } as const

/** Writes for one person: in the language of their chat program, and in the time of the area. */
export class CardWriter {
  constructor(readonly language: Language, readonly timeZone: string, private readonly now: Date) {}

  say(word: CardWord, values?: Record<string, string>): string {
    return sayOnCard(this.language, word, values)
  }

  /** `30 Dec 2026, 01:05` */
  moment(at: Date | string): string {
    return this.format({ dateStyle: 'medium', timeStyle: 'short' }, new Date(at))
  }

  /** `09:14`, and on another day that day too. */
  time(at: Date | string): string {
    const day = (one: Date): string => this.format({ dateStyle: 'short' }, one)
    return day(new Date(at)) === day(this.now) ? this.format({ timeStyle: 'short' }, new Date(at)) : this.moment(at)
  }

  day(day: string): string {
    return new Intl.DateTimeFormat(LOCALE[this.language], { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
  }

  list(names: readonly string[]): string {
    return new Intl.ListFormat(LOCALE[this.language]).format(names)
  }

  private format(style: Intl.DateTimeFormatOptions, at: Date): string {
    return new Intl.DateTimeFormat(LOCALE[this.language], { timeZone: this.timeZone, ...style }).format(at)
  }

  /** What somebody or a system has written, with a word about letters that only look like the usual ones. */
  text(text: string): string {
    const letters = lookAlikes(text)
    return `${written(text)}${letters.length === 0 ? '' : ` (${this.say('look_alike', { letters: letters.map((letter) => `${letter} (${nameOfSign(letter)})`).join(', ') })})`}`
  }

  money(amount: { value: string; currency: string }): string {
    return written(moneyIn(this.language, amount))
  }

  /** Every line of a value, with its name. */
  rows(value: unknown, fields: Fields): CardRow[] {
    return rowsOf(value, fields).rows.map((row) => ({ name: written(row.name), value: this.value(row) }))
  }

  /** The same in one line: `lines › 1 › price: 3.00, lines › 2 › price: 5.00`. */
  line(value: unknown, fields: Fields): string {
    if (value === undefined) return this.say('not_there')
    const rows = this.rows(value, fields)
    return rows.length === 0 ? this.say('nothing') : rows.map(({ name, value: one }) => (name === '' ? one : `${name}: ${one}`)).join(', ')
  }

  private value({ value, empty, as }: Row): string {
    if (empty) return this.say(EMPTY[empty])
    if (value === null) return this.say('nothing')
    if (value === '') return this.say('empty_text')
    if (typeof value === 'boolean') return this.say(value ? 'yes_value' : 'no_value')
    if (typeof value === 'number') return new Intl.NumberFormat(LOCALE[this.language], { maximumFractionDigits: 20, useGrouping: false }).format(value)
    if (as?.format === 'decimal') return as.currency === null ? this.text(decimalIn(this.language, value)) : this.money({ value, currency: as.currency })
    // the original stands beside it: it can have seconds, and it is what the system gets
    if (as?.format === 'date-time' && !Number.isNaN(Date.parse(value))) return `${this.moment(value)} (${written(value)})`
    // somebody can have written the very words that stand here for nothing
    const words = (['nothing', 'empty_text', 'empty_list', 'empty_group'] as const).map((word) => this.say(word))
    return words.includes(value.trim().toLowerCase()) ? `“${this.text(value)}”` : this.text(value)
  }
}

const cut = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '')}…`)

/** The card with as much as fits, and whether that is all of it. */
export function fitted(card: AskCard): { card: AskCard; fits: boolean } {
  let left = MOST_OF_CARD
  const take = (text: string, most: number): string => {
    const taken = cut(text, Math.max(0, Math.min(most, left)))
    left -= taken.length
    return taken
  }
  const title = take(card.title, LONGEST_VALUE)
  const text = card.text === undefined ? undefined : take(card.text, MOST_OF_CARD)
  const rows = card.rows.slice(0, MOST_CARD_ROWS).map(({ name, value }) => ({ name: take(name, LONGEST_VALUE), value: take(value, LONGEST_VALUE) }))
  const notes = card.notes.map((note) => take(note, LONGEST_VALUE * 2)).filter((note) => note !== '…')
  const now: AskCard = { ...card, title, ...(text !== undefined && { text }), rows: rows.filter(({ name, value }) => name !== '…' || value !== '…'), notes }
  return { card: now, fits: JSON.stringify([title, text, now.rows, notes]) === JSON.stringify([card.title, card.text, card.rows, card.notes]) }
}

/** Word for word what a person has before them, for the record. */
export const sawOn = ({ title, asked, text, rows, notes }: AskCard): string =>
  [title, ...(asked === null ? [] : [asked]), ...(text === undefined ? [] : [text]), ...rows.map(({ name, value }) => `${name}: ${value}`), ...notes].join('\n')
