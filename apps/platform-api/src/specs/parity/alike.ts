/**
 * RPL-1.2: which features of the new side read most like an old one, so that the agent begins with these. By the words
 * they share, in their names, in their rules and in the names of the code they rest on, and by the numbers of their rules
 * ("30 days", "3 euros"), which stay when the words change; what many features have counts little, and one of the same
 * name always comes first. This only chooses what the agent reads first: it pairs by meaning, and can read every other
 * feature too (`read_parity_folder`, `with`). Pure.
 */
import { ruleNumbers } from '@nexgile/spec-model/rule-numbers'

const STOP = new Set(
  'the a an and or of to in on for with by at from as is are be been it its this that these those shall must will may can not no when while if then else each every all any some system user users customer customers der die das ein eine einen einem einer und oder von zu im in am an auf mit bei für als ist sind wird werden muss soll kann nicht kein keine wenn dann alle jede jeder jedes system kunde kunden benutzer'.split(' '),
)

const partsOf = (text: string): string[] =>
  text
    // "orderExport", "OrderExport" and "order_export" are two words
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? []
/** A name as it is compared: its words without case, accents and punctuation; nothing for one without letters or digits. */
export const nameKeyOf = (name: string): string => partsOf(name).join(' ')
const stemOf = (w: string) => (w.length > 4 ? w.replace(/(?:ies|es|s|en|n|e)$/, '') : w)

/** The words of a rule as they are compared: lower case, without accents, without the ends of a plural. */
export const wordsOf = (text: string): string[] => partsOf(text).filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)).map(stemOf)

/** The words of a name: short ones and numbers say much in it ("QR code", "Form 7", names in Chinese), and "Users" is all it has. */
export function nameWordsOf(name: string): string[] {
  const parts = partsOf(name)
  const telling = parts.filter((w) => !STOP.has(w))
  return (telling.length > 0 ? telling : parts).map(stemOf)
}

export interface AlikeFeature {
  id: string
  title: string
  rules: readonly string[]
  /** Paths of code its rules rest on. */
  code?: readonly string[]
}

interface Bag {
  id: string
  name: string
  title: Set<string>
  all: Set<string>
}
const bagOf = (f: AlikeFeature): Bag => {
  const title = new Set(nameWordsOf(f.title))
  // the end of a path names what is in the file
  const code = (f.code ?? []).flatMap((p) => wordsOf(p.split('/').at(-1)!.replace(/\.[^.]*$/, '')))
  const numbers = f.rules.flatMap((r) => ruleNumbers(r).filter((n) => !n.article && !n.word).map((n) => `#${n.key}`))
  return { id: f.id, name: nameKeyOf(f.title), title, all: new Set([...title, ...f.rules.flatMap(wordsOf), ...numbers, ...code]) }
}

/** More than any two features reach by their words. */
const SAME_NAME = 4

/** For each old feature, the ids of at most `max` new ones that share words with it, the most alike first. */
export function mostAlike(old: readonly AlikeFeature[], now: readonly AlikeFeature[], max: number): Map<string, string[]> {
  const bags = now.map(bagOf)
  const seen = new Map<string, number>()
  for (const b of bags) for (const w of b.all) seen.set(w, (seen.get(w) ?? 0) + 1)
  const weight = (w: string) => Math.log(1 + bags.length / (seen.get(w) ?? bags.length))
  const sum = (words: Iterable<string>) => [...words].reduce((n, w) => n + weight(w), 0)
  const share = (a: ReadonlySet<string>, b: ReadonlySet<string>) => {
    const both = [...a].filter((w) => b.has(w))
    if (both.length === 0) return 0
    return sum(both) / Math.sqrt(sum(a) * sum(b))
  }
  return new Map(
    old.map((f) => {
      const mine = bagOf(f)
      const scored = bags.map((b, n) => ({ id: b.id, n, score: (mine.name !== '' && mine.name === b.name ? SAME_NAME : 0) + 2 * share(mine.title, b.title) + share(mine.all, b.all) })).filter((x) => x.score > 0)
      return [f.id, scored.sort((a, b) => b.score - a.score || a.n - b.n).slice(0, max).map((x) => x.id)]
    }),
  )
}
