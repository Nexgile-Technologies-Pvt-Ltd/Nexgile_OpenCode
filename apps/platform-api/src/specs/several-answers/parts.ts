/** NXT-2: the parts of a long text that are about a question, for models that read no more than what they are given. Pure. */
import { wordsOf } from '@nexgile/spec-model/source-anchors'

/** Words that stand in every text. */
const EVERYWHERE = new Set(
  'a an and are as at be been but by can could do does for from had has have how i if in into is it its may more most must no not of on one only or our shall should so than that the their them then there these they this to us was we were what when where which who why will with would you your der die das den dem des ein eine einen einem einer und oder ist sind war wird werden wir sie es ich nicht mit von zu im am auf für wie was wann wo wer warum soll sollen kann können les le la un une des du de et ou est sont que qui quoi pour par dans sur avec pas nous vous'.split(' '),
)

export const tellingWords = (text: string): Set<string> => new Set(wordsOf(text).filter((w) => w.length > 1 && !EVERYWHERE.has(w)))

const LEFT_OUT = '[…]'

/** A text in pieces that say something by themselves: a heading with what stands below it, and where that is long, its paragraphs. */
function piecesOf(text: string, most: number): string[] {
  const under = text.split(/^(?=#{1,6}\s)/m).filter((p) => p.trim())
  return under.flatMap((piece) => {
    if (piece.length <= most) return [piece]
    const [heading = ''] = /^#{1,6}\s.*\n?/.exec(piece) ?? []
    const out: string[] = []
    let now = ''
    for (const paragraph of piece.slice(heading.length).split(/\n{2,}/)) {
      if (now && now.length + paragraph.length > most) {
        out.push(now)
        now = ''
      }
      // one paragraph without an end is cut
      now += `${now ? '\n\n' : heading}${paragraph.slice(0, most)}`
    }
    return now.trim() ? [...out, now] : out
  })
}

/**
 * At most `room` characters of `text`: its beginning, which says what it is, and then the pieces that share the most words with the question, in the
 * order of the text. What is left out in between is marked.
 */
export function bestParts(text: string, words: ReadonlySet<string>, room: number): string {
  if (text.length <= room) return text
  const pieces = piecesOf(text, Math.max(400, Math.floor(room / 6)))
  const found = pieces.map((piece, at) => ({ at, piece, shares: [...tellingWords(piece)].filter((w) => words.has(w)).length }))
  const [first, ...rest] = found
  if (!first) return text.slice(0, room)
  const chosen = [first]
  let left = room - first.piece.length
  for (const one of rest.filter((p) => p.shares > 0).sort((a, b) => b.shares - a.shares || a.at - b.at)) {
    const takes = one.piece.length + LEFT_OUT.length + 4
    if (takes > left) continue
    chosen.push(one)
    left -= takes
  }
  chosen.sort((a, b) => a.at - b.at)
  const out = chosen.map(({ at, piece }, i) => `${i > 0 && chosen[i - 1]!.at !== at - 1 ? `${LEFT_OUT}\n\n` : ''}${piece.trimEnd()}`).join('\n\n')
  return (chosen.at(-1)!.at < pieces.length - 1 ? `${out}\n\n${LEFT_OUT}` : out).slice(0, room)
}
