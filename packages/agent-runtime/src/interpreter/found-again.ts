/**
 * Finds many values in many texts: a table with 10,000 accounts, in which each of them is hidden, is looked through once and not 10,000 times.
 * Capital and small letters are the same, because a rule may have changed them.
 */

/** One letter as every way to write it: `S`, `s` and the long `ſ` are one. Its length never changes, so that a place in the one text is the same place in the other. */
const ways = new Map<string, string>()
function likeOthers(letter: string): string {
  let way = ways.get(letter)
  if (way === undefined) {
    const same = (is: string) => (is.length === letter.length ? is : letter)
    way = same(same(letter.toUpperCase()).toLowerCase())
    // as many as there are letters, and no more
    ways.set(letter, way)
  }
  return way
}
const isPlain = (text: string): boolean => {
  for (let at = 0; at < text.length; at++) if (text.charCodeAt(at) > 127) return false
  return true
}
const likeOthersIn = (text: string): string => (isPlain(text) ? text.toLowerCase() : Array.from(text, likeOthers).join(''))

export interface FoundAgain {
  /** Whether one of the values stands in the text. */
  isIn(text: string): boolean
  /** The text with the sign of each value in its place. Where two begin at the same letter, the longer one counts. */
  signed(text: string): string
}

/** `values`: what is looked for, each with what is written in its place. */
export function foundAgain(values: ReadonlyArray<{ value: string; sign: string }>): FoundAgain {
  const wanted = values.filter(({ value }) => value !== '').map(({ value, sign }) => ({ like: likeOthersIn(value), sign }))
  const start = Math.min(8, ...wanted.map(({ like }) => like.length))
  const byStart = new Map<string, typeof wanted>()
  for (const one of wanted.sort((a, b) => b.like.length - a.like.length)) {
    const same = byStart.get(one.like.slice(0, start))
    if (same) same.push(one)
    else byStart.set(one.like.slice(0, start), [one])
  }
  /** The first one from `from` on. */
  const next = (like: string, from: number): { at: number; like: string; sign: string } | null => {
    if (wanted.length === 0) return null
    for (let at = from; at + start <= like.length; at++) {
      const found = byStart.get(like.slice(at, at + start))?.find((one) => like.startsWith(one.like, at))
      if (found) return { at, ...found }
    }
    return null
  }
  return {
    isIn: (text) => next(likeOthersIn(text), 0) !== null,
    signed: (text) => {
      const like = likeOthersIn(text)
      let [made, from] = ['', 0]
      for (let found = next(like, 0); found; found = next(like, from)) {
        made += text.slice(from, found.at) + found.sign
        from = found.at + found.like.length
      }
      return from === 0 ? text : made + text.slice(from)
    },
  }
}
