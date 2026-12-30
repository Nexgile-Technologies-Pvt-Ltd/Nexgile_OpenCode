import type { ChatAnswer } from '../agent-step/index.ts'

const SAYS = {
  hurts: '[This message was handed to a person and is left out here.]',
  off_topic: '[This message was about something else than your topics and is left out here.]',
  no_sense: '[This message said nothing and is left out here.]',
} as const

/** In the place of a message that the agent has not heard, because the area has answered it itself (SAF-4, GRD-5). Null: it has heard it. */
export const leftOutFor = (answer: Pick<ChatAnswer, 'by' | 'why'> | null | undefined): string | null => (answer?.by === 'area' ? SAYS[answer.why ?? 'hurts'] : null)
