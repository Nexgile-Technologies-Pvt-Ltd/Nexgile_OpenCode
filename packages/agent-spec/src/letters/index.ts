/**
 * "Please see the attached letter" (docs/agents/letters-in-files.md): whether a text that came as a file is a letter that somebody has written to us, and the
 * day that stands in its head. A contract, a price list and a manual are none, and what stands in them sets nobody a day. Without a model, in the eight
 * languages of most letters. Pure.
 */
import { goodbyeIn, greetingIn } from '../claims/courtesy.ts'
import { factsIn } from '../claims/facts.ts'

export { greetingIn }

export interface LetterInFile {
  text: string
  /** The day that stands in its head, such as `2027-01-02`. Null: none does. */
  day: string | null
  /** A mail that was saved as a file says itself from whom it is and to whom. */
  from: string | null
  /** Whom it greets, or to whom it was sent: "Ms Lamont". Null: everybody, or nobody by name. */
  to: string | null
  /** What stands below its last greeting. Empty: nothing. */
  signature: string
}

/** What is longer is no letter. */
const LONGEST = 40_000
/** So long a text is a letter when it greets somebody, or says goodbye. A longer one does both. */
const SHORT = 8_000
/** In a page of a book "Dear reader," stands somewhere too. */
const HEAD_LINES = 60
const MOST_SIGNATURE = 400

const MAIL = /^(?:# (?<subject>[^\n]*)\n\s*)?- From: (?<from>[^\n]*)\n(?:- To: (?<to>[^\n]*)\n?)?/u
const MAIL_DATE = /^- Date: (\d{4}-\d{2}-\d{2}) /mu
const FACTS_OF_MAIL = /^- (?:From|To|Cc|Date|Attached): [^\n]*\n?/gmu
/** "Dear Sir or Madam", "Sehr geehrte Damen und Herren": that is whoever reads it. */
const EVERYBODY = /^(?:(?:dear|sehr|geehrte[rsn]?|liebe[rs]?|cher|chère|chers|sirs?|madams?|mesdames|messieurs|madame|monsieur|damen|herren|ladies|gentlemen|all|everyone|everybody|team|or|and|und|et|o|y|e|en|ou|customers?|kund(?:e|en|in)|kolleg(?:en|innen)|señore?s?|señoras?|signor[ie]?|signora|heer|mevrouw|dames|client[es]*|senhor(?:es|as?)?|państwo|zusammen|there|again|\s|,|\/)+)?$/iu

/** The label of the day, or the place in front of it: "Date: 2 January 2027", "Kiel, den 2. Januar 2027". */
const LABEL = /^(?:date[d]?|datum|data|fecha|dnia|den|le|el|il|on|vom|am)\s*[:.]?$/iu
const PLACE = /^\p{Lu}[\p{L}\p{M}'’.-]*(?:[ /(-]{1,2}[\p{L}\p{M}'’.)-]+){0,4}\s?,(?:\s?(?:den|the|le|li|el|il|dnia|de|a|em))?$/u

/** Null: nobody writes to us in it. */
export function letterIn(text: string): LetterInFile | null {
  const whole = text.trim()
  if (whole === '' || whole.length > LONGEST) return null
  const mail = MAIL.exec(whole)
  if (mail) {
    const day = MAIL_DATE.exec(whole)?.[1] ?? null
    const own = [mail.groups!['subject'] ?? '', whole.slice(mail[0].length).replace(FACTS_OF_MAIL, '').trim()].filter((part) => part !== '')
    return { text: unwrapped(own.join('\n\n').split('\n')), day, from: mail.groups!['from']!.trim(), to: mail.groups!['to']?.trim() || null, signature: signatureIn(whole.split('\n')) }
  }
  const lines = whole.split('\n')
  const greets = lines.slice(0, HEAD_LINES).findIndex((line) => greetingIn(line) !== null)
  const ends = lines.some((line) => goodbyeIn(line) !== null)
  if (whole.length <= SHORT ? greets < 0 && !ends : greets < 0 || !ends) return null
  const names = greets < 0 ? '' : greetingIn(lines[greets]!)!.names
  return { text: unwrapped(lines), day: dayInHead(greets < 0 ? lines.slice(0, 15) : lines.slice(0, greets)), from: null, to: EVERYBODY.test(names) ? null : names, signature: signatureIn(lines) }
}

/** So much of the longest line is a full one, and a letter with no longer line than this has none. */
const FULL = 0.6
const SHORTEST = 30
const ENDS = /[.!?…:;|][\p{Pf}\p{Pe}"'*_]*$/u
const OWN_LINE = /^(?:[-*+•–#>|]|\p{N}{1,3}[.)]\s)/u
/** On paper a sentence goes on in the next line, and after twelve words in a narrow column too. Lines of an address, a list or a table stay by themselves. */
function unwrapped(all: readonly string[]): string {
  const lines = all.map((line) => line.trim())
  const full = Math.max(SHORTEST, FULL * Math.min(100, Math.max(...lines.map((line) => (line.includes('|') ? 0 : line.length)))))
  let text = ''
  for (const [index, line] of lines.entries()) {
    const next = lines[index + 1] ?? ''
    const goesOn = line !== '' && next !== '' && !ENDS.test(line) && !OWN_LINE.test(next) && !line.startsWith('#') && !/\p{L}-$/u.test(line) && (line.length >= full || (line.length >= SHORTEST && /^\p{Ll}/u.test(next))) && greetingIn(line) === null && goodbyeIn(line) === null
    text += `${line}${index === lines.length - 1 ? '' : goesOn ? ' ' : '\n'}`
  }
  return text
}

function signatureIn(lines: readonly string[]): string {
  const at = lines.findLastIndex((line) => goodbyeIn(line) !== null)
  return at < 0 ? '' : [goodbyeIn(lines[at]!)!.names, ...lines.slice(at + 1)].join('\n').trim().slice(0, MOST_SIGNATURE).toWellFormed()
}

/** A day by itself in its line, or behind its place or its label. What an invoice or a purchase had for a day is another one. */
function dayInHead(lines: readonly string[]): string | null {
  let alone: string | null = null
  for (const line of lines) {
    // the head of a letter can have two columns, and then the day stands behind the address
    for (const said of line.replace(/[*_~`#>|]+/gu, '  ').split(/\s{3,}|\t/u).map((part) => part.trim())) {
      if (said === '' || said.length > 100) continue
      const days = factsIn(said, { hasNames: false }).filter(({ kind, year }) => kind === 'date' && year !== undefined)
      if (days.length !== 1) continue
      const [{ start, end, readings, year }] = days as [(typeof days)[number]]
      const day = readings.filter((one) => /^\d{2}-\d{2}$/u.test(one)).map((one) => `${year}-${one}`)
      // 03/04/2027 is the third of April or the fourth of March
      if (day.length !== 1 || !/^\d{4}-\d{2}-\d{2}$/u.test(day[0]!) || !/^[\s.,]*$/u.test(said.slice(end))) continue
      const before = said.slice(0, start).trim()
      if (LABEL.test(before) || PLACE.test(before)) return day[0]!
      if (before === '') alone ??= day[0]!
    }
  }
  return alone
}

/** Two to four words that can be a name. */
const NAME = /^(?:\p{L}[\p{L}\p{M}'’.-]*[ \u00a0]+){1,3}\p{L}[\p{L}\p{M}'’.-]*$/u
/** Who has written it, as it says itself: the sender of a mail, or the name below the last greeting. Null: nobody knows. */
export function writerOf({ from, signature }: Pick<LetterInFile, 'from' | 'signature'>): string | null {
  if (from !== null) return from.replace(/\s*\([^()]*\)\s*$/u, '').trim() || null
  return signature.split('\n').map((line) => line.replace(/[*_~`#>]+/gu, '').trim()).filter((line) => line !== '').slice(0, 3).find((line) => NAME.test(line)) ?? null
}

const WORDS = /[\p{L}\p{M}]{3,}/gu
const NO_NAMES = new Set(['the', 'and', 'von', 'van', 'der', 'den', 'dem', 'herr', 'herrn', 'frau', 'mrs', 'madame', 'monsieur', 'señor', 'señora', 'signor', 'signora', 'signore', 'info', 'mail', 'com', 'org', 'net', 'gmbh', 'ltd', 'inc', 'team', 'service', 'dear', 'office'])
const namesOf = (text: string): Set<string> => new Set((text.toLowerCase().match(WORDS) ?? []).filter((one) => !NO_NAMES.has(one)))
const shares = (one: ReadonlySet<string>, other: ReadonlySet<string>): boolean => [...one].some((name) => other.has(name))

/**
 * Whether somebody has written it to the person who sends it now, and not to us: "your letter of 2 January", which they attach. `sender`: their name, their
 * address, or both. Of a letter that greets nobody by name, nobody knows it.
 */
export function isToSender({ to, from, signature }: Pick<LetterInFile, 'to' | 'from' | 'signature'>, sender: readonly string[]): boolean {
  if (to === null) return false
  const theirs = namesOfSender(sender)
  return shares(namesOf(to), theirs) && !shares(namesOf(from ?? signature), theirs)
}
const namesOfSender = (sender: readonly string[]): Set<string> => namesOf(sender.map((one) => one.replace(/@.*$/u, '').replace(/[._+\d-]+/gu, ' ')).join(' '))
/** Whether the letter of this writer is one of somebody else than who has sent it: what a colleague passes on, and what a scanner sends. */
export const isOfOther = (writer: string | null, sender: readonly string[]): boolean => writer !== null && !shares(namesOf(writer), namesOfSender(sender))
