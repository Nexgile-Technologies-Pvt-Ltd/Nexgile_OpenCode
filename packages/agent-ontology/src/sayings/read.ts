/**
 * What becomes of notes and terms: each one becomes an entry, belongs to one that is there already, or stays what it is, with the reason. Programs do all of it alone; with a model the same word is
 * found in another language too, a number gets its formula, and two sentences that no program can compare are compared.
 */
import type { EntryContent, Find } from '../entry/index.ts'
import type { EntryKind } from '../kinds.ts'
import type { DraftModel } from '../from-sql/model.ts'
import { compareTexts } from './differ.ts'
import { findOf, noEntryBecause, tableOfRule, textOfEntry, wordsOfEntry, type NoEntry, type Saying } from './find.ts'
import { comparedIn, compareRequest, numberOf, sortedIn, sortRequest, type KnownWord, type PairToCompare, type SaidOfOne, type SaidOfPair, type ToSort } from './model.ts'
import { isSameTerm } from './words.ts'

/** An entry of the map that a saying can belong to. */
export interface KnownEntry { kind: EntryKind; content: EntryContent }
/** `to`: a place among the entries that were given, or among the sayings. */
export type JoinedTo = { entry: number } | { saying: number }
export type Became =
  | { is: 'entry'; find: Find }
  /** `unsure`: about the same, in other words, and nobody has compared them. */
  | { is: 'joins'; to: JoinedTo; says: 'same' | 'differs' | 'unsure'; by: string | null }
  | { is: 'none'; because: NoEntry }

export interface SayingsRun {
  /** The exact name of the model, or null when it answered nothing. */
  model: string | null
  questions: number
  usage: { input: number; output: number }
  /** Why a part was done without the model. Null: it was asked about everything, or there was none. */
  why: 'away' | 'unreadable' | 'limit' | null
}
export interface ReadOptions {
  known?: readonly KnownEntry[]
  /** The objects of the map, for the formula of a number. */
  tables?: readonly EntryContent[]
  /** The moment of reading. */
  at: string
  model?: DraftModel | null
  signal?: AbortSignal
  /** Questions to the model. What is beyond them is done without it. */
  questions?: number
}

/** What a word is about when several entries have its name. */
const FIRST: readonly EntryKind[] = ['word', 'number', 'thing']
const IN_ONE = { said: 25, characters: 14_000, pairs: 25, words: 400, tables: 12 } as const
const MOST_QUESTIONS = 40
const ATTEMPTS = 2
const AT_ONCE = 4

/** What an entry says, for a comparison: its sentence, or how it is worked out. */
const meaningOf = ({ content }: KnownEntry): string => textOfEntry(content) ?? [content.formula, content.where].filter((part) => typeof part === 'string').join(' where ')

/** Cuts a list so that no part is too long for one question. */
function inParts<T>(all: readonly T[], most: number, sizeOf: (one: T) => number): T[][] {
  const parts: T[][] = []
  let size = 0
  for (const one of all) {
    const own = sizeOf(one)
    if (parts.length === 0 || parts.at(-1)!.length >= most || size + own > IN_ONE.characters) { parts.push([one]); size = own } else { parts.at(-1)!.push(one); size += own }
  }
  return parts
}

/** A few at the same time: a model thinks for a while about each. */
async function eachOf<T>(all: readonly T[], run: (one: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async () => { while (next < all.length) await run(all[next++]!) }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, all.length) }, worker))
}

export async function readSayings(sayings: readonly Saying[], { known = [], tables = [], at, model = null, signal, questions = MOST_QUESTIONS }: ReadOptions): Promise<{ became: Became[]; run: SayingsRun }> {
  const run: SayingsRun = { model: null, questions: 0, usage: { input: 0, output: 0 }, why: null }
  let isAway = false
  /** One question, and once more when nobody can read the answer. Null: it goes on without the model. */
  const ask = async <T>(request: Parameters<DraftModel['ask']>[0], read: (answer: string) => T | null): Promise<T | null> => {
    for (let attempt = 0; attempt < ATTEMPTS && model !== null && !isAway; attempt++) {
      signal?.throwIfAborted()
      if (run.questions >= questions) { run.why ??= 'limit'; return null }
      run.questions++
      try {
        const answer = await model.ask(request)
        run.usage.input += answer.usage.input
        run.usage.output += answer.usage.output
        run.model = answer.model
        const found = read(answer.text)
        if (found !== null) return found
      } catch (error) {
        if (signal?.aborted) throw error
        isAway = true
        run.why = 'away'
        return null
      }
    }
    if (model !== null && !isAway) run.why ??= 'unreadable'
    return null
  }

  const nothing = sayings.map((saying) => noEntryBecause(saying))
  const sorted = new Map<number, SaidOfOne>()
  if (model !== null) {
    // the words of the map come first; those of the sayings are needed to find two of them that mean the same
    const words: KnownWord[] = known.flatMap(({ kind, content }, index) => (kind === 'rule' ? [] : [{ id: `k${index + 1}`, words: wordsOfEntry(content) }])).slice(0, IN_ONE.words)
    const all = sayings.flatMap((saying, index): (ToSort & { index: number })[] => (nothing[index] === 'nothing' ? [] : [{ id: `s${index + 1}`, saying, index }]))
    const others = all.flatMap(({ id, saying: { about, also = [] } }): KnownWord[] => ('word' in about ? [{ id, words: [about.word, ...also] }] : []))
    await eachOf(inParts(all, IN_ONE.said, ({ saying }) => saying.text.length + 80), async (part) => {
      const here = new Set(part.map(({ id }) => id))
      const given = [...words, ...others.filter(({ id }) => !here.has(id)).slice(0, IN_ONE.words)]
      const said = await ask(sortRequest(part, given, tables.slice(0, IN_ONE.tables)), (answer) => sortedIn(answer, part, given, here))
      for (const { id, index } of part) { const one = said?.get(id); if (one) sorted.set(index, one) }
    })
  }

  const became: (Became | null)[] = sayings.map((saying, index) => {
    const said = sorted.get(index)
    const because = nothing[index]!
    // what describes a table is told better by a model than by a list of words
    if (because === 'nothing' || (because === 'about_table' && said?.is !== 'rule')) return { is: 'none', because }
    return said?.is === 'nothing' ? { is: 'none', because: 'table' in saying.about ? 'about_table' : 'nothing' } : null
  })
  const isOpen = (index: number): boolean => became[index] === null

  // ── which of them are about the same word ──
  const groups = new Groups()
  const entry = (index: number): string => `k${index + 1}`
  const saying = (index: number): string => `s${index + 1}`
  const direct = new Map<number, number>()
  const isWord = (index: number): string | null => { const { about } = sayings[index]!; return 'word' in about ? about.word : null }
  // a word comes before a number of the same name, because it says what people mean by it, and a number before a thing: "Orders" are how many there are
  const entries = known.map((one, index) => ({ one, index })).filter(({ one }) => one.kind !== 'rule').sort((a, b) => FIRST.indexOf(a.one.kind) - FIRST.indexOf(b.one.kind) || a.index - b.index)
  for (const index of sayings.keys()) {
    const word = isWord(index)
    if (!isOpen(index) || word === null) continue
    const there = entries.find(({ one }) => wordsOfEntry(one.content).some((other) => isSameTerm(other, word)))
    if (there) { direct.set(index, there.index); groups.join(entry(there.index), saying(index)) }
    for (let before = 0; before < index; before++) { const other = isWord(before); if (other !== null && isOpen(before) && isSameTerm(other, word)) { groups.join(saying(before), saying(index)); break } }
    const sameAs = sorted.get(index)?.sameAs
    if (sameAs && (sameAs.startsWith('k') || isOpen(Number(sameAs.slice(1)) - 1))) groups.join(sameAs, saying(index))
  }

  /** What each of them is compared with: an entry, or the first one that says something about this word. Several for a table, on which several sentences can hold. */
  const against = new Map<number, JoinedTo[]>()
  for (const [index, { about }] of sayings.entries()) {
    if (!isOpen(index)) continue
    if ('word' in about) {
      const group = groups.of(saying(index))
      const inMap = direct.get(index) ?? entries.find(({ index: at }) => group.has(entry(at)))?.index
      const first = [...group].filter((id) => id.startsWith('s')).map((id) => Number(id.slice(1)) - 1).sort((a, b) => a - b)[0]
      if (inMap !== undefined) against.set(index, [{ entry: inMap }])
      else if (first !== undefined && first !== index) against.set(index, [{ saying: first }])
    } else {
      const same = [
        ...known.flatMap(({ kind, content }, at) => (kind === 'rule' && tableOfRule(content) === about.table && isOfSource(content, sayings[index]!.source) ? [{ entry: at }] : [])),
        ...sayings.slice(0, index).flatMap((other, at) => (isOpen(at) && 'table' in other.about && other.about.table === about.table && other.source === sayings[index]!.source ? [{ saying: at }] : [])),
      ]
      if (same.length > 0) against.set(index, same)
    }
  }

  // ── whether they say the same ──
  const textOf = (to: JoinedTo): string => ('entry' in to ? meaningOf(known[to.entry]!) : sayings[to.saying]!.text)
  const pairs: { pair: PairToCompare; index: number; to: JoinedTo }[] = []
  const verdicts = new Map<number, { to: JoinedTo; said: SaidOfPair | null }[]>()
  for (const [index, all] of against) {
    const { about, text } = sayings[index]!
    for (const to of all) {
      const compared = compareTexts(textOf(to), text)
      if (compared) verdicts.set(index, [...(verdicts.get(index) ?? []), { to, said: compared.is === 'same' ? { says: 'same', by: null } : { says: 'other', by: compared.by } }])
      else pairs.push({ pair: { id: `p${pairs.length + 1}`, ...about, first: textOf(to), second: text }, index, to })
    }
  }
  await eachOf(inParts(pairs, IN_ONE.pairs, ({ pair }) => pair.first.length + pair.second.length + 60), async (part) => {
    const said = await ask(compareRequest(part.map(({ pair }) => pair)), (answer) => comparedIn(answer, part.map(({ pair }) => pair)))
    for (const { pair, index, to } of part) verdicts.set(index, [...(verdicts.get(index) ?? []), { to, said: said?.get(pair.id) ?? null }])
  })

  for (const [index, one] of sayings.entries()) {
    if (!isOpen(index)) continue
    const all = verdicts.get(index) ?? []
    const found = all.find(({ said }) => said?.says === 'other') ?? all.find(({ said }) => said?.says === 'same') ?? ('word' in one.about ? all[0] : undefined)
    if (found) became[index] = { is: 'joins', to: found.to, says: found.said?.says === 'other' ? 'differs' : found.said?.says === 'same' ? 'same' : 'unsure', by: found.said?.by ?? null }
    else {
      const said = sorted.get(index)
      became[index] = { is: 'entry', find: (said?.is === 'number' && said.number && run.model !== null ? numberOf(one, said.number, tables, at, run.model) : null) ?? findOf(one, at) }
    }
  }
  return { became: toFirst(became as Became[]), run }
}

const isOfSource = ({ source }: EntryContent, key: string | undefined): boolean => {
  const all = Array.isArray(source) ? source : source ? [source] : []
  return all.some(({ kind, ref }) => kind === 'database' && ref === key)
}

/** One that belongs to a saying that itself belongs to another one belongs to that. Of a table, the sentence that it was compared with can have gone into an entry as well. */
function toFirst(became: Became[]): Became[] {
  const last = (to: JoinedTo): JoinedTo => {
    if ('entry' in to) return to
    const next = became[to.saying]!
    return next.is === 'joins' ? last(next.to) : to
  }
  return became.map((one) => (one.is === 'joins' ? { ...one, to: last(one.to) } : one))
}

class Groups {
  readonly #of = new Map<string, Set<string>>()
  of(id: string): Set<string> {
    let own = this.#of.get(id)
    if (!own) { own = new Set([id]); this.#of.set(id, own) }
    return own
  }
  join(one: string, other: string): void {
    const [mine, theirs] = [this.of(one), this.of(other)]
    if (mine === theirs) return
    for (const id of theirs) { mine.add(id); this.#of.set(id, mine) }
  }
}
