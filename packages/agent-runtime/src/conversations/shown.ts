/** What a person has read of an answer while it was written (CHT-2), and the pieces that make one state of it out of another. */
import { type AnswerSource, type ChatAnswer, signOf } from '../agent-step/index.ts'
import { signsIn } from '../content-checks/signs.ts'
import type { NewTalkEvent, TalkEventRow } from '../store/index.ts'
import { hasSteps, NO_STEPS, withStep } from './steps.ts'
import type { AnswerPiece, KeptAnswer, TalkTexts } from './texts.ts'

export const NOTHING_SHOWN: ChatAnswer = { text: '', sources: [] }
/** A piece lies in its row, and never in the object store. */
const LONGEST_PIECE = 8_000

export const withPiece = ({ text, sources }: ChatAnswer, piece: AnswerPiece): ChatAnswer => ({ text: text.slice(0, piece.from) + piece.text, sources })
export const withSource = ({ text, sources }: ChatAnswer, source: AnswerSource): ChatAnswer => ({ text, sources: [...sources.filter(({ number }) => number !== source.number), source] })

/** The piece that makes `after` out of `before`. Null: they are the same. */
export function pieceBetween(before: string, after: string): AnswerPiece | null {
  if (before === after) return null
  let from = 0
  if (after.startsWith(before)) from = before.length
  else {
    const most = Math.min(before.length, after.length)
    while (from < most && before[from] === after[from]) from++
    // whoever reads it sees a whole word change, and neither half of an emoji nor half of a sign
    from = Math.min(after.lastIndexOf(' ', Math.max(0, from - 1)) + 1, from)
    from = Math.min(from, ...signsIn(after).filter(({ start, end }) => start < from && from < end).map(({ start }) => start))
  }
  return { from, text: after.slice(from) }
}

/** The events that show `after` to whoever has read `before`. */
export async function eventsBetween(before: ChatAnswer, after: ChatAnswer, texts: TalkTexts, place: { areaId: string; runId: string }, caseKey: Uint8Array): Promise<NewTalkEvent[]> {
  const events: NewTalkEvent[] = []
  // what a sign stands for is known before the sign shows
  for (const source of after.sources) {
    if (!before.sources.some((known) => Bun.deepEquals(known, source))) events.push({ type: 'source', facts: { number: source.number }, body: await texts.closeSource(place, caseKey, source) })
  }
  const piece = pieceBetween(before.text, after.text)
  if (piece) for (const one of inParts(piece)) events.push({ type: 'text', facts: {}, body: await texts.closePiece(place, caseKey, one) })
  return events
}

function inParts({ from, text }: AnswerPiece): AnswerPiece[] {
  if (text.length <= LONGEST_PIECE) return [{ from, text }]
  const signs = signsIn(text)
  const parts: AnswerPiece[] = []
  for (let at = 0; at < text.length; ) {
    let end = Math.min(text.length, at + LONGEST_PIECE)
    end = signs.find((sign) => sign.start < end && end < sign.end)?.start ?? end
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--
    parts.push({ from: from + at, text: text.slice(at, end) })
    at = end
  }
  return parts
}

/** What stands in the rows of an answer that is not there yet, or never came. */
export async function shownOf(texts: TalkTexts, place: { areaId: string; runId: string }, caseKey: Uint8Array | null, shown: Uint8Array | null, events: readonly TalkEventRow[]): Promise<KeptAnswer> {
  const kept: KeptAnswer | null = shown && (await texts.openShown(place, caseKey, shown))
  const answer = await withEvents(texts, place, caseKey, kept ?? NOTHING_SHOWN, events)
  return { ...answer, ...withoutLostSources(answer) }
}

/** The answer after these events. Those whose words nobody can read any more say nothing. */
export async function withEvents(texts: TalkTexts, place: { areaId: string; runId: string }, caseKey: Uint8Array | null, before: KeptAnswer, events: readonly TalkEventRow[]): Promise<KeptAnswer> {
  let answer: ChatAnswer = before
  let steps = before.steps ?? NO_STEPS
  for (const event of events) {
    if (event.type === 'text') {
      const piece = await texts.openPiece(place, caseKey, event.body)
      if (piece) answer = withPiece(answer, piece)
    } else if (event.type === 'source') {
      const source = await texts.openSource(place, caseKey, event.body)
      if (source) answer = withSource(answer, source)
    } else steps = withStep(steps, event, answer.text.length)
  }
  return { text: answer.text, sources: answer.sources, ...(hasSteps(steps) && { steps }) }
}

/** Another beginning of the answer may have had other sources. */
export const withoutLostSources = ({ text, sources }: ChatAnswer): ChatAnswer => ({ text, sources: sources.filter(({ number }) => text.includes(signOf(number))) })
