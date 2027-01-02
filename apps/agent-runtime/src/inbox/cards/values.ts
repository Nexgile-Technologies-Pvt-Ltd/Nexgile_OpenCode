/** Values of a case as text on a card. A chat program has no pages of ours around them, so every sign that nobody sees is written out here. */
import type { AskCard, Language } from '@nexgile/agent-runtime/channels'
import { firstWords } from '@nexgile/agent-runtime/for-tests'
import { chatAgentOf } from '@nexgile/agent-spec/chats'
import { lookAlikes, nameOfSign, written } from '@nexgile/agent-spec/signs'
import { countryIn } from '@nexgile/agent-spec/telephones'
import { decimalIn, type Fields, insideOf, moneyIn, nameOf, type Row, rowsOf } from '@nexgile/agent-spec/values'
import { askedOnCard, type CardWord, sayOnCard } from './words.ts'

/** What is more than this, nobody reads in a chat, and nobody shall say yes to what they have not read. The Console has all of it. */
export const MOST_CARD_ROWS = 20
export const LONGEST_VALUE = 300
export const MOST_OF_CARD = 3000

type CardRow = AskCard['rows'][number]
const LOCALE: Record<Language, string> = { en: 'en-GB', de: 'de-DE' }
const EMPTY = { list: 'empty_list', group: 'empty_group' } as const
/** Stands between the fields of an entry that has one row. A text with such a sign could look like another field, so its entry never stands in one row. */
const BETWEEN = ' · '
const LIKE_A_FIELD = /[·•‣‧⋅∙・･|\n\r\t]|[:：]\s/u
const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Writes for one person: in the language of their chat program, and in the time of the area. */
export class CardWriter {
  /** `isForTests`: of the area. A card has no page around it, so its title says so. `area`: its name, for somebody who works in several: nothing else on a card says from which one it is. */
  constructor(readonly language: Language, readonly timeZone: string, private readonly now: Date, private readonly isForTests = false, private readonly area: string | null = null) {}

  /** The title of a card, written out. */
  titled(title: string): string {
    return firstWords(this.isForTests, title)
  }

  /** The area, where it has to be said. */
  get where(): string | null {
    return this.area === null ? null : this.say('in_area', { area: this.text(this.area) })
  }

  /** Who is asked, and where. */
  asked(view: Parameters<typeof askedOnCard>[1]): string | null {
    return [askedOnCard(this.language, view), this.where].filter((one) => one !== null).join(BETWEEN) || null
  }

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

  /** `09:14:05`, for what happens in some seconds. */
  second(at: Date | string): string {
    return this.format({ timeStyle: 'medium' }, new Date(at))
  }

  /** The day of a moment, where people are. */
  dayOf(at: Date | string): string {
    return this.format({ dateStyle: 'medium' }, new Date(at))
  }

  number(number: string): string {
    return new Intl.NumberFormat(LOCALE[this.language]).format(Number(number))
  }

  /** `1.234` as people of this language write it. */
  decimal(number: string): string {
    return decimalIn(this.language, number)
  }

  /** What a clock shows somewhere, whoever reads it: "Friday, 8 January 2027 at 15:00" for `2027-01-08T15:00:00+01:00`. */
  onClock(moment: string): string {
    return new Intl.DateTimeFormat(LOCALE[this.language], { dateStyle: 'full', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(`${moment.slice(0, 19)}Z`))
  }

  /** The same from one time until another one: "Friday, 8 January 2027, 15:00–16:00". */
  span(from: string, until: string): string {
    const [begins, ends] = [from, until].map((one) => new Date(`${one.slice(0, 19)}Z`))
    return new Intl.DateTimeFormat(LOCALE[this.language], { dateStyle: 'full', timeStyle: 'short', timeZone: 'UTC' }).formatRange(begins!, ends!)
  }

  /** With its weekday: "Friday, 1 January 2027". */
  weekday(day: string): string {
    return new Intl.DateTimeFormat(LOCALE[this.language], { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
  }

  /** "January 2027" */
  month(day: string): string {
    return new Intl.DateTimeFormat(LOCALE[this.language], { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
  }

  /** `1`: "Monday" */
  dayOfWeek(number: number): string {
    return new Intl.DateTimeFormat(LOCALE[this.language], { weekday: 'long', timeZone: 'UTC' }).format(Date.UTC(2024, 0, number)) // the first of them was a Monday
  }

  /** `3 April 2027`, with the month as a word: nobody can take it for 4 March. */
  longDay(day: string): string {
    return new Intl.DateTimeFormat(LOCALE[this.language], { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
  }

  day(day: string): string {
    return new Intl.DateTimeFormat(LOCALE[this.language], { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
  }

  /** `Germany` */
  countryName(country: string | null): string {
    return countryIn(this.language, country)
  }

  /** `French` */
  languageName(code: string): string {
    return new Intl.DisplayNames(LOCALE[this.language], { type: 'language' }).of(code) ?? code
  }

  list(names: readonly string[]): string {
    return new Intl.ListFormat(LOCALE[this.language]).format(names)
  }

  /** `Polish or English` */
  either(names: readonly string[]): string {
    return new Intl.ListFormat(LOCALE[this.language], { type: 'disjunction' }).format(names)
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

  /**
   * The same with one row for each entry of a list, such as the lines of an invoice: `Lines › 1`, `Order: 4500 · Quantity: 8`. Null when there is no such
   * list, or when a text in it could be taken for another field.
   */
  shortRows(value: unknown, fields: Fields): CardRow[] | null {
    if (!isGroup(value)) return null
    let isShorter = false
    const rows: CardRow[] = []
    for (const [field, one] of Object.entries(value)) {
      if (!Array.isArray(one) || one.length === 0 || !one.every(isGroup)) {
        rows.push(...this.rows({ [field]: one }, fields))
        continue
      }
      for (const [index, entry] of one.entries()) {
        const way = [field, String(index + 1)]
        const { rows: inside } = rowsOf(entry, insideOf(way, fields))
        if (inside.some((row) => typeof row.value === 'string' && LIKE_A_FIELD.test(row.value))) return null
        rows.push({ name: written(nameOf(way, fields)), value: inside.map((row) => `${written(row.name)}: ${this.value(row)}`).join(BETWEEN) || this.say('empty_group') })
        isShorter ||= inside.length > 1
      }
    }
    return isShorter ? rows : null
  }

  /** The same in one line: `lines › 1 › price: 3.00, lines › 2 › price: 5.00`. */
  line(value: unknown, fields: Fields): string {
    if (value === undefined) return this.say('not_there')
    const rows = this.rows(value, fields)
    return rows.length === 0 ? this.say('nothing') : rows.map(({ name, value: one }) => (name === '' ? one : `${name}: ${one}`)).join(', ')
  }

  private value({ value, empty, as, person }: Row): string {
    if (person !== undefined && typeof value === 'string') return this.say('person_known', { person: this.text(person === value ? person : `${person}, ${value}`) })
    if (empty) return this.say(EMPTY[empty])
    if (value === null) return this.say('nothing')
    if (value === '') return this.say('empty_text')
    if (typeof value === 'boolean') return this.say(value ? 'yes_value' : 'no_value')
    if (typeof value === 'number') return new Intl.NumberFormat(LOCALE[this.language], { maximumFractionDigits: 20, useGrouping: false }).format(value)
    if (as?.format === 'decimal') return as.currency === null ? this.text(decimalIn(this.language, value)) : this.money({ value, currency: as.currency })
    // the original stands beside it: it can have seconds, and it is what the system gets
    if (as?.format === 'date-time' && !Number.isNaN(Date.parse(value))) return `${this.moment(value)} (${written(value)})`
    // somebody can have written the very words that stand here for nothing, or behind the name of the person
    const words = (['nothing', 'empty_text', 'empty_list', 'empty_group'] as const).map((word) => this.say(word))
    const isLikeOurs = words.includes(value.trim().toLowerCase()) || value.trim().endsWith(this.say('person_known', { person: '' }).trim())
    return isLikeOurs ? `“${this.text(value)}”` : this.text(value)
  }
}

const cut = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '')}…`)

/** The case that a card is about. That of a conversation has a number that nobody has given it, so it is called what it is, as in the Console. */
export function caseOnCard({ caseKey, subject, workflow }: { caseKey: string; subject: string | null; workflow: string }, writer: CardWriter): AskCard['rows'][number] {
  const value = subject === null && chatAgentOf(workflow) !== null ? writer.say('talk') : [caseKey, subject].flatMap((one) => (one ? [written(one)] : [])).join(', ')
  return { name: writer.say('case'), value }
}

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

/** Who must not decide about it. A journey can be of a whole team. */
export const neverOnCard = (people: readonly string[], writer: CardWriter): string[] =>
  people.length === 0 ? [] : [people.length > 5 ? writer.say('never_many', { count: writer.number(String(people.length)) }) : writer.say('never', { who: writer.list(people.map((one) => writer.text(one))) })]
