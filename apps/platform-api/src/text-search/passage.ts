/**
 * LNG-2: how one passage is read for the search (a chunk of a knowledge file, or of a document, comment, work item or
 * test case of Specs). Pure; the indexers hand what it answers to PostgreSQL's `search_words` (migration 0160).
 *
 * `configs` are the text search configurations the passage's words are read with, and later asked with:
 * - the language a person chose for the file, and only that one;
 * - else the passage's own language when it has 200 characters or more, or its file's when it does not say or is
 *   shorter (with its own beside it, when that is certain), and the language of each longer paragraph, so a passage
 *   that is half English and half German is read as both;
 * - not certain at all (a list of codes, a title of three words, a language not told apart): `english`, as every
 *   passage was read before LNG-2, and, for a short text, the organisation's other languages too.
 *
 * Chinese, Japanese, Korean and Thai have no rules in PostgreSQL: they are read with `simple` (the words as written)
 * and, whatever the language, their runs are cut into pairs (`words.ts`).
 *
 * An accented word is also read in its base letters ("Café" as "Cafe", `accents.ts`).
 *
 * A passage that is English alone and has none of those runs and no accent needs nothing more than the column it always had, `tsv`
 * (`plainEnglish`), so what an English-only organisation finds, and in what order, does not change.
 */
import { accentedWords } from './accents.ts'
import { detectLanguage, type TextLanguage } from '@nexgile/spec-model/text-language'
import { plainWords, runVector } from './words.ts'

/** The text search configurations passages are read with (PostgreSQL's own names). */
export const SEARCH_CONFIGS = ['simple', 'english', 'german', 'french', 'spanish', 'italian', 'dutch', 'portuguese'] as const
export type SearchConfig = (typeof SEARCH_CONFIGS)[number]

const CONFIG_OF: Readonly<Record<TextLanguage, SearchConfig>> = {
  en: 'english',
  de: 'german',
  fr: 'french',
  es: 'spanish',
  it: 'italian',
  nl: 'dutch',
  pt: 'portuguese',
  ja: 'simple',
  zh: 'simple',
  ko: 'simple',
  th: 'simple',
}

/** A passage of at least this many characters is read by its own language, a shorter one by its file's. */
export const OWN_LANGUAGE_MIN_CHARS = 200
/** A paragraph of at least this many characters is told by itself. */
const PARAGRAPH_MIN_CHARS = 80
/** A text whose language is not certain is read with all of the organisation's languages up to this length. */
const EVERY_LANGUAGE_MAX_CHARS = 2000

export interface ReadingContext {
  /** The language a person chose for the file. */
  chosen?: TextLanguage | null
  /** The language of the whole file or document. */
  whole: TextLanguage | null
  /** The configurations the organisation's passages use so far (`organizations.search_configs`). */
  org: readonly SearchConfig[]
}

export interface PassageReading {
  configs: SearchConfig[]
  /** The words to read instead of the text, for one with runs, full-width letters or accents; null: the text. */
  plain: string | null
  /** The pairs of its runs, as a `tsvector` literal. */
  runs: string | null
}

/** The languages `text` is written in, the most of it first (see the file comment); empty when that is not certain. */
export function passageLanguages(text: string, whole: TextLanguage | null): TextLanguage[] {
  const own = detectLanguage(text)
  const found = new Set<TextLanguage>()
  if (text.length >= OWN_LANGUAGE_MIN_CHARS) {
    const first = own ?? whole
    if (first) found.add(first)
  } else {
    if (whole) found.add(whole)
    if (own) found.add(own)
  }
  const paragraphs = text.split(/\n\s*\n/)
  if (paragraphs.length > 1) {
    for (const paragraph of paragraphs) {
      const language = paragraph.length >= PARAGRAPH_MIN_CHARS ? detectLanguage(paragraph) : null
      if (language) found.add(language)
    }
  }
  return [...found]
}

/** How `text` is read; `words` is what is searched of it, when that is more than the text (its heading path before it). */
export function readPassage(text: string, ctx: ReadingContext, words: string = text): PassageReading {
  const languages = ctx.chosen ? [ctx.chosen] : passageLanguages(text, ctx.whole)
  const configs = new Set<SearchConfig>(languages.map((l) => CONFIG_OF[l]))
  if (configs.size === 0) {
    configs.add('english')
    if (text.length <= EVERY_LANGUAGE_MAX_CHARS) for (const c of ctx.org) if (c !== 'simple') configs.add(c)
  }
  const plain = plainWords(words)
  const accented = accentedWords(plain ?? words, [...configs].every((c) => c === 'german'))
  return { configs: [...configs], plain: accented === null ? plain : `${plain ?? words}\n${accented}`, runs: runVector(words) }
}

/** Whether `tsv` alone, the column every passage has, holds what the search needs of it. */
export const plainEnglish = (r: PassageReading): boolean => r.configs.length === 1 && r.configs[0] === 'english' && r.plain === null && r.runs === null

/** The languages of a file by its passages, the most frequent first, at most three; each has a tenth of them or more. */
export function fileLanguages(passages: readonly string[], whole: TextLanguage | null): TextLanguage[] {
  const counts = new Map<TextLanguage, number>()
  let told = 0
  for (const text of passages) {
    const languages = text.length >= OWN_LANGUAGE_MIN_CHARS ? passageLanguages(text, null) : []
    if (languages.length > 0) told += 1
    for (const l of languages) counts.set(l, (counts.get(l) ?? 0) + 1)
  }
  if (told === 0) return whole ? [whole] : []
  return [...counts]
    .filter(([, n]) => n >= told / 10)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([l]) => l)
}
