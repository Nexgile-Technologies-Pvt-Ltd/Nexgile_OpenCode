/**
 * On what an answer in a conversation rests (CHT-1). Each thing that a tool has read gets a sign, such as `[source 3]`. The model writes it
 * behind what it took from there, and a program reads these signs out of the answer: an answer never names a source that nobody has read.
 */
import { openAt, unfinished } from '../content-checks/unfinished.ts'

/** What a sign stands for. */
export interface Source {
  title: string
  /** `read:get-invoice` */
  tool: string
  /** The number of the observation. */
  receipt: string
  /** Of a document: where a person opens it, and which version was read. */
  document?: { page: string; version: string; address: string; changedAt: string | null; /** Where in it the texts stand that were read, the newest search last. */ places?: string[] }
}

/** A source of an answer, by its number there: the first one that the answer names is 1. */
export type AnswerSource = Source & { number: number }

export const signOf = (number: number): string => `[source ${number}]`

/** `[source 3]`, and what models make of it: `[Source 3, 4]`, `[sources 3 and 4]`, `[source 3; source 4]`. */
const SIGNS = /[ \t]?\[sources?[ \t]+(\d{1,6}(?:(?:[ \t]*[,;&][ \t]*(?:and[ \t]+)?|[ \t]+(?:and|und|et|y|e)[ \t]+)(?:sources?[ \t]+)?\d{1,6}){0,20})\]/gi

const OPEN_SIGN = unfinished(SIGNS)
/** No sign is longer. */
const LONGEST_SIGN = 600

/** Whoever opens a document needs the first few places, and a heading of a document can be any text. */
const [MOST_PLACES, LONGEST_PLACE] = [10, 300]
export const placesOf = (places: readonly string[]): string[] => [...new Set(places)].filter((place) => place !== '' && place.length <= LONGEST_PLACE).slice(0, MOST_PLACES)

export class Sources {
  /** The sign with the number n stands for the n-th of them. */
  private readonly known: Source[]

  /** `earlier`: those that the history names, in the order of their signs there. */
  constructor(earlier: readonly Source[] = []) {
    this.known = [...earlier]
  }

  /** The number of its sign. The same version of a document has the same one, whichever search has found it. */
  add(source: Source): number {
    const { document } = source
    const there = document ? this.known.findIndex((one) => one.document?.page === document.page && one.document.version === document.version) : this.known.findIndex((one) => !one.document && one.receipt === source.receipt)
    if (there < 0) return this.known.push(source)
    // another search has read another part of the same document
    const [before, more] = [this.known[there]!, document?.places ?? []]
    if (before.document && more.length > 0) this.known[there] = { ...before, document: { ...before.document, places: placesOf([...(before.document.places ?? []), ...more]) } }
    return there + 1
  }

  /** In the order of their signs. */
  all(): Source[] {
    return [...this.known]
  }

  /** The answer with the numbers of its own sources in place of the signs. A sign that stands for nothing is taken out. */
  read(answer: string): { text: string; sources: AnswerSource[] } {
    const { text, sources } = this.replaced(answer)
    return { text: text.trim(), sources }
  }

  /** The same for an answer that is still being written, without a sign at its end that is not whole yet. */
  readBeginning(answer: string): { text: string; sources: AnswerSource[] } {
    const end = openAt(OPEN_SIGN, answer, Math.max(0, answer.length - LONGEST_SIGN))
    const { text, sources } = this.replaced(answer.slice(0, end))
    return { text: text.trimStart(), sources }
  }

  private replaced(answer: string): { text: string; sources: AnswerSource[] } {
    const named: number[] = []
    const text = answer.replace(SIGNS, (sign, numbers: string) => {
      const own = new Set<number>()
      for (const [digits] of numbers.matchAll(/\d+/g)) {
        const number = Number(digits)
        if (this.known[number - 1] === undefined) continue
        if (!named.includes(number)) named.push(number)
        own.add(named.indexOf(number) + 1)
      }
      if (own.size === 0) return ''
      return `${/^[ \t]/.exec(sign)?.[0] ?? ''}${[...own].map(signOf).join('')}`
    })
    return { text, sources: named.map((number, index) => ({ number: index + 1, ...this.known[number - 1]! })) }
  }
}

/** The words alone, for whoever has not the list of the sources beside them. */
export const withoutSigns = (text: string): string => text.replace(SIGNS, '')

/** An earlier answer as the model reads it again: with the signs that `sources` has for what it names. */
export function withSigns({ text, sources }: { text: string; sources: readonly AnswerSource[] }, all: Sources): string {
  const numbers = new Map(sources.map(({ number, ...source }) => [number, all.add(source)]))
  return text.replace(SIGNS, (sign, digits: string) => {
    const number = numbers.get(Number(digits))
    return number === undefined ? '' : `${/^[ \t]/.exec(sign)?.[0] ?? ''}${signOf(number)}`
  })
}
