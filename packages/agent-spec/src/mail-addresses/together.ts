/** Who has stood together in something that was read, and so knows the address of the others already. */
import { addressesAt, addressIn } from './places.ts'

/** The fields in which a system says who sees a mail or comes to an event. Who got a hidden copy is not among them: nobody else has seen them. */
const SEEN = new Set(['from', 'sender', 'to', 'cc', 'torecipients', 'ccrecipients', 'recipients', 'replyto', 'organizer', 'organiser', 'guests', 'attendees', 'participants'])
const isSeen = (name: string): boolean => SEEN.has(name.replace(/[^\p{L}]/gu, '').toLowerCase())

/**
 * Of each mail and each event in a value, everybody whom the others see in it. Two mails of one list are two groups, and a list of customers is none: nobody
 * who stands in it knows the next one.
 */
export function togetherIn(value: unknown): string[][] {
  const groups: string[][] = []
  const look = (one: unknown): void => {
    if (Array.isArray(one)) one.forEach(look)
    else if (typeof one === 'object' && one !== null) {
      const fields = Object.entries(one)
      const group = new Set(fields.filter(([name]) => isSeen(name)).flatMap(([, each]) => (typeof each === 'string' && addressIn(each) !== null ? [addressIn(each)!] : addressesAt(each).map(({ address }) => address))))
      if (group.size > 1) groups.push([...group])
      fields.forEach(([, each]) => look(each))
    }
  }
  look(value)
  return groups
}
