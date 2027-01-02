/**
 * Holds the sentences of an answer against what was read (SAF-5). A number, a day or a name that no source says needs no model: a program
 * finds it. What a sentence means, a model says, and it names the passages. Then the program looks into these passages: the numbers of the
 * sentence have to stand there. So neither a digit nor a word of a model alone lets a sentence through.
 */
import { isSmallWord, languageOf } from '../judges/language.ts'
import { signAt } from '../values/minus.ts'
import { isCourtesy } from './courtesy.ts'
import { type Fact, factsIn, plainName, sameIn, unitOf } from './facts.ts'
import { type Passage, passagesOf, type ReadText } from './passages.ts'
import { isOfCalendar, isWeekday, saidInWords, weekdayAt } from './said-in-words.ts'
import { sentencesOf } from './sentences.ts'
import { meantIn } from './two-ways.ts'

/** Something that was read: a document, the answer of a system, a field of the input. */
export interface ReadSource {
  title: string
  parts: readonly ReadText[]
  /** The parts can be data. */
  isData?: boolean
}

/** With its number among all passages, from 1 on. */
export interface NumberedPassage extends Passage {
  number: number
  /** Which source: its place in the list. */
  source: number
}

/** A sentence of an answer. */
export interface Claim {
  /** Where it stands in the text. */
  start: number
  end: number
  /** Its words, without marks and signs. */
  text: string
  facts: Fact[]
  /** The usual polite words, which claim nothing. */
  isCourtesy: boolean
}

/** "Step 2: …": whoever writes the answer has counted. */
const OWN_NUMBER = /^(?:step|schritt|étape|paso|passo|passaggio|stap|krok|phase|option|opción|opzione|optie|variante?|alternative|punkt|point)\s\d{1,2}\s?(?:[:.)–—-](?!\d)|$)/iu
const SOURCE_SIGN = /(?<![ \t])[ \t]*\[sources?[ \t]+[^\]\n]{1,300}\]/giu

export function claimsOf(text: string): Claim[] {
  return sentencesOf(text).map(({ start, end, row }) => {
    const said = (row ?? text.slice(start, end)).replace(SOURCE_SIGN, '').replace(/(\*\*|__|~~|`)/gu, '').replace(/\s+/gu, ' ').trim()
    const own = OWN_NUMBER.exec(said)?.[0].length ?? 0
    const facts = factsIn(said).filter(({ end: last }) => last > own)
    return { start, end, text: said, facts, isCourtesy: isCourtesy(said) }
  })
}

/** "about 500", "rund 30": the source can say it more exactly, 512.40 or 28. */
const ABOUT = /(?:^|[^\p{L}])(?:about|around|roughly|approximately|approx\.?|nearly|almost|circa|ca\.?|etwa|rund|ungefähr|fast|knapp|gut|environ|presque|unos|unas|casi|quasi|ongeveer|bijna)(?:\s*(?:[€$£¥]|[A-Z]{3}))?\s*$/iu

/** So far away from it a number may be then. */
const NEARLY = 0.1
/** "It is about EUR 121.00": whoever writes the cents means just this amount. */
const TO_THE_CENT = /[.,]\d{2}\p{L}*$/u
/** What a number was rounded to: 500 to hundreds, 1.5 to tenths. */
const roundedTo = (value: number): number => {
  const text = value.toFixed(8).replace(/\.?0+$/u, '')
  const decimals = /\.(\d+)$/u.exec(text)
  return decimals ? 10 ** -decimals[1]!.length : 10 ** /0*$/u.exec(text)![0].length
}

/** Whether a program may say that a sentence is wrong because no source says this. "Two ways" is a count that the writer has made, and stands in no source. */
const isExact = ({ kind, isWord, unit }: Fact): boolean => kind !== 'number' || !(isWord && unit === null)

/** What stands beside another number by chance: "5 days" can be in any text, and the number of an order only where it is meant. */
const isTelling = ({ kind, text, readings, year }: Fact): boolean => (kind === 'number' ? readings[0]!.replace(/[.-]/gu, '').length >= 4 || text.replace(/\D/gu, '').length >= 5 : kind === 'time' ? false : kind === 'date' ? year !== undefined : true)

/** `id: 2`, `number: 4711`, "page 5" */
const BARE = /(?:^|[^\p{L}])(?:id|no|nr|num|number|nummer|numéro|page|seite|section|step|line|row|item|version|position|index|key|zip|postcode|plz)[\s\u00a0]?[.:#]?[\s\u00a0]?$/iu
const COUNTED = /^ entr(?:y|ies)$/u

const CURRENCY = /^[A-Z]{3}$/u

interface Said {
  passage: number
  unit: string | null
  year?: string
  /** The number of a page or of an entry: it measures nothing. */
  isBare?: boolean
}

/** So near to each other two passages belong together: a rule, and the sentence with its limit. */
const NEAR = 2
/** The least letters of a name in which a wrong one is looked for: "Tim Berger" for "Tom Berger" with the other name beside it, and one that stands alone. */
const SHORT = 3
const LONG = 4

/** So many words a value has at most: "Dr. Ada Example, Example Street 1, 24103 Kiel". */
const LONGEST_VALUE = 8
/** With a capital letter or a digit, or between two such words. */
const OF_A_VALUE = /^(?:[^\p{L}\p{N}]*[\p{Lu}\p{N}].*|&|and|of|the|und|von|vom|zu|zur|der|die|das|den|am|im|van|ter|de|del|della|di|da|la|le|du|des|et|y|e)$/u
/** Whether a source writes the amounts of a value with the same signs. `500.00` is not what `500.00-` says: a program leaves that to whoever reads both. */
function hasSignsOf(value: string, source: string): boolean {
  return [...value.matchAll(DIGITS_OF_AMOUNT)].every(({ 0: digits, index }) => {
    const sign = signAt(value, index, index + digits.length)
    const there = [...source.matchAll(DIGITS_OF_AMOUNT)].filter(({ 0: one }) => one === digits)
    return there.length === 0 || there.some(({ index: at }) => signAt(source, at, at + digits.length) === sign)
  })
}
const DIGITS_OF_AMOUNT = /\d+(?:[.,'’\u00a0\u202f ]\d+)*/gu
const asOne = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()

/** So many passages say in which language a word is. */
const LOOKED_AT = 8

/** What of a sentence does not stand in the passages that were named for it, and which others say it. */
export interface Elsewhere {
  text: string
  passages: number[]
}

export class ReadIndex {
  readonly passages: NumberedPassage[] = []
  /** By `kind:reading`. */
  private readonly said = new Map<string, Said[]>()
  private readonly years = new Map<string, Set<number>>()
  /** The currencies that each passage names. */
  private readonly currencies = new Map<number, Set<string>>()
  /** Each word, without accents, with the passages that have it. */
  private readonly words = new Map<string, number[]>()
  /** Words with a capital letter, by themselves and by what is left of them without one of their letters: two that differ in one letter share one of these. */
  private readonly capitals = new Map<string, Set<string>>()
  /** An answer names the same day and the same amount again and again, and a source can say it in thousands of places. */
  private readonly known = new Map<string, number[]>()
  private readonly nouns = new Map<string, boolean>()
  /** All passages in capitals and without anything between their letters and digits. */
  private withoutGaps: ReturnType<typeof squeezed> | null = null
  private looks = 0
  /** Each number that was read, the smallest first. */
  private numbers: Array<{ value: number; all: Said[] }> | null = null

  constructor(sources: readonly ReadSource[]) {
    // the title of a source and of a page, and a heading, say it, too: "Notice of 12 January 2026", "Returns within 30 days"
    const above = (text: string): Fact[] => (text === '' ? [] : factsIn(text, { hasNames: false }))
    for (const [source, { title, parts, isData }] of sources.entries()) {
      const ofTitle = above(title)
      const ofPlaces = new Map<string, Fact[]>()
      const passages = passagesOf(parts, isData)
      // "03/04/2027" is one day only in a letter with a 28/03/2027. The rows of a system can have a writer each
      const meant = meantIn(isData ? [] : passages.map(({ text }) => text))
      for (const passage of passages) {
        const { place, text } = passage
        if (!ofPlaces.has(place)) ofPlaces.set(place, [...ofTitle, ...above(place)])
        const own = factsIn(text, { hasNames: false }).map((fact) => {
          const is = meant(text, fact)
          return is === null ? fact : { ...fact, readings: [is] }
        })
        this.add({ ...passage, source, number: this.passages.length + 1 }, own, ofPlaces.get(place)!)
      }
    }
  }

  private add(passage: NumberedPassage, facts: readonly Fact[], above: readonly Fact[]): void {
    this.passages.push(passage)
    const { number, text, sign, place } = passage
    // a passage can be a long table of numbers: it says each of them once
    const told = new Set<string>()
    const tell = (key: string, unit: string | null, year?: string, isBare = false): void => {
      const same = `${key} ${unit} ${year} ${isBare}`
      if (told.has(same)) return
      told.add(same)
      const all = this.said.get(key)
      const one: Said = { passage: number, unit, ...(year !== undefined && { year }), ...(isBare && { isBare }) }
      if (all) all.push(one)
      else this.said.set(key, [one])
    }
    const own = facts.map((fact) => ({ ...fact, isBare: fact.kind === 'number' && fact.unit === null && (BARE.test(text.slice(Math.max(0, fact.start - 24), fact.start)) || COUNTED.test(text.slice(fact.end, fact.end + 10))) }))
    for (const { kind, text: said, readings, unit, year, or, isBare, inland } of [...own, ...above.map((fact) => ({ ...fact, isBare: fact.kind === 'number' && fact.unit === null }))]) {
      // "+49 431 …" also says "0431 …", and two numbers with their country have to be the same
      for (const reading of inland ?? []) tell(`${readings[0] === reading ? 'inland' : 'code'}:${reading}`, null)
      for (const reading of readings) tell(`${kind}:${reading}`, unit, year, isBare)
      for (const reading of or?.readings ?? []) tell(`${or!.kind}:${reading}`, or!.unit)
      if (year !== undefined) this.years.set(year, (this.years.get(year) ?? new Set()).add(number))
      // "invoice 4711" for `INV-4711`
      if (kind === 'code') for (const digits of new Set([...readings, said].flatMap((one) => one.match(/\d{3,}/gu) ?? []))) tell(`number:${digits.replace(/^0+(?=\d)/u, '')}`, null)
      // "3.4" for "3.4.0"
      if (kind === 'code') for (const one of readings) if (/^\d+\.\d+\.0$/u.test(one)) tell(`number:${one.slice(0, -2)}`, null)
      // "acme.example" for "https://acme.example/returns" and "help@acme.example"
      if (kind === 'address') for (const one of readings) tell(`address:${one.replace(/^[^/]*@/u, '').replace(/\/.*$/su, '')}`, null)
      if (kind === 'time')
        for (const one of readings) {
          // "12:30:45" is also "12:30", and "12:30" is "12:30:00"
          tell(`time:${one.length > 5 ? one.slice(0, 5) : `${one}:00`}`, null)
          const hour = Number(one.slice(0, 2))
          if (one.slice(3, 5) === '00') for (const said of hour > 12 ? [hour, hour - 12] : [hour]) tell(`number:${said}`, null, undefined, true)
        }
    }
    for (const [key, unit] of saidInWords(text)) tell(key, unit)
    for (const fact of own) {
      const weekday = weekdayAt(text, fact)
      if (weekday) for (const reading of fact.readings) tell(`weekday:${reading}:${weekday.day}`, null)
    }
    const currencies = (text.match(/[€$£¥₹]|(?<![\p{L}\p{N}])[A-Z]{3}(?![\p{L}\p{N}])/gu) ?? []).flatMap((one) => unitOf(one) ?? [])
    if (currencies.length > 0) this.currencies.set(number, new Set(currencies))
    const listed = /\d+/u.exec(sign ?? '')?.[0]
    if (listed !== undefined) tell(`number:${Number(listed)}`, null, undefined, true)
    for (const word of new Set((`${place} ${text}`.match(/[\p{L}\p{M}][\p{L}\p{M}'’]*/gu) ?? []))) {
      const plain = plainName(word)
      const all = this.words.get(plain)
      if (all) all.push(number)
      else this.words.set(plain, [number])
      if (/^\p{Lu}/u.test(word)) for (const form of formsOf(plain)) this.capitals.set(form, (this.capitals.get(form) ?? new Set()).add(plain))
    }
  }

  /** The passages that say this. Empty: no source does. */
  saying(fact: Fact, sentence = ''): number[] {
    const found = this.sayingIt(fact, sentence)
    return found.length > 0 || !fact.or ? found : this.sayingIt({ ...fact, year: undefined, ...fact.or }, sentence)
  }

  private sayingIt(fact: Fact, sentence: string): number[] {
    const { kind, text, readings, unit, year, groups, inland, start } = fact
    const isAbout = kind === 'number' && !TO_THE_CENT.test(text) && ABOUT.test(sentence.slice(Math.max(0, start - 24), start))
    const key = JSON.stringify([kind, readings, unit, year, groups, inland, isAbout])
    let found = this.known.get(key)
    if (!found) this.known.set(key, (found = this.look(fact, isAbout)))
    return found
  }

  private look({ kind, readings, unit, year, groups, inland }: Fact, isAbout: boolean): number[] {
    const found = new Set<number>()
    if (kind === 'name') return this.withName(readings)
    if (kind === 'number') {
      for (const reading of readings) {
        for (const [value, of] of sameIn(reading, unit))
          for (const one of this.said.get(`number:${value}`) ?? []) if (this.isSame(one, of)) found.add(one.passage)
        // 80 % is 0.8 in data, and a year stands in each day
        if (unit === '%') for (const one of this.said.get(`number:${String(Number((Number(reading) / 100).toFixed(8)))}`) ?? []) if (one.unit === null) found.add(one.passage)
        if (unit === null) for (const passage of this.years.get(reading) ?? []) found.add(passage)
      }
      if (found.size === 0 && unit === null && groups?.every((one) => this.said.has(`number:${one}`))) for (const one of this.said.get(`number:${groups.at(-1)!}`)!) found.add(one.passage)
      if (found.size === 0 && isAbout) return this.near(Number(readings[0]), unit)
      return [...found]
    }
    if (kind === 'date') {
      const days = readings.flatMap((one) => (one.length > 2 ? (this.said.get(`date:${one}`) ?? []) : [...this.said].flatMap(([key, all]) => (key.startsWith(`date:${one}`) ? all : []))))
      const isKnownYear = year === undefined || this.years.has(year) || this.said.has(`number:${year}`)
      for (const one of days) if (year === undefined || one.year === undefined ? isKnownYear : one.year === year) found.add(one.passage)
      return [...found]
    }
    for (const key of [...readings.map((reading) => `${kind}:${reading}`), ...(inland ?? []).map((reading) => `inland:${reading}`)]) for (const one of this.said.get(key) ?? []) found.add(one.passage)
    if (found.size === 0 && kind === 'code') return this.writtenOtherwise(readings[0]!)
    return [...found]
  }

  /** "SW1A 1AA" for "SW1A1AA", and "ORD 2026 00118" for "ORD-2026-00118": where people put gaps and lines in a long code says nothing. */
  private writtenOtherwise(code: string): number[] {
    if (this.looks++ > MOST_LOOKS || code.length < SHORTEST_CODE || !/^[\p{L}\p{N}]+$/u.test(code)) return []
    const all = (this.withoutGaps ??= squeezed(this.passages.map(({ text }) => text)))
    const found = new Set<number>()
    for (let at = all.text.indexOf(code); at >= 0; at = all.text.indexOf(code, at + 1)) if (all.begins[at] === 1 && all.begins[at + code.length] === 1) found.add(this.passages[all.passageAt(at)]!.number)
    return [...found]
  }

  /** Two units that are not the same speak against it, also when the currency only stands beside the amount: `amount: 512.40, currency: EUR`. */
  private isSame({ passage, unit, isBare }: Said, of: string | null): boolean {
    if (of === null || unit === of) return true
    if (unit !== null || isBare) return false
    const others = this.currencies.get(passage)
    return !CURRENCY.test(of) || others === undefined || others.has(of)
  }

  /** The passages with a number that becomes this one when it is rounded. 120 does not become 121, and 140 is not "about 150". */
  private near(value: number, unit: string | null): number[] {
    // 1.55 minus 1.5 is a little more than 0.05 to a computer
    const most = Math.min(roundedTo(value) / 2, NEARLY * Math.abs(value)) * (1 + 1e-9)
    this.numbers ??= [...this.said].flatMap(([key, all]) => (key.startsWith('number:') ? [{ value: Number(key.slice(7)), all }] : [])).sort((a, b) => a.value - b.value)
    const numbers = this.numbers
    let [from, to] = [0, numbers.length]
    while (from < to) {
      const middle = (from + to) >> 1
      if (numbers[middle]!.value < value - most) from = middle + 1
      else to = middle
    }
    const found = new Set<number>()
    for (let at = from; at < numbers.length && Math.abs(numbers[at]!.value - value) <= most; at++) for (const one of numbers[at]!.all) if (this.isSame(one, unit)) found.add(one.passage)
    return [...found]
  }

  /** The word itself, or a form of it: "Webers", "Petras". */
  private isThere(word: string): number[] {
    return this.words.get(word) ?? this.words.get(word.replace(/(?:es|s|n)$/u, '')) ?? this.words.get(`${word}s`) ?? this.words.get(`${word}n`) ?? []
  }

  private withName(parts: readonly string[]): number[] {
    // "Frau Webers Lampe": in German the thing of a person has a capital letter, too
    const whose = parts.findIndex((part) => !this.words.has(part) && part.endsWith('s') && this.words.has(part.slice(0, -1)))
    const each = (whose < 0 ? parts : parts.slice(0, whose + 1)).map((part) => this.isThere(part))
    return each.some((one) => one.length === 0) ? [] : [...new Set(each.at(-1) ?? [])]
  }

  /**
   * A name with another letter in its place: "Webber" for "Weber". In most languages a capital letter in the middle of a sentence says that a word is a
   * name. In German each noun has one, and "Betrag" is no wrong "Beitrag", nor is "Number" a wrong "Nummer": there, and at the beginning of a sentence, the
   * name beside it has to be the same.
   */
  private almost(sentence: string): string[] {
    const isGerman = languageOf(sentence) === 'de'
    const words = [...sentence.matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{M}'’]+/gu)]
    return words.flatMap(({ 0: word, index }, at) => {
      const plain = plainName(word)
      if (plain.length < SHORT || this.isThere(plain).length > 0 || isOfCalendar(word.toLowerCase())) return []
      const beside = [words[at - 1], words[at + 1]].flatMap((other) => (other && /^\s$/u.test(other.index < index ? sentence.slice(other.index + other[0].length, index) : sentence.slice(index + word.length, other.index)) && !isSmallWord(other[0]) ? [plainName(other[0])] : []))
      const isName = !isGerman && index > 0 && plain.length >= LONG
      const others = new Set(formsOf(plain).flatMap((form) => [...(this.capitals.get(form) ?? [])]))
      return [...others].some((one) => isOneOff(plain, one) && ((isName && !this.isGermanNoun(one)) || beside.some((name) => this.isTogether(name, one)))) ? [word] : []
    })
  }

  /** Only German texts have this word, and each noun has a capital letter there. */
  private isGermanNoun(word: string): boolean {
    let found = this.nouns.get(word)
    if (found === undefined) this.nouns.set(word, (found = (this.words.get(word) ?? []).slice(0, LOOKED_AT).every((number) => this.isGerman(this.passages[number - 1]!))))
    return found
  }

  /** A short passage says too little: then what stands around it says it. */
  private isGerman({ text, source, number }: NumberedPassage): boolean {
    const language = languageOf(text)
    if (language !== null) return language === 'de'
    return languageOf(this.passages.slice(Math.max(0, number - LOOKED_AT), number + LOOKED_AT).filter((one) => one.source === source).map((one) => one.text).join(' ')) === 'de'
  }

  /** One passage has both words. */
  private isTogether(a: string, b: string): boolean {
    const key = `together ${a} ${b}`
    let found = this.known.get(key)
    if (!found) {
      const ofB = new Set(this.isThere(b))
      this.known.set(key, (found = this.isThere(a).filter((passage) => ofB.has(passage)).slice(0, 1)))
    }
    return found.length > 0
  }

  /**
   * The passages that have these words just so. Null: it is a sentence and no value. A name, an address or a number in a field of its own, such as `to: Ada
   * Example`, says nothing more than itself, so a program can hold it.
   */
  quoting({ text }: Claim): number[] | null {
    const words = text.split(' ')
    if (words.length > LONGEST_VALUE || /[.!?:;]$/u.test(text) || !words.every((word) => OF_A_VALUE.test(word)) || !/[\p{Lu}\p{N}]/u.test(text)) return null
    const plain = asOne(text)
    return this.passages.flatMap(({ number, text: said }) => (` ${asOne(said)} `.includes(` ${plain} `) && hasSignsOf(text, said) ? [number] : []))
  }

  /** "Friday, 3 May 2026", which is a Sunday. A source that says it so has it wrong, too, and then the answer has it from there. */
  private wrongDay(sentence: string, fact: Fact): string[] {
    const weekday = weekdayAt(sentence, fact)
    if (!weekday || fact.readings.some((one) => this.said.has(`weekday:${one}:${weekday.day}`))) return []
    const days = fact.readings.flatMap((one) => (fact.year !== undefined ? [fact.year] : (this.said.get(`date:${one}`) ?? []).flatMap(({ year }) => year ?? [])).map((year) => isWeekday(year, one, weekday.day)))
    return days.length > 0 && !days.includes(true) ? [sentence.slice(weekday.start, weekday.end)] : []
  }

  /** What of a sentence no source says. */
  missing({ text, facts }: Claim): string[] {
    const wrong = facts.flatMap((fact) => (isExact(fact) && this.saying(fact, text).length === 0 ? [withUnit(text, fact)] : this.wrongDay(text, fact)))
    return [...new Set([...wrong, ...this.almost(text)])]
  }

  /** What of a sentence does not stand in these passages or beside them, although a source says it elsewhere. And passages that say the rest. */
  beside({ text, facts }: Claim, cited: readonly number[]): { missing: Elsewhere[]; more: number[] } {
    const [missing, more] = [new Map<string, number[]>(), new Set<number>()]
    const isNear = (number: number): boolean => cited.some((one) => Math.abs(one - number) <= NEAR && this.passages[one - 1]!.source === this.passages[number - 1]!.source)
    for (const fact of facts) {
      if (!isExact(fact)) continue
      const all = this.saying(fact, text)
      if (all.length === 0) missing.set(withUnit(text, fact), [])
      else if (all.some((one) => cited.includes(one))) continue
      else if (all.some(isNear)) more.add(all.find(isNear)!)
      else if (isTelling(fact)) more.add(all[0]!)
      else missing.set(withUnit(text, fact), all)
    }
    return { missing: [...missing].map(([said, passages]) => ({ text: said, passages })), more: [...more] }
  }
}

/** The least signs of a code that is looked for however it is written. */
const SHORTEST_CODE = 5
/** An answer with more wrong codes than that is wrong however they are written. */
const MOST_LOOKS = 500
/** `begins`: 1 where a word or a number of the text begins, or the text ends. */
function squeezed(texts: readonly string[]): { text: string; begins: Uint8Array; passageAt: (at: number) => number } {
  const words: string[] = []
  const [starts, froms] = [[] as number[], [] as number[]]
  let length = 0
  for (const text of texts) {
    froms.push(length)
    for (const word of text.toUpperCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
      starts.push(length)
      words.push(word)
      length += word.length
    }
    // no code goes on in the next passage
    starts.push(length)
    words.push('\n')
    length++
  }
  const begins = new Uint8Array(length + 1)
  for (const at of starts) begins[at] = 1
  const passageAt = (at: number): number => {
    let [from, to] = [0, froms.length]
    while (to - from > 1) {
      const middle = (from + to) >> 1
      if (froms[middle]! <= at) from = middle
      else to = middle
    }
    return from
  }
  return { text: words.join(''), begins, passageAt }
}

/** "two days" and "EUR 192.00", as a person reads it: the number alone says little. */
export function withUnit(sentence: string, { kind, text, unit, start, end }: Fact): string {
  if (kind !== 'number' || unit === null) return text
  const behind = /^[\s\u00a0-]?(?:(?:working|business|calendar|full|whole)\s)?([^\s\p{P}]+|%)/iu.exec(sentence.slice(end))
  if (behind && unitOf(behind[1]!) === unit) return sentence.slice(start, end) + behind[0]
  const before = /(?:[€$£¥₹]|[A-Z]{3})[\s\u00a0]?$/u.exec(sentence.slice(0, start))
  return before ? before[0] + sentence.slice(start, end) : text
}

/** A word, and the word without each of its letters. */
const formsOf = (word: string): string[] => [word, ...Array.from(word, (_, at) => word.slice(0, at) + word.slice(at + 1))]

/** One letter is another one, too many or missing, or two have changed their places. A difference at the end is mostly a form of the same word. */
export function isOneOff(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1 || a[0] !== b[0]) return false
  let at = 0
  while (at < a.length && at < b.length && a[at] === b[at]) at++
  if (at >= Math.min(a.length, b.length) - 1) return false
  const [restA, restB] = [a.slice(at), b.slice(at)]
  if (restA.slice(1) === restB.slice(1) || restA.slice(1) === restB || restA === restB.slice(1)) return true
  return restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2)
}
