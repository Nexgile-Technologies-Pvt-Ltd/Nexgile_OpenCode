import type { PromiseKind } from '@nexgile/agent-spec/promises'
import type { PromisedBefore } from '../store/promises.ts'

const WILL: Readonly<Record<PromiseKind, string>> = { answer: 'somebody calls or writes to them', money: 'they get money', send: 'something is sent to them', do: 'something is done for them' }

/** What was promised before, and the day it is where the area is. */
export type PromisedInWork = {
  promised: PromisedBefore[]
  today: string
}

/** What an agent hears before its work, or with the letter it has read. In no word of the letter that promised it. */
export function promisesForAgent(promised: readonly PromisedBefore[], today: string): string {
  const lines = promised.map(({ what, dueOn, saysDay, isHere }) => `- ${isHere ? 'In this case' : 'In another case of the same person'}: ${WILL[what]}${saysDay ? ` by ${dueOn}` : ', without a day'}${dueOn < today ? '. That day is over' : ''}.`)
  return (
    `This company has promised something to the person whose matter you work on, and as far as is known here nothing was done for it since:\n${lines.join('\n')}\n` +
    'Do not say that it was done, unless an answer of a tool says so. When you write to this person, do not promise the same again as if nobody had said it before. When its day is over, say sorry for that in one sentence. What you can do for it with your tools, do.'
  )
}
