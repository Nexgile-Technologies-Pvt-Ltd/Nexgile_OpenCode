/**
 * All words of the emails. An email says that something waits, until when, and where. It never says what: no title, no amount, no name, and
 * no button that decides. Whoever reads a mailbox learns nothing about the case.
 *
 * Only an email about the business map names what has changed: an entry, a column, a workflow. They are of the company's systems and of no case.
 */
import type { FindingRow, NoticeAbout, NoticeKind, SourceLookRow } from '../../store/index.ts'
import { reasonOfFinding } from '../../watch/words.ts'

export interface Line {
  about: NoticeAbout
  kind: NoticeKind
  /** When it is over, or when the stand-in is asked. Null: it does not end by itself. */
  until: Date | null
  link: string
  /** The entries whose source has changed. */
  entries?: ReadonlyArray<Pick<FindingRow, 'title' | 'entry' | 'state' | 'changes' | 'kind' | 'until' | 'usedBy'>>
  /** How many approved documents have a new version. */
  pages?: number
  /** The source at which nobody can look. */
  look?: Pick<SourceLookRow, 'kind' | 'source' | 'unseenSince'>
}

/** An email with hundreds of links is read by nobody. */
export const MOST_LINES = 20

const THING: Record<NoticeAbout, string> = { approval: 'an approval', question: 'a question', stop: 'a stop', map: 'the business map', page: 'approved documents' }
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
  changed: thing => thing === THING.page ? 'Approved documents have a new version. No agent decides with them until you have looked at it and approved it.' : 'The sources of these entries of the business map are not as they were when the entries were approved. Say whether each one is still right, or have it changed.',
  no_look: () => 'Nobody could look at a source of the business map for days, so nobody notices when an entry that rests on it is not right any more.',
}

/** What the subject says about one thing that does not wait for an answer. */
const SUBJECTS: Partial<Record<NoticeKind, (thing: string) => string>> = {
  still_stopped: thing => `${thing} still holds`,
  not_done: thing => `${thing} led to nothing`,
  changed: thing => (thing === THING.page ? 'approved documents need you' : 'entries of the business map need you'),
  no_look: () => 'nobody can look at a source of the business map',
}
const SOURCES: Record<SourceLookRow['kind'], string> = { database: 'the database', service: 'the service', document: 'the document' }
const MOST_USERS = 3

/** What is not used any more comes first, then what is used for some more days. */
function entriesOf(entries: NonNullable<Line['entries']>, when: Intl.DateTimeFormat): string[] {
  const shown = entries.toSorted((a, b) => Number(a.state !== 'stopped') - Number(b.state !== 'stopped')).slice(0, MOST_LINES)
  const lineOf = ({ title, entry, changes, kind, until, state, usedBy: { workflows, agents } }: (typeof entries)[number]) => {
    const [by, names] = workflows.length > 0 ? ['workflows', workflows] : ['agents', agents]
    const users = names.length === 0 ? '' : ` Used by the ${names.length === 1 ? by.slice(0, -1) : by} ${names.slice(0, MOST_USERS).map(one => `"${one.title}"`).join(', ')}${names.length > MOST_USERS ? ` and ${names.length - MOST_USERS} more` : ''}.`
    return `- "${title}" (${entry}): ${reasonOfFinding({ changes, kind, until, state })}${users}`
  }
  const lines: string[] = []
  for (const [state, group] of Map.groupBy(shown, ({ state, until }) => (state === 'stopped' ? 'Not used any more:' : `Used until ${when.format(until!)}, and not after it without your word:`))) lines.push('', state, ...group.map(lineOf))
  if (entries.length > shown.length) lines.push('', `And ${entries.length - shown.length} more.`)
  return lines.length > 0 ? [...lines, ''] : []
}

export function mailText(input: { area: { name: string; timeZone: string }; lines: ReadonlyArray<Line>; hasMore: boolean; inbox: string }): { subject: string; text: string } {
  const { area, lines, hasMore, inbox } = input
  const when = new Intl.DateTimeFormat('en-GB', { timeZone: area.timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
  const sentence = (line: Line) => WORDS[line.kind](THING[line.about])
  const inFull = (line: Line) => [
    sentence(line),
    ...(line.look ? [`${upper(SOURCES[line.look.kind])} "${line.look.source}", not seen since ${when.format(line.look.unseenSince)}`] : []),
    ...(line.pages === undefined ? [] : [`${line.pages} ${line.pages === 1 ? 'document' : 'documents'}`]),
    ...entriesOf(line.entries ?? [], when),
  ]
  // the name of an area is one that an administrator wrote, and a subject is one line
  const name = area.name.replace(/\s+/g, ' ').trim()
  const subject = hasMore ? `${name}: more than ${lines.length} things wait` : lines.length === 1 ? `${name}: ${(SUBJECTS[lines[0]!.kind] ?? (thing => `${thing} waits`))(THING[lines[0]!.about])}` : `${name}: ${lines.length} things wait`
  const shown = lines.map(line => [...inFull(line), ...(line.until === null ? [] : [`Until ${when.format(line.until)}`]), line.link].join('\n'))
  if (hasMore) shown.push('More is in your inbox.')
  return { subject, text: `${shown.join('\n\n')}\n\nEverything that waits for you: ${inbox}\n\nThis email was sent by a program. Answers to it are not read.\n` }
}
