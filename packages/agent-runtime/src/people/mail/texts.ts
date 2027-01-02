/**
 * All words of the emails. An email says that something waits, until when, and where. It never says what: no title, no amount, no name, and
 * no button that decides. Whoever reads a mailbox learns nothing about the case, unless a package has words of its own for the email and the
 * area allows the kinds of values that stand in them (`own`).
 *
 * Only an email about the business map names what has changed, or what an answer rested on: an entry, a column, a workflow. They are of the company's
 * systems and of no case.
 */
import type { DesignedWords } from '@nexgile/agent-spec/mail-designs'
import type { BaseNeed, FindingRow, NoticeAbout, NoticeKind, NotRightRow, PageNeed, SourceLookRow } from '../../store/index.ts'
import { firstWords, testSentence } from '../../for-tests/index.ts'
import { reasonOfFinding, usersOf } from '../../watch/words.ts'

export interface Line {
  about: NoticeAbout
  kind: NoticeKind
  /** When it is over, or when the stand-in is asked. Null: it does not end by itself. */
  until: Date | null
  link: string
  /** The day by which somebody wants something in this matter. Nothing else of it stands in an email. */
  wantedBy?: string
  /** Of `nobody`: enough people can answer it, and no email reaches them. */
  isUnreached?: boolean
  /** The words of the package. */
  own?: { subject: string; text: string }
  /** The entries whose source has changed. */
  entries?: ReadonlyArray<Pick<FindingRow, 'title' | 'entry' | 'state' | 'changes' | 'kind' | 'until' | 'usedBy'>>
  /** The numbers and tables about which people said that an answer was not right. */
  answers?: ReadonlyArray<Pick<NotRightRow, 'title' | 'entry' | 'times'>>
  /** What each of the approved documents needs its owner for. */
  pages?: readonly PageNeed[]
  /** What a knowledge base needs its owner for. `worse`: since its last change, fewer of its known questions find the right part. `worse_model`: since another model for the meaning works. `away`: one of its websites could not be read again and again. */
  base?: BaseNeed | 'worse' | 'worse_model' | 'away'
  /** The source at which nobody can look. */
  look?: Pick<SourceLookRow, 'kind' | 'source' | 'unseenSince'>
}

/** An email with hundreds of links is read by nobody. */
export const MOST_LINES = 20

const THING: Record<NoticeAbout, string> = { approval: 'an approval', question: 'a question', stop: 'a stop', map: 'the business map', page: 'approved documents', harm: 'a text', base: 'a knowledge base', round: 'the judging that you started', case_set: 'the tests that you asked for', start_list: 'your start list' }
const upper = (text: string): string => text[0]!.toUpperCase() + text.slice(1)

const CHANGED = 'The sources of these entries of the business map are not as they were when the entries were approved. Say whether each one is still right, or have it changed.'
const LAST_DAY = 'The last day of these entries of the business map is near, or it is over. Nobody can say here that they are still right: have a new version of the package made that names a later day.'
const PAGES: ReadonlyArray<readonly [PageNeed, string]> = [
  ['newer', 'Approved documents have a new version. No agent decides with them until you have looked at it and approved it.'],
  ['over', 'The last day of approved documents is over, so no agent decides with them any more. Approve them again if they still hold, or withdraw them.'],
  ['ends', 'The last day of approved documents is near. After it no agent decides with them. Approve them for longer if they still hold.'],
]
const HARM = 'A text came in that can hurt somebody, or that says that somebody may hurt themselves. Look at it now, and help if somebody needs it.'
const HARM_IN_TESTS = 'It came into an area for tests. Look at it all the same: whoever wrote it may mean it.'
const BASES: Record<NonNullable<Line['base']>, string> = {
  waits: 'A knowledge base has a new version. Until you approve it, agents go on with the one before.',
  over: 'The last day of the approval of a knowledge base is over, so no agent decides by it any more. Approve its version again if it still holds.',
  ends: 'The last day of the approval of a knowledge base is near. After it no agent decides by it. Approve its version for longer if it still holds.',
  away: 'A website that a knowledge base reads by itself could not be read two times one after the other. What was read before still answers. Look at what the site says, and change the source, or pause it.',
  worse: 'A knowledge base finds less than before. Since its last change, some of the questions whose answer is known do not find it any more. Look at which ones, and repair the documents or go back to the version before.',
  worse_model: 'A knowledge base finds less than before. Another model compares the meaning of its texts now, and some of the questions whose answer is known do not find it any more. Look at which ones, and change how the base is searched, or ask whoever runs this for the model before.',
}
const WORDS: Record<NoticeKind, (thing: string) => string> = {
  asked: thing => (thing === THING.harm ? HARM : thing === THING.stop ? 'Runs are stopped until you decide. Let them go on, or end them.' : `${upper(thing)} waits for you.`),
  remind: thing => `${upper(thing)} still waits for you. Half of the time is over.`,
  stand_in: thing => `${upper(thing)} waits for you as a stand-in.`,
  answered: () => 'Your question was answered. The approval still waits for you.',
  nobody: thing => `${upper(thing)} waits, and too few people who can answer it are here. Give somebody the role, or it ends without an answer.`,
  still_stopped: () => 'A stop still holds after one day. Let it go on, or leave it as it is.',
  cases_end: () => 'Cases wait at a stop, and the time of the first one is over within a day. Then it ends, and nobody does its work. Look at them: give them more time, let them go on, or say that somebody has done them by hand.',
  not_done: () => 'What you approved was not done. Its page says why.',
  nobody_else: thing => `${upper(thing)} was not answered in time, and no other person stands in. Give somebody the role, or it ends without an answer.`,
  changed: () => CHANGED,
  no_look: () => 'Nobody could look at a source of the business map for days, so nobody notices when an entry that rests on it is not right any more.',
  not_right: () => 'Somebody said that an answer with these entries of the business map was not right. Look at what was wrong about it, and have the meaning of the entry changed if it is not what people mean.',
  over: thing => `${upper(thing)} is over. Its page shows what came of it.`,
}

/** What the subject says about one thing that does not wait for an answer. */
const SUBJECTS: Partial<Record<NoticeKind, (thing: string) => string>> = {
  still_stopped: thing => `${thing} still holds`,
  cases_end: () => 'the time of cases at a stop is over soon',
  not_done: thing => `${thing} led to nothing`,
  changed: thing => (thing === THING.page ? 'approved documents need you' : thing === THING.base ? 'a knowledge base needs you' : 'entries of the business map need you'),
  no_look: () => 'nobody can look at a source of the business map',
  not_right: () => 'an answer was not right',
  over: thing => `${thing} is over`,
}
const SOURCES: Record<SourceLookRow['kind'], string> = { database: 'the database', service: 'the service', document: 'the document' }

/** How many documents there are of each kind, and never which ones. */
const pagesOf = (needs: readonly PageNeed[]): string[] =>
  PAGES.flatMap(([need, words]) => {
    const count = needs.filter((one) => one === need).length
    return count === 0 ? [] : [words, `${count} ${count === 1 ? 'document' : 'documents'}`]
  })

/** What is not used any more comes first, then what is used for some more days. */
function entriesOf(entries: NonNullable<Line['entries']>, when: Intl.DateTimeFormat): string[] {
  const shown = entries.toSorted((a, b) => Number(a.state !== 'stopped') - Number(b.state !== 'stopped')).slice(0, MOST_LINES)
  const lineOf = ({ title, entry, changes, kind, until, state, usedBy }: (typeof entries)[number]) => [`- "${title}" (${entry}):`, reasonOfFinding({ changes, kind, until, state }), usersOf(usedBy)].filter(Boolean).join(' ')
  const headOf = ({ state, kind, until }: (typeof entries)[number]) => {
    if (state === 'stopped') return 'Not used any more:'
    return kind === 'dates' ? 'Used to the end of the last day, and not after it until a new version names a later one:' : `Used until ${when.format(until!)}, and not after it without your word:`
  }
  const lines: string[] = []
  for (const [head, group] of Map.groupBy(shown, headOf)) lines.push('', head, ...group.map(lineOf))
  if (entries.length > shown.length) lines.push('', `And ${entries.length - shown.length} more.`)
  return lines.length > 0 ? [...lines, ''] : []
}

const WRONG = { number: 'the number', time: 'the time', rows: 'the rows' } as const
/** `the number, 2 times, the time, once` */
const timesOf = (times: NotRightRow['times']): string =>
  (['number', 'time', 'rows'] as const).flatMap((one) => (times[one] === 0 ? [] : [`${WRONG[one]} (${times[one] === 1 ? 'once' : `${times[one]} times`})`])).join(', ')
function answersOf(answers: NonNullable<Line['answers']>): string[] {
  if (answers.length === 0) return []
  const lines = answers.slice(0, MOST_LINES).map(({ title, entry, times }) => `- "${title}" (${entry}): ${timesOf(times)}`)
  return ['', ...lines, ...(answers.length > MOST_LINES ? ['', 'And more.'] : []), '']
}

/** Some people answer with "Approved", and wait. */
const byProgram = (to: string | null = null): string => `This email was sent by a program. ${to === null ? 'Nobody reads a reply to it' : `A reply to it goes to ${to}, and decides nothing`}: what you decide, you decide on the page.`

export interface InMail {
  /** `isForTests`: the area is there for tests, and the email says so first. */
  area: { name: string; timeZone: string; isForTests?: boolean }
  /** Who reads an answer by email. Nobody without it. */
  replyTo?: string | null
  lines: ReadonlyArray<Line>
  hasMore: boolean
  inbox: string
}

export function mailText(input: InMail): { subject: string; text: string } {
  const { subject, first, name, shown } = partsOf(input)
  // whoever works in several areas reads here which one it is, also below words of a package that do not say it
  return { subject, text: `${[...first, ...shown].join('\n\n')}\n\nEverything that waits for you in ${name}: ${input.inbox}\n\n${byProgram(input.replyTo)}\n` }
}

/** The same words for a design of the organisation (STP-3). It has one button: to the one thing that waits, or to all of them, and then each has its own address below its words. */
export function wordsOfMail(input: InMail): DesignedWords {
  const { subject, first, name, said, shown } = partsOf(input)
  const only = input.lines.length === 1 && !input.hasMore ? input.lines[0]! : null
  const link = only?.link ?? input.inbox
  return {
    language: 'en', title: subject, paragraphs: [...first, ...(only ? said[0]!.split(/\n{2,}/).filter((part) => part.trim() !== '') : shown)], facts: [], button: { words: only ? 'Open it' : 'Open my inbox', link }, no: null,
    who: [`From ${name}`, byProgram(input.replyTo)], address: { words: 'The button does not work? Open this address:', link },
  }
}

function partsOf({ area, lines, hasMore }: InMail): { subject: string; /** What kind of area it comes from, where that is not for real work. */ first: string[]; name: string; said: string[]; /** With the address of each. */ shown: string[] } {
  const when = new Intl.DateTimeFormat('en-GB', { timeZone: area.timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' })
  const sentence = (line: Line) => {
    if (line.isUnreached) return `${upper(THING[line.about])} waits, and no email reaches enough of the people who can answer it. The page Problems says who they are. Have their address put right, or give somebody else the role. Otherwise it ends without an answer.`
    const dated = line.about === 'map' && line.kind === 'changed' ? (line.entries ?? []).filter(({ kind }) => kind === 'dates').length : 0
    if (dated === 0) return WORDS[line.kind](THING[line.about])
    return dated === line.entries!.length ? LAST_DAY : `${CHANGED} Of others, the last day is near or over: those need a new version of the package that names a later day.`
  }
  const inFull = (line: Line) => [
    ...(line.own ? [...(lines.length > 1 || hasMore ? [line.own.subject] : []), line.own.text, ''] : []),
    ...(line.pages ? pagesOf(line.pages) : line.base ? [BASES[line.base]] : [sentence(line)]),
    ...(line.look ? [`${upper(SOURCES[line.look.kind])} "${line.look.source}", not seen since ${when.format(line.look.unseenSince)}`] : []),
    ...entriesOf(line.entries ?? [], when),
    ...answersOf(line.answers ?? []),
  ]
  // the name of an area is one that an administrator wrote, and a subject is one line
  const name = area.name.replace(/\s+/g, ' ').trim()
  const isUrgent = lines.some(({ about }) => about === 'harm')
  const words = isUrgent ? `${name}: look at a text now, somebody may need help` : hasMore ? `${name}: more than ${lines.length} things wait` : lines.length === 1 ? (lines[0]!.own?.subject ?? `${name}: ${(SUBJECTS[lines[0]!.kind] ?? (thing => `${thing} waits`))(THING[lines[0]!.about])}`) : `${name}: ${lines.length} things wait`
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const said = lines.map(line => [...inFull(line), ...(line.wantedBy === undefined ? [] : [`Somebody waits for it, and has set a day: ${day.format(new Date(`${line.wantedBy}T00:00:00Z`))}`]), ...(line.until === null ? [] : [`Until ${when.format(line.until)}`])].join('\n'))
  const shown = said.map((words, index) => `${words}\n${lines[index]!.link}`)
  if (hasMore) shown.push('More is in your inbox.')
  // whoever wrote a text that can hurt somebody may mean it, wherever they wrote it: no word in the subject says that it can wait
  const first = isUrgent ? (area.isForTests ? [HARM_IN_TESTS] : []) : testSentence(area.isForTests)
  return { subject: firstWords(area.isForTests && !isUrgent, words), first, name, said, shown }
}
