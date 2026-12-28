/**
 * Quoted replies, once (SRC-13): the messages of one conversation as Markdown, without the quotes that only repeat what is
 * written elsewhere in it. A mail program copies the whole conversation below every answer, and a person who answers in a
 * chat quotes the message they answer: without this the search finds the same sentence five times, and a sentence that was
 * corrected later is found more often than its correction.
 *
 * - A quote goes when every sentence of it stands in what somebody wrote, or in a quote before it. `> …` stays in its place,
 *   so that a line such as "Anna wrote:" still leads to something. What stands nowhere else is never taken away.
 * - A quote with an answer right below it stays: it says what the answer answers.
 */

interface Paragraph {
  from: number
  to: number
  /** How many `>` stand in front of it. */
  depth: number
  sentences: string[]
}

/** A quote shorter than this ("> ok") says nothing twice worth taking away (characters without spaces). */
const SHORTEST = 20
const LEFT_OUT = '…'
const QUOTED = /^(?: {0,3}> ?)+/
const FENCE = /^ {0,3}(?:`{3,}|~{3,})/

const depthOf = (line: string): number => QUOTED.exec(line)?.[0].match(/>/g)?.length ?? 0

/** The same words, however a program breaks their lines and whatever is bold in them. Numbers keep their points. */
const sentencesOf = (text: string): string[] =>
  text
    .split(/(?<=[.!?…:;。！？])\s+/u)
    .map((s) => s.replace(/[*_`\\\s]/g, '').toLowerCase())
    .filter((s) => s !== '')

function paragraphsOf(lines: readonly string[]): Paragraph[] {
  const out: Paragraph[] = []
  const open: { at: Omit<Paragraph, 'sentences'> | null; words: string[] } = { at: null, words: [] }
  let code = false
  const close = () => {
    if (open.at) out.push({ ...open.at, sentences: sentencesOf(open.words.join(' ')) })
    open.at = null
    open.words = []
  }
  for (const [i, line] of lines.entries()) {
    if (FENCE.test(line)) code = !code
    const depth = code ? 0 : depthOf(line)
    const words = depth > 0 ? line.replace(QUOTED, '') : line
    if (words.trim() === '') close()
    else {
      if (open.at?.depth !== depth) close()
      open.at = { from: open.at?.from ?? i, to: i, depth }
      open.words.push(words)
    }
  }
  close()
  return out
}

/** The paragraphs of one depth that follow each other: what one message wrote, as another one quotes it. */
function* quotesOf(paragraphs: readonly Paragraph[]): Generator<{ quote: Paragraph[]; answered: boolean }> {
  for (let i = 0; i < paragraphs.length; ) {
    const { depth } = paragraphs[i]!
    let end = i + 1
    while (paragraphs[end]?.depth === depth) end++
    if (depth > 0) yield { quote: paragraphs.slice(i, end), answered: end < paragraphs.length && paragraphs[end]!.depth < depth }
    i = end
  }
}

export function withoutRepeatedQuotes(messages: readonly string[]): string[] {
  const read = messages.map((text) => {
    const lines = text.split('\n')
    return { lines, paragraphs: paragraphsOf(lines) }
  })
  if (!read.some((m) => m.paragraphs.some((p) => p.depth > 0))) return [...messages]
  const said = new Set(read.flatMap((m) => m.paragraphs.flatMap((p) => (p.depth === 0 ? p.sentences : []))))
  return read.map(({ lines, paragraphs }, at) => {
    let changed = false
    for (const { quote, answered } of quotesOf(paragraphs)) {
      const sentences = quote.flatMap((p) => p.sentences)
      const long = sentences.reduce((sum, s) => sum + s.length, 0) >= SHORTEST
      if (answered || !long || !sentences.every((s) => said.has(s))) {
        for (const s of sentences) said.add(s)
        continue
      }
      changed = true
      const first = quote[0]!.from
      lines.fill('', first, quote.at(-1)!.to + 1)
      lines[first] = `${'> '.repeat(quote[0]!.depth)}${LEFT_OUT}`
    }
    if (!changed) return messages[at]!
    // the lines that are empty now, and two marks that follow each other, are one
    return lines
      .join('\n')
      .replace(/\n(?:[ \t]*\n){2,}/g, '\n\n')
      .replace(/((?:^|\n)(?:> )+…)(?:\n[> \t]*)*(?:\n(?:> )+…)+/g, '$1')
      .trim()
  })
}
