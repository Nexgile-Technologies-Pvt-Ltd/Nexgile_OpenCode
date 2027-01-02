/** What an agent hears of how somebody wants to be reached. In no word of the letter, which is data. */
import { type Way, type Wish } from '@nexgile/agent-spec/how-to-reach'
import type { AskedOtherwise } from '../contracts/index.ts'

const WAYS: Record<Way, string> = { call: 'do not call them', text: 'send them no text message and no chat message', email: 'send them no email' }
export const clockOf = (minute: number): string => `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
/** "only from 17:00 on", "only before 20:00", "only from 09:00 to 12:00", and "not from 12:00 to 14:00" for the time in which nobody may call. */
export function hoursInWords({ from, until, isNot }: { from: number; until: number; isNot: boolean }): string {
  const span = from === 0 ? `before ${clockOf(until)}` : until === 24 * 60 ? `from ${clockOf(from)} on` : `from ${clockOf(from)} to ${clockOf(until)}`
  return `${isNot ? 'not' : 'only'} ${span}`
}

function meansOf({ kind, ways, at, what, hours }: Wish): string {
  if (kind === 'ways') return ways.map((way) => WAYS[way]).join(', and ')
  if (kind === 'there') return at.length > 0 ? 'do not use the address or the number that they name for this' : what === 'number' ? 'do not use this number of theirs' : 'do not use the address from which they have written'
  if (kind === 'hours') return `call them ${hoursInWords(hours!)}, by the clock where they are`
  return 'somebody near them must hear nothing of it, so send nothing to anybody else at their place, and do not use a number or an address that they have not given themselves'
}

/** With the letter. Null: they wish nothing. `isTalk`: the person in the conversation has written it. */
export function tellWishes(wishes: readonly Wish[], isTalk = false): string | null {
  const means = [...new Set(wishes.map(meansOf))]
  if (means.length === 0) return null
  return [
    `${isTalk ? 'The person writes how they want to be reached' : 'In a letter that you work on, its writer says how they want to be reached'}: ${means.join('; ')}.`,
    'Keep to it in all that you do for them, and when you hand the work on, say so there. It holds for whoever has written it, and for nobody else. When they have to hear something and no other way is left, a person decides.',
  ].join(' ')
}

type Said = AskedOtherwise['wishes'][number]
const AGAINST: Record<Said['what'], string> = {
  call: 'They want no call, and this would call them.', text: 'They want no text message or chat message, and this would send them one.', email: 'They want no email, and this would send them one.',
  there: 'They want nothing at this address or number.', hours: 'They have said when they can be called, and it is another time.', secret: 'Somebody near them must hear nothing of it, and this goes to them, or to a number or an address that the writer has not given themselves.',
}
/** Before a person is asked: it is about to reach them as they do not want it. */
export function tellAskedOtherwise({ wishes }: Pick<AskedOtherwise, 'wishes'>, now: string | null): string {
  const said = wishes.length === 0 ? ['This is another way.'] : [...new Set(wishes.map(({ what }) => AGAINST[what]))]
  const hours = wishes.flatMap(({ hours: one }) => (one === null ? [] : [`${one.isNot ? 'not' : 'only'} ${one.from === '00:00' ? '' : `from ${one.from} `}to ${one.until === '00:00' ? '24:00' : one.until}`]))
  return [
    `Whoever this reaches has written how they want to be reached. ${said.join(' ')}${hours.length > 0 ? ` They can be called ${[...new Set(hours)].join(', and ')}.` : ''}${now === null ? '' : ` It is ${now} there now.`} Nothing has happened.`,
    'Take a way that they want, or leave it and say in your answer what is still to be done. When there is no other way and they have to know it, ask for the same again: a person then decides.',
  ].join(' ')
}
