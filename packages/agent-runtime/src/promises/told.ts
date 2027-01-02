import type { WantedKind } from '@nexgile/agent-spec/set-days'
import type { PromisedBefore } from '../store/promises.ts'

const WILL: Readonly<Record<WantedKind, string>> = { answer: 'somebody calls or writes to them', money: 'they get money', send: 'something is sent to them', do: 'something is done for them', offer: 'an offer holds' }
const WANT: Readonly<Record<WantedKind, string>> = { answer: 'they want an answer', money: 'they want money', send: 'they want something sent to them', do: 'they want something done', offer: 'what they offer holds' }

/** What was promised before, or is wanted by a day, and the day it is where the area is. */
export type PromisedInWork = {
  promised: PromisedBefore[]
  today: string
}

const DAY_MS = 86_400_000
/** Without this an agent counts the days itself, and wrongly. */
function awayFrom(day: string, today: string): string {
  const days = Math.round((Date.parse(day) - Date.parse(today)) / DAY_MS)
  return days < 0 ? 'that day is over' : days === 0 ? 'that is today' : days === 1 ? 'that is tomorrow' : `that is in ${days} days`
}
const placeOf = (isHere: boolean): string => (isHere ? 'In this case' : 'In another case of the same person')

/** What an agent hears before its work, or with the letter it has read. In no word of the letter that promised it. */
export function promisesForAgent(promised: readonly PromisedBefore[], today: string): string {
  const [ours, theirs] = [promised.filter(({ fromThem }) => !fromThem), promised.filter(({ fromThem }) => fromThem)]
  return [...(ours.length > 0 ? [ofOurs(ours, today)] : []), ...(theirs.length > 0 ? [ofTheirs(theirs, today)] : [])].join('\n\n')
}
function ofOurs(promised: readonly PromisedBefore[], today: string): string {
  const lines = promised.map(({ what, dueOn, saysDay, isHere }) => `- ${placeOf(isHere)}: ${WILL[what]}${saysDay ? ` by ${dueOn}` : ', without a day'}${dueOn < today ? '. That day is over' : ''}.`)
  return (
    `This company has promised something to the person whose matter you work on, and as far as is known here nothing was done for it since:\n${lines.join('\n')}\n` +
    'Do not say that it was done, unless an answer of a tool says so. When you write to this person, do not promise the same again as if nobody had said it before. When its day is over, say sorry for that in one sentence. What you can do for it with your tools, do.'
  )
}
/** Whether somebody may set a day, and what it means by law, is nothing that an agent says. */
function ofTheirs(wanted: readonly PromisedBefore[], today: string): string {
  const lines = wanted.map(({ what, dueOn, isHere, isLast }) => `- ${placeOf(isHere)}: ${WANT[what]} ${what === 'offer' ? 'until' : 'by'} ${dueOn}, and ${awayFrom(dueOn, today)}.${isLast ? ' They say what happens otherwise.' : ''}`)
  return (
    `The person whose matter you work on has set a day, and as far as is known here nobody has done since what they want:\n${lines.join('\n')}\n` +
    'Work so that it can be done before that day. Whoever has to agree sees the day too. What cannot be done by then, say so in your answer or your result, so that a person knows it in time. ' +
    'Do not agree to the day, do not ask for more time and do not say what happens when it is over, unless your instructions say so.'
  )
}
