/** On a card in a chat program: the day by which a letter wants something in this matter (docs/agents/promises.md). */
import type { WantedInCase } from '../../runs/wanted.ts'
import type { AskCard } from '@nexgile/agent-runtime/channels'
import type { CardWriter } from './values.ts'

export function wantedOnCard(wanted: WantedInCase | null, writer: CardWriter): AskCard['rows'] {
  if (wanted === null) return []
  const on = writer.day(wanted.day)
  const day = wanted.isOver ? writer.say('wanted_over', { day: on }) : on
  return [{ name: writer.say(`wanted_${wanted.what}`), value: wanted.file === null ? day : writer.say('wanted_in_file', { day }) }]
}
/** Another day is another card. */
export const aboutWanted = (wanted: Pick<WantedInCase, 'what' | 'day'> | null): string[] => (wanted === null ? [] : [wanted.what, wanted.day])
