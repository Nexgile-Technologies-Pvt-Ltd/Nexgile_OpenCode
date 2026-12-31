/**
 * Made-up names for the people of a case (QUA-3). Every word of a name has one made-up word all through the case: `Petra Klein`, `KLEIN, PETRA`,
 * `P. Klein`, `Frau Klein` and `petra.klein` stay the same person, and mother and daughter keep the same family name.
 */
import { fold } from './spelling.ts'

const GIVEN = 'Ada Ben Cora Dario Edda Falk Gita Hugo Ines Jonas Kaya Lino Mara Nils Oda Pavel Runa Samir Tilda Yara Alma Bela Carla Davin Elio Fenja Goran Hilda Ivo Jule Kolja Lotta Milo Nora Orla Piet Quinn Rosa Sven Tessa Ulla Vito Wanda Xenia Yuri Zoe Arvid Britta Cem Dora'.split(' ')
/** Nobody has them, and everybody sees that. */
const FAMILY = ['', 'berg', 'feld', 'hof', 'mann', 'bach', 'wood', 'field', 'ton', 'ley'].flatMap((end) => ['Muster', 'Beispiel', 'Example', 'Sample', 'Probe'].map((begin) => begin + end))

const PARTICLE = /^(?:von|van|vom|zu|zum|zur|der|den|de|del|della|du|des|ter|ten|und|and)$/i
/** The same between two words, or in small letters: `Ben` and `Al` in front are people. */
const PERHAPS_PARTICLE = /^(?:di|da|dos|das|do|la|le|les|los|el|al|bin|ibn|ben|af|av|y|e)$/i
const TITLE = /^(?:dr|prof|dipl|ing|mr|mrs|ms|miss|herrn?|frau|jr|sr|md|phd|med|jur|mag|llm|mba|ii|iii|sir|madam|mme|señora?|sra?|sig|signora?|dhr|mevr)$/i
/** With a capital, because a sentence begins with them: `Ask Petra Klein`. */
const BEGINS = /^(?:ask|call|contact|email|tell|thanks?|dear|hello|hallo|hi|hey|please|regards|sincerely|bitte|fragen?|rufen|liebe[rs]?|sehr|geehrte[rs]?)$/i
const WORD = /[\p{L}\p{M}'’]+/gu
const LETTERS = /[\p{L}\p{M}]+/gu
/** `info@…` is a desk and nobody's name. */
export const DESKS = /^(?:info|support|service|kontakt|contact|office|sales|billing|rechnung|rechnungen|buchhaltung|post|mail|hello|hallo|team|noreply|no-reply|help|hilfe|bestellung|orders?|shop)$/i
const isPartOfName = (word: string): boolean => word.length > 1 && !DESKS.test(word) && !PARTICLE.test(word) && !TITLE.test(word)
/** A word before a single name that says that it is a family name. */
const BEFORE_FAMILY = /(?<!\p{L})(?:Herrn?|Frau|Familie|family|Mrs?|Ms|Miss|Dr|Prof|Señora?|Sra?|Signora?|Sig|Madame|Mme|Monsieur|Dhr|Mevr)\.?\s*$/iu

interface Word {
  made: string
  as: 'given' | 'family'
}

/** With the capitals of the real one. */
export const casedAs = (real: string, made: string): string => {
  const letters = real.replace(/[^\p{L}]/gu, '')
  if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return made.toUpperCase()
  return letters !== '' && letters === letters.toLowerCase() && letters !== letters.toUpperCase() ? made.toLowerCase() : made
}

export class MadeUpNames {
  /** By the folded word. */
  readonly words: Map<string, Word>
  private readonly counts = { given: 0, family: 0 }

  /** `isTaken`: a word that stands in the case itself is no made-up one. `whole`: the names of all cases of a set, from which this case takes its own. */
  constructor(known: Iterable<[string, Word]> = [], private readonly isTaken: (word: string) => boolean = () => false, private readonly whole?: MadeUpNames) {
    this.words = new Map()
    for (const [key, word] of known) this.know(key, word)
  }

  /** A word that has its made-up one already. */
  know(key: string, word: Word): void {
    if (this.words.has(key)) return
    this.words.set(key, word)
    this.counts[word.as]++
  }

  /** Learns which words of a name are the family name, from one that says it: call it with the longest names first. */
  learn(name: string, before = ''): void {
    this.whole?.learn(name, before)
    const parts = partsOf(name)
    const own = parts.filter(({ is }) => is === 'word')
    if (own.length === 0) return
    const comma = name.indexOf(',')
    const lastBlock = own.at(-1)!.block
    const isAlone = own[0]!.block === lastBlock
    for (const { word, block, at } of own) {
      const key = fold(word)
      if (this.words.has(key)) continue
      if (this.whole) {
        this.know(key, this.whole.words.get(key)!)
        continue
      }
      // `Petras Rechnung`, `Petra's order`
      const owner = this.words.get(key.replace(/['’]?s$/, ''))
      if (owner) {
        this.words.set(key, { ...owner, made: `${owner.made}${/['’]?s$/.exec(word.toLowerCase())?.[0] ?? 's'}` })
        continue
      }
      const isFamily = isAlone ? BEFORE_FAMILY.test(before) : comma >= 0 ? at < comma : block === lastBlock
      this.add(key, isFamily ? 'family' : 'given')
    }
  }

  private add(key: string, as: Word['as']): void {
    if (this.whole && !this.whole.words.has(key)) this.whole.add(key, as)
    this.words.set(key, this.whole?.words.get(key) ?? { made: this.next(as), as })
  }

  private next(as: Word['as']): string {
    const list = as === 'given' ? GIVEN : FAMILY
    for (;;) {
      const count = this.counts[as]++
      const round = Math.floor(count / list.length)
      const made = `${list[count % list.length]}${round === 0 ? '' : list[(round - 1) % list.length]!.toLowerCase()}`
      if (!this.isTaken(fold(made)) || count > list.length ** 2) return made
    }
  }

  /** The made-up name, written as the real one: with its titles, its order, its capitals and its initials. */
  write(name: string): string {
    const parts = partsOf(name)
    const known = parts.filter(({ is }) => is === 'word').map(({ word }) => fold(word))
    return parts.map(({ word, is }) => {
      if (is === 'word') return casedAs(word, this.words.get(fold(word))?.made ?? 'Sample')
      if (is === 'initial') return this.initialOf(fold(word), known) ?? 'X'
      return word
    }).join('')
  }

  /** `P.` of `P. Klein`: the first letter of the made-up name of Petra, when the case names a Petra. */
  private initialOf(letter: string, family: readonly string[]): string | null {
    const same = [...this.words].find(([real, { as }]) => as === 'given' && real.startsWith(letter) && !family.includes(real))
    return same ? same[1].made[0]! : null
  }

  /** `petra.klein84` → `ada.muster84`, `pklein` → `amuster`. Null: no name that the case knows stands in it. */
  mailbox(box: string): string | null {
    const words = box.match(LETTERS) ?? []
    const known = words.map((word) => this.inOneWord(fold(word)))
    if (!known.some((found) => found !== null)) return null
    // whatever stands beside a name there belongs to it, also when it is a word, as in `petra.geld`
    for (const [at, word] of words.entries()) if (known[at] === null && isPartOfName(word)) this.add(fold(word), 'family')
    return box.replace(LETTERS, (word) => this.inOneWord(fold(word)) ?? word).normalize('NFKD').replace(/[^\p{ASCII}]/gu, '')
  }

  private inOneWord(word: string): string | null {
    const known = this.words.get(word)
    if (known) return known.made.toLowerCase()
    for (const [name, { made }] of this.words) {
      // `o'halloran` has no sign in a mailbox
      const real = name.replace(/[^\p{L}]/gu, '')
      if (real === word) return made.toLowerCase()
      if (real.length < 3 || word.length <= real.length) continue
      // the other half is a name too, or the first letter of one
      const rest = word.startsWith(real) ? word.slice(real.length) : word.endsWith(real) ? word.slice(0, -real.length) : null
      if (rest === null) continue
      const other = this.words.get(rest)?.made ?? (rest.length === 1 ? (this.initialOf(rest, [real]) ?? 'x') : null)
      if (other === null) continue
      return (word.startsWith(real) ? `${made}${other}` : `${other}${made}`).toLowerCase()
    }
    return null
  }
}

interface Part {
  word: string
  is: 'word' | 'initial' | 'other'
  /** Words that a hyphen joins are one block. */
  block: number
  at: number
}

function partsOf(name: string): Part[] {
  const parts: Part[] = []
  let at = 0
  let block = 0
  for (const match of name.matchAll(WORD)) {
    const between = name.slice(at, match.index)
    if (between !== '') parts.push({ word: between, is: 'other', block, at })
    if (!/^[-‐‑]$/.test(between)) block++
    const [word] = match
    const isInitial = [...word].length === 1 && !/\p{Script=Han}/u.test(word)
    const isSmall = PARTICLE.test(word) || TITLE.test(word) || (BEGINS.test(word) && !parts.some(({ is }) => is === 'word') && at + word.length < name.trimEnd().length) || (PERHAPS_PARTICLE.test(word) && (block > 1 || /^\p{Ll}/u.test(word)))
    parts.push({ word, is: isSmall ? 'other' : isInitial ? 'initial' : 'word', block, at: match.index })
    at = match.index + word.length
  }
  if (at < name.length) parts.push({ word: name.slice(at), is: 'other', block, at })
  // a name of small words alone is a name all the same
  if (!parts.some(({ is }) => is === 'word')) for (const part of parts) if (/^\p{L}{2,}/u.test(part.word) && !TITLE.test(part.word)) part.is = 'word'
  return parts
}

/** The two words of a mailbox that somebody has made of a name: `petra.geld84` → `petra`, `geld`. */
export function nameInMailbox(box: string): [string, string] | null {
  const words = box.replace(/^([^+]*)\+.*$/, '$1').match(LETTERS)?.filter(isPartOfName) ?? []
  return words.length === 2 ? [words[0]!, words[1]!] : null
}

/** The words of a name that are looked for alone. */
export const wordsOfName = (name: string): string[] => partsOf(name).filter(({ is }) => is === 'word').map(({ word }) => word)
