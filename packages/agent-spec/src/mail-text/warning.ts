/**
 * "CAUTION: This email originated from outside of the organization." Many companies let their mail server write this above every letter from outside, and
 * `[EXTERNAL]` before its subject. People stop seeing it. An agent reads it each time, as the first thing that the customer says: a letter in German
 * seems to be in English, and "Thank you!" seems to say something.
 *
 * So it stands apart. It is found by its words, or by those that the company has entered, and nothing gets lost. Somebody from outside can write such
 * words too, so they prove nothing: whoever wants to know where a letter comes from asks for its sender.
 */
import { startOf } from '../cut/index.ts'
import { ABOUT_MAILS, FROM_OUTSIDE, LABEL, MARK, MYSELF, OF_A_STRANGER, TELLS } from './warning-words.ts'

export interface Warned {
  /** The letter without it. */
  text: string
  /** As it stands there. Null: there is none. */
  warning: string | null
}

/** No warning is longer, and nothing behind it is looked at. */
const MOST = 1_500
const LONGEST_SENTENCE = 400
/** What a program draws around such a box: the bars of a table, rules, marks of a form, a picture, a smiley. */
const AROUND = String.raw`(?:\[image: [^\]\n]{0,200}\]|[\s|*_#>=~•·"“”„«»\[\](){}<\u200b\u200e\u200f\u2060\ufeff\ufe0f\-–—:!.⚠]|\p{Extended_Pictographic})`
const BEFORE = new RegExp(`^${AROUND}+`, 'u')
const BEHIND = new RegExp(`${AROUND}+$`, 'u')
/** A link, as we write one behind its words. */
const LINKS = /\s*\(?(?:https?:\/\/|www\.)[^\s)]+\)?/giu
const bare = (text: string): string => text.replace(LINKS, '').replace(BEFORE, '').replace(BEHIND, '').replace(/[*_]{1,3}(?=\S)|(?<=\S)[*_]{1,3}/gu, '').replace(/\s+/gu, ' ')

const isByThemselves = (text: string): boolean => /(?<!\p{L})I(?!\p{L})/u.test(text) && /\p{Ll}/u.test(text) ? true : MYSELF.test(text)
type Kind = 'label' | 'outside' | 'tells'
/** What a sentence of such a warning is. Null: it is none of it. `isNear`: it stands in the same paragraph as the warning. */
function kindOf(sentence: string, isNear: boolean): Kind | null {
  const own = bare(sentence)
  if (own === '' || own.length > LONGEST_SENTENCE) return null
  if (LABEL.test(own)) return 'label'
  if (isByThemselves(own)) return null
  if (FROM_OUTSIDE.some((one) => one.test(own))) return 'outside'
  return TELLS.test(own) && ABOUT_MAILS.test(own) && (isNear || OF_A_STRANGER.test(own)) ? 'tells' : null
}

/** A sentence up to the sign that ends it, a dash or a bar between two parts, or an empty line. "St." and "Inc." end none. */
const SENTENCE = /(?:(?!\n[ \t]*\n)[^])*?(?:(?<!(?<!\p{L})(?:St|Dr|Prof|Inc|Co|Ltd|Corp|Univ|Fa|Mt|e|V|K|G|u|z|d|h|B))[.!?:。！？]+["”“»)\]*_]*(?=\s|$)|\](?=\s)|\s[-–—|](?=\s)|(?=\n[ \t]*\n)|$)/uy
const LINE = /[^\n]*/y
const pieceAt = (pattern: RegExp, text: string, at: number): string => {
  pattern.lastIndex = at
  return pattern.exec(text)?.[0] ?? ''
}

/** How far such a warning goes at the beginning of a text. 0: there is none. */
function endOfWarning(text: string): number {
  const head = startOf(text, MOST)
  let [end, at, isFound, isNear] = [0, 0, false, true]
  for (;;) {
    const between = BEFORE.exec(head.slice(at))?.[0] ?? ''
    at += between.length
    if (end > 0 && /\n[ \t]*\n/u.test(between)) isNear = false
    if (at >= head.length) break
    const [line, sentence] = [pieceAt(LINE, head, at), pieceAt(SENTENCE, head, at)]
    let taken = sentence.length <= line.length ? sentence : line
    let kind = kindOf(taken, isNear)
    // a mail without a form breaks its lines wherever they are full, so a sentence can go over some of them
    if (kind === null && sentence.length > line.length) [taken, kind] = [sentence, kindOf(sentence, isNear)]
    else if (kind !== null && kind !== 'label' && sentence.length > line.length) {
      const rest = bare(sentence.slice(line.length))
      if (kindOf(rest, isNear) === null && ABOUT_MAILS.test(rest) && !isByThemselves(rest) && (/^\p{Ll}/u.test(rest) || line.length >= 55)) taken = sentence
    }
    if (kind === null) break
    if (kind === 'outside') isFound = true
    at += taken.length
    // "Attention!" alone is how the customer begins
    if (kind !== 'label') end = at
  }
  return isFound ? end : 0
}

/** Letters and numbers alone, each with its place. */
const SIGNS = /[\p{L}\p{N}]/gu
/**
 * How far the words of the company go, which it has entered itself. `*` stands for what changes, such as an address. Each program breaks its lines in
 * another way and draws other signs around a box, so only letters and numbers count.
 */
function endOfOwn(text: string, own: string): number {
  const head = startOf(text, MOST * 2)
  const at: number[] = []
  let said = ''
  for (const { 0: sign, index } of head.matchAll(SIGNS)) for (const one of sign.toLowerCase()) (at.push(index + sign.length), (said += one))
  const parts = own.split('*').map((part) => [...part.matchAll(SIGNS)].map(([sign]) => sign.toLowerCase()).join(''))
  if (parts.join('').length < LEAST_OF_OWN || !said.startsWith(parts[0]!)) return 0
  let end = parts[0]!.length
  for (const part of parts.slice(1)) {
    const next = said.indexOf(part, end)
    if (next < 0 || next - end > MOST_CHANGING) return 0
    end = next + part.length
  }
  const last = at[end - 1] ?? 0
  return parts.length > 1 && parts.at(-1) === '' ? last + CHANGING_AT_THE_END.exec(head.slice(last))![0].length : last
}
/** What a `*` at the end stands for: the rest of its line when something stands below it, and otherwise one word, because a list of mails shows all in one line. */
const CHANGING_AT_THE_END = new RegExp(String.raw`^(?:[^\p{L}\p{N}\n]*\n)?(?:[^\n]{0,200}(?=\n[^]*[\p{L}\p{N}])|[^\p{L}\p{N}]*\S*)`, 'u')
const LEAST_OF_OWN = 8
const MOST_CHANGING = 200

/** What stands behind the last word of it and still belongs to it: the full stop, a bracket, the address of a link, the signs of a box. */
function withItsEnd(text: string, end: number): number {
  const rest = text.slice(end)
  const line = /^[^\n]*/u.exec(rest)![0]
  return end + (bare(line) === '' ? line.length : (/^(?:["”“»)\]*_.!?]|\s*\(https?:\/\/[^\s)]+\)|[ \t]*\|)+/u.exec(line)?.[0].length ?? 0))
}

/** The letter, and what the mail server of its reader has written above it. `own`: the words of the company, when it has entered them. */
export function withoutWarning(text: string, own?: string): Warned {
  const found = (own === undefined ? 0 : endOfOwn(text, own)) || endOfWarning(text)
  if (found === 0) return { text, warning: null }
  const end = withItsEnd(text, found)
  return { text: text.slice(end).replace(/^[\s|>*_=~-]*\n/u, '').trimStart(), warning: text.slice(0, end).replace(/^[\s|]+|[\s|]+$/gu, '') }
}

/** The subject, and the mark that the mail server of its reader has put before it: "[EXTERNAL] My lamp", "Re: [EXT] My lamp". Also behind "Re:", because the answer to an answer has it there. */
export function withoutMark(subject: string): { subject: string; mark: string | null } {
  let [rest, mark, before] = [subject, null as string | null, '']
  for (let round = 0; round < 10; round++) {
    const found = MARK.exec(rest)?.[0]
    if (found !== undefined && rest.slice(found.length).trim() !== '') {
      mark ??= found.trim()
      rest = rest.slice(found.length)
      continue
    }
    const answer = /^\s*\p{L}{1,10}\s?(?:[[(]\d{1,3}[\])])?\s?[:：]\s*/u.exec(rest)?.[0]
    if (answer === undefined || !/[\p{L}]/u.test(rest.slice(answer.length))) break
    before += answer
    rest = rest.slice(answer.length)
  }
  return mark === null ? { subject, mark } : { subject: `${before}${rest}`, mark }
}
