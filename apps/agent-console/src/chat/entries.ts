/** In which order an answer stands on the page: what it said before it asked a person, the card for them, and what it said afterwards. */
import type { Times } from '../runs/times.ts'
import { type AnswerMessage, type Message, type Part, partsOf, type PersonMessage, textOf } from './talk.ts'

type Asked = Part<'approval'> | Part<'question'>
export type Block = { kind: 'text'; text: string; /** Where it begins in the text of the whole answer. */ from: number } | { kind: 'card'; asked: Asked }

/** What stands on the page as one message. */
export type Entry =
  | { key: string; by: 'person'; message: PersonMessage }
  | {
      key: string
      by: 'agent'
      message: AnswerMessage
      blocks: Block[]
      /** Of an answer that came in several pieces, because the person went on talking while it waited. */
      isFirst: boolean
      isLast: boolean
    }

/** What an answer asks for at the same place of its text stands before the cut, unless it was asked after something of it was over. */
function isBehindCut(one: Asked, all: readonly Asked[]): boolean {
  return all.some(({ from, endedAt }) => from === one.from && endedAt !== null && endedAt <= one.at)
}

/** The pieces of one answer, each with the message of the person behind which it stands. */
function piecesOf(message: AnswerMessage): Array<{ after: number; blocks: Block[] }> {
  const text = textOf(message)
  const asked: Asked[] = [...partsOf(message, 'approval'), ...partsOf(message, 'question')].map((one) => ({ ...one, from: Math.min(one.from, text.length) })).sort((a, b) => a.from - b.from || a.at.localeCompare(b.at))
  const cuts = message.later.map(({ from, after }) => ({ from: Math.min(from, text.length), after }))
  const pieceOf = (one: Asked): number => cuts.filter(({ from }) => one.from > from || (one.from === from && isBehindCut(one, asked))).length
  return [{ from: 0, after: message.turn }, ...cuts].map(({ from, after }, index) => {
    const blocks: Block[] = []
    let at = from
    const say = (until: number): void => {
      const piece = text.slice(at, until)
      const words = piece.trim()
      if (words !== '') blocks.push({ kind: 'text', text: words, from: at + piece.length - piece.trimStart().length })
      at = Math.max(at, until)
    }
    for (const one of asked.filter((other) => pieceOf(other) === index)) {
      say(one.from)
      blocks.push({ kind: 'card', asked: one })
    }
    say(cuts[index]?.from ?? text.length)
    return { after, blocks }
  })
}

export function entriesOf(messages: readonly Message[]): Entry[] {
  const behind = new Map<number, Entry[]>()
  const turns = new Set(messages.map(({ turn }) => turn))
  const entries: Entry[] = []
  for (const message of messages) {
    if (message.role === 'person') {
      entries.push({ key: `${message.number}`, by: 'person', message })
      continue
    }
    // a newer Runtime may have messages of others: this page cannot show them, and shows the rest
    if (message.role !== 'agent') continue
    const pieces = piecesOf(message)
    for (const [index, { after, blocks }] of pieces.entries()) {
      const entry: Entry = { key: `${message.number}/${index}`, by: 'agent', message, blocks, isFirst: index === 0, isLast: index === pieces.length - 1 }
      if (index === 0) entries.push(entry)
      // the later message is on no page that is here: what came behind it stays with the answer
      else if (!turns.has(after)) entries.push(entry)
      else behind.set(after, [...(behind.get(after) ?? []), entry])
    }
    entries.push(...(behind.get(message.turn) ?? []))
    behind.delete(message.turn)
  }
  return entries
}

/**
 * Above which entries their day stands, by key: where it is another one than before, and above the first one when it is not of today. So in a conversation of one day nothing stands there
 * on that day. A piece of an answer that came behind a later message stands with that one, and says no day of its own.
 */
export function daysAbove(entries: readonly Entry[], { day }: Pick<Times, 'day'>, now: number): ReadonlyMap<string, string> {
  const days = new Map<string, string>()
  let before = day(new Date(now).toISOString())
  for (const entry of entries) {
    if (entry.by === 'agent' && !entry.isFirst) continue
    const its = day(entry.message.at)
    if (its !== before) days.set(entry.key, its)
    before = its
  }
  return days
}
