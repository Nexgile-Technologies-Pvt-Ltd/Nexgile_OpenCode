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

/** Before the first word of a line can stand the sign of a list, of a box, of a heading, of a quote, of a table, of a footnote, or a tag of HTML. Behind it, it would be none any more. */
const HEAD = /^(?:\s|#{1,6}[ \t]|#{2,6}(?=\S)|>|[-*+•▪‣◦∙⁃●·–—][ \t]|\d{1,9}[.)][ \t]|\|(?:[-:| \t]+\n)?|\[[ xX]\][ \t]|\[![A-Za-z]{1,20}\]|\[\^[^\]\s]{1,60}\]:|<[a-zA-Z][^<>\n]{0,300}>)*/u
/** The last bar of a table with what stands around it, and the end of a part in HTML. */
const TAIL = /(?:(?<![\s|])[\s|]+|<\/[a-zA-Z][a-zA-Z0-9]{0,9}>)$/u
function tailOf(words: string): number {
  let end = words.length
  for (let tail = TAIL.exec(words); tail; tail = TAIL.exec(words.slice(0, end))) end = tail.index
  return words.length - end
}
/** Where a link leads that stands somewhere else: nobody reads this line. */
const ADDRESS = /^\s*\[[^\]\n]{1,60}\]:\s+<?(?:https?:|mailto:)/i
const [FIRST, LAST] = [0xe000, 0xf8ff]

/** `from`: where the text begins in the one that the places belong to. A sentence that is not whole in it has no signs. Null: no sentence is in it. */
export function markSentences(text: string, sentences: readonly Stretch[], from = 0): Marked | null {
  const inside = sentences
    .map(({ start, end }, at) => {
      const [first, last] = [start - from, end - from]
      if (first < 0 || last > text.length || first >= last) return null
      const words = text.slice(first, last)
      const [head, tail] = [HEAD.exec(words)![0].length, tailOf(words)]
      return head + tail >= words.length || ADDRESS.test(words) ? null : { at, start: first + head, end: last - tail }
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

/** The text with words behind each of these sentences, for whoever takes it along: there, no colour can say it. */
export function withWords<T extends Stretch>(text: string, sentences: readonly T[], wordsOf: (sentence: T) => string): string {
  const marked = markSentences(text, sentences)
  if (marked === null) return text
  let nth = 0
  return marked.text.replaceAll(marked.begin, '').replaceAll(marked.end, () => ` ${wordsOf(sentences[marked.order[nth++]!]!)}`)
}
