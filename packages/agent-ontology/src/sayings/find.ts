/**
 * What people wrote down before there was a map, as entries (CMP-6, docs/cloud/company-map-notes.md): a word with its meaning, and what holds for a table. Each with the sentence that it comes
 * from. Nothing is made up here: what the sentence says is the text of the entry, whole and unchanged.
 */
import { sameWord, textProblem, type Source } from '@nexgile/agent-spec/schema'
import { idFrom } from '../entry/map.ts'
import type { EntryFields, Find } from '../entry/index.ts'
import { isSameTerm, wordsOf } from './words.ts'

/** One note, or one term. */
export interface Saying {
  /** The word that it is about, or the table with its schema. */
  about: { word: string } | { table: string }
  text: string
  also?: readonly string[]
  avoid?: readonly string[]
  language?: string
  /** `person:<id>`: whom to ask about it. */
  owner?: string
  /** The day on which it was written, or changed last: `2026-11-03`. */
  since: string
  /** Where it stands, as a person reads it: `Note on the database “sales”`. */
  where: string
  /** Where in it. No two sayings have the same `where` and `place`. */
  place: string
  /** The source whose people may see it, by its key. Without one it is for everybody. */
  source?: string
}

/** Why a sentence does not become an entry by itself. */
export type NoEntry =
  /** It is no sentence yet: "tbd", "?". */
  | 'nothing'
  /** It describes a table and says nothing that somebody has to keep to. */
  | 'about_table'

const LINE = 200
const TEXT = 2_000
const MOST_WORDS = 20
const EMPTY = /^(?:tbd|todo|to do|tba|n\/?a|none|test|xxx+|lorem ipsum.*|unknown|unbekannt|offen|unklar|fehlt|see above|siehe oben)[.!]?$/iu
/** What people write when something has to be done or left: "never use", "count only", "instead of". */
const RULE = /(?<!\p{L})(?:never|always|only|must(?:n[’']t)?|do(?:es)? not|don[’']t|doesn[’']t|should(?:n[’']t)?|instead|use|ignore|leave out|exclude|count|divide|multiply|prefer|wrong|outdated|old copy|not to be|nie(?:mals)?|immer|nur|muss|müssen|darf|dürfen|soll(?:en|te)?|nicht|kein[ersmn]?|statt(?:dessen)?|anstelle|verwenden|nutzen|benutzen|ignorieren|zählen|zählt|teilen|teile|multiplizieren|veraltet|falsch|alte kopie|jamais|toujours|seulement|uniquement|ne pas|utiliser|nunca|siempre|solo|usar|mai|sempre)(?!\p{L})/iu

/** What a program can see without a model. Null: it can become an entry. */
export function noEntryBecause({ about, text }: Pick<Saying, 'about' | 'text'>): NoEntry | null {
  const said = text.trim()
  if (EMPTY.test(said) || wordsOf(said).length === 0) return 'nothing'
  if ('word' in about) return isSameTerm(about.word, said) ? 'nothing' : null
  return RULE.test(said) ? null : 'about_table'
}

const oneLine = (text: string): string => text.replace(/\s+/gu, ' ').trim()
const clip = (text: string, most: number): string => ([...text].length <= most ? text : `${[...text].slice(0, most - 1).join('').trimEnd()}…`)
/** Other words, each once, without the word itself and without what stands in `not`. What an entry cannot hold is left out. */
function others(words: readonly string[] | undefined, not: readonly string[]): string[] {
  const seen = new Set(not.map(sameWord))
  return (words ?? []).map(oneLine).filter((word) => word !== '' && [...word].length <= LINE && textProblem(word, 'one') === null && !seen.has(sameWord(word)) && seen.add(sameWord(word))).slice(0, MOST_WORDS)
}

/** The places of an entry: first where the sentence stands, then the source that somebody has to be allowed to ask. */
export const sourcesOfSaying = ({ about, text, where, place, source }: Saying, at: string): Source[] => [
  { kind: 'person', ref: clip(oneLine(where), LINE), place: clip(oneLine(place), LINE), quote: text, read_at: at, found_by: { method: 'person' } },
  ...(source === undefined ? [] : [{ kind: 'database' as const, ref: source, ...('table' in about && { place: about.table }) }]),
]

/** What every kind of entry out of a saying has. */
export const aroundSaying = (saying: Saying, at: string): Pick<EntryFields, 'source' | 'owner' | 'valid'> => ({
  source: sourcesOfSaying(saying, at), ...(saying.owner !== undefined && { owner: saying.owner }), valid: { from: saying.since, until: null },
})

/** The entry that a saying becomes without a model: a word, or what holds for a table. */
export function findOf(saying: Saying, at: string): Find {
  const { about, text } = saying
  const around = aroundSaying(saying, at)
  const description = clip(text.trim(), TEXT)
  if ('word' in about) {
    const title = clip(oneLine(about.word), LINE)
    const also = others(saying.also, [title])
    const avoid = others(saying.avoid, [title, ...also])
    return { kind: 'word', content: { id: idFrom(title, 'word'), title, description, ...(also.length > 0 && { also }), ...(avoid.length > 0 && { avoid }), ...(saying.language !== undefined && { language: saying.language }), ...around } }
  }
  const title = clip(about.table, LINE)
  return {
    kind: 'rule',
    content: {
      id: idFrom(title, 'rule'), title, description,
      // the sentence stands in one place only; the table says when it holds, so that a program can ask the rule too
      input: { type: 'object', properties: { table: { type: 'string', title: 'Table' } }, required: ['table'] },
      output: { type: 'object', properties: { holds: { type: 'boolean', title: 'The sentence holds' } }, required: ['holds'] },
      table: { fits: 'first', rows: [{ id: 'this-table', when: { table: about.table }, then: { holds: true } }], otherwise: { holds: false } },
      ...around,
    },
  }
}

/** The words of an entry that say what it means: what a note or a term shows when its words were taken over. Null: it has none. */
export function textOfEntry({ description }: Pick<EntryFields, 'description'>): string | null {
  return typeof description === 'string' && description.trim() !== '' ? description.trim() : null
}

/** Every word that an entry goes by. */
export const wordsOfEntry = ({ title, also }: EntryFields): string[] => [title, ...(Array.isArray(also) ? also.filter((one): one is string => typeof one === 'string') : [])]

/** The table that a rule out of a note is about, or null. */
export function tableOfRule({ table }: EntryFields): string | null {
  const rows = (table as { rows?: unknown } | undefined)?.rows
  const when = Array.isArray(rows) ? (rows[0] as { when?: Record<string, unknown> } | undefined)?.when : undefined
  return typeof when?.table === 'string' ? when.table : null
}
