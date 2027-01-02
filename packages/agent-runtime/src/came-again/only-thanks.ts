/**
 * What comes says nothing but "Thank you!" (#2215, docs/agents/only-thanks.md). Nobody has to read it before a yes, no run waits for it, and a start can say that it begins none.
 * Strict: whatever comes with the thanks and is not known to be harmless makes it a letter like any other.
 */
import { withoutMark, withoutWarning } from '@nexgile/agent-spec/mail-text'
import { signInField, wantsAnswer } from '@nexgile/agent-spec/only-a-sign'
import { asksSomething, saysOnlyThanks } from '@nexgile/agent-spec/only-thanks'
import type { Json, JsonObject } from '../contracts/index.ts'
import { FILE_ID } from '../files/in-input.ts'
import type { Difference } from './compare.ts'

/** The mails before this one. */
export const OLDER = /^(?:older|head|history|quoted|previous|thread)$/iu
export const SUBJECT = /^(?:subject|title|betreff|topic)$/iu
/** The title of an answer is the one of the letter before. */
export const ANSWERS = /^\s*(?:re|aw|antw|antwort|sv|r|i|res|odp|ref)\s*:/iu
/** Who has written it. */
const WRITER = /^(?:sender|absender|(?:from|sender|person)_?name)$/iu
/** And to whom, when an address stands there: a journey has a "from" and a "to" as well. */
const ADDRESSED = /^(?:from|von|to|an|cc|reply_?to)$/iu
/** What names the letter itself, and not what it is about. */
const ITSELF = /^(?:id|(?:mail|e_?mail|message|msg|letter|event|conversation|thread|ticket_?message)_?(?:id|number|nr|ref|key|url|link)|in_?reply_?to|references|etag|cursor)$/iu
/** What the mail server of its reader has written above it, as a ready connection gives it. */
const WARNING = /^mail_?warning$/iu
const isWarning = (name: string, text: string): boolean => WARNING.test(name) || withoutWarning(text).text.trim() === ''
const ofAnAnswer = (subject: string): boolean => ANSWERS.test(withoutMark(subject).subject)
const MAIL = /^(?:mail|e_?mail|msg)$/iu
/** When it was written or came, and no day that somebody wishes. */
const WHEN = /^(?:at|timestamp|(?:sent|written|received|created|updated|modified|came|arrived|mail|message)_?(?:at|on|date|time)|gesendet_?am|empfangen_?am)$/iu
const DAY = /^(?:date|time|on|datum)$/iu
const TIME = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/u
const MOST_IN_HEAD = 320

type Way = ReadonlyArray<string | number>
export const isFields = (one: Json | undefined): one is JsonObject => typeof one === 'object' && one !== null && !Array.isArray(one)
export const isNothing = (one: Json | undefined): boolean => one === undefined || one === null || one === '' || one === false || (Array.isArray(one) && one.length === 0) || (typeof one === 'string' && one.trim() === '')
const isFile = (text: string): boolean => FILE_ID.test(text) || /^sha256:/u.test(text)
const at = (value: Json, way: Way): Json | undefined => way.reduce<Json | undefined>((one, part) => (Array.isArray(one) ? one[part as number] : isFields(one) ? one[part] : undefined), value)
export const nameIn = (way: Way): string => String(way.findLast((part) => typeof part === 'string') ?? '')

/** What changes with each letter, whatever stands in it. */
export function isHarmless(name: string, value: Json): boolean {
  if (isNothing(value)) return true
  if (typeof value === 'number') return ITSELF.test(name)
  if (typeof value !== 'string' || isFile(value)) return false
  const text = value.trim()
  if (isWarning(name, text)) return true
  if (TIME.test(text)) return WHEN.test(name) || (DAY.test(name) && text.length > 10)
  if (text.length > MOST_IN_HEAD || /[?\n]/u.test(text)) return false
  if (MAIL.test(name)) return text.length >= 8 && /\d/u.test(text) && !/[\s@]/u.test(text)
  return (SUBJECT.test(name) && ofAnAnswer(text)) || WRITER.test(name) || (ADDRESSED.test(name) && /\S@\S/u.test(text)) || (ITSELF.test(name) && !/\s/u.test(text))
}

/** What stands in the letters to which this one answers: the newest of those below it, and the one before it in the same list. */
function textsBefore(all: JsonObject, way: Way): string[] {
  const inside = at(all, way.slice(0, -1))
  const older = isFields(inside) ? Object.entries(inside).filter(([name]) => OLDER.test(name)).map(([, value]) => value) : []
  const index = way.findLastIndex((part) => typeof part === 'number')
  const before = index === -1 || way[index] === 0 ? undefined : at(all, [...way.slice(0, index), (way[index] as number) - 1])
  return [...older.map(newestIn), ...(before === undefined ? [] : [before])].flatMap(textsOf)
}
/** Without a question in the letter before, "Thanks!" answers nothing. */
const answersAQuestion = (all: JsonObject, way: Way): boolean => textsBefore(all, way).some(asksSomething)

/**
 * 👍 or ❤️ below a letter of ours that wants no answer says only that somebody has read it (docs/agents/only-a-sign.md). Below one that wants an answer it can be a yes, and below one that nobody
 * knows too. Each other sign, and one that was taken back, says something.
 */
function saysOnlyRead(said: string, all: JsonObject, way: Way): boolean {
  const sign = signInField(nameIn(way), withoutWarning(said).text)
  if (sign === null || sign.isTakenBack || (sign.says !== 'yes' && sign.says !== 'glad')) return false
  const letters = sign.below === null ? textsBefore(all, way) : [sign.below.text]
  return letters.length > 0 && !letters.some((letter) => letter.trim() === '' || IS_CUT.test(letter) || wantsAnswer(letter))
}
/** What was asked can stand behind it. */
const IS_CUT = /(?:…|\.\.\.)\s*$/u
/** The words of somebody of whom nobody has to read more: thanks, or a sign. */
const asksNobody = (said: string, all: JsonObject, way: Way): boolean => (saysOnlyThanks(said) && !answersAQuestion(all, way)) || saysOnlyRead(said, all, way)
/** They stand there with the newest first. Of one text nobody knows where the first of them ends. */
const newestIn = (older: Json): Json => (Array.isArray(older) ? (older[0] ?? null) : older)
const textsOf = (one: Json | undefined): string[] =>
  typeof one === 'string' ? [one] : Array.isArray(one) ? one.flatMap(textsOf) : isFields(one) ? Object.entries(one).flatMap(([name, value]) => (OLDER.test(name) || SUBJECT.test(name) || WARNING.test(name) ? [] : textsOf(value))) : []

/** Every value with its place. What stands in the mails before is none of them. */
export function* valuesIn(value: Json, way: Way = []): Generator<{ way: Way; value: Json }> {
  if (typeof value !== 'object' || value === null) yield { way, value }
  else for (const [name, one] of Array.isArray(value) ? value.entries() : Object.entries(value)) if (typeof name === 'number' || !OLDER.test(name)) yield* valuesIn(one, [...way, name])
}

/** `ignore`: the fields that say nothing new alone, as the package has it. */
function isOnlyThanks(all: JsonObject, news: Iterable<{ way: Way; value: Json }>, ignore: ReadonlySet<string>): boolean {
  let hasThanks = false
  for (const { way, value } of news) {
    const name = nameIn(way)
    if (ignore.has(String(way[0])) || isHarmless(name, value)) continue
    if (typeof value !== 'string' || !asksNobody(value, all, way)) return false
    hasThanks = true
  }
  return hasThanks
}

/** Something comes for a case that has its run: whether all that is new in it is a thank-you. `all`: what came, as a whole. */
export function cameWithThanks(all: JsonObject, differs: readonly Difference[], ignore: ReadonlySet<string> = new Set()): boolean {
  // what was "yes" and is "no" now is something else. What is not there any more is nothing: a second letter says less than the first one
  if (differs.some(({ before, now }) => now === false && before === true)) return false
  return isOnlyThanks(all, differs.flatMap(({ path, now }) => (path.some((part) => OLDER.test(String(part))) ? [] : [...valuesIn(now, path)])), ignore)
}

/** What a system says of a letter beside its words. Without a word of these, nothing is known to speak against it. */
export const WORDS = ['text', 'body', 'content', 'message', 'comment', 'note', 'description'] as const
export const hasFiles = ({ files, attachments, hasFiles: has, hasAttachments }: JsonObject): boolean => has === true || hasAttachments === true || [files, attachments].some((one) => (Array.isArray(one) ? one.length > 0 : !isNothing(one) && one !== 0))

/** Something has happened in a ready connection, as its system tells it. `passesOn`: the sender passes the letter of somebody else on, and that one counts. */
export function isLetterOfThanks(entry: JsonObject): boolean {
  const name = WORDS.find((one) => typeof entry[one] === 'string' && entry[one].trim() !== '')
  if (name === undefined || entry.passesOn === true || hasFiles(entry)) return false
  const subject = entry.subject ?? entry.title
  return asksNobody(entry[name] as string, entry, [name]) && (isNothing(subject) || (typeof subject === 'string' && (ofAnAnswer(subject) || saysOnlyThanks(withoutMark(subject).subject))))
}

const IS_NAME = /(?:^|_|[a-z])name$/iu
/** The number of an order, an address, a name: whoever says thanks may say who they are and what it was about. A word alone can be a wish: "cancellation". */
const asksNothing = (name: string, value: Json): boolean =>
  typeof value === 'number' || (typeof value === 'string' && value.length <= MOST_IN_HEAD && !isFile(value) && ((/[\d@]/u.test(value) && !/\s/u.test(value) && !DAY_ALONE.test(value)) || (IS_NAME.test(name) && !/[?\d\n]/u.test(value))))
const DAY_ALONE = /^\d{4}-\d{2}-\d{2}$|^\d{1,2}[./]\d{1,2}[./]\d{2,4}$/u

/** What a run begins with, when nobody knows more of it than its fields. */
export const beginsWithThanks = (input: JsonObject): boolean => {
  const news = [...valuesIn(input)].filter(({ way, value }) => !asksNothing(nameIn(way), value))
  return isOnlyThanks(input, news, new Set())
}
