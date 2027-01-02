/** Where a sentence of a paper belongs in the map: to an entry that is there, or to a word of its own (DRF-3). A model proposes it, and without one the names decide. */
import type { EntryKind } from '../kinds.ts'
import type { DraftModelRequest } from '../from-sql/model.ts'
import type { Meaning } from './meanings.ts'
import { againstQuestion, type EntryLine, placeQuestion, type SentenceLine } from './question.ts'
import { nameKey, stemsOf } from './stems.ts'

/** A sentence can belong to one of these. */
export const PLACES = ['number', 'thing', 'word', 'object'] as const satisfies readonly EntryKind[]
type PlaceKind = (typeof PLACES)[number]
export interface PlaceEntry extends EntryLine {
  kind: PlaceKind
  /** For a word: the thing or number that it stands for, which is looked at first. */
  standsFor?: string
  tables: readonly string[]
}
/** A meaning with its paper. Papers are counted from the newest one. */
export interface FromPaper { paper: number; meaning: Meaning }

/** Sentences of one question, and entries among which a model chooses. */
const IN_A_QUESTION = 40
const MOST_LINES = 160
const CANDIDATES = 8

interface Known { entry: PlaceEntry; names: string[][]; keys: Set<string> }
const knownOf = (entries: readonly PlaceEntry[]): Known[] => entries.map((entry) => {
  const names = [entry.title, ...entry.also]
  return { entry, names: names.map(stemsOf), keys: new Set(names.map(nameKey)) }
})
const inCommon = (one: readonly string[], two: readonly string[]): number => (2 * one.filter((stem) => two.includes(stem)).length) / (one.length + two.length || 1)
/** How well the names fit, from 0 to about 2. */
function fits({ word, also, tables, sentences }: Meaning, { entry, names }: Known): number {
  const own = [word, ...also].map(stemsOf)
  const byName = Math.max(...own.flatMap((one) => names.map((two) => inCommon(one, two))))
  const byTable = tables.some((table) => entry.tables.some((other) => other.toLowerCase() === table.toLowerCase())) ? 0.8 : 0
  const byWords = names.some((name) => name.length > 0 && name.every((stem) => sentences.some(({ text }) => stemsOf(text).includes(stem)))) ? 0.3 : 0
  return Math.max(byName, byTable) + byWords
}

/** "Sleeping customer" is not what the table of customers holds, but a word of its own: with its sentence there, nobody would find it again. What says something about the table itself has its name. */
function isSortOf({ word, about }: Meaning, { entry, names }: Known): boolean {
  if (entry.kind !== 'object' || about === 'table') return false
  const own = stemsOf(word)
  return names.some((name) => name.length > 0 && name.length < own.length && name.every((stem) => own.includes(stem))) && !names.some((name) => own.every((stem) => name.includes(stem)))
}

/** The one entry with the same name. A number before a thing for something that is counted, and both before a word. */
export function sameNamed({ word, also, about, tables }: Meaning, entries: readonly PlaceEntry[]): string | null {
  const known = knownOf(entries)
  const order: readonly PlaceKind[] = about === 'number' ? PLACES : ['thing', 'number', 'word', 'object']
  for (const names of [[word], also]) {
    const own = new Set(names.map(nameKey))
    for (const kind of order) { const [found, other] = known.filter(({ entry, keys }) => entry.kind === kind && own.intersection(keys).size > 0); if (found && !other) return found.entry.standsFor ?? found.entry.name }
  }
  const [table, other] = about === 'table' ? entries.filter((entry) => entry.kind === 'object' && tables.some((one) => entry.tables.some((name) => name.toLowerCase() === one.toLowerCase()))) : []
  return table && !other ? table.name : null
}

export interface PlaceAsked { request: DraftModelRequest; /** Places in the list of the meanings, by the number that the model got. */ of: number[]; /** Names that it may answer. */ names: ReadonlySet<string> }
/** The questions where each of these meanings belongs. None when the map has nothing to which a sentence could belong. */
export function placeQuestions(all: readonly FromPaper[], entries: readonly PlaceEntry[]): PlaceAsked[] {
  const known = knownOf(entries)
  const few = known.filter(({ entry }) => entry.kind !== 'object').length <= MOST_LINES / 2
  // those about one word stand beside each other, whatever paper they are from
  const order = all.map((_, index) => index).sort((a, b) => { const [one, two] = [nameKey(all[a]!.meaning.word), nameKey(all[b]!.meaning.word)]; return one < two ? -1 : one > two ? 1 : a - b })
  const questions: PlaceAsked[] = []
  for (let from = 0; from < order.length; from += IN_A_QUESTION) {
    const of = order.slice(from, from + IN_A_QUESTION)
    const score = new Map<Known, number>()
    for (const index of of) {
      const own = known.map((one) => ({ one, fit: fits(all[index]!.meaning, one) })).filter(({ fit }) => fit > 0).sort((a, b) => b.fit - a.fit).slice(0, CANDIDATES)
      for (const { one, fit } of own) score.set(one, Math.max(score.get(one) ?? 0, fit))
    }
    if (few) for (const one of known) if (one.entry.kind !== 'object' && !score.has(one)) score.set(one, 0)
    const lines = [...score].sort(([, a], [, b]) => b - a).slice(0, MOST_LINES).map(([{ entry }]) => entry).sort((a, b) => (a.name < b.name ? -1 : 1))
    if (lines.length === 0) continue
    const sentences = of.map((index, at): SentenceLine => { const { meaning } = all[index]!; return { number: at + 1, word: meaning.word, sentences: meaning.sentences.map(({ text }) => text) } })
    questions.push({ request: placeQuestion(sentences, lines), of, names: new Set(lines.map(({ name }) => name)) })
  }
  return questions
}
/** What a model answered, by the place in the list of the meanings. An entry that it was not shown does not count. */
export function readPlaces(json: Record<string, unknown>, { of, names }: PlaceAsked): Map<number, string | null> {
  const places = new Map<number, string | null>()
  for (const one of Array.isArray(json.places) ? (json.places as unknown[]) : []) {
    if (typeof one !== 'object' || one === null) continue
    const { sentence, entry } = one as { sentence?: unknown; entry?: unknown }
    const index = Number.isInteger(sentence) ? of[(sentence as number) - 1] : undefined
    if (index === undefined || places.has(index)) continue
    if (entry === null || (typeof entry === 'string' && names.has(entry))) places.set(index, entry)
  }
  return places
}

/** All that papers say about one entry, or about one word that the map does not have. */
export interface PaperGroup { entry: string | null; word: string; of: number[] }
/**
 * `placed`: what a model said. Where it said nothing, the names decide, and also where it chose an entry with which the sentence has no word in common although another one has just this name:
 * a real one put "active customer" beside "Turnover" now and then.
 */
export function groupsOf(all: readonly FromPaper[], entries: readonly PlaceEntry[], placed: ReadonlyMap<number, string | null>): { groups: PaperGroup[]; /** About a table that no entry has. */ withoutPlace: number[] } {
  const standsFor = new Map(entries.flatMap(({ name, standsFor: other }) => (other === undefined ? [] : [[name, other] as const])))
  const known = new Map(knownOf(entries).map((one) => [one.entry.name, one]))
  const groups = new Map<string, PaperGroup>()
  const add = (key: string, entry: string | null, index: number): void => { const group = groups.get(key); if (group) group.of.push(index); else groups.set(key, { entry, word: all[index]!.meaning.word, of: [index] }) }
  const open: number[] = []
  all.forEach(({ meaning }, index) => {
    const model = placed.get(index)
    const chosen = typeof model === 'string' ? known.get(model) : undefined
    const isOther = chosen !== undefined && (fits(meaning, chosen) === 0 || isSortOf(meaning, chosen))
    const said = model === undefined || isOther ? (sameNamed(meaning, entries) ?? (chosen && isSortOf(meaning, chosen) ? null : model) ?? null) : model
    const entry = said === null ? null : (standsFor.get(said) ?? said)
    if (entry === null) open.push(index); else add(entry, entry, index)
  })
  const keyFor = (index: number): string => { const { word, also } = all[index]!.meaning; return [word, ...also].map((name) => ` ${nameKey(name)}`).find((key) => groups.has(key)) ?? ` ${nameKey(word)}` }
  const isTable = (index: number) => all[index]!.meaning.about === 'table'
  for (const index of open.filter((one) => !isTable(one))) add(keyFor(index), null, index)
  const withoutPlace: number[] = []
  for (const index of open.filter(isTable)) { const key = keyFor(index); if (groups.has(key)) add(key, null, index); else withoutPlace.push(index) }
  return { groups: [...groups.values()], withoutPlace }
}

const LONGEST_QUESTION = 20_000
export interface AgainstAsked { request: DraftModelRequest; of: { group: number; index: number }[] }
/** The questions which papers do not fit together: only about words of which several papers speak. */
export function againstQuestions(all: readonly FromPaper[], groups: readonly PaperGroup[], papers: readonly string[]): AgainstAsked[] {
  const questions: { groups: { word: string; sentences: { number: number; paper: string; sentence: string }[] }[]; of: AgainstAsked['of']; size: number }[] = []
  groups.forEach(({ word, of }, group) => {
    if (new Set(of.map((index) => all[index]!.paper)).size < 2) return
    const size = of.reduce((sum, index) => sum + all[index]!.meaning.sentences.reduce((own, { text }) => own + text.length, 0), 0)
    let last = questions.at(-1)
    if (!last || last.size + size > LONGEST_QUESTION) questions.push(last = { groups: [], of: [], size: 0 })
    last.size += size
    last.groups.push({
      word, sentences: of.map((index) => { last.of.push({ group, index }); const { paper, meaning } = all[index]!; return { number: last.of.length, paper: papers[paper]!, sentence: meaning.sentences.map(({ text }) => text).join(' ') } }),
    })
  })
  return questions.map(({ groups: own, of }) => ({ request: againstQuestion(own), of }))
}
export interface Against { /** The one of the newer paper. */ newer: number; older: number }
export function readAgainst(json: Record<string, unknown>, all: readonly FromPaper[], { of }: AgainstAsked): Against[] {
  const pairs = new Map<string, Against>()
  for (const one of Array.isArray(json.against) ? (json.against as unknown[]) : []) {
    const numbers = typeof one === 'object' && one !== null && Array.isArray((one as { sentences?: unknown }).sentences) ? (one as { sentences: unknown[] }).sentences : []
    const named = [...new Set(numbers.flatMap((number) => (Number.isInteger(number) ? (of[(number as number) - 1] ?? []) : [])))]
    for (const [at, left] of named.entries()) for (const right of named.slice(at + 1)) {
      if (left.group !== right.group || all[left.index]!.paper === all[right.index]!.paper) continue
      const [newer, older] = all[left.index]!.paper < all[right.index]!.paper ? [left.index, right.index] : [right.index, left.index]
      pairs.set(`${newer} ${older}`, { newer, older })
    }
  }
  return [...pairs.values()]
}
const numbersIn = (text: string): string => (text.match(/\d[\d.,]*/g) ?? []).join(' ')
/** What a program sees by itself: two papers with the same words and another number. */
export function otherNumbers(all: readonly FromPaper[], groups: readonly PaperGroup[]): Against[] {
  return groups.flatMap(({ of }) => of.flatMap((one, at) => of.slice(at + 1).flatMap((two): Against[] => {
    const [left, right] = [all[one]!, all[two]!]
    const [a, b] = [left.meaning.sentences[0]!.text, right.meaning.sentences[0]!.text]
    if (left.paper === right.paper || numbersIn(a) === '' || numbersIn(a) === numbersIn(b) || inCommon(stemsOf(a.replace(/\d[\d.,]*/g, ' ')), stemsOf(b.replace(/\d[\d.,]*/g, ' '))) < 0.8) return []
    return [left.paper < right.paper ? { newer: one, older: two } : { newer: two, older: one }]
  })))
}
