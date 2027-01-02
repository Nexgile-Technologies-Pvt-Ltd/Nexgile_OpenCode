/** A meeting in an email: the day, the time and the place of an invitation, and who answers it, stand only in a part for calendars, and a person sees them as buttons of the mail program. */
import { answerInWords, type CalendarTime as Time, type Invitation, invitationIn } from '@nexgile/agent-spec/invitations'

export type { Time }
export interface Meeting {
  title: string
  /** As a person writes it: `2027-01-14 10:00 to 11:30 (Europe/Berlin)`. Empty: an answer does not say what it is about. */
  when: string
  where: string
  about: string
  isCancelled: boolean
  /** `Anna Miller (anna@hill.test) does not come.` Empty: nobody answers in it. */
  answer: string
}

const before = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)

/** `2027-01-14`, `2027-01-14 to 2027-01-16`, `2027-01-14 10:00 to 11:30 (UTC)`. */
export function timeInWords(start: Time, end: Time | null): string {
  if (start.time === null) {
    // the end is the day after the last one
    const last = end && end.day > start.day ? before(end.day) : start.day
    return last > start.day ? `${start.day} to ${last}` : start.day
  }
  const zone = ({ zone: name }: Time): string => (name === '' ? '' : ` (${name})`)
  const from = `${start.day} ${start.time}`
  if (!end?.time || (end.day === start.day && end.time === start.time)) return `${from}${zone(start)}`
  const until = `${end.day === start.day ? '' : `${end.day} `}${end.time}${zone(end)}`
  return end.zone === start.zone ? `${from} to ${until}` : `${from}${zone(start)} to ${until}`
}

/** Null: there is none in it, or several ones, which are no invitation. */
export function meetingIn(text: string): Meeting | null {
  const one = invitationIn(text)
  return one && {
    title: one.title, where: one.where, about: one.about, answer: answerOf(one), isCancelled: one.does === 'cancels',
    // of another time that is proposed, this is the one that it was
    when: [one.does === 'proposes' ? one.before : one.when].map((span) => (span === null ? '' : `${timeInWords(span.start, span.end)}${one.isRepeated ? ', and again after that' : ''}`))[0]!,
  }
}
function answerOf(one: Invitation): string {
  const answer = answerInWords(one, ({ start, end }) => timeInWords(start, end))
  return answer === null ? '' : [answer.says, answer.wrote].filter((part) => part !== '').join(' ')
}
/** A message that Outlook has saved says it with its class: https://learn.microsoft.com/en-us/openspecs/exchange_server_protocols/ms-oxocal */
export function answerOfClass(kind: string, [who]: ReadonlyArray<{ name?: string | undefined; address?: string | undefined }>): string {
  const says = /^ipm\.schedule\.meeting\.resp\.(pos|neg|tent)/i.exec(kind)?.[1]?.toLowerCase()
  if (says === undefined) return ''
  const does = { pos: 'accepts', neg: 'declines', tent: 'maybe' } as const
  const one: Invitation = { does: does[says as keyof typeof does], title: '', when: null, before: null, where: '', about: '', comment: '', who: who ? { name: who.name ?? null, address: who.address ?? null } : null, to: null, isRepeated: false, isOneOfSeries: false, isChanged: false }
  return answerOf(one)
}
