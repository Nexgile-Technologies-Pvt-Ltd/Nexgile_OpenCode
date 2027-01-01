/**
 * Which records of a list a document is about: first by the numbers that it names, then by the names with what stands beside them. What is not sure is asked, and never guessed.
 *
 * - A number that the document calls the one of a customer is that customer, unless the document names somebody else beside it.
 * - A name is a customer when all of it stands there, one customer alone has it, and nothing speaks against it; or when the address, the phone or the mail address agrees
 *   as well, by the match of two lists (`decide.ts`).
 * - A part of a name, and a name that several have, is a question. With an answer, it is asked no more for this document.
 *
 * Pure: a document gives orders to nobody, and every key that comes out of here stood in the list.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { commonKeyMaker, type KeyValue } from '@nexgile/agent-spec/key-rules'
import type { KeyReading } from '@nexgile/agent-spec/schema'
import { isGivenName } from '../clean/given-names.ts'
import { compare } from '../compare.ts'
import { type Counts, countAll } from '../counts.ts'
import { BORDERS, decide } from '../decide.ts'
import { type Comparison, COMPARISONS, type Outcomes, outcomesOf } from '../fields.ts'
import { cleanRecord, type CleanRecord } from '../record.ts'
import { besideName } from './beside-name.ts'
import { type Mention, Names } from './names.ts'
import { numbersIn, readAgain, type SaidNumber } from './numbers.ts'
import { type Labels, labelsOf } from './words.ts'

/** How the sources write the key of a thing. */
export interface KeyOfPart {
  field: string
  rule: KeyReading
  isNumber: boolean
}
/** What a list is and how its rows are read. */
export interface ListHead {
  /** How the map calls the thing. */
  called: string[]
  /** The part that leads stands first. */
  parts: KeyOfPart[]
}
/** The key as the source has it, the one that the row has now when it got another (or null), and then the fields by which two records are compared. */
export type ListRow = readonly [key: string, moved: string | null, ...fields: Array<string | null>]

export interface TextPart {
  part: number
  text: string
}
export interface TextOfDocument {
  id: string
  title: string
  parts: readonly TextPart[]
}

/** `both`: the number and the name. `like`: the name, and the address, the phone or the mail address. */
export type HowFound = 'number' | 'name' | 'both' | 'like'
export interface FoundRecord {
  isSure: boolean
  how: HowFound
  /** Common keys. One when it is sure, and else the likeliest first. */
  keys: string[]
  part: number
  /** The words of the document. */
  said: string
}
/** Where there is no list: the numbers of which the source is asked whether it has them. */
export interface AskedNumber {
  keys: string[]
  part: number
  said: string
}

const MOST_CANDIDATES = 5
/** In one document. A list of all customers is about none of them. */
export const MOST_RECORDS = 50
const LONGEST_SAID = 200
const NEAR = 300

interface Place {
  part: number
  at: number
}
interface NumberHere extends Place {
  said: string
  key: string
  isRead: boolean
}
interface NameHere extends Place {
  said: string
  record: CleanRecord
  mention: Mention
  isSure: boolean
  how: HowFound
  keys: string[]
  /** More than the name agrees. */
  hasMore: boolean
}

const plain = (key: string): string => key.toUpperCase().replace(/[^\p{L}\p{N}]+/gu, '')
const isNear = (a: Place, b: Place): boolean => a.part === b.part && Math.abs(a.at - b.at) <= NEAR

/** What the sources would call this number, one for each way in which they write it. */
export function keysOf(forms: readonly string[], makers: ReadonlyArray<Maker>): string[] {
  // a letter between the digits is a mistake of a scan, and a rule that takes all letters out would make the number of somebody else of it: "47l1" is not "471"
  return [...new Set(forms.flatMap((form) => makers.flatMap(({ make, isOnlyPart }) => (isOnlyPart && /\d\p{L}/u.test(form) ? null : make([form])) ?? [])))]
}
export interface Maker {
  make(values: readonly KeyValue[]): string | null
  isOnlyPart: boolean
}
export const makersOf = (parts: readonly KeyOfPart[]): Maker[] => parts.map(({ field, rule, isNumber }) => ({ make: commonKeyMaker([field], rule, new Set(isNumber ? [field] : [])), isOnlyPart: (rule.by_field?.[field] ?? rule).only !== undefined }))
/** A file is called "Nordwerk_Handels_GmbH-Frame contract.pdf". */
const withTitle = ({ title, parts }: TextOfDocument): TextPart[] => {
  const words = title.replace(/\.[\p{L}\d]{1,5}$/u, '').replaceAll('_', ' ')
  return [{ part: parts[0]?.part ?? 1, text: words }, ...parts]
}

export class ListOfRecords {
  private readonly labels: Labels
  private readonly makers: Maker[]
  private readonly records: CleanRecord[]
  /** The common key of each row, after all moves. */
  private readonly keys: string[]
  private readonly rows = new Map<string, number[]>()
  /** As the source writes it, without signs. */
  private readonly written = new Map<string, string>()
  private readonly names: Names
  private readonly counts: Counts

  constructor({ called, parts }: ListHead, rows: readonly ListRow[]) {
    this.labels = labelsOf(called)
    this.makers = makersOf(parts)
    const { make } = this.makers[0]!
    const moved = new Map<string, string>()
    const kept = rows.flatMap((row) => {
      const key = make([row[0]])
      const to = row[1] === null ? null : make([row[1]])
      if (key !== null && to !== null && to !== key) moved.set(key, to)
      return key === null ? [] : [{ row, key }]
    })
    const now = (key: string): string => {
      const seen = new Set([key])
      for (let to = moved.get(key); to !== undefined && !seen.has(to); to = moved.get(to)) seen.add((key = to))
      return key
    }
    this.keys = kept.map(({ key }) => now(key))
    this.records = kept.map(({ row: [key, , ...fields] }) => cleanRecord([key, ...fields]))
    for (const [at, { row, key }] of kept.entries()) {
      const to = this.keys[at]!
      for (const one of new Set([key, to])) this.rows.set(one, [...(this.rows.get(one) ?? []), at])
      this.written.set(plain(row[0]), to)
    }
    this.names = new Names(this.records.map(({ name }) => name))
    this.counts = countAll([], this.records)
  }

  /** What a few documents are about, in the order in which they came. */
  in(documents: readonly TextOfDocument[]): FoundRecord[][] {
    const all = documents.map((document) => {
      const parts = withTitle(document)
      return { numbers: parts.flatMap((part) => this.numbersOf(part)), names: this.hasNames ? parts.flatMap((part) => this.namesOf(part)) : [] }
    })
    // what the list alone does not say is weighed with everything that stands beside the name, all of it at once
    const open = all.flatMap(({ names }) => names.filter(({ isSure }) => !isSure))
    const { pairs } = open.length === 0 ? { pairs: [] } : decide(open.map(({ record }) => record), this.records, { borders: BORDERS })
    for (const { left, right, result } of pairs) {
      const name = open[left]!
      const key = this.keys[right]!
      if (!name.keys.includes(key)) continue
      if (result === 'same') [name.isSure, name.how, name.keys, name.hasMore] = [true, 'like', [key], true]
    }
    return all.map(({ numbers, names }) => this.settled(numbers, names))
  }

  private get hasNames(): boolean {
    return this.counts.named > 0
  }

  private numbersOf({ part, text }: TextPart): NumberHere[] {
    return numbersIn(text, this.labels).flatMap(({ forms, at, isBare }: SaidNumber): NumberHere[] => {
      const keyOf = (one: string): string | undefined => {
        const key = isBare ? undefined : keysOf([one], this.makers).find((key) => this.rows.has(key))
        return key === undefined ? this.written.get(plain(one)) : this.keys[this.rows.get(key)![0]!]
      }
      for (const form of forms) {
        const key = keyOf(form)
        if (key !== undefined) return [{ part, at, said: form, key, isRead: false }]
      }
      // a scan reads "47l1"
      const read = isBare ? null : readAgain(forms[0]!)
      const key = read === null ? undefined : keyOf(read)
      return key === undefined ? [] : [{ part, at, said: forms[0]!, key, isRead: true }]
    })
  }

  private namesOf({ part, text }: TextPart): NameHere[] {
    const mentions = this.names.in(text)
    return mentions.flatMap((mention, index): NameHere[] => {
      const record = cleanRecord(besideName('', mention.said, text, mention.end, mentions[index + 1]?.at ?? text.length))
      const places = [...new Set([...mention.same, ...mention.like])].map((place) => ({ place, outcomes: outcomesOf(compare(record, this.records[place]!, this.counts)) })).filter(({ outcomes }) => isWorthAsking(outcomes))
      if (places.length === 0) return []
      const ranked = places.toSorted((a, b) => weight(b.outcomes) - weight(a.outcomes))
      const keys = [...new Set(ranked.map(({ place }) => this.keys[place]!))]
      const best = ranked[0]!
      const second = ranked.find(({ place }) => this.keys[place] !== keys[0])
      const hasMore = agrees(best.outcomes)
      const isWhole = best.outcomes.name === 'same' && best.outcomes.kind !== 'other_form' && best.outcomes.kind !== 'other_age'
      // the same name in two towns, and the document says in which one
      const isAlone = second === undefined || second.outcomes.name !== 'same' || second.outcomes.kind === 'other_form' || (hasMore && !agrees(second.outcomes))
      const isSure = isWhole && isAlone && (hasMore || (this.saysWho(mention, record) && best.outcomes.address !== 'other'))
      if (!isSure && !hasMore && !this.isSomebody(mention, record, best.place)) return []
      return [{ part, at: mention.at, said: mention.said, record, mention, isSure, how: hasMore ? 'like' : 'name', keys: isSure ? [keys[0]!] : keys.slice(0, MOST_CANDIDATES), hasMore }]
    })
  }

  /** A whole name of a company. "Hans Müller" can be anybody, and "Sonne" is a word. */
  private saysWho({ said }: Mention, { name }: CleanRecord): boolean {
    if (name === null) return false
    return name.form !== null || (name.words.length >= 2 && !name.words.some(({ written }) => isGivenName(written)) && /^[\p{Lu}\p{N}]/u.test(said))
  }
  /** Whether it is worth a question: a word of the language is none. */
  private isSomebody({ said }: Mention, { name }: CleanRecord, best: number): boolean {
    if (name === null) return false
    if (name.form !== null || name.words.length >= 2) return true
    const [word] = name.words
    const own = this.records[best]!.name!
    return word!.written.length >= 6 && this.names.countOf(word!) <= 3 && /^\p{Lu}/u.test(said) && own.words[0]!.written === word!.written
  }

  private settled(numbers: readonly NumberHere[], all: readonly NameHere[]): FoundRecord[] {
    const sure = new Map<string, FoundRecord>()
    const asked: FoundRecord[] = []
    const first = new Map<string, NumberHere>()
    for (const number of numbers) if (!first.has(number.key) || (first.get(number.key)!.isRead && !number.isRead)) first.set(number.key, number)
    const isNamed = (key: string): NameHere | undefined => all.find(({ keys, isSure }) => isSure && keys[0] === key) ?? all.find(({ keys }) => keys.includes(key))
    const numbered = new Set([...first.keys()].filter((key) => isNamed(key)))
    /** Names of the document that no number of it belongs to. */
    let names = all.filter(({ keys }) => !keys.some((key) => numbered.has(key)))
    const say = ({ part, said }: NumberHere | NameHere, how: HowFound, keys: string[], isSure = true): FoundRecord => ({ isSure, how, keys: keys.slice(0, MOST_CANDIDATES), part, said: startOf(said.replace(/\s+/gu, ' '), LONGEST_SAID) })
    for (const [key, number] of first) {
      const name = isNamed(key)
      const hasName = this.rows.get(key)!.some((at) => this.records[at]!.name !== null)
      const others = hasName ? names.filter(({ keys }) => !keys.includes(key)) : []
      if (name) sure.set(key, say(number, 'both', [key]))
      else if (!number.isRead && others.length === 0) sure.set(key, say(number, 'number', [key]))
      else {
        // the number of the one and the name of another: one of both is wrong, and nobody here knows which
        const beside = others.filter((one) => isNear(one, number) && !one.hasMore)
        asked.push(say(number, 'number', [key, ...beside.flatMap(({ keys }) => keys)], false))
        names = names.filter((one) => !beside.some((other) => other.mention.said === one.mention.said))
      }
    }
    for (const name of names) if (name.isSure && !sure.has(name.keys[0]!)) sure.set(name.keys[0]!, say(name, name.how, name.keys))
    const said = new Set<string>()
    // what says the most of a name is what a person is asked about, also where its title stands first
    for (const name of names.toSorted((a, b) => b.record.name!.words.length - a.record.name!.words.length)) {
      // "Nordwerk" further down is the "Nordwerk Handels GmbH" of the first page
      if (name.isSure || name.keys.some((key) => sure.has(key)) || asked.some(({ keys }) => name.keys.every((key) => keys.includes(key)))) continue
      const words = name.record.name!.joined
      if (said.has(words)) continue
      said.add(words)
      asked.push(say(name, name.how, name.keys, false))
    }
    return [...sure.values(), ...asked].slice(0, MOST_RECORDS)
  }
}

const GOOD_PLACE: ReadonlySet<string> = new Set(['same', 'almost', 'many', 'street', 'house', 'code', 'town'])
/** More than the name says that it is this one. */
const agrees = ({ address, phone, mail }: Outcomes): boolean => GOOD_PLACE.has(address) || phone === 'same' || phone === 'line' || mail === 'same' || mail === 'company'
const isWorthAsking = ({ name }: Outcomes): boolean => name === 'same' || name === 'almost' || name === 'within'
/** In which order two that fit are shown, and nothing else: what is sure is no matter of points. */
const POINTS: Readonly<Partial<Record<Comparison, Readonly<Record<string, number>>>>> = {
  name: { same: 8, almost: 5, within: 3 }, kind: { same: 1, other_form: -4 }, address: { same: 6, almost: 5, many: 3, street: 4, house: 2, code: 3, town: 2, other: -3 }, phone: { same: 4, line: 2 }, mail: { same: 4, company: 3 },
}
const weight = (outcomes: Outcomes): number => COMPARISONS.reduce((sum, one) => sum + (POINTS[one]?.[outcomes[one]] ?? 0), 0)

/** Of a thing that has no name, or of which there are more than fit into a list: only its numbers. Which of them there are, its source says. */
export function numbersOf({ called, parts }: ListHead, document: TextOfDocument): AskedNumber[] {
  const [labels, makers] = [labelsOf(called), makersOf(parts)]
  const found = new Map<string, AskedNumber>()
  for (const { part, text } of withTitle(document)) {
    for (const { forms, isBare } of numbersIn(text, labels)) {
      if (isBare) continue
      const keys = keysOf(forms, makers)
      if (keys.length > 0 && !found.has(keys[0]!)) found.set(keys[0]!, { keys, part, said: forms[0]! })
    }
  }
  return [...found.values()].slice(0, MOST_RECORDS)
}
