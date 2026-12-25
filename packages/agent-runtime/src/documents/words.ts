/** The words of a text in any script. Japanese, Chinese and Thai have no spaces between them: there, a dictionary of the program says where they end. */
const SEGMENTS = new Intl.Segmenter(undefined, { granularity: 'word' })
const WITHOUT_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u

/** In small letters, in the order of the text. */
export function wordsOf(text: string): string[] {
  const small = text.normalize('NFKC').toLowerCase()
  if (!WITHOUT_SPACES.test(small)) return small.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  return [...SEGMENTS.segment(small)].filter(({ isWordLike }) => isWordLike).map(({ segment }) => segment)
}

/** Letters that two words have at their beginning. */
function sharedStart(a: string, b: string): number {
  let at = 0
  while (at < a.length && at < b.length && a[at] === b[at]) at++
  return at
}

/** How much two words are the same: 1 for the same, less for two forms of one ("return", "returned"), 0 for others. */
export function likeness(a: string, b: string): number {
  if (a === b) return 1
  const shared = sharedStart(a, b)
  return shared >= 4 && shared >= 0.6 * Math.max(a.length, b.length) + 0.75 ? 0.6 : 0
}
