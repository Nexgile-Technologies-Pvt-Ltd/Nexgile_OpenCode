/** The title of a conversation, made from its first message by a program. */
import { startOf } from '@nexgile/agent-spec/cut'
import { signsIn } from '../content-checks/signs.ts'

const LONGEST = 60
/** What begins a line in Markdown and says nothing: `# `, `- `, `> `, `1. `. */
const BEFORE = /^(?:[#>*+-]+|\d{1,3}[.)])[ \t]+/
/** A greeting alone is no title when more follows it. */
const GREETING = /^(?:hi|hello|hey|good (?:morning|afternoon|evening|day)|dear [\p{L} .]{1,30}|hallo|guten (?:morgen|tag|abend)|liebe[rs]? [\p{L} .]{1,30}|moin|servus)(?: (?:there|all|zusammen))?[ ]?[,.!]*$/iu

/** The first line that says something, at most 60 characters, cut behind a word and never inside the sign of a hidden value. Empty: there is none. */
export function titleOf(message: string): string {
  const lines = message.split(/\r?\n/).map((line) => line.replace(BEFORE, '').replace(/\s+/g, ' ').trim()).filter((line) => /[\p{L}\p{N}]/u.test(line))
  const line = lines.find((one) => !GREETING.test(one)) ?? lines[0] ?? ''
  if ([...line].length <= LONGEST) return line
  const letters = [...line].slice(0, LONGEST).join('')
  const signs = signsIn(line)
  /** The same place, or the beginning of the sign in which it is. */
  const outside = (at: number): number => signs.find(({ start, end }) => start < at && at < end)?.start ?? at
  const whole = startOf(line, outside(letters.length))
  const space = whole.length < letters.length ? whole.length : outside(whole.lastIndexOf(' '))
  // a word that is longer than half of the title is cut in the middle, as in a language without spaces
  return `${(space > LONGEST / 2 ? whole.slice(0, space) : whole).replace(/[\s,;:.–-]+$/, '')}…`
}

/** Of a message without any letter or number, such as “?” or a thumb: its first line as it stands, because that is all that the person has said. */
export function signsOnly(message: string): string {
  const line = message.split(/\r?\n/).map((one) => one.replace(/\s+/g, ' ').trim()).find((one) => one !== '') ?? ''
  return [...line].slice(0, LONGEST).join('')
}
