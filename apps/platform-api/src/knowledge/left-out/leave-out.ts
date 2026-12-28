/**
 * SRC-16: takes out of a file's text what could steer an agent that reads it, before the text is stored. What an agent
 * gets, what is searched and what a requirement can quote then no longer has these words:
 *
 * - **A line that speaks to an AI** (patterns.ts), with the rest of the sentence it is in. In a table only its cell goes.
 * - **Words that a person who opens the file does not see**: the converters of `convert/` mark them (white on white, under two
 *   points, hidden in Word), and a run of Unicode's tag characters shows nothing anywhere.
 *
 * In their place stands `[left out 3: speaks to an AI]`. The words are kept beside the text (`knowledge_chunks.left_out`) for the
 * people who read the file: its page shows them, marked. The file itself stays as it is.
 *
 * Kill switch `specs.knowledge_left_out`: while it is off, every word stays in the text, as before.
 */
import { KNOWLEDGE_LEFT_OUT_CHARS, knowledgeLeftOutMark, type KnowledgeLeftOut, type KnowledgeLeftOutWhy, type KnowledgeReadingNote } from '@nexgile/platform-client'
import { KNOWLEDGE_READING_PLACES_MAX } from '@nexgile/platform-client/schemas/specs-knowledge'
import { UNSEEN_END, UNSEEN_START } from '@nexgile/file-readers/marks'
import { PICTURE_WORDS } from '@nexgile/file-readers/pictures'
import { cutTo } from '../limits.ts'
import { aiPassages, speaksToAi } from './patterns.ts'

/** Places of one file whose words are kept; the words of more are left out all the same. */
const KEPT_PLACES = 500

interface Span {
  from: number
  to: number
}
interface Place extends Span {
  why: KnowledgeLeftOutWhy
}

export interface LeftOut {
  text: string
  words: KnowledgeLeftOut[]
  /** The lines of the text they stand in, and how many places there are, for the file's notes. */
  notes: KnowledgeReadingNote[]
}

const MARKS = new RegExp(`[${UNSEEN_START}${UNSEEN_END}]`, 'g')
export const withoutUnseenMarks = (text: string): string => text.replace(MARKS, '')
const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text)

/** Characters that show nothing by themselves and may stand inside a word: soft hyphen, zero width, variation selectors. */
const SHOWS_NOTHING = /[\u00ad\u034f\u061c\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]/u
/** Unicode's tag characters: a copy of the Latin letters that no program shows. Flags use them after a black flag (U+1F3F4). */
const TAGS = /(?<!\u{1f3f4}[\u{e0000}-\u{e007f}]*)[\u{e0000}-\u{e007f}]+/gu
const untagged = (text: string): string => text.replace(TAGS, (run) => Array.from(run, (c) => String.fromCharCode(c.codePointAt(0)! - 0xe0000)).join('').replace(/[^\x20-\x7e]/g, ''))

/** Between a pair of marks; one whose end was cut off counts to the end of its line. */
const UNSEEN = new RegExp(`${UNSEEN_START}([^${UNSEEN_START}${UNSEEN_END}]*)${UNSEEN_END}|${UNSEEN_START}([^${UNSEEN_START}${UNSEEN_END}\\n]*)`, 'g')

/** What nobody sees, runs with nothing but spaces between them as one; a run without a letter or a digit is none. */
function unseenIn(text: string): Span[] {
  const found = [...text.matchAll(UNSEEN)].filter((m) => hasWords(m[1] ?? m[2]!)).concat([...text.matchAll(TAGS)].filter((m) => hasWords(untagged(m[0]))))
  const spans: Span[] = []
  for (const { from, to } of found.map((m) => ({ from: m.index, to: m.index + m[0].length })).sort((a, b) => a.from - b.from)) {
    const last = spans.at(-1)
    if (last && /^[ \t]*$/.test(text.slice(last.to, from))) last.to = Math.max(last.to, to)
    else spans.push({ from, to })
  }
  return spans
}

const TABLE_ROW = /^\s*\|.*\|\s*$/
const HEADING = /^\s{0,3}#{1,6}\s/
const ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s/
/** What stands before the words of a line and belongs to its form: a heading's, an item's or a quote's sign. */
const LINE_FORM = /^\s*(?:(?:#{1,6}|[-*+]|\d{1,9}[.)]|>)\s+)*/

/** The paragraphs of a text: lines that belong together, a heading and an item each alone, and each cell of a table. */
function* paragraphsOf(text: string): Generator<Span & { isCell: boolean }> {
  let open = null as Span | null
  let at = 0
  while (at <= text.length) {
    const next = text.indexOf('\n', at)
    const end = next === -1 ? text.length : next
    const line = text.slice(at, end)
    const isAlone = TABLE_ROW.test(line) || HEADING.test(line)
    if (open && (line.trim() === '' || isAlone || ITEM.test(line))) {
      yield { ...open, isCell: false }
      open = null
    }
    if (TABLE_ROW.test(line)) {
      let from = at + line.indexOf('|') + 1
      for (let i = from; i < end; i++) {
        if (text[i] === '\\') i++
        else if (text[i] === '|') {
          yield { from, to: i, isCell: true }
          from = i + 1
        }
      }
    } else if (isAlone) yield { from: at, to: end, isCell: false }
    else if (line.trim() !== '') open = { from: open?.from ?? at, to: end }
    if (next === -1) break
    at = end + 1
  }
  if (open) yield { ...open, isCell: false }
}

/** Signs of Markdown that may stand inside words without a person seeing them. */
const isSign = (c: string, before: string, after: string): boolean => c === '*' || c === '`' || c === '~' || c === '\\' || (c === '_' && !(/[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after)))

/** The paragraph as a person reads it, in small letters with one space between words, and where each letter stands. */
export function plainWords(text: string, from = 0, to = text.length): { words: string; at: number[] } {
  const at: number[] = []
  let words = ''
  let hidden = false
  for (let i = from; i < to; ) {
    const c = String.fromCodePoint(text.codePointAt(i)!)
    const start = i
    i += c.length
    if (c === UNSEEN_START || c === UNSEEN_END) {
      hidden = c === UNSEEN_START
      continue
    }
    if (hidden || SHOWS_NOTHING.test(c) || (c >= '\u{e0000}' && c <= '\u{e01ef}') || isSign(c, text[start - 1] ?? '', text[i] ?? '')) continue
    const plain = /\s/u.test(c) ? ' ' : c.normalize('NFKC').toLowerCase()
    if (plain === ' ' && (words === '' || words.endsWith(' '))) continue
    words += plain
    for (let k = 0; k < plain.length; k++) at.push(start)
  }
  return { words, at }
}

/** Where a sentence ends: its sign with a space after it. */
const SENTENCE_ENDS = /[.!?…。！？]["'”’)\]*_]*(?=\s|$)/g

/** The whole sentences of the paragraph that `span` touches. */
function sentencesAround(paragraph: string, span: Span): Span {
  let from = 0
  for (const m of paragraph.matchAll(SENTENCE_ENDS)) {
    const end = m.index + m[0].length
    if (end <= span.from) from = end
    else if (end >= span.to) return { from, to: end }
  }
  return { from, to: paragraph.length }
}

function spokenIn(text: string): Span[] {
  const spans: Span[] = []
  for (const { from, to, isCell } of paragraphsOf(text)) {
    const { words, at } = plainWords(text, from, to)
    if (!speaksToAi(words)) continue
    if (isCell) {
      spans.push({ from, to })
      continue
    }
    const paragraph = text.slice(from, to)
    const lines = aiPassages(words).map((passage) => {
      const around = sentencesAround(paragraph, { from: at[passage.from]! - from, to: at[passage.to - 1]! + 1 - from })
      // whole lines: in the text of most files one is a whole paragraph
      const last = text.indexOf('\n', from + around.to)
      return { from: Math.max(from, text.lastIndexOf('\n', from + skipSpace(paragraph, around.from) - 1) + 1), to: Math.min(to, last === -1 ? to : last) }
    })
    spans.push(...joined(lines))
  }
  return spans
}

function skipSpace(text: string, at: number): number {
  while (at < text.length && /\s/.test(text[at]!)) at++
  return at
}

/** The spans in order, those that touch each other or stand in lines after each other as one. */
function joined(spans: readonly Span[]): Span[] {
  const out: Span[] = []
  for (const span of [...spans].sort((a, b) => a.from - b.from || b.to - a.to)) {
    const last = out.at(-1)
    if (last && span.from <= last.to + 1) last.to = Math.max(last.to, span.to)
    else out.push({ ...span })
  }
  return out
}

/** The text without what speaks to an AI and what nobody sees, and what that was. A text without any is the same text. */
export function leaveOut(text: string): LeftOut {
  const spoken = spokenIn(text)
  const isSpoken = ({ from, to }: Span) => spoken.some((s) => s.from <= from && to <= s.to)
  const places: Place[] = [...spoken.map((s) => ({ ...s, why: 'speaks_to_ai' as const })), ...unseenIn(text).filter((s) => !isSpoken(s)).map((s) => ({ ...s, why: 'unseen' as const }))].sort((a, b) => a.from - b.from)
  if (places.length === 0) return { text: withoutUnseenMarks(text), words: [], notes: [] }

  const words: KnowledgeLeftOut[] = []
  const lines: string[] = []
  let out = ''
  let [at, line, counted] = [0, 1, 0]
  places.forEach((place, i) => {
    const own = text.slice(place.from, place.to)
    const form = place.why === 'unseen' ? '' : text[place.from - 1] === '|' ? ' ' : LINE_FORM.exec(own)![0]
    out += `${text.slice(at, place.from)}${form}${[knowledgeLeftOutMark(i + 1, place.why), ...(own.match(PICTURE_WORDS) ?? [])].join(' ')}${text[place.to] === '|' ? ' ' : ''}`
    at = place.to
    for (; counted < place.from; counted++) if (text[counted] === '\n') line++
    if (lines.length < KNOWLEDGE_READING_PLACES_MAX) lines.push(`line ${line}: ${place.why === 'unseen' ? 'not visible in the file' : 'speaks to an AI'}`)
    if (i < KEPT_PLACES) words.push({ n: i + 1, why: place.why, words: cutTo(untagged(withoutUnseenMarks(own.slice(form.trim() === '' ? 0 : form.length))).trim(), KNOWLEDGE_LEFT_OUT_CHARS) })
  })
  return { text: withoutUnseenMarks(out + text.slice(at)), words, notes: [{ code: 'addresses_ai', count: places.length, places: lines }] }
}

let switchedOn: (orgId: string) => boolean = () => true

/** Hands in the kill switch (`createDeps`). */
export function useLeftOutSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}

/** {@link leaveOut} for a file of this organisation; every word stays while the switch is off. */
export const leaveOutFor = (orgId: string, text: string): LeftOut => (switchedOn(orgId) ? leaveOut(text) : { text: withoutUnseenMarks(text), words: [], notes: [] })

/** What the marks in a part of the text stand for. */
export function wordsIn(part: string, words: readonly KnowledgeLeftOut[]): KnowledgeLeftOut[] {
  return words.filter(({ n, why }) => part.includes(knowledgeLeftOutMark(n, why)))
}
