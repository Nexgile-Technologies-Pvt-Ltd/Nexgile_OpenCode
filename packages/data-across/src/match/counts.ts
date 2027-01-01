/**
 * How often each value stands in the two lists. A phone that one record has on each side says much, and one that 400 records have says nearly nothing: it is the one of the
 * reception, or what somebody typed to get on. Nothing of it leaves the process.
 */
import type { CleanRecord } from './record.ts'

/** So many records of one side can share a phone, an address or a mail address before it is one "that many have". */
const MANY = 6

/** How often each value stands on the left and on the right. */
export class Counted {
  private readonly counts = new Map<string, [left: number, right: number]>()

  add(value: string, side: 0 | 1): void {
    const count = this.counts.get(value)
    if (count) count[side]++
    else this.counts.set(value, side === 0 ? [1, 0] : [0, 1])
  }
  of(value: string): number {
    const count = this.counts.get(value)
    return count ? count[0] + count[1] : 0
  }
  isMany(value: string): boolean {
    const count = this.counts.get(value)
    return count !== undefined && Math.max(count[0], count[1]) >= MANY
  }
  /** So many records of a side have one. */
  total(side: 0 | 1): number {
    let sum = 0
    for (const count of this.counts.values()) sum += count[side]
    return sum
  }
  /** The share of all pairs of one left and one right that have the same value: the ones that few have, and the ones that many have. */
  shares(lefts: number, rights: number): { few: number; many: number } {
    let [few, many] = [0, 0]
    for (const [left, right] of this.counts.values()) {
      if (Math.max(left, right) >= MANY) many += left * right
      else few += left * right
    }
    const all = Math.max(1, lefts) * Math.max(1, rights)
    return { few: few / all, many: many / all }
  }
}

export const houseOf = ({ street, code, town }: CleanRecord): string | null => (street === null || street.house === null ? null : `${code ?? town ?? ''}|${street.street}|${street.house}`)
/** Without the last three digits: the line of a company, behind which are its extensions. */
export const lineOfPhone = (phone: string): string | null => (phone.length < 8 ? null : phone.slice(0, -3))

export interface Counts {
  lefts: number
  rights: number
  words: Counted
  phones: Counted
  lines: Counted
  mails: Counted
  companies: Counted
  persons: Counted
  houses: Counted
  /** A street and a number, in whatever town. */
  doors: Counted
  streets: Counted
  codes: Counted
  towns: Counted
  days: Counted
  numbers: Counted
  forms: Counted
  named: number
}

export function countAll(left: readonly CleanRecord[], right: readonly CleanRecord[]): Counts {
  const counts: Counts = {
    lefts: left.length, rights: right.length, words: new Counted(), phones: new Counted(), lines: new Counted(), mails: new Counted(), companies: new Counted(), persons: new Counted(), houses: new Counted(), doors: new Counted(),
    streets: new Counted(), codes: new Counted(), towns: new Counted(), days: new Counted(), numbers: new Counted(), forms: new Counted(), named: 0,
  }
  for (const [side, records] of [[0, left], [1, right]] as const) {
    for (const record of records) {
      const { name, street, code, town, phones, mails, born, number } = record
      if (name) {
        counts.named++
        for (const word of name.words) counts.words.add(word.written, side)
        if (name.form !== null) counts.forms.add(name.form, side)
      }
      for (const phone of phones) {
        counts.phones.add(phone, side)
        const line = lineOfPhone(phone)
        if (line !== null) counts.lines.add(line, side)
      }
      for (const mail of mails) {
        counts.mails.add(mail.whole, side)
        if (mail.company !== null) counts.companies.add(mail.company, side)
        else counts.persons.add(mail.person, side)
      }
      const house = houseOf(record)
      if (house !== null) counts.houses.add(house, side)
      if (street !== null && street.house !== null) counts.doors.add(`${street.street}|${street.house}`, side)
      if (street !== null) counts.streets.add(`${code ?? town ?? ''}|${street.street}`, side)
      if (code !== null) counts.codes.add(code, side)
      if (town !== null) counts.towns.add(town, side)
      if (born !== null) counts.days.add(born, side)
      if (number !== null) counts.numbers.add(number, side)
    }
  }
  return counts
}
