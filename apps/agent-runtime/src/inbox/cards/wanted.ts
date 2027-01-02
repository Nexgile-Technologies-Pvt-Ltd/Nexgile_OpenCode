/** On a card in a chat program: the day by which a letter wants something in this matter (docs/agents/promises.md). */
import type { WantedDay } from '../../runs/wanted.ts'
import type { AskCard } from '@nexgile/agent-runtime/channels'
import type { CardWriter } from './values.ts'

export function wantedOnCard(wanted: WantedDay | null, writer: CardWriter): AskCard['rows'] {
  if (wanted === null) return []
  const day = writer.day(wanted.day)
  return [{ name: writer.say(`wanted_${wanted.what}`), value: wanted.isOver ? writer.say('wanted_over', { day }) : day }]
}
/** Another day is another card. */
export const aboutWanted = (wanted: WantedDay | null): string[] => (wanted === null ? [] : [wanted.what, wanted.day])
