/**
 * All words of the emails. An email says that something waits, until when, and where. It never says what: no title, no amount, no name, and
 * no button that decides. Whoever reads a mailbox learns nothing about the case.
 */
import type { NoticeAbout, NoticeKind } from '../../store/index.ts'

export interface Line {
  about: NoticeAbout
  kind: NoticeKind
  /** When it is over, or when the stand-in is asked. Null: it does not end by itself. */
  until: Date | null
  link: string
}

/** An email with hundreds of links is read by nobody. */
export const MOST_LINES = 20

const THING: Record<NoticeAbout, string> = { approval: 'an approval', question: 'a question', stop: 'a stop' }
const upper = (text: string): string => text[0]!.toUpperCase() + text.slice(1)

const WORDS: Record<NoticeKind, (thing: string) => string> = {
  asked: thing => (thing === THING.stop ? 'Runs are stopped until you decide. Let them go on, or end them.' : `${upper(thing)} waits for you.`),
  remind: thing => `${upper(thing)} still waits for you. Half of the time is over.`,
  stand_in: thing => `${upper(thing)} waits for you as a stand-in.`,
  answered: () => 'Your question was answered. The approval still waits for you.',
  nobody: thing => `${upper(thing)} waits, and too few people can answer it. Give somebody the role, or it ends without an answer.`,
  still_stopped: () => 'A stop still holds after one day. Let it go on, or leave it as it is.',
  not_done: () => 'What you approved was not done. Its page says why.',
  nobody_else: thing => `${upper(thing)} was not answered in time, and no other person stands in. Give somebody the role, or it ends without an answer.`,
}

/** What the subject says about one thing that does not wait for an answer. */
const SUBJECT: Partial<Record<NoticeKind, string>> = { still_stopped: 'still holds', not_done: 'led to nothing' }

export function mailText(input: { area: { name: string; timeZone: string }; lines: ReadonlyArray<Line>; hasMore: boolean; inbox: string }): { subject: string; text: string } {
  const { area, lines, hasMore, inbox } = input
  const when = new Intl.DateTimeFormat('en-GB', { timeZone: area.timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
  const sentence = (line: Line) => WORDS[line.kind](THING[line.about])
  // the name of an area is one that an administrator wrote, and a subject is one line
  const name = area.name.replace(/\s+/g, ' ').trim()
  const subject = hasMore ? `${name}: more than ${lines.length} things wait` : lines.length === 1 ? `${name}: ${THING[lines[0]!.about]} ${SUBJECT[lines[0]!.kind] ?? 'waits'}` : `${name}: ${lines.length} things wait`
  const shown = lines.map(line => [sentence(line), ...(line.until === null ? [] : [`Until ${when.format(line.until)}`]), line.link].join('\n'))
  if (hasMore) shown.push('More is in your inbox.')
  return { subject, text: `${shown.join('\n\n')}\n\nEverything that waits for you: ${inbox}\n\nThis email was sent by a program. Answers to it are not read.\n` }
}
