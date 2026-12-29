/**
 * The sentences of an answer in its text (SAF-5). Its format, such as two stars for bold words, is taken apart by `@nexgile/agent-spec/answer-text`, which knows
 * nothing of places. So a sign stands in the text where a sentence begins and where it ends: letters that no language has, and that this text does not have either.
 */
export interface Stretch {
  start: number
  end: number
}
export interface Marked {
  text: string
  begin: string
  end: string
  /** The sentences in the order of their signs, by their places in the list that was given. */
  order: number[]
}

/** Before the first word of a line can stand the sign of a list, of a heading, of a quote or of a table. Behind it, it would be none any more. */
const HEAD = /^(?:\s|#{1,6}[ \t]|>|[-*+•][ \t]|\d{1,9}[.)][ \t]|\|)*/u
/** The last bar of a table, and what stands around it. */
const TAIL = /[\s|]*$/u
const [FIRST, LAST] = [0xe000, 0xf8ff]

/** `from`: where the text begins in the one that the places belong to. A sentence that is not whole in it has no signs. Null: no sentence is in it. */
export function markSentences(text: string, sentences: readonly Stretch[], from = 0): Marked | null {
  const inside = sentences
    .map(({ start, end }, at) => {
      const [first, last] = [start - from, end - from]
      if (first < 0 || last > text.length || first >= last) return null
      const words = text.slice(first, last)
      const [head, tail] = [HEAD.exec(words)![0].length, TAIL.exec(words)![0].length]
      return head + tail >= words.length ? null : { at, start: first + head, end: last - tail }
    })
    .filter((one) => one !== null)
    .sort((a, b) => a.start - b.start)
  if (inside.length === 0) return null
  const free: string[] = []
  for (let code = FIRST; code <= LAST && free.length < 2; code++) if (!text.includes(String.fromCharCode(code))) free.push(String.fromCharCode(code))
  const [begin, end] = free
  if (begin === undefined || end === undefined) return null
  let [marked, at] = ['', 0]
  const order: number[] = []
  for (const one of inside) {
    // two never share a letter, and if a newer Runtime says so, the second one stays without signs
    if (one.start < at) continue
    marked += `${text.slice(at, one.start)}${begin}${text.slice(one.start, one.end)}${end}`
    at = one.end
    order.push(one.at)
  }
  return { text: marked + text.slice(at), begin, end, order }
}

/** The text with `words` behind each of these sentences, for whoever takes it along: there, no colour can say it. */
export function withWords(text: string, sentences: readonly Stretch[], words: string): string {
  const marked = markSentences(text, sentences)
  return marked === null ? text : marked.text.replaceAll(marked.begin, '').replaceAll(marked.end, ` ${words}`)
}
