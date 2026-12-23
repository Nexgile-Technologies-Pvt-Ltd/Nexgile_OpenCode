/**
 * Tokenizer for the local codebase index (lexical search).
 *
 * Code and prose go through the same function, so a question like "where do we parse mentions?"
 * meets the identifier `parseMentions`: every identifier is indexed whole (lowercased) and split
 * into its camelCase / snake_case / kebab-case parts, and every word gets a light plural stem.
 *
 * Chinese, Japanese and Korean are written without spaces between the words, or with endings on them, so a run of their
 * characters is taken as its pairs of neighbours (注文合計 → 注文, 文合, 合計): a question and a comment meet in the
 * pairs they share. Latin letters with marks become the letters that code writes for them, so `Kündigung` meets
 * `KUENDIGUNG` and `numéro` meets `NUMERO`.
 */

/** Words too common in code or questions to tell chunks apart. */
const STOPWORDS = new Set([
  // English
  'a', 'about', 'after', 'all', 'also', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'been', 'but', 'by',
  'can', 'could', 'did', 'do', 'does', 'doing', 'each', 'for', 'from', 'get', 'got', 'had', 'has', 'have',
  'he', 'her', 'here', 'him', 'his', 'how', 'if', 'in', 'into', 'is', 'it', 'its', 'just', 'like', 'me',
  'more', 'most', 'my', 'no', 'not', 'now', 'of', 'on', 'one', 'only', 'or', 'other', 'our', 'out', 'over',
  'please', 'same', 'she', 'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their', 'them', 'then',
  'there', 'these', 'they', 'this', 'those', 'through', 'to', 'too', 'up', 'us', 'use', 'used', 'using',
  'very', 'was', 'way', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'why', 'will',
  'with', 'would', 'you', 'your', 'explain', 'show', 'tell', 'find', 'code', 'codebase', 'work', 'works',
  // Keywords common to most languages
  'async', 'await', 'break', 'case', 'catch', 'const', 'continue', 'def', 'default', 'else', 'elif',
  'export', 'extends', 'false', 'fn', 'func', 'function', 'implements', 'import', 'let', 'new', 'nil',
  'none', 'null', 'pub', 'public', 'private', 'protected', 'readonly', 'return', 'self', 'static',
  'string', 'super', 'switch', 'throw', 'true', 'try', 'typeof', 'undefined', 'var', 'void', 'number',
  'boolean', 'yield', 'elseif', 'end', 'begin',
])

const WORD_RE = /[\p{L}_$][\p{L}\p{N}_$]*/gu

const NOT_ASCII_RE = /[^\x00-\x7f]/
/** The characters of the scripts without spaces, with the marks they share (ー, 々). */
const PAIRED = '\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Hangul}'
const PAIRED_RE = new RegExp(`[${PAIRED}]`, 'u')
const RUNS_RE = new RegExp(`[${PAIRED}]+|[^${PAIRED}]+`, 'gu')
/** What two characters of hiragana are: mostly endings and particles (です, から, した), which are in every comment. */
const HIRAGANA_RE = /^\p{Script=Hiragana}+$/u

/** The pairs of neighbours in a run of such characters; one that stands alone is its own word. */
function pairsOf(run: string): string[] {
  const characters = [...run]
  if (characters.length < 2) return characters
  return characters.slice(1).map((c, i) => characters[i]! + c)
}

/** A word in lower case with the letters that code writes: ü as ue, ß as ss, é as e. Other scripts stay as they are. */
function plain(word: string): string {
  const lower = word.toLowerCase()
  if (!NOT_ASCII_RE.test(lower)) return lower
  return lower
    .replace(/[äöü]/g, c => ({ ä: 'ae', ö: 'oe', ü: 'ue' })[c]!)
    .replace(/ß/g, 'ss')
    .replace(/\p{Script=Latin}/gu, c => c.normalize('NFD')[0]!)
}

/** Light stemming shared by indexing and querying: "mentions" and "mention" meet. */
export function stem(term: string): string {
  if (term.length > 4 && term.endsWith('ies')) return term.slice(0, -3) + 'y'
  if (term.length > 4 && term.endsWith('s') && !term.endsWith('ss') && !term.endsWith('us')) return term.slice(0, -1)
  return term
}

/** Splits an identifier into its parts: `parseHTTPResponse_v2` → parse, http, response, v2. */
export function splitIdentifier(identifier: string): string[] {
  return identifier
    .replace(/([\p{Ll}0-9])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(/[\s_$\-]+/)
    .filter(Boolean)
}

function isIndexable(term: string): boolean {
  return term.length >= 2 && term.length <= 64 && !STOPWORDS.has(term)
}

/** The words of a text, with repeats, as they are written: of a script without spaces, its pairs of characters. */
export function wordsOf(text: string): string[] {
  if (!NOT_ASCII_RE.test(text)) return text.match(WORD_RE) ?? []
  // half-width kana, full-width letters and a letter with its mark apart are the same words as their usual form
  const words: string[] = text.normalize('NFKC').match(WORD_RE) ?? []
  return words.flatMap(word => (PAIRED_RE.test(word) ? word.match(RUNS_RE)!.flatMap(run => (PAIRED_RE.test(run) ? pairsOf(run) : [run])) : [word]))
}

/** The terms of one word: its whole lowercased form, plus its parts when it has more than one. */
export function termsOfWord(word: string): string[] {
  if (PAIRED_RE.test(word)) {
    const words = wordsOf(word)
    if (words.length === 1) return HIRAGANA_RE.test(word) ? [] : words
    return [...new Set(words.flatMap(termsOfWord))]
  }
  if (word.length > 64) return []
  const out: string[] = []
  const whole = stem(plain(word))
  if (isIndexable(whole)) out.push(whole)
  const parts = splitIdentifier(word)
  if (parts.length > 1) {
    for (const part of parts) {
      const term = stem(plain(part))
      if (isIndexable(term) && term !== whole) out.push(term)
    }
  }
  return out
}

/** Terms of a text, with repeats (term frequency matters). */
export function tokenize(text: string): string[] {
  return wordsOf(text).flatMap(termsOfWord)
}

/** A number with or without marks between its thousands, and its decimals; none that is part of a name (`v2`, `Q3_total`). */
const NUMBER_RE = /(?<![\p{L}\p{N}_$])(?:([1-9]\d{0,2}(?:([.,'’ \u00a0\u202f])\d{3})(?:\2\d{3})*)(?!\d)|(\d{1,15}))(?:[.,](\d{1,10}))?(?![\p{L}\p{N}_$])/gu

/**
 * The numbers of a text, as one term each however people write them: 10,000, 10.000, 10 000 and 10000.0 are all `10000`,
 * and 0,20 is `0.2`. No word is a number, so they are never mistaken for the terms of `tokenize`.
 */
export function numbersOf(text: string): string[] {
  if (!/\d/.test(text)) return []
  const out: string[] = []
  for (const [, grouped, , plain, decimals] of text.matchAll(NUMBER_RE)) {
    const whole = (grouped ? grouped.replace(/\D/g, '') : plain!).replace(/^0+(?=\d)/, '')
    const rest = decimals?.replace(/0+$/, '')
    out.push(rest ? `${whole}.${rest}` : whole)
  }
  return out
}

/** Distinct query terms, in first-seen order. */
export function queryTerms(text: string): string[] {
  return [...new Set(tokenize(text))]
}

const HYPHENATED_RE = /(?<![\p{L}\p{N}_-])[\p{L}\p{N}_]+(?:-[\p{L}\p{N}_]+)+(?![\p{L}\p{N}_-])/gu

/** Identifiers in a query that look like code (camelCase, snake_case, dotted, hyphenated) — matched against symbol names. */
export function queryIdentifiers(text: string): string[] {
  const out = new Set<string>()
  for (const match of text.matchAll(WORD_RE)) {
    const word = match[0]
    if (word.length < 3) continue
    if (/[a-z][A-Z]/.test(word) || word.includes('_') || /^[A-Z][a-z]+[A-Z]/.test(word)) out.add(word.toLowerCase())
  }
  // COBOL joins the parts of a name with hyphens, and numbers its paragraphs: `2100-CALC-NET`
  for (const [name] of text.matchAll(HYPHENATED_RE)) out.add(name.toLowerCase())
  return [...out]
}

/** Path terms of a file (directory and file names, split like identifiers). */
export function pathTerms(relPath: string): string[] {
  return [...new Set(tokenize(relPath.replace(/[/\\.]/g, ' ')))]
}
