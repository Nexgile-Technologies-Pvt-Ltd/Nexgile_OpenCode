/**
 * What stands in the package itself, for the test that is made of a real case (QUA-3): the address of the company in what an agent is told is nobody's
 * secret, and a value with which the package compares has to stay what it is.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'
import { dayNumber, datesIn, type Day, type Order } from './dates.ts'
import { fold } from './spelling.ts'

/** The people who look after the package, what they write to each other, and its other tests say nothing about how it works. */
const NOT_LOOKED_AT: ReadonlySet<string> = new Set<keyof AgentPackage>(['tests', 'notes', 'manifest', 'tables'])

export class PackageTexts {
  private readonly all: string
  private readonly documents: string[] = []
  private readonly others: string[] = []
  /** Every text that is a value or a name alone: a choice, a field, an id. */
  private readonly whole = new Set<string>()
  private readonly words = new Set<string>()
  private readonly known = new Map<string, boolean>()

  constructor(pkg: AgentPackage) {
    const look = (value: Json | undefined, into: string[]): void => {
      if (typeof value === 'string') {
        into.push(value)
        if (value.length <= 200) this.whole.add(value)
      } else if (typeof value === 'number') this.whole.add(String(value))
      else if (typeof value === 'object' && value !== null) {
        for (const [key, one] of Object.entries(value)) {
          if (!Array.isArray(value)) this.whole.add(key)
          look(one, into)
        }
      }
    }
    for (const [part, value] of Object.entries(pkg)) if (!NOT_LOOKED_AT.has(part)) look(value as unknown as Json, part === 'documents' || part === 'facts' ? this.documents : this.others)
    this.all = [...this.others, ...this.documents, ...this.whole].join('\n')
    for (const [word] of this.all.matchAll(/(?<!\p{L})\p{Ll}[\p{L}\p{M}]{2,}/gu)) this.words.add(fold(word))
  }

  /**
   * Whether this value stands there, as a whole and not inside another one. A single word has to be a value of its own there: `Klein` in a sentence of
   * an agent does not keep the name of a customer.
   */
  readonly has = (value: string): boolean => {
    const text = value.trim()
    if (text === '') return true
    let known = this.known.get(text)
    if (known === undefined) this.known.set(text, (known = this.whole.has(text) || (!/^[\p{L}\p{M}]+$/u.test(text) && this.stands(text))))
    return known
  }
  private stands(text: string): boolean {
    const isOpen = (sign: string | undefined): boolean => sign === undefined || !/[\p{L}\p{N}]/u.test(sign)
    for (let at = this.all.indexOf(text); at >= 0; at = this.all.indexOf(text, at + 1)) if (isOpen(this.all[at - 1]) && isOpen(this.all[at + text.length])) return true
    return false
  }

  /** Whether the package writes this word, without its accents, in small letters. */
  readonly hasWord = (word: string): boolean => this.words.has(word)

  /** Whether an expression adds months or years to a date, or takes the first or the last day of a month. */
  get countsInMonths(): boolean {
    return this.others.some((text) => /\bmonth_(?:start|end)\s*\(|(["'])(?:months|years)\1/.test(text))
  }

  /** Every day that the package names, with those of its documents and without them. */
  days(order: Order, near: Day): { all: number[]; withoutDocuments: number[] } {
    const daysOf = (texts: readonly string[]) => texts.flatMap((text) => datesIn(text, { order, near }).filter(({ isYear }) => !isYear).map(({ day }) => dayNumber(day)))
    const withoutDocuments = daysOf(this.others)
    return { all: [...withoutDocuments, ...daysOf(this.documents)], withoutDocuments }
  }
}
