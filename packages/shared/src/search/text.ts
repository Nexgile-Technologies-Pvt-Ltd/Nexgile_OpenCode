/** Normalization for literal UI searches; punctuation remains significant. */
export function normalizeSearchText(value: string): string {
  return value.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ')
}

type SearchField = string | null | undefined

// Keep partial words useful while avoiding "national" matching "international".
// CJK text commonly has no spaces; allow substring matching for those scripts.
function containsWord(text: string, word: string): boolean {
  if (!/^[\p{L}\p{N}\p{M}]/u.test(word) || /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(word)) return text.includes(word)
  let from = 0
  while (from <= text.length) {
    const index = text.indexOf(word, from)
    if (index < 0) return false
    if (index === 0 || !/[\p{L}\p{N}\p{M}]$/u.test(text.slice(0, index))) return true
    from = index + 1
  }
  return false
}

/** Every typed word must match a word prefix in at least one searchable field. */
export function matchesSearchQuery(query: string, ...fields: Array<string | null | undefined>): boolean {
  const normalized = normalizeSearchText(query)
  if (!normalized) return true
  const text = fields.map(field => normalizeSearchText(field ?? ''))
  return normalized.split(' ').every(word => text.some(field => containsWord(field, word)))
}

/** Log/message searches retain literal substring matching and chronological order. */
export function matchesSearchSubstring(query: string, ...fields: SearchField[]): boolean {
  const words = normalizeSearchText(query).split(' ')
  const text = fields.map(field => normalizeSearchText(field ?? ''))
  return words.every(word => text.some(field => field.includes(word)))
}

/** First field is the visible name. Names outrank IDs, descriptions and other metadata. */
export function searchRelevance(query: string, ...fields: SearchField[]): number {
  const normalized = normalizeSearchText(query)
  if (!normalized) return 0
  if (!matchesSearchQuery(normalized, ...fields)) return -1
  const words = normalized.split(' ')
  const name = normalizeSearchText(fields[0] ?? '')
  if (name === normalized) return 600
  if (containsWord(name, normalized)) return name.startsWith(normalized) ? 500 : 400
  if (words.every(word => containsWord(name, word))) return 300
  if (words.some(word => containsWord(name, word))) return 200
  return 100
}

/** Filter and stably rank loaded results. Empty queries preserve the supplied order. */
export function searchItems<T>(items: readonly T[], query: string, fields: (item: T) => readonly SearchField[]): T[] {
  const normalized = normalizeSearchText(query)
  if (!normalized) return [...items]
  return items.map(item => ({ item, score: searchRelevance(normalized, ...fields(item)) }))
    .filter(result => result.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map(result => result.item)
}
