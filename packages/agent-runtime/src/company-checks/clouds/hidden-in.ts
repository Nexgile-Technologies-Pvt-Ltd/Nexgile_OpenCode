/** Which places of a text another program has hidden, when it gives the text back with something else in them. */
import { replacedParts } from '@nexgile/agent-spec/merge'
import { CloudUnclear } from './service.ts'

const wordsOf = (text: string): string[] => text.match(/\s+|\S+/g) ?? []
/** Letters stay hidden also where the other text has the same ones: a part of the value could be read in them. */
const SIGNS = /^[^\p{L}\p{N}\s]$/u

/** A whole word is hidden, however little of it was changed. Only the signs around it that are still there stay. */
export function hiddenIn(text: string, changed: string): Array<{ start: number; end: number }> {
  const [before, now] = [wordsOf(text), wordsOf(changed)]
  const parts = replacedParts(before, now)
  if (parts === null) throw new CloudUnclear('The answer gives back another text.')
  const starts = [0]
  for (const word of before) starts.push(starts.at(-1)! + word.length)
  return parts.flatMap(({ from, to, start: first, end: last }) => {
    const [was, is] = [before.slice(from, to).join(''), now.slice(first, last).join('')]
    let [head, tail] = [0, 0]
    while (head < was.length && head < is.length && was[head] === is[head] && SIGNS.test(was[head]!)) head++
    while (tail < was.length - head && tail < is.length - head && was.at(-1 - tail) === is.at(-1 - tail) && SIGNS.test(was.at(-1 - tail)!)) tail++
    const place = { start: starts[from]! + head, end: starts[to]! - tail }
    // what was only put in hides nothing
    return /[\p{L}\p{N}]/u.test(text.slice(place.start, place.end)) ? [place] : []
  })
}
