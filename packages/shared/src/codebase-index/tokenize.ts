/**
 * Tokenizer for the local codebase index (lexical search).
 *
 * Code and prose go through the same function, so a question like "where do we parse mentions?"
 * meets the identifier `parseMentions`: every identifier is indexed whole (lowercased) and split
 * into its camelCase / snake_case / kebab-case parts, and every word gets a light plural stem.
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

/** Light stemming shared by indexing and querying: "mentions" and "mention" meet. */
export function stem(term: string): string {
  if (term.length > 4 && term.endsWith('ies')) return term.slice(0, -3) + 'y'
  if (term.length > 4 && term.endsWith('s') && !term.endsWith('ss') && !term.endsWith('us')) return term.slice(0, -1)
  return term
}

/** Splits an identifier into its parts: `parseHTTPResponse_v2` → parse, http, response, v2. */
export function splitIdentifier(identifier: string): string[] {
  return identifier
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_$\-]+/)
    .filter(Boolean)
}

function isIndexable(term: string): boolean {
  return term.length >= 2 && term.length <= 64 && !STOPWORDS.has(term)
}

/** The words of a text, with repeats, as they are written. */
export function wordsOf(text: string): string[] {
  return text.match(WORD_RE) ?? []
}

/** The terms of one word: its whole lowercased form, plus its parts when it has more than one. */
export function termsOfWord(word: string): string[] {
  if (word.length > 64) return []
  const out: string[] = []
  const whole = stem(word.toLowerCase())
  if (isIndexable(whole)) out.push(whole)
  const parts = splitIdentifier(word)
  if (parts.length > 1) {
    for (const part of parts) {
      const term = stem(part.toLowerCase())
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

/** Identifiers in a query that look like code (camelCase, snake_case, dotted) — matched against symbol names. */
export function queryIdentifiers(text: string): string[] {
  const out = new Set<string>()
  for (const match of text.matchAll(WORD_RE)) {
    const word = match[0]
    if (word.length < 3) continue
    if (/[a-z][A-Z]/.test(word) || word.includes('_') || /^[A-Z][a-z]+[A-Z]/.test(word)) out.add(word.toLowerCase())
  }
  return [...out]
}

/** Path terms of a file (directory and file names, split like identifiers). */
export function pathTerms(relPath: string): string[] {
  return [...new Set(tokenize(relPath.replace(/[/\\.]/g, ' ')))]
}
