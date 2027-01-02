/**
 * As whom an agent signs and introduces itself: "Kind regards, Sarah Miller", "My name is Sarah" (#2215, docs/agents/unfinished-letters.md). A model has read
 * that each letter ends with somebody, and writes a name that nobody has, or the one of the reader. And "No, I am not a bot". A program compares, without a
 * model. Narrow: a team, a company and a job are no person, and a name that stands anywhere in what the writer was given is right. Pure.
 */
import { sentencesOf, type Stretch } from '../claims/sentences.ts'
import { HELLO, withoutCode } from './gaps.ts'
import { NAMES, TITLE, wordsOfName } from './salutations.ts'
import { BEFORE_NAME, CAN_BE_HUMAN, GOODBYE, introducedBy, NO_PERSON, NOT_HUMAN, ONLY_THEN, OF_WHOM, SAYS_HUMAN, THANKED, YOUR } from './signed-words.ts'

export interface SignedBy extends Stretch {
  /** As it stands there, without a title and without "from the lamp shop". */
  written: string
  names: string[]
}

/** So many lines below "Kind regards" can name somebody: the company comes before the person in some letters. */
const MOST_LINES = 5
const LONGEST_LINE = 90
/** More of them no letter has. */
const MOST_SIGNED = 20
/** And so much of a letter stands there at most. */
const MOST_BELOW = 600
const ONE_NAME = new RegExp(String.raw`^(?:${TITLE})*(?<names>${NAMES})$`, 'u')
const SHOUTED = /^[\p{Lu}\d&.-]{3,}$/u

/** Who a line below a letter names. `goes on`: no person, and the next line can. Null: this is no line of a signature any more. */
function namedIn(line: string): { names: string[]; written: string } | 'goes on' | null {
  const plain = line.replace(/[*_>|]+/gu, ' ').replace(/^[ \t–—-]+|[ \t]+$/gu, '').trim()
  if (plain === '' || plain.length > LONGEST_LINE) return plain === '' ? 'goes on' : null
  if (/^\[|[{}<>]|\d{3}|[!?]$|(?<!\b\p{L}{1,4})\.$/u.test(plain) && !/^\[\p{Ll}/u.test(plain)) return 'goes on'
  let own = plain.replace(BEFORE_NAME, '')
  const isYour = YOUR.test(own)
  if (isYour) own = own.replace(YOUR, '')
  // "Sarah Miller, Customer Care", "Sarah Miller (she/her)", "Sarah Miller | Lamp Shop", "Sarah vom Kundendienst"
  own = (own.split(/[,|(/·•]|[ \t][–—-][ \t]/u)[0] ?? '').trim()
  const whom = OF_WHOM.exec(own)
  if (whom !== null && whom.index > 0 && !/^(?:de la|de los|della|de|del|di|da|do|dos|das|du|van|von|z)$/iu.test(whom[0].trim())) own = own.slice(0, whom.index)
  else if (whom !== null && whom.index > 0 && own.slice(whom.index).split(/[\s'’]+/u).some((word) => NO_PERSON.test(word))) own = own.slice(0, whom.index)
  const named = ONE_NAME.exec(own)?.groups!['names']
  if (named === undefined) return 'goes on'
  const names = wordsOfName(named)
  const isPerson = names.length > 0 && !(named.match(/[\p{L}\p{M}]+/gu) ?? []).some((word) => NO_PERSON.test(word)) && !names.some((name) => SHOUTED.test(name)) && !(isYour && names.length === 1)
  return isPerson ? { names, written: named } : 'goes on'
}

function below(text: string, from: number, first: string): SignedBy | null {
  let at = from
  const lines = [first, ...text.slice(from + first.length + 1, from + first.length + 1 + MOST_BELOW).split('\n')]
  let looked = 0
  for (const line of lines) {
    const named = namedIn(line.replace(/^[*_]*[,.!:;–—-]+/u, ''))
    if (named === null) return null
    if (named !== 'goes on') {
      const start = at + line.indexOf(named.written)
      return { start, end: start + named.written.length, ...named }
    }
    if (line.trim() !== '' && ++looked > MOST_LINES) return null
    at += line.length + 1
  }
  return null
}

const INTRODUCED = introducedBy(NAMES)

/** As whom a text signs, and who introduces themselves in it. In the order of the text. */
export function signedBy(text: string): SignedBy[] {
  const read = withoutCode(text)
  const all: SignedBy[] = []
  for (const pattern of [GOODBYE, THANKED]) {
    for (const match of read.matchAll(pattern)) {
      const rest = match.groups!['rest'] ?? ''
      // "Best wishes for your birthday": the letter goes on. "Thanks, Anna" can be for whoever reads it
      if (rest.trim() !== '' && (pattern === THANKED ? /\p{L}/u : /^[ \t]+\p{Ll}/u).test(rest)) continue
      const end = match.index + match[0].length
      if (pattern === THANKED && (read.length > end + MOST_BELOW || read.slice(end).trim().split('\n').length > 3)) continue
      const one = below(read, end - rest.length, rest)
      if (one && !all.some(({ start }) => start === one.start)) all.push(one)
    }
  }
  for (const pattern of INTRODUCED) {
    for (const match of read.matchAll(pattern)) {
      const named = match.groups!['names']!
      const names = wordsOfName(named)
      const start = match.index + match.groups!['by']!.length
      if (names.length > 0 && !names.some((name) => NO_PERSON.test(name) || SHOUTED.test(name))) all.push({ start, end: start + named.length, written: named, names })
    }
  }
  return all.sort((a, b) => a.start - b.start).slice(0, MOST_SIGNED)
}

const GREETED = new RegExp(String.raw`^[ \t>*_]*(?:${HELLO})[ \t]+(?:(?:Mr|Mrs|Ms|Mx|Dr|Herrn?|Frau|M|Mme|Sr|Sra|Sig|Dhr|Mevr|dhr|mevrouw|Monsieur|Madame|Señora?|Signora?|Senhora?)\.?(?:ra)?[ \t]+)?(?:${TITLE})*(?<names>${NAMES})[ \t*_]*(?:[,!:.]|$)`, 'mu')
export interface Greeting {
  written: string
  names: string[]
  at: number
}
/** Whom a letter greets first. */
export function greetingOf(text: string): Greeting | null {
  const found = GREETED.exec(text)
  return found && { written: found[0].replace(/[*_>]/gu, '').trim().replace(/[,!:.]$/u, '').trim(), names: wordsOfName(found.groups!['names']!), at: found.index }
}
/** Whether a letter says the same name below as above. "Dear Ms Miller" and "Anna Miller" can be one person or two, and nobody can tell: `can be`. */
export function isGreeted({ names, start }: SignedBy, { names: greeted, at }: Greeting): boolean | 'can be' {
  if (at >= start) return false
  if (names.every((name) => greeted.includes(name)) && (greeted.length === 1 || names.length > 1 || greeted[0] === names[0])) return true
  return greeted.length === 1 && names.length > 1 && greeted[0] === names.at(-1) ? 'can be' : false
}

const escaped = (name: string): string => name.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`)
const CLOSE = 60
/** Whether these names stand beside each other in one of the texts, in any order: "Miller, Sarah", "sarah.miller@lamps.example". */
export function standIn(texts: readonly string[], names: readonly string[]): boolean {
  const any = names.map((name) => new RegExp(String.raw`(?<![\p{L}])(?:${escaped(name)}|${escaped(name.toUpperCase())}|${escaped(name.toLowerCase())}(?=[.\w-]{0,40}@))(?![\p{Ll}])`, 'gu'))
  return texts.some((text) => {
    const places = any.map((one) => [...text.matchAll(one)].slice(0, 200).map(({ index }) => index))
    return places[0] !== undefined && places.every((of) => of.length > 0) && places[0].some((at) => places.every((of) => of.some((other) => Math.abs(other - at) <= CLOSE)))
  })
}

/** Where a text says that a human being has written it, or that no program has. In quotation marks somebody else says so. */
export function saysHuman(text: string): Stretch[] {
  const read = withoutCode(text)
  return sentencesOf(read).flatMap(({ start, end }) => {
    const sentence = read.slice(start, end)
    SAYS_HUMAN.lastIndex = 0
    const found = SAYS_HUMAN.exec(sentence)
    if (!found || NOT_HUMAN.test(sentence.slice(0, found.index + found[0].length)) || ONLY_THEN.test(sentence.slice(found.index + found[0].length)) || /[?¿]/u.test(sentence.slice(found.index)) || isQuoted(sentence, found.index)) return []
    return [{ start, end }]
  })
}
const isQuoted = (sentence: string, at: number): boolean => (sentence.slice(0, at).match(/["“”„«»]|(?<!\p{L})['‘]/gu)?.length ?? 0) % 2 === 1

/** From where on a text that is still being written can turn into one of these. Null: nowhere. */
export function signedBeginsAt(text: string): number | null {
  // from the beginning of a line on
  const from = text.indexOf('\n', Math.max(0, text.length - MOST_BELOW)) + 1
  const last = text.length <= MOST_BELOW ? 0 : from
  const end = text.slice(last)
  const byes = [...end.matchAll(GOODBYE), ...end.matchAll(THANKED)].filter(({ index, 0: line }) => end.slice(index + line.length).trim().split('\n').length <= 2)
  const all = [...byes, CAN_BE_HUMAN.exec(end), INTRODUCING.exec(end)].flatMap((one) => (one ? [last + one.index] : []))
  return all.length === 0 ? null : Math.min(...all)
}
const INTRODUCING = /(?<!\p{L})(?:[Mm]y name|[Mm]ein [Nn]ame|[Ii]ch hei(?:ß|ss)e|[Jj]e m['’]appelle|[Mm]on (?:pré)?nom|[Mm]e llamo|[Mm]i nombre|[Mm]i chiamo|[Ii]l mio nome|[Mm]ijn naam|[Ii]k heet|[Mm]eu nome|[Cc]hamo-me|[Mm]e chamo|[Nn]azywam się|[Mm]am na imię)(?!\p{L})[^.!?,\n]*$/u
