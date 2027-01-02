/**
 * On what an answer in a conversation rests (CHT-1). Each thing that a tool has read gets a sign, such as `[source 3]`. The model writes it
 * behind what it took from there, and a program reads these signs out of the answer: an answer never names a source that nobody has read.
 */
import { openAt, unfinished } from '../content-checks/unfinished.ts'
import type { HeldSentences } from '../contracts/index.ts'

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

/**
 * The answer with the signs that a check has found (SAF-5) in place of those that the model wrote at its sentences: none at a sentence that no source says, and
 * at the others those of the sources that say them. Of a source that has no number, such as what the person wrote, there is no sign.
 */
export function signedAgain({ text, sources }: { text: string; sources: readonly AnswerSource[] }, { sentences, passages, sources: read, asked }: HeldSentences, known: readonly Source[]): { text: string; sources: AnswerSource[]; held: HeldSentences } {
  const named: Source[] = []
  const numberOf = (source: Source): number => {
    if (!named.includes(source)) named.push(source)
    return named.indexOf(source) + 1
  }
  const ofModel = new Map(sources.map(({ number }) => [number, sources.find((one) => one.number === number)! as Source]))
  const kept = (part: string): string =>
    part.replace(SIGNS, (sign, numbers: string) => {
      const own = [...numbers.matchAll(/\d+/g)].flatMap(([digits]) => ofModel.get(Number(digits)) ?? [])
      return own.length === 0 ? '' : `${/^[ \t]/.exec(sign)?.[0] ?? ''}${[...new Set(own.map(numberOf))].map(signOf).join('')}`
    })
  // the sign of a source that the check has found is the one that the model knows it by
  const ofRead = read.map(({ title, tool, receipt, document }): Source | undefined => {
    if (receipt === null || tool === null) return undefined
    const all = [...ofModel.values(), ...known]
    if (document) return all.find((one) => one.document?.page === document.page && one.document.version === document.version)
    // what a helper has read, the model has no sign for
    return all.find((one) => !one.document && one.receipt === receipt) ?? { title, tool, receipt }
  })
  let signed = ''
  let at = 0
  const now = sentences.map((one) => {
    signed += kept(text.slice(at, one.start))
    const start = signed.length
    const words = text.slice(one.start, one.end)
    at = one.end
    if (one.is === 'nothing' || one.is === 'unknown') signed += kept(words)
    else {
      const signs = one.is === 'held' ? [...new Set(one.by.flatMap((by) => ofRead[passages[by]!.source] ?? []))].map((source) => signOf(numberOf(source))).join('') : ''
      const bare = words.replace(SIGNS, '')
      // behind the last bar of a row stands nothing
      const row = /^([\s\S]*\S)([ \t]*\|[ \t]*)$/u.exec(bare)
      signed += signs === '' ? bare : row ? `${row[1]} ${signs}${row[2]}` : `${bare} ${signs}`
    }
    return { ...one, start, end: signed.length }
  })
  signed += kept(text.slice(at))
  const numbers = new Map(named.map((source, index) => [source, index + 1]))
  return {
    text: signed,
    sources: named.map((source, index) => ({ ...(({ number: _, ...rest }: Source & { number?: number }) => rest)(source), number: index + 1 })),
    held: { ...(asked && { asked }), sentences: now, passages, sources: read.map((one, index) => { const source = ofRead[index]; const number = source && numbers.get(source); return { ...one, ...(number !== undefined && { number }) } }) },
  }
}

/** The words alone, for whoever has not the list of the sources beside them. */
export const withoutSigns = (text: string): string => text.replace(SIGNS, '')

/** The same while it is being written: a sign that has only begun waits for its end. */
export const withoutOpenSigns = (text: string): string => withoutSigns(text.slice(0, openAt(OPEN_SIGN, text, Math.max(0, text.length - LONGEST_SIGN))))

/** An earlier answer as the model reads it again: with the signs that `sources` has for what it names. */
export function withSigns({ text, sources }: { text: string; sources: readonly AnswerSource[] }, all: Sources): string {
  const numbers = new Map(sources.map(({ number, ...source }) => [number, all.add(source)]))
  return text.replace(SIGNS, (sign, digits: string) => {
    const number = numbers.get(Number(digits))
    return number === undefined ? '' : `${/^[ \t]/.exec(sign)?.[0] ?? ''}${signOf(number)}`
  })
}
