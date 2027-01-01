/**
 * The words, things and numbers of the company map for the documents of a project (USE-5, #2469, docs/specs/terms.md#words-of-the-company-map).
 *
 * Each person gets what they may see of the map, read new at each request: nothing of an entry is kept in Specs but its name. An entry that somebody may not see is not there for them, and nobody is
 * told that one is missing. No value of a number comes through here: `companyMapNumbers.value` asks for one, with the rights of whoever presses.
 *
 * A guest of a project (docs/specs/guests.md) gets the sentence alone, when the project says so, and only for words that stand in documents that they may read: never a source, a formula, a value or a
 * name of a person.
 */
import type { OrgTx } from '@nexgile/db'
import { textOfEntry } from '@nexgile/agent-ontology/sayings'
import { SPEC_MAP_WORD_LIMITS, type CompanyMapKey, type CompanyMapKind, type SpecMapWord } from '@nexgile/platform-client'
import { type MapWord, termsOfMap } from '@nexgile/spec-model/map-words'
import { compareWords, type Term, TERM_LIMITS, type TermLanguage, termsUsedIn } from '@nexgile/spec-model/terms'
import { memberNow } from '../../authz/own-roles.ts'
import { asksSources, type Viewer } from '../../company-map/access.ts'
import { countingEntries } from '../../company-map/counting.ts'
import { nameOf } from '../../company-map/needs.ts'
import { oneLine, sayingOf, workedOut } from '../../company-map/notes/saying.ts'
import { namesOfPeople, personIdIn } from '../../company-map/people.ts'
import { namesOfSources } from '../../company-map/sources/store.ts'

const L = SPEC_MAP_WORD_LIMITS
/** What people write in a document. */
export const COMPANY_MAP_KINDS_OF_WORDS: readonly CompanyMapKind[] = ['word', 'number', 'thing']
/** For a guest and for a file that leaves the product: what rests on nothing, or on sources that all colleagues may ask. Whoever manages the project said that its guests see the words, and not that a source which is shut is open. */
export const ANY_COLLEAGUE: Viewer = { userId: null, standing: { role: 'editor' }, isPerson: false }
/** A program of ours that reads every document. What it finds are names of entries, and each person gets them by their own rights. */
export const PROGRAM: Viewer = { userId: null, standing: { role: 'owner' }, isPerson: false }

/** An entry as the documents need it. */
export interface CountingWord extends MapWord {
  key: CompanyMapKey
  /** Its sentence. Null: it has none, and `meaning` says how it is worked out. */
  sentence: string | null
  /** The keys of the sources that it rests on, without those that this person may not ask. */
  sources: string[]
  /** Who is responsible for it, by the id of the person. */
  owner: string | null
  digest: string
  /** How a number is worked out, where its sentence does not say it. */
  worked: string | null
}

const clip = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 1).trimEnd()}…`)
const wordsIn = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string' && one.trim() !== '').slice(0, L.also).map((one) => clip(oneLine(one), 200)) : [])

/** What counts today for this person, by its name. */
export async function countingWords(tx: OrgTx, viewer: Viewer, now: number | Date, keys?: readonly CompanyMapKey[]): Promise<CountingWord[]> {
  const { entries } = await countingEntries(tx, viewer, { now, ...(keys ? { keys } : { kinds: COMPANY_MAP_KINDS_OF_WORDS }) })
  const words = entries.flatMap((entry): CountingWord[] => {
    const meaning = sayingOf(entry)
    // nothing is said out of an entry that names what does not count
    if (meaning === null || entry.missing.length > 0 || !COMPANY_MAP_KINDS_OF_WORDS.includes(entry.kind)) return []
    const { also, avoid, owner } = entry.content
    return [{
      entry: nameOf(entry), key: { kind: entry.kind, id: entry.id }, title: clip(oneLine(entry.title), 400), also: wordsIn(also), avoid: wordsIn(avoid), meaning: clip(meaning, L.meaningChars),
      sentence: textOfEntry(entry.content), sources: entry.sources, owner: personIdIn(owner), digest: entry.digest, worked: entry.kind === 'number' && textOfEntry(entry.content) !== null ? workedOut(entry) : null,
    }]
  })
  return words.sort((a, b) => compareWords(a.title, b.title) || compareWords(a.entry, b.entry))
}

/**
 * The entries that occur in what an agent works on for somebody, as terms of its prompt: by the rights of that person, without what is kept from models. Nothing where nobody asked for the work, and
 * nothing for a guest. `own`: the project's own words, which go first.
 */
export async function wordsForPrompt(tx: OrgTx, userId: string | undefined, now: number | Date, language: TermLanguage, own: readonly Term[], texts: readonly string[]): Promise<Term[]> {
  const standing = userId === undefined ? null : await memberNow(tx, userId)
  if (!standing) return []
  const ofMap = termsOfMap(await countingWords(tx, { userId: userId!, standing, isPerson: false }, now), own.filter(({ entry }) => entry === undefined), language)
  return termsUsedIn(texts, ofMap, TERM_LIMITS.promptMapWords)
}

/** The same for the page of a document, with the names of the sources and of whoever answers for it. */
export async function wordsFor(tx: OrgTx, viewer: Viewer, now: number | Date): Promise<{ items: SpecMapWord[]; omitted: number }> {
  const words = await countingWords(tx, viewer, now)
  const shown = words.slice(0, L.words)
  const asks = asksSources(viewer)
  const names = new Map((shown.some(({ sources }) => sources.length > 0) ? await namesOfSources(tx) : []).map(({ key, name }) => [key, name]))
  const nameOfPerson = await namesOfPeople(tx, shown.map(({ owner }) => owner))
  return {
    items: shown.map(({ entry, title, also, avoid, meaning, sources, owner, key }) => ({
      entry, title, also: [...also], avoid: [...avoid], meaning, sources: sources.slice(0, L.sources).map((one) => clip(names.get(one) ?? one, 200)), responsible: nameOfPerson(owner)?.name?.slice(0, 200) ?? null,
      asks: asks && key.kind === 'number',
    })),
    omitted: words.length - shown.length,
  }
}

/** A sentence that names one of the sources says where the company keeps something, which is not for a guest. */
export const namesOne = (sentence: string, names: readonly string[]): boolean => { const text = sentence.toLowerCase(); return names.some((name) => name.length > 2 && text.includes(name.toLowerCase())) }

/**
 * What a guest gets. `tx`: a transaction of the product, because one of theirs sees nothing of the map. `standing`: the names of the entries whose words stand in the documents that they may read, as
 * their own transaction has just said it.
 */
export async function wordsForGuest(tx: OrgTx, now: number | Date, standing: ReadonlySet<string>): Promise<SpecMapWord[]> {
  if (standing.size === 0) return []
  const words = await countingWords(tx, ANY_COLLEAGUE, now)
  const sources = (await namesOfSources(tx)).flatMap(({ key, name }) => [key, name])
  return words.flatMap(({ entry, title, also, sentence }): SpecMapWord[] =>
    sentence === null || !standing.has(entry) || namesOne(`${title} ${also.join(' ')} ${sentence}`, sources) ? [] : [{ entry, title, also: [...also], avoid: [], meaning: clip(sentence, L.meaningChars), sources: [], responsible: null, asks: false }]).slice(0, L.words)
}
