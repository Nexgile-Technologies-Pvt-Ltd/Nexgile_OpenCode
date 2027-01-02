/** What an agent hears of an answer that a later step sends, when it would not arrive as it is meant (docs/agents/as-it-arrives.md). */
import type { UnfinishedText } from '../contracts/index.ts'
import { howToWriteIt, toldOfMarks, toldOfMessages } from '../gateway/as-it-arrives.ts'

export function arrivesInAnswer(found: readonly UnfinishedText[]): string {
  const marks = [...new Set(found.flatMap(({ kind, written }) => (kind === 'marks' ? [written] : [])))]
  const messages = found.flatMap(({ written, messages: many }) => (many ? [{ many, signs: many.could < many.are ? written.split(' ') : [] }] : []))
  // two steps can send the same
  const lines = new Set([...(marks.length > 0 ? [toldOfMarks('It', marks)] : []), ...messages.map(({ many, signs }) => toldOfMessages('It', many, signs))])
  const how = howToWriteIt({ hasMarks: marks.length > 0, canMark: false, could: Math.max(0, ...messages.map(({ many }) => many.could)) })
  return `A later step sends your answer as it stands, and it would not arrive as you mean it:\n${[...lines].map((line) => `- ${line}`).join('\n')}\n${how === '' ? '' : `${how} `}When it has to go as it is, give the same answer again.`
}
