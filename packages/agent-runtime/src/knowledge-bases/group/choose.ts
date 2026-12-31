/**
 * Which knowledge bases of a group are asked for a question (KNW-8), by what they say about themselves: their title, their description, and what people ask that
 * they answer. The numbers are those of the search in documents (`search/order.ts`), so a base fits as well as its best sentence. Pure.
 */
import { Finder, searchWords, tellingWords, wordsOf } from '@nexgile/agent-spec/documents'
import { rarityOf } from '../../search/words.ts'
import { type Scale, scoreOf, UNKNOWN_SCALE } from '../../search/order.ts'

export interface AboutBase {
  id: string
  title: string
  /** For what it is there, in the words of its people. */
  about: string
  /** Questions that it answers. */
  examples: readonly string[]
}

/** A group with no more bases than these is asked as a whole. */
export const ALL_ASKED = 4
/** Of a larger group half and one more are asked, and never more than these. One that is asked in vain costs little, and one that is left out can be the right one. */
export const MOST_ASKED = 8
/** So many of a group are asked for one question. */
export const askedOf = (bases: number): number => (bases <= ALL_ASKED ? bases : Math.min(MOST_ASKED, Math.max(ALL_ASKED, Math.floor(bases / 2) + 1)))
/** So many when nothing says which ones fit. */
export const MOST_AT_ONCE = 20

export interface Fit {
  base: string
  /** How well what it says about itself fits the question, from 0 to 1. Null: nobody has compared it. */
  score: number | null
}

/** The things that a description names one after the other, such as "shoes" in "Rules for the warehouse: forklifts, lifting, shoes and fire". */
const thingsIn = (about: string): string[] => about.split(/[,;:.!?\n]|\s(?:and|or|und|oder|sowie)\s/).map((thing) => thing.trim()).filter((thing) => thing.length >= SHORTEST)
const SHORTEST = 3
const MOST_THINGS = 20

/**
 * What is compared with a question: the description, each of the things that it names, and the examples. A description names many things, and one vector for
 * all of them is near to none. With 100 questions over 14 bases that finds the right base for six more of them.
 */
export function sentencesOf({ title, about, examples }: AboutBase): string[] {
  const things = thingsIn(about)
  return [...new Set([about === '' ? title : `${title}\n${about}`, ...(things.length > 1 ? things.slice(0, MOST_THINGS).map((thing) => `${title}\n${thing}`) : []), ...examples])]
}

/** How well each base fits, the best one first. `likeness`: of its sentences with the question, by their places. Null: the meaning is not compared. */
export function fitsOf(question: string, bases: readonly AboutBase[], likeness: ((base: string) => ReadonlyArray<number | null>) | null, scale: Scale | null): Fit[] {
  const words = [...new Set(tellingWords(searchWords(question)))]
  const finder = new Finder(words)
  const has = bases.map((base) => sentencesOf(base).map((sentence) => [...finder.countIn(wordsOf(sentence)).keys()]))
  const counts = words.map((_, word) => has.filter((sentences) => sentences.some((those) => those.includes(word))).length)
  const says = rarityOf(counts, bases.length)
  const all = says.reduce((sum, one) => sum + one, 0)
  const fits = bases.map(({ id }, at) => {
    const like = likeness?.(id) ?? []
    const scores = has[at]!.map((those, sentence) => scoreOf({ share: all === 0 ? 0 : those.reduce((sum, word) => sum + says[word]!, 0) / all, likeness: like[sentence] ?? null }, 0.5, scale ?? UNKNOWN_SCALE))
    return { base: id, score: Math.max(0, ...scores) }
  })
  return fits.map((fit, at) => ({ fit, at })).sort((a, b) => b.fit.score - a.fit.score || a.at - b.at).map(({ fit }) => fit)
}
