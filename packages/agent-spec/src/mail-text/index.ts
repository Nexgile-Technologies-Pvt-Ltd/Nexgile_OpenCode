/**
 * What somebody has written now, and what stood in the mails before. An answer carries the old mail with it, below it or around it, and a model that
 * reads both as one takes the order of last week for one of today. Mail programs mark the older part in some ten ways and in every language, so this
 * goes by what they write, without a model, and it goes once over the text, however it is made.
 *
 * It never throws words away: what does not belong to the sender stands in `older`. Where nothing says that it is older, it stays in `text`.
 */
import { signIn, wordsOfSign } from '../only-a-sign/index.ts'
import { withoutMark, withoutWarning } from './warning.ts'
import { BEGINS, FORWARDED, HEAD, kindOf, ORIGINAL, WROTE, WROTE_IN } from './words.ts'

export { withoutMark, withoutWarning } from './warning.ts'
export { kindOf }

export interface OlderMail {
  /** What stands above it, as it is written there: who wrote it, and when. Whoever sends the mail can write anything here. */
  head: string | null
  text: string
}
export interface MailText {
  /** What the sender has written. Where they have answered between the lines of the old mail, the lines that they answer stand above, with ">". */
  text: string
  /** The newest first. */
  older: OlderMail[]
  /** It passes another mail on. Then `text` is all of it, because the sender wants that one to be read. */
  passesOn: boolean
  /** What the mail server of its reader has written above it: "This email originated from outside of the organization". Missing: nothing. */
  warning?: string
}

interface Line { text: string; depth: number }

/** An attribution is no longer than this, and is broken into so many lines at most. */
const LONGEST_HEAD = 400
const MOST_HEAD_LINES = 4
/** So many lines of a head such as "From: … Sent: … To: … Subject: …" are looked at. Many people in "To" take several. */
const HEAD_LINES = 12
/** So much of the old mail is shown above an answer to it. */
const MOST_ASKED = 6
/** An endless conversation has so many parts at most. Its rest is the text of the last one. */
const MOST_OLDER = 50

// ── Lines ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Signs that no person sees, and that programs write around names from the other direction: https://unicode.org/reports/tr9/ */
const UNSEEN = /[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu
const isBlank = ({ text }: Line): boolean => text.replace(UNSEEN, '').trim() === ''

function lineOf(raw: string): Line {
  let [at, depth] = [0, 0]
  for (;;) {
    let next = at
    while (next < at + 3 && (raw[next] === ' ' || raw[next] === '\u00a0')) next++
    if (raw[next] !== '>') break
    at = next + 1
    depth++
  }
  return depth === 0 ? { text: raw, depth } : { text: raw.slice(raw[at] === ' ' ? at + 1 : at), depth }
}

/** ">" in front of a line is not always a quote: "> 5 pieces", ">>> Important <<<", and the sign that old mailboxes write before "From". */
function isNoQuote(raw: string): boolean {
  const said = raw.trimStart()
  return /^>From /.test(said) || /^>{1,2}\s?=?\s?[\p{Nd}€$£]/u.test(said) || (said.startsWith('>>') && said.trimEnd().endsWith('<<'))
}
function linesOf(text: string): Line[] {
  const raws = text.replace(/\r\n?/g, '\n').split('\n')
  const lines = raws.map(lineOf)
  // one alone. Beside others, or below "Anna wrote:", it is a line of the old mail
  const isBelowHead = (at: number): boolean => headUpTo(lines, at > 1 && isBlank(lines[at - 1]!) ? at - 2 : at - 1) !== null
  return lines.map((line, at) => (line.depth > 0 && (lines[at - 1]?.depth ?? 0) === 0 && (lines[at + 1]?.depth ?? 0) === 0 && isNoQuote(raws[at]!) && !isBelowHead(at) ? { text: raws[at]!, depth: 0 } : line))
}

const written = (lines: readonly Line[]): string => {
  const texts = lines.map(({ text, depth }) => (depth === 0 ? text : `${'>'.repeat(depth)} ${text}`).trimEnd())
  return texts.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').trimEnd()
}

// ── What stands above an older mail ───────────────────────────────────────────────────────────────────────────────────

/** As a program reads it: without the signs around it that only make it bold. By hand, because an expression goes over a long row of blanks again and again. */
function plain(text: string): string {
  const own = text.replace(UNSEEN, '')
  let [from, to] = [0, own.length]
  while (from < to && /[\s*_]/.test(own[from]!)) from++
  while (to > from && /[\s*_]/.test(own[to - 1]!)) to--
  return own.slice(from, to)
}
const ADDRESS = /[^\s<>"'(),:;@[\]]@[^\s<>"'(),:;@[\]]+\.[^\s<>"'(),:;@[\]]/u
const TIME = /(?<!\p{Nd})\p{Nd}{1,2}\s?[:.h٫]\s?\p{Nd}{2}(?!\p{Nd})/u
const YEAR = /(?<!\p{Nd})(?:(?:19|20|25)\d\d|[\u0660-\u0669\u06f0-\u06f9]{4})(?!\p{Nd})/u

/** "On Mon, 3 Jan 2027 at 10:12, Anna Meier <anna@acme.test> wrote:", in any language: it ends with a colon, and says an address or a time. */
const isHead = (line: string): boolean =>
  line.length <= LONGEST_HEAD && ((/[:：]$/.test(line) && (ADDRESS.test(line) || TIME.test(line))) || WROTE.test(line) || (BEGINS.test(line) && TIME.test(line) && WROTE_IN.test(line)))

/** The lines above the one at `end` that belong to it. Long names and addresses are broken. */
function headUpTo(lines: readonly Line[], end: number): { from: number; text: string } | null {
  let text = ''
  let found: { from: number; text: string } | null = null
  for (let at = end; at > end - MOST_HEAD_LINES && at >= 0; at--) {
    const line = lines[at]!
    if (line.depth > 0 || isBlank(line) || text.length + line.text.length > LONGEST_HEAD) break
    const own = plain(line.text)
    text = text === '' ? own : `${own} ${text}`
    if (!isHead(text)) continue
    // the first one that is whole. One further up counts only when it begins like one, or when it says what this one lacks
    if (found === null || BEGINS.test(own) || (!TIME.test(found.text) && !YEAR.test(found.text) && (TIME.test(own) || YEAR.test(own)))) found = { from: at, text }
    if (BEGINS.test(own) && (TIME.test(text) || YEAR.test(text))) break
  }
  return found
}

const isOnlySigns = (text: string): boolean => /^[-_=*~–—\s]{5,}$/.test(text)
/** "-----Original Message-----": what it says between its signs, or "Begin forwarded message:". */
function saysBetween(line: string): 'original' | 'forwarded' | null {
  if (line.length > 200) return null
  const own = line.replace(UNSEEN, '').trim()
  const core = own.replace(/^[-_=*~–—>\s]+|[-_=*~–—<:：\s]+$/g, '').toLowerCase()
  const hasSigns = /^[-_=*~–—]{2,}/.test(own) && /[-_=*~–—]{2,}$/.test(own)
  if (ORIGINAL.has(core) && hasSigns) return 'original'
  if (FORWARDED.has(core) && (hasSigns || /[:：]$/.test(own))) return 'forwarded'
  // Notes: "----- Forwarded by Anna Meier/ACME on 03.01.2027 10:12 -----"
  return hasSigns && /^(?:forwarded by|weitergeleitet von) /.test(core) ? 'forwarded' : null
}

type Key = 'from' | 'at' | 'to' | 'subject' | 'other'
function keyOf(line: string): { key: Key; name: string; value: string } | null {
  const own = line.replace(UNSEEN, '').slice(0, 200)
  const end = own.search(/[:：]/)
  if (end < 1 || end > 30) return null
  const [name, value] = [plain(own.slice(0, end)), plain(own.slice(end + 1))]
  for (const key of ['from', 'at', 'to', 'subject'] as const) if (HEAD[key].has(name.toLowerCase())) return { key, name, value }
  return /^\p{L}[\p{L}\s/-]{1,24}$/u.test(name) ? { key: 'other', name, value } : null
}
/** "*From:* Anna" is "From: Anna". */
const withoutBold = (line: string): string => {
  const one = line.length <= 200 && /^\s*[*_]/.test(line) ? keyOf(line) : null
  return one === null ? plain(line) : `${one.name}: ${one.value}`
}
/** "From: … Sent: … To: … Subject: …" that begins here. The line after its last one; null: there is none. */
function endOfBlock(lines: readonly Line[], at: number): number | null {
  const first = keyOf(lines[at]!.text)
  if (first === null || first.key === 'other') return null
  const values = new Map<Key, string>()
  let end = at
  let blank = 0
  for (let next = at; next < lines.length && next < at + HEAD_LINES && lines[next]!.depth === lines[at]!.depth; next++) {
    if (isBlank(lines[next]!)) {
      // a page has room between its lines. Two in a row are the end
      if (++blank > 1 || values.has('subject')) break
      continue
    }
    blank = 0
    const one = keyOf(lines[next]!.text)
    if (one === null) continue
    if (one.key === 'other') {
      // "Like this one:" below the subject is how somebody begins to write
      if (next === end && !(one.value === '' && values.has('subject'))) end = next + 1
      continue
    }
    if (values.has(one.key)) break
    values.set(one.key, one.value)
    end = next + 1
  }
  // "From: Hamburg, To: Rotterdam, Date: 3 January" is what somebody wants to have moved
  const [from = '', sent = ''] = [values.get('from'), values.get('at')]
  return from !== '' && /\p{Nd}/u.test(sent) && (values.has('subject') || ADDRESS.test(from)) ? end : null
}

/** Where an older mail begins that has no signs in front of its lines. All from there on is older. */
interface Cut { at: number; kind: 'original' | 'forwarded' | 'block' | 'head'; head: string | null; body: number }
function cutAt(lines: readonly Line[], at: number): Cut | null {
  const line = lines[at]!
  const between = saysBetween(line.text)
  const next = (from: number): number => { let i = from; while (i < lines.length && i < from + 3 && isBlank(lines[i]!)) i++; return i }
  const block = (from: number): { head: string; body: number } | null => {
    const end = from < lines.length ? endOfBlock(lines, from) : null
    return end === null ? null : { head: lines.slice(from, end).filter((one) => !isBlank(one)).map(({ text }) => withoutBold(text)).join('\n'), body: end }
  }
  if (between !== null) return { at, kind: between, ...(block(next(at + 1)) ?? { head: null, body: at + 1 }) }
  // the line that Outlook draws above its block
  if (isOnlySigns(line.text)) {
    const own = block(next(at + 1))
    return own && { at, kind: 'block', ...own }
  }
  const own = block(at)
  if (own !== null) return { at, kind: 'block', ...own }
  // without ">" below it, it has to be one without a doubt: "wrote", a day and a time or an address
  if (line.text.length > LONGEST_HEAD || !/[:：]\s*$/.test(line.text.replace(UNSEEN, '')) || !WROTE.test(plain(line.text))) return null
  const head = headUpTo(lines, at)
  if (head === null || !YEAR.test(head.text) || !(TIME.test(head.text) || ADDRESS.test(head.text))) return null
  return (lines[next(at + 1)]?.depth ?? 0) > 0 ? null : { at: head.from, kind: 'head', head: head.text, body: at + 1 }
}

// ── Taking it apart ───────────────────────────────────────────────────────────────────────────────────────────────────

/** "-- ", and what phones write below a mail. It is no answer to what stands above it. */
const SIGNATURE = /^(?:--|—|__+)\s*$|^(?:sent (?:from|via|with)|get outlook|gesendet (?:von|mit)|von meinem|diese nachricht wurde von meinem|envoyé (?:de|depuis)|enviado (?:desde|do|a partir)|inviato (?:da|dal)|verzonden (?:vanaf|met|via)|skickat från|sendt fra|lähetetty|wysłane z|odesláno z|отправлено)(?=\s)/iu
const isAnswer = (lines: readonly Line[]): boolean => {
  const first = lines.find((line) => !isBlank(line))
  return first !== undefined && !SIGNATURE.test(first.text.trim())
}

/** What an answer is about: the part of the old mail right above it. */
function asked(lines: readonly Line[], isWhole: boolean): Line[] {
  const last = lines.findLastIndex((line) => !isBlank(line))
  let first = last
  while (first > 0 && last - first + 1 < MOST_ASKED && (isWhole || !isBlank(lines[first - 1]!))) first--
  return lines.slice(first, last + 1)
}

interface Parts { own: Line[]; older: Array<{ head: string | null; lines: Line[] }>; cut: Cut | null }
/** One mail: what its writer wrote, and what stands in it from before. */
function partsOf(lines: readonly Line[], showsAsked: boolean): Parts {
  interface Piece { quote: boolean; head: string | null; lines: Line[] }
  const pieces: Piece[] = []
  let own: Line[] = []
  let cut: Cut | null = null
  for (let at = 0; at < lines.length; ) {
    const line = lines[at]!
    if (line.depth === 0) {
      cut = isBlank(line) ? null : cutAt(lines, at)
      if (cut !== null) {
        // a head that is broken over several lines began some lines before
        own.length -= at - cut.at
        break
      }
      own.push(line)
      at++
      continue
    }
    let end = at
    // an empty line between two quotes belongs to them
    for (let next = at; next < lines.length && (lines[next]!.depth > 0 || (isBlank(lines[next]!) && next + 1 < lines.length && lines[next + 1]!.depth > 0)); next++) end = next + 1
    const above = own.findLastIndex((one) => !isBlank(one))
    const head = above >= 0 && own.length - above <= 3 ? headUpTo(own, above) : null
    if (head !== null) own = own.slice(0, head.from)
    if (own.length > 0) pieces.push({ quote: false, head: null, lines: own })
    own = []
    pieces.push({ quote: true, head: head?.text ?? null, lines: lines.slice(at, end).map(({ text, depth }) => ({ text, depth: Math.max(0, depth - 1) })) })
    at = end
  }
  if (own.length > 0) pieces.push({ quote: false, head: null, lines: own })

  const isAnswered = (at: number): boolean => pieces[at]!.quote && pieces[at + 1] !== undefined && !pieces[at + 1]!.quote && isAnswer(pieces[at + 1]!.lines)
  const answered = pieces.filter((_, at) => isAnswered(at)).length
  const out: Parts = { own: [], older: [], cut }
  for (const [at, piece] of pieces.entries()) {
    if (!piece.quote) {
      out.own.push(...piece.lines)
      continue
    }
    const last = out.older.at(-1)
    if (last !== undefined && piece.head === null) last.lines.push({ text: '', depth: 0 }, ...piece.lines)
    else out.older.push({ head: piece.head, lines: [...piece.lines] })
    const isShort = piece.lines.filter((line) => !isBlank(line)).length <= MOST_ASKED
    if (showsAsked && isAnswered(at) && (isShort || answered > 1)) out.own.push({ text: '', depth: 0 }, ...asked(piece.lines, isShort).map(({ text, depth }) => ({ text, depth: depth + 1 })))
  }
  if (cut !== null) out.older.push({ head: cut.head, lines: lines.slice(cut.body) })
  return out
}

/** Some programs write the head of a quote into the quote. */
function withHeadInside(lines: Line[]): { head: string | null; lines: Line[] } {
  const first = lines.findIndex((line) => !isBlank(line))
  for (let at = first; first >= 0 && at < first + MOST_HEAD_LINES && at < lines.length; at++) {
    const head = lines[at]!.depth > 0 ? null : headUpTo(lines, at)
    if (head === null || head.from !== first) continue
    const rest = lines.slice(at + 1)
    // and the old mail itself stands one step further in
    const isInside = rest.every((line) => line.depth > 0 || isBlank(line))
    return { head: head.text, lines: isInside ? rest.map(({ text, depth }) => ({ text, depth: Math.max(0, depth - 1) })) : rest }
  }
  return { head: null, lines }
}

/**
 * The text of a mail, in what the sender has written now and what is older. `subject`: whether it is an answer stands there, or that it passes another mail
 * on. `own`: the words that the mail server of its reader writes above a letter from outside, where the company has entered them.
 */
export function splitMail(text: string, subject = '', own?: string): MailText {
  const { text: letter, warning } = withoutWarning(text, own)
  const parts = splitLetter(letter, withoutMark(subject).subject)
  return warning === null ? parts : { ...parts, warning }
}

/** The same with a warning that stands above it as a part of the letter. */
export function splitLetter(text: string, subject = ''): MailText {
  return withSign(partsOfLetter(text, subject))
}

/** Somebody has only pressed a sign: the sign is all that they say, and the message below which they have pressed it is one of ours (docs/agents/only-a-sign.md). */
function withSign(mail: MailText): MailText {
  const sign = mail.passesOn ? null : signIn(mail.text)
  return sign === null ? mail : { ...mail, text: wordsOfSign(sign), older: sign.below === null ? mail.older : [{ head: null, text: sign.below.text }, ...mail.older] }
}

function partsOfLetter(text: string, subject: string): MailText {
  const lines = linesOf(text)
  const whole = (passesOn: boolean): MailText => ({ text: text.replace(/\r\n?/g, '\n').trim(), older: [], passesOn })
  const kind = kindOf(subject)
  const { own, older, cut } = partsOf(lines, true)
  if (older.length === 0) return whole(false)
  if (kind === 'passed_on' || cut?.kind === 'forwarded') return whole(true)
  // nothing of their own, and no answer: whoever sends this wants it to be read
  if (kind === null && own.every(isBlank)) return whole(cut !== null)

  const all: OlderMail[] = []
  const waiting = [...older]
  while (waiting.length > 0) {
    const { head, lines: inside } = waiting.shift()!
    const found = head === null ? withHeadInside(inside) : { head, lines: inside }
    if (all.length + 1 >= MOST_OLDER) {
      all.push({ head: found.head, text: written(found.lines) })
      for (const rest of waiting) all.at(-1)!.text += `\n\n${[rest.head, written(rest.lines)].filter((one) => one !== null && one !== '').join('\n')}`
      break
    }
    const parts = partsOf(found.lines, true)
    const said = written(parts.own)
    if (said !== '' || found.head !== null) all.push({ head: found.head, text: said })
    waiting.unshift(...parts.older)
  }
  return { text: written(own), older: all, passesOn: false }
}

/** The mail that somebody has passed on. */
export interface PassedMail {
  /** What they have written above it. */
  note: string
  /** What stands above the mail itself, one line for each: who wrote it, when, to whom, and about what. */
  head: Partial<Record<'from' | 'at' | 'to' | 'subject', string>>
  text: string
}
/** A mail that passes another one on, taken apart. Null: it passes none on, or nothing says who has written the other one. */
export function passedIn(text: string, subject = ''): PassedMail | null {
  const lines = linesOf(withoutWarning(text).text)
  const { own, cut } = partsOf(lines, false)
  const kind = kindOf(withoutMark(subject).subject)
  if (cut === null || cut.head === null || cut.kind === 'head' || (cut.kind !== 'forwarded' && kind !== 'passed_on' && (kind === 'answer' || !own.every(isBlank)))) return null
  const head: PassedMail['head'] = {}
  for (const line of cut.head.split('\n')) {
    const one = keyOf(line)
    if (one !== null && one.key !== 'other') head[one.key] ??= one.value
  }
  // Apple's program draws the whole mail as a quote
  const below = lines.slice(cut.body)
  const depth = Math.min(...below.filter((line) => !isBlank(line)).map((line) => line.depth), lines[cut.body - 1]?.depth ?? 0)
  return head.from === undefined ? null : { note: written(own), head, text: withoutWarning(written(below.map((line) => ({ text: line.text, depth: Math.max(0, line.depth - depth) })))).text }
}
