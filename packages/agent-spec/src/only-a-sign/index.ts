/**
 * Somebody has pressed a sign below a letter of ours, such as 👍, and has written no word (docs/agents/only-a-sign.md). A mail program sends the sign as a mail of its own, and a telephone as a text message
 * in which our own message stands between quotation marks. Without a model. Pure.
 */
import { asksSomething, saysOnlyThanks } from '../only-thanks/index.ts'
import { ASKS_FOR, BY_MAIL_PROGRAM, COURTESY, EMOJI, FRAMES, NAMED, type SaysOfSign, saysOf, TO_YOUR_MESSAGE } from './words.ts'

export { tellSigns } from './told.ts'
export type { SaysOfSign } from './words.ts'

export interface PressedSign {
  /** As they were pressed. Empty: the program says only that there was one. */
  signs: readonly string[]
  says: SaysOfSign
  /** Whoever has pressed it has taken it away again. */
  isTakenBack: boolean
  /** The message below which it was pressed, as far as it came along. Nobody has written it now. Null: nothing of it came. `isCut`: it goes on, and the rest is not here. */
  below: { text: string; isCut: boolean } | null
}

/** A text message has at most 1,600 signs, and an iPhone repeats a longer one as well. */
const MOST = 12_000
/** Words around a message are few. */
const MOST_AROUND = 90
const MOST_SIGNS = 12

const SIGNS = new RegExp(`^(?:${EMOJI}\\s*)+$`, 'u')
const ONE = new RegExp(EMOJI, 'gu')
/** Phones put signs of no width around what they quote. */
const UNSEEN = /[\u200A\u200B\u200C\u200E\u200F\u2060\u2066-\u2069\u202A-\u202E\uFEFF]/gu
const OPENS = '“„«"'
const CLOSES = '”“»"'
const QUOTE = new RegExp(`^([^${OPENS}\\n]{0,${MOST_AROUND}})[${OPENS}]\\s?([^]*?)\\s?[${CLOSES}]([^${CLOSES}\\n]{0,${MOST_AROUND}})$`, 'u')
/** German names one of its buttons in quotation marks of its own. */
const NAMED_LIKE = /[“„"«]\s?(gefällt mir(?: nicht)?|mi piace|j['’]aime|me gusta|haha)\s?[“”"»]/giu

/** Our own words for it, in the place of the text of a mail. */
const OURS = /^\[(?:a sign without a word|taken back: ([^\]\n]{1,80}))\]$/u
export const wordsOfSign = ({ signs, isTakenBack }: Pick<PressedSign, 'signs' | 'isTakenBack'>): string =>
  signs.length === 0 ? '[a sign without a word]' : isTakenBack ? `[taken back: ${signs.join(' ')}]` : signs.join(' ')

/** © and ™ stand beside names, and no keyboard for signs has them. A whole page of signs is a text of somebody. */
function signsIn(text: string): string[] {
  const signs = text.length <= MOST_AROUND * 2 && SIGNS.test(text) && !/[©®™]/u.test(text) ? (text.match(ONE) ?? []) : []
  return signs.length <= MOST_SIGNS ? signs : []
}
const pressed = (signs: readonly string[], more: Partial<PressedSign> = {}): PressedSign => ({ signs, says: saysOf(signs), isTakenBack: false, below: null, ...more })
const fold = (words: string): string => words.toLowerCase().replaceAll('’', "'").replace(/\s*:\s*(?=…|$)/gu, ' ').replace(/\s+/gu, ' ').trim().replace(/\.$/u, '')

/** What a telephone writes around the message of another one. `around`: with `…` in the place of the message. */
function framedBy(around: string, below: PressedSign['below']): PressedSign | null {
  const [sign = null] = around.match(ONE) ?? []
  const frame = fold(sign === null ? around : around.replace(sign, () => ' <sign> '))
  for (const { around: six, withSign, takenBack } of FRAMES) {
    const own = six.find(([words]) => words.test(frame))
    if (own) return pressed([own[1]], { below })
    if (sign !== null && withSign.some((words) => words.test(frame))) return pressed([sign], { below })
    const gone = takenBack.find(([words]) => words.test(frame))
    const was = gone && (gone[1] ?? sign)
    if (was) return pressed([was], { below, isTakenBack: true })
  }
  return null
}
const THING = FRAMES.map(({ thing }) => new RegExp(`(?<=^|\\s)${thing}(?=\\s|$)`, 'iu'))

/** Null: it is a text of somebody, whatever signs stand in it. */
export function signIn(text: string): PressedSign | null {
  if (text.length > MOST) return null
  const said = text.replace(UNSEEN, '').replace(/\r\n?/gu, '\n').trim()
  if (said === '') return null
  const alone = signsIn(said)
  if (alone.length > 0) return pressed(alone)
  const ours = OURS.exec(said)
  if (ours) return pressed(ours[1] === undefined ? [] : signsIn(ours[1]), { isTakenBack: ours[1] !== undefined })

  const named = said.replace(NAMED_LIKE, '$1')
  const quote = QUOTE.exec(named)
  if (quote) {
    const [, before, below, behind] = quote as unknown as [string, string, string, string]
    const found = framedBy(`${before} … ${behind}`, { text: below.trim(), isCut: /(?:…|\.\.\.)$/u.test(below.trim()) })
    if (found) return found
  }
  if (named.length <= MOST_AROUND && !named.includes('\n')) {
    for (const thing of THING) {
      const found = thing.test(named) ? framedBy(named.replace(thing, '…'), null) : null
      if (found) return found
    }
  }
  return ofMailProgram(said)
}

const IN_ONE_LINE = new RegExp(`^(${EMOJI})[ \\t]+(?=[^\\n]*$)`, 'u')
/** A mail of its own for a sign: the sign in a line, and below it who has pressed it. */
function ofMailProgram(said: string): PressedSign | null {
  // a list of mails shows both in one line
  const lines = said.replace(IN_ONE_LINE, '$1\n').split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !/^[-_=*─]{3,}$/u.test(line))
  if (lines.length === 0) return null
  if (lines.length === 2 && BY_MAIL_PROGRAM.test(lines[1]!)) {
    const signs = signsIn(lines[0]!)
    return signs.length === 0 ? null : pressed(signs)
  }
  if (lines.length > 2) return null
  // the sign stands before it: as a name, as a picture with a name, or as itself
  const [whole] = [lines.join(' ')]
  const [, name, rest] = /^\[(?:image: )?([^\]\n]{1,40})\](?: ?\([^()\s]*\))? *([^]+)$/u.exec(whole) ?? [, null, whole]
  const sign = new RegExp(`^(${EMOJI})\\s*([^]+)$`, 'u').exec(rest!)
  if (!TO_YOUR_MESSAGE.test(sign ? sign[2]! : rest!)) return null
  const known = sign?.[1] ?? (name === null ? null : (signsIn(name!)[0] ?? NAMED[name!.toLowerCase()] ?? null))
  return known === null ? pressed([]) : pressed([known])
}

/** Fields in which somebody says something. A table can have ✅ in another one, and nobody has pressed it below a message. */
const SAID_IN = /(?:^|_|[a-z])(?:text|body|content|message|comment|reply|answer|sms|letter|words|about|snippet|preview|(?:e_?)?mail)$/iu
/** Somebody has typed it, and their name or the line of their telephone stands below it. */
function signAboveName(text: string): PressedSign | null {
  const [, first = '', rest = ''] = /^\s*([^\n]{1,80})\n([^]+)$/u.exec(text) ?? []
  const signs = signsIn(first.trim())
  return signs.length > 0 && saysOnlyThanks(`Thanks!\n${rest}`) ? pressed(signs) : null
}
/** What a field of the input of an agent holds. Null: no sign that somebody has pressed. */
export function signInField(name: string, value: string): PressedSign | null {
  const sign = signIn(value) ?? (SAID_IN.test(name) ? signAboveName(value) : null)
  return sign === null || SAID_IN.test(name) || sign.below !== null || !SIGNS.test(value.trim()) ? sign : null
}

/** Whether a letter of ours wants an answer: a question, or "Please confirm the day." Below such a one a sign is an answer, and below each other one it says only that somebody has read it. */
export const wantsAnswer = (letter: string): boolean => asksSomething(letter) || letter.split(/(?<=[.!?:])\s+|\n/u).some((sentence) => ASKS_FOR.test(sentence) && !COURTESY.test(sentence))

const QUOTED = /^[ \t]*>.*$/gmu
/** What the writer of a letter says now: nothing of what is quoted line by line, and nothing of our own message below which they have only pressed a sign. */
export const ownLines = (text: string): string => (signIn(text) === null ? text.replace(QUOTED, '') : '')
