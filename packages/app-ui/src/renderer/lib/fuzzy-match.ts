/**
 * Fuzzy matching for the command palette and Quick Open (KR-14/KR-15).
 *
 * The query's characters must appear in order in the text, case-insensitively; spaces in the
 * query are ignored. Scoring follows fzy (https://github.com/jhawthorn/fzy): consecutive
 * characters and characters at the start of a word (after `/`, `-`, `_`, space or `.`, or a
 * camelCase capital) score high, gaps cost a little. For paths, a match inside the file name
 * ranks above one spread across folders.
 */

export interface FuzzyMatch {
  score: number
  /** Indexes in the text of the matched characters, ascending */
  positions: number[]
}

export interface PathMatch extends FuzzyMatch {
  /** Positions are in the file name (the part after the last `/`) rather than the whole path */
  inName: boolean
}

const SCORE_GAP_LEADING = -0.005
const SCORE_GAP_TRAILING = -0.005
const SCORE_GAP_INNER = -0.01
const SCORE_MATCH_CONSECUTIVE = 1.0
const SCORE_MATCH_SLASH = 0.9
const SCORE_MATCH_WORD = 0.8
const SCORE_MATCH_CAPITAL = 0.7
const SCORE_MATCH_DOT = 0.6
/** An exact (case-insensitive) match beats any partial one */
const SCORE_EXACT = 1000
/** Longer queries are cut here: matching is O(query × text) */
const MAX_QUERY = 64

/** Query as matched: lower case, without whitespace. */
export function normalizeQuery(query: string): string {
  return query.replace(/\s+/g, '').toLowerCase().slice(0, MAX_QUERY)
}

function isLower(c: string): boolean {
  return c !== c.toUpperCase() && c === c.toLowerCase()
}

function isUpper(c: string): boolean {
  return c !== c.toLowerCase() && c === c.toUpperCase()
}

/** Bonus for matching at index j of `text`, from the character before it. */
function matchBonus(text: string, j: number): number {
  if (j === 0) return SCORE_MATCH_SLASH
  const prev = text[j - 1]!
  if (prev === '/' || prev === '\\') return SCORE_MATCH_SLASH
  if (prev === '-' || prev === '_' || prev === ' ') return SCORE_MATCH_WORD
  if (prev === '.') return SCORE_MATCH_DOT
  if (isLower(prev) && isUpper(text[j]!)) return SCORE_MATCH_CAPITAL
  return 0
}

/** Whether `query` (normalized) is a subsequence of `lower`. */
function isSubsequence(query: string, lower: string): boolean {
  let j = 0
  for (let i = 0; i < query.length; i++) {
    j = lower.indexOf(query[i]!, j)
    if (j === -1) return false
    j++
  }
  return true
}

/**
 * Best match of `query` in `text`, or null when its characters don't all appear in order.
 * An empty query matches everything with score 0.
 */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const q = normalizeQuery(query)
  const n = q.length
  if (n === 0) return { score: 0, positions: [] }
  const lower = text.toLowerCase()
  const m = lower.length
  if (n > m || !isSubsequence(q, lower)) return null
  if (n === m) return { score: SCORE_EXACT, positions: Array.from({ length: n }, (_, i) => i) }

  const bonus = new Float64Array(m)
  for (let j = 0; j < m; j++) bonus[j] = matchBonus(text, j)

  // D[i][j]: best score with query[i] matched at text[j]. M[i][j]: best score of query[0..i] in text[0..j].
  const D: Float64Array[] = []
  const M: Float64Array[] = []
  for (let i = 0; i < n; i++) {
    const d = new Float64Array(m)
    const row = new Float64Array(m)
    const gap = i === n - 1 ? SCORE_GAP_TRAILING : SCORE_GAP_INNER
    let prev = -Infinity
    for (let j = 0; j < m; j++) {
      if (q[i] === lower[j]) {
        let score = -Infinity
        if (i === 0) score = j * SCORE_GAP_LEADING + bonus[j]!
        else if (j > 0) score = Math.max(M[i - 1]![j - 1]! + bonus[j]!, D[i - 1]![j - 1]! + SCORE_MATCH_CONSECUTIVE)
        d[j] = score
        prev = Math.max(score, prev + gap)
      } else {
        d[j] = -Infinity
        prev = prev + gap
      }
      row[j] = prev
    }
    D.push(d)
    M.push(row)
  }

  // Walk back through the table for the positions of the best match.
  const positions = new Array<number>(n)
  let matchRequired = false
  for (let i = n - 1, j = m - 1; i >= 0; i--) {
    for (; j >= 0; j--) {
      if (D[i]![j]! !== -Infinity && (matchRequired || D[i]![j] === M[i]![j])) {
        matchRequired = i > 0 && j > 0 && M[i]![j] === D[i - 1]![j - 1]! + SCORE_MATCH_CONSECUTIVE
        positions[i] = j--
        break
      }
    }
  }
  return { score: M[n - 1]![m - 1]!, positions }
}

/**
 * Match a `/`-separated path: the file name first (positions offset into the whole path), then
 * the whole path. A query containing `/` always matches the whole path.
 */
export function fuzzyMatchPath(query: string, path: string): PathMatch | null {
  const q = normalizeQuery(query)
  if (!q) return { score: 0, positions: [], inName: false }
  const slash = path.lastIndexOf('/')
  if (!q.includes('/')) {
    const name = path.slice(slash + 1)
    const inName = fuzzyMatch(q, name)
    if (inName) return { score: inName.score, positions: inName.positions.map(p => p + slash + 1), inName: true }
  }
  const whole = fuzzyMatch(q, path)
  return whole ? { ...whole, inName: false } : null
}

/** Order for path matches: in the file name first, then by score, then shorter paths, then A–Z. */
export function comparePathMatches(a: { path: string; match: PathMatch }, b: { path: string; match: PathMatch }): number {
  if (a.match.inName !== b.match.inName) return a.match.inName ? -1 : 1
  if (a.match.score !== b.match.score) return b.match.score - a.match.score
  if (a.path.length !== b.path.length) return a.path.length - b.path.length
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0
}

/** Text split into runs, marking the characters at `positions` (for highlighting). */
export function highlightRuns(text: string, positions: readonly number[], offset = 0): { text: string; match: boolean }[] {
  const marked = new Set(positions.map(p => p - offset))
  const runs: { text: string; match: boolean }[] = []
  for (let i = 0; i < text.length; i++) {
    const match = marked.has(i)
    const last = runs[runs.length - 1]
    if (last && last.match === match) last.text += text[i]
    else runs.push({ text: text[i]!, match })
  }
  return runs
}
