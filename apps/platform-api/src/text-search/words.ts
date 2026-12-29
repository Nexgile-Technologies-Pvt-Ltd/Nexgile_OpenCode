/**
 * LNG-2: the words of a text and of a question for PostgreSQL's full text search, in the languages it has no rules for
 * and in several at once. Pure; the SQL side is `search_query` and the `search_words` columns (migration 0160).
 *
 * **Scripts written without spaces.** PostgreSQL reads a run of Chinese, Japanese, Korean or Thai as one long word, so
 * "請求書" is not found inside a sentence. Each run is therefore cut into overlapping pairs of characters ("請求",
 * "求書"), which go beside the words of the text; the run's last character follows alone, so a question of one
 * character finds it anywhere (as the start of a pair or as that last one). `runVector` writes them as a `tsvector`
 * with their positions, so they do not depend on what the database's locale takes for a letter, and `plainWords` is the
 * rest of the text ("APIの設定" has the word API). Half-width katakana, full-width letters and what else looks like the
 * same word but is written in other characters are read as their usual forms on both sides (`usualForms`).
 *
 * **A question** (`readQuestion`) is read as `websearch_to_tsquery` reads it (every word, "a phrase", `or`,
 * `-excluded`), and taken apart where that function cannot help: the runs of those scripts become pairs, and what is
 * excluded is kept apart, since a text of one language read by another's rules would let an excluded word through.
 * A run that is typed is cut where Japanese changes its script ("請求書の保存期間" asks for 請求書 and 保存期間; the
 * particles between them are dropped), and more than four Han characters in a row into the two-character words most
 * Chinese and Japanese terms are made of; in quotes a run is asked for as it is. A number of thousands is asked for in
 * each way it is written (`numbers.ts`), as alternatives like those of an `or`, and so is a word with accents
 * (`accents.ts`); "Groesse" is asked as "Größe" too in an organisation that has texts in German (`Question.german`).
 */

import { letterWays, umlautWays, withUmlauts } from './accents.ts'
import { breakAngles, breakTags } from './breaks.ts'
import { foldNumbers, numberMarks, numberWays, type NumberWays } from './numbers.ts'

/** Characters of the scripts written without spaces; the Japanese long vowel mark belongs to its word. */
const RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}ー]+/gu
/** The same before half-width forms are read as their usual ones: with the half-width long vowel and voicing marks. */
const RAW_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}ー\uFF70\uFF9E\uFF9F]+/gu
const FULL_WIDTH = /[\uFF01-\uFF5E]/g
/** Characters that show nothing and may stand inside a word. The joiners of Persian and Indian scripts are letters' own. */
const SHOWS_NOTHING = /[\u00AD\u200B\u2060\uFEFF]/g
const JOINED_LETTERS = /[\uFB00-\uFB06]/g
const HYPHENS = /[\u2010\u2011]/g

/** Pairs kept of one text: a chunk has at most 2,000 characters, a comment or work item 60,000. */
const MAX_PAIRS = 40_000
/**
 * PostgreSQL keeps positions up to 16,383 and 256 for each word. The pairs of a longer text start again at 1, so its
 * later words are still found as a phrase (two pairs of different places can then look adjacent, which is rare).
 */
const MAX_POSITION = 16_000
const MAX_POSITIONS_PER_WORD = 255

/**
 * `text` in the forms that people type. PostgreSQL compares characters, not what they look like, so "retention" would not
 * be found in a text that has it in another form, which nobody sees:
 * - letters written apart ("U" and two dots), as a Mac and some PDF files have them;
 * - with a soft hyphen or a space without width in it, where Word or a web page may break the line;
 * - with "fi" or "ffl" as one character;
 * - "ERR\u20114711" with the hyphen that does not break;
 * - in full-width letters, digits and signs, and with the wide space.
 */
export const usualForms = (text: string): string =>
  text
    .replace(SHOWS_NOTHING, '')
    .replace(JOINED_LETTERS, (c) => c.normalize('NFKC'))
    .replace(HYPHENS, '-')
    .replace(FULL_WIDTH, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replaceAll('\u3000', ' ')
    .normalize('NFC')

/** The runs of characters written without spaces, half-width katakana as katakana. */
export function runsOf(text: string): string[] {
  const out: string[] = []
  for (const m of usualForms(text).matchAll(RAW_RUN)) out.push(...(m[0].normalize('NFKC').match(RUN) ?? []))
  return out
}

export const hasRuns = (text: string): boolean => text.search(RUN) >= 0 || text.search(RAW_RUN) >= 0

const quoted = (word: string): string => `'${word.replaceAll("'", "''")}'`

/** The pairs of `text`'s runs with their positions, as a `tsvector` literal; null for a text without such a run. */
export function runVector(text: string): string | null {
  const positions = new Map<string, Set<number>>()
  let pairs = 0
  // a gap between two runs, so the end of one and the start of the next are not a phrase
  let at = 0
  for (const run of runsOf(text)) {
    const chars = [...run]
    for (let i = 0; i < chars.length && pairs < MAX_PAIRS; i++) {
      const word = i + 1 < chars.length ? chars[i]! + chars[i + 1]! : chars[i]!
      at += 1
      pairs += 1
      const list = positions.get(word) ?? new Set<number>()
      if (list.size < MAX_POSITIONS_PER_WORD) list.add(((at - 1) % MAX_POSITION) + 1)
      positions.set(word, list)
    }
    at += 1
  }
  if (positions.size === 0) return null
  return [...positions].map(([word, list]) => `${quoted(word)}:${[...list].join(',')}`).join(' ')
}

/** `text` without its runs and in its usual forms; null when that is `text` itself. */
export function plainWords(text: string): string | null {
  const plain = usualForms(text).replace(RAW_RUN, ' ')
  return plain === text ? null : breakTags(plain)
}

type Script = 'han' | 'katakana' | 'hiragana' | 'hangul' | 'thai'
function scriptOf(char: string): Script {
  if (/\p{Script=Han}/u.test(char)) return 'han'
  if (/[\p{Script=Katakana}ー]/u.test(char)) return 'katakana'
  if (/\p{Script=Hiragana}/u.test(char)) return 'hiragana'
  if (/\p{Script=Hangul}/u.test(char)) return 'hangul'
  return 'thai'
}

/** Han characters in a row that are asked for as they are; more are cut into words of two. */
const HAN_TERM_MAX = 4
/** Thai writes whole sentences without a space: a longer run is cut the same way. */
const THAI_TERM_MAX = 12

/** The terms a typed run asks for: each must be in the text (see the file comment). */
export function runTerms(run: string, exact = false): string[] {
  if (exact) return [run]
  const parts: Array<{ script: Script; chars: string[] }> = []
  for (const char of run) {
    const script = scriptOf(char)
    const last = parts[parts.length - 1]
    // the long vowel mark after hiragana stays with it
    if (last && (last.script === script || (char === 'ー' && last.script === 'hiragana'))) last.chars.push(char)
    else parts.push({ script, chars: [char] })
  }
  const kept = parts.some((p) => p.script !== 'hiragana') ? parts.filter((p) => p.script !== 'hiragana') : parts
  const out: string[] = []
  for (const { script, chars } of kept) {
    const max = script === 'han' ? HAN_TERM_MAX : script === 'thai' ? THAI_TERM_MAX : Number.POSITIVE_INFINITY
    if (chars.length <= max) out.push(chars.join(''))
    else {
      for (let i = 0; i < chars.length; i += 2) out.push((i + 1 < chars.length ? chars.slice(i, i + 2) : chars.slice(-2)).join(''))
    }
  }
  return [...new Set(out)]
}

/** One term as a `tsquery` literal: its pairs one after the other, or a pair or last character that starts with its one. */
function termQuery(term: string): string {
  const chars = [...term]
  if (chars.length === 1) return `${quoted(term)}:*`
  const pairs = chars.slice(0, -1).map((c, i) => quoted(c + chars[i + 1]!))
  return pairs.length === 1 ? pairs[0]! : `(${pairs.join(' <-> ')})`
}

/** The words between two `or`s, taken apart for `search_query`. */
export interface QuestionGroup {
  /** What `websearch_to_tsquery` reads in each language: the words and phrases, without the excluded ones and the runs. */
  words: string
  /** The excluded words, each read in each language. */
  not: string[]
  /** The runs, all of them needed, as a `tsquery` literal. */
  runs: string | null
  /** The excluded runs, as `tsquery` literals. */
  not_runs: string[]
}

export interface Question {
  groups: QuestionGroup[]
  /** What is asked instead of `groups` where the organisation has texts in German: the same, and each word with the umlauts it may stand for. */
  german: QuestionGroup[]
  /** The words and runs a text is marked at: what was typed, without what is excluded. */
  marks: { words: string[]; runs: string[] }
}

/** Adds `group` to `groups` once for each way its words are asked in. */
function addGroups(groups: QuestionGroup[], group: QuestionGroup, asked: Iterable<string>, not: readonly string[]): void {
  const of = { ...group, not: [...new Set(not)] }
  for (const words of asked) {
    if (words || of.runs || of.not.length > 0 || of.not_runs.length > 0) groups.push({ ...of, words })
    // a text stored before paths were broken holds `src/UserHandler.h` as one word
    const asOne = breakAngles(words)
    if (asOne !== words) groups.push({ ...of, words: asOne })
  }
}

const TERM = /(-?)"([^"]*)(?:"|$)|(-?)([^\s"]+)/g

/** A question as `search_query` takes it (see the file comment). */
export function readQuestion(typed: string): Question {
  // `<DatePicker>` and `src/UserHandler.h` typed find the words, as the passages hold them
  const text = breakTags(usualForms(typed))
  const groups: QuestionGroup[] = []
  const german: QuestionGroup[] = []
  const marks: Question['marks'] = { words: [], runs: [] }
  let words: string[] = []
  let runs: string[] = []
  /** The words again with each number in one of the ways it is written; null while there is no number of thousands. */
  let ways: Record<keyof NumberWays, string[]> | null = null
  let group: QuestionGroup = { words: '', not: [], runs: null, not_runs: [] }
  const close = () => {
    group.runs = runs.length > 0 ? runs.join(' & ') : null
    const typed = new Set((ways ? [ways.plain, ways.apart, ways.point] : [words]).flatMap((asked) => letterWays(asked.join(' '))))
    addGroups(groups, group, typed, group.not.flatMap(letterWays))
    addGroups(german, group, new Set([...typed].flatMap(umlautWays)), group.not.flatMap((word) => [...letterWays(word), withUmlauts(word)]))
    words = []
    runs = []
    ways = null
    group = { words: '', not: [], runs: null, not_runs: [] }
  }
  for (const m of text.matchAll(TERM)) {
    const phrase = m[2] !== undefined
    const excluded = (phrase ? m[1] : m[3]) === '-'
    const term = (phrase ? m[2]! : m[4]!).trim()
    if (!phrase && !excluded && term.toLowerCase() === 'or') {
      close()
      continue
    }
    if (!term) continue
    const typedRuns = runsOf(term)
    const plain = typedRuns.length > 0 ? term.replace(RAW_RUN, ' ').replace(/\s+/g, ' ').trim() : term
    const hasWords = /[\p{L}\p{N}]/u.test(plain)
    const terms = typedRuns.flatMap((run) => runTerms(run, phrase))
    if (excluded) {
      if (hasWords) group.not.push(phrase ? `"${plain}"` : plain)
      // what is excluded with several terms is excluded when all of them are there
      if (terms.length > 0) group.not_runs.push(terms.map(termQuery).join(' & '))
      continue
    }
    if (hasWords) {
      const word = phrase ? `"${plain}"` : plain
      const inWays = numberWays(plain)
      if (inWays && !ways) ways = { plain: [...words], apart: [...words], point: [...words] }
      if (ways) {
        // in quotes the parser's two words of `1,200` stand beside each other
        ways.plain.push(inWays ? (phrase ? `"${inWays.plain}"` : inWays.plain) : word)
        ways.apart.push(inWays ? `"${inWays.apart}"` : word)
        ways.point.push(inWays ? (phrase ? `"${inWays.point}"` : inWays.point) : word)
      }
      words.push(word)
      for (const written of [...letterWays(plain), withUmlauts(plain)]) marks.words.push(...(foldNumbers(written).match(/[\p{L}\p{N}]+/gu) ?? []))
      marks.words.push(...numberMarks(plain))
    }
    runs.push(...terms.map(termQuery))
    marks.runs.push(...terms)
  }
  close()
  return { groups, german, marks: { words: [...new Set(marks.words)], runs: [...new Set(marks.runs)] } }
}

/** The words of a question that finds nothing with all of them (`someWordsQuestion`). */
export interface TypedWords {
  /** Each may be missing: a word, or a term of a run. */
  words: string[]
  /** Phrases and excluded words, as they are typed: whoever writes one means it. */
  kept: string[]
  /** How many of `kept` are phrases. */
  phrases: number
}

/** The words that may be missing and what may not; null for a question that already says with `or` what is enough. */
export function typedWords(typed: string): TypedWords | null {
  const out: TypedWords = { words: [], kept: [], phrases: 0 }
  for (const m of breakTags(usualForms(typed)).matchAll(TERM)) {
    const phrase = m[2] !== undefined
    const minus = (phrase ? m[1] : m[3])!
    const term = (phrase ? m[2]! : m[4]!).trim()
    if (!phrase && !minus && term.toLowerCase() === 'or') return null
    if (!/[\p{L}\p{N}]/u.test(term)) continue
    if (phrase || minus) {
      out.kept.push(phrase ? `${minus}"${term}"` : `-${term}`)
      if (!minus) out.phrases += 1
      continue
    }
    const plain = term.replace(RAW_RUN, ' ').trim()
    if (/[\p{L}\p{N}]/u.test(plain)) out.words.push(...plain.split(/\s+/))
    out.words.push(...runsOf(term).flatMap((run) => runTerms(run)))
  }
  return out
}

/** More words are not tried: each one doubles the ways to leave some out. */
export const MOST_WORDS_TRIED = 6

/** The words that say the most: those with a digit, then the longest, in the order they were typed. */
export function wordsToTry(words: readonly string[]): string[] {
  if (words.length <= MOST_WORDS_TRIED) return [...words]
  const weight = (word: string) => (/\d/.test(word) ? 1_000 : 0) + [...word].length
  const chosen = new Set(words.map((word, at) => ({ at, weight: weight(word) })).toSorted((a, b) => b.weight - a.weight || a.at - b.at).slice(0, MOST_WORDS_TRIED).map(({ at }) => at))
  return words.filter((_, at) => chosen.has(at))
}

/** Every way to take `count` of `words`, in their order. */
function waysToTake(words: readonly string[], count: number): string[][] {
  if (count === 0) return [[]]
  return words.flatMap((word, at) => waysToTake(words.slice(at + 1), count - 1).map((rest) => [word, ...rest]))
}

/** The question for what holds any `count` of `words`, and all that is `kept`. */
export const someWordsQuestion = (words: readonly string[], count: number, kept: readonly string[]): string =>
  waysToTake(words, count).map((taken) => [...taken, ...kept].join(' ')).join(' or ')

/**
 * The runs of an agent's text (a spec's name, titles and first lines) as one `tsquery` literal that needs any of their
 * pairs; null without one. Pairs of hiragana alone ("する", "です") are in every sentence and say nothing.
 */
export function anyRun(text: string): string | null {
  const pairs = new Set<string>()
  for (const run of runsOf(text)) {
    const chars = [...run]
    for (let i = 0; i + 1 < chars.length; i++) {
      if (scriptOf(chars[i]!) === 'hiragana' && scriptOf(chars[i + 1]!) === 'hiragana') continue
      pairs.add(chars[i]! + chars[i + 1]!)
    }
  }
  return pairs.size > 0 ? [...pairs].map(quoted).join(' | ') : null
}
