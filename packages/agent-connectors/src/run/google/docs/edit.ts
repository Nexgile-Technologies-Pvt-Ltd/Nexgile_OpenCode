/**
 * Changes of single words: as little as possible is taken out and put in, so that looks, comments and named places stay where they are. Everything is
 * planned from the document as it was read, and asked for from the last place to the first, so that no change moves another one.
 */
import { BadInput } from '../../../calls/fill.ts'
import { type Json, type JsonObject } from '../../../json.ts'
import { isSameJson } from '../../asking.ts'
import type { Paragraph, Part, Piece, Tab } from './model.ts'
import { isOurMark, THING } from './model.ts'
import { rangeAt, styleText, TEXT_FIELDS, typed, type Where, placeAt } from './write.ts'

export interface Place { tab: Tab; part: Part }
export const whereOf = ({ tab, part }: Place): Where => ({ tab: tab.id, part: part.id })

/** Letters with their look over there. */
export interface Styled { text: string; style: JsonObject }
/** A change of words in a paragraph as it can be taken back: from this sign on, so many go away, and these come. */
export interface Turn { from: number; take: number; put: Styled[] }

/** Each sign that people see, with the place where it stands. */
interface Unit { sign: string; at: number; end: number; piece: Piece }
export function unitsOf({ pieces }: Pick<Paragraph, 'pieces'>): Unit[] {
  const units = pieces.filter(({ isNew }) => !isNew).flatMap((piece): Unit[] => (piece.kind === 'text' ? Array.from({ length: piece.text.length }, (_, i) => ({ sign: piece.text[i]!, at: piece.at + i, end: piece.at + i + 1, piece })) : [{ sign: THING, at: piece.at, end: piece.end, piece }]))
  return units.at(-1)?.sign === '\n' ? units.slice(0, -1) : units
}

const SIGNS = new Intl.Segmenter('en', { granularity: 'grapheme' })
/** What people see as one sign, such as an emoji with a skin colour, is never cut. */
export const signsOf = (text: string): string[] => Array.from(SIGNS.segment(text), ({ segment }) => segment)

const wordsIn = (text: string): string[] => text.match(/\s+|\S+/g) ?? []
/** What is different between two texts, without the beginning and the end that they share. */
export function middleOf(old: string, now: string, byWords = false): { from: number; to: number; text: string } {
  const [a, b] = byWords ? [wordsIn(old), wordsIn(now)] : [signsOf(old), signsOf(now)]
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const length = (signs: readonly string[]) => signs.join('').length
  const from = length(a.slice(0, start))
  return { from, to: old.length - length(a.slice(a.length - end)), text: b.slice(start, b.length - end).join('') }
}

interface Edit { place: Place; length?: number; about?: Span; where: Where; from: number; to: number; requests: Json[]; done?: () => void }
interface Span { from: number; to: number }
/** All changes of one step. */
export class Draft {
  private readonly edits: Edit[] = []
  /** `isOnlyProposed`: what is proposed moves no name. */
  constructor(private readonly isOnlyProposed = false) {}

  /** `from` and `to`: what of the part it touches. `done`: does the same to what was read, so that the marks afterwards are known before Google answers. */
  add(place: Place, from: number, to: number, requests: Json[], done?: () => void): void {
    this.edits.push({ place, where: whereOf(place), from, to, requests, ...(done && { done }) })
  }
  /** The same for words that take the place of others: `length` of them. `about`: all the words that somebody has named, of which these are the ones that differ. */
  swap(place: Place, { from, to }: Span, length: number, about: Span, requests: Json[], done: () => void): void {
    this.edits.push({ place, where: whereOf(place), from, to, requests, done, length, about })
  }
  get isEmpty(): boolean {
    return this.edits.every(({ requests }) => requests.length === 0)
  }
  /** Every request, from the last place to the first. After this, what was read holds the changes. */
  finish(): Json[] {
    const all = this.edits.toSorted((a, b) => b.from - a.from || b.to - a.to)
    for (const [index, one] of all.entries()) {
      const next = all.slice(index + 1).find(({ where }) => where.tab === one.where.tab && where.part === one.where.part)
      if (next && (next.to > one.from || (next.from === one.from && next.to === one.to))) throw new BadInput('Two of these changes are about the same words. Say them as one.')
    }
    const [first, after] = this.isOnlyProposed ? [[], new Map<Edit, Json[]>()] : this.names(all)
    for (const { done } of all) done?.()
    return [...first, ...all.flatMap((one) => [...one.requests, ...(after.get(one) ?? [])])]
  }
  /**
   * A place with a name loses the letters that go, and does not get those that come at its edge. So its name is given anew to what stands there now.
   * `after`: behind which change, while everything above it is still where it was.
   */
  private names(all: readonly Edit[]): [Json[], Map<Edit, Json[]>] {
    const [first, after]: [Json[], Map<Edit, Json[]>] = [[], new Map()]
    for (const tab of new Set(all.map(({ place }) => place.tab))) for (const { id, name, ranges } of tab.named) {
      if (isOurMark(name)) continue
      const swaps = ranges.map((range) => all.filter((one): one is Edit & { length: number } => one.length !== undefined && one.place.tab === tab && one.where.part === range.part && isAmong(one, range)))
      // letters that come between two of its own are its own
      if (swaps.every((some, nth) => some.every(({ from, to }) => from === to && from > ranges[nth]!.from && from < ranges[nth]!.to))) continue
      first.push({ deleteNamedRange: { namedRangeId: id } })
      ranges.forEach((range, nth) => {
        const some = swaps[nth]!
        const top = some.at(-1)
        const from = top && top.from < range.from ? top.from : range.from
        const to = some.reduce((sum, one) => sum + one.length - (one.to - one.from), Math.max(range.to, some[0]?.to ?? 0))
        const again = to > from ? [{ createNamedRange: { name, range: rangeAt({ tab: tab.id, part: range.part }, from, to) } }] : []
        if (top) after.set(top, [...(after.get(top) ?? []), ...again])
        else first.push(...again)
      })
    }
    return [first, after]
  }
}

/** Letters that only come in belong to a place when the words belong to it that they were said for. */
const isAmong = ({ from, to, about }: Edit, range: Span): boolean => (from < to ? from < range.to && to > range.from : from >= range.from && from <= range.to && about!.from < range.to && about!.to > range.from)
const isLetter = (sign: string | undefined): boolean => sign !== undefined && /^[\p{L}\p{N}]/u.test(sign)

const isLinked = ({ look }: Piece): boolean => look.link !== undefined

/**
 * Puts other words in place of those from `from` to `to` in a paragraph, both counted in signs that people see. Gives what takes it back, counted before
 * the change. `styles`: exactly these letters with these looks, in place of `text` with the look of the first letter. `byWords`: whole words are taken out
 * and put in, for people who read what is proposed.
 */
export function replaceIn(draft: Draft, place: Place, paragraph: Paragraph, from: number, to: number, text: string, { styles, byWords = false }: { styles?: readonly Styled[]; byWords?: boolean } = {}): Turn | null {
  const units = unitsOf(paragraph)
  const old = units.slice(from, to).map(({ sign }) => sign).join('')
  let part = styles ? { from: 0, to: old.length, text } : middleOf(old, text, byWords)
  if (part.from === part.to && part.text === '') return null
  const lookAt = (index: number): JsonObject => units[index]?.piece.look ?? {}
  // the first letter that goes says how the new ones look. When none goes, the one before says it, as long as it belongs to the words
  const model = part.to > part.from ? from + part.from : part.from > 0 ? from + part.from - 1 : part.to < old.length ? from + part.from : from > 0 ? from - 1 : from
  const look = lookAt(model)
  if (!styles && !byWords && signsOf(old.slice(part.from, part.to)).length === 1) {
    // Of one letter a comment keeps the place only when the new one comes on its side: before the last letter of the words, and behind the first one. Comments begin and end where words do
    const before = signsOf(old.slice(0, part.from)).at(-1)
    const ends = !isLetter(units[from + part.to]?.sign)
    if (before !== undefined && ends && (isLetter(before) || part.to === old.length) && before !== THING && isSameJson(lookAt(from + part.from - before.length), look)) part = { from: part.from - before.length, to: part.to, text: before + part.text }
  }
  const [first, last] = [units[from + part.from], units[from + part.to - 1]]
  const taken = units.slice(from + part.from, from + part.to)
  if (taken.some(({ sign }) => sign === THING)) throw new BadInput('Among these words stands something that is no text, such as a picture, a person or the number of a note, and it would be lost. Say in "find" which words are meant.')
  const begin = first?.at ?? paragraph.end - 1
  const end = part.to > part.from ? last!.end : begin
  if (end - begin !== taken.length) throw new BadInput('In the middle of these words stands a proposal of somebody. Have it taken over or refused first.')
  const where = whereOf(place)
  const requests: Json[] = []
  const signs = signsOf(old.slice(part.from, part.to))
  const put = typed(part.text)
  // behind the first letter, so that it looks like it. A proposal stands behind the words that would go, where people look for it
  const isInside = signs.length > 1 && !byWords
  let placed: number | null = null
  if (put !== '') {
    placed = isInside ? begin + signs[0]!.length : end
    requests.push({ insertText: { location: placeAt(where, placed), text: put } })
    const before = isInside ? units[from + part.from + signs[0]!.length - 1] : units[from + part.to - 1]
    const isAlike = before !== undefined && isSameJson(before.piece.look, look) && (isInside || !isLinked(before.piece))
    if (styles) {
      let at = placed
      for (const { text: some, style } of styles) {
        const length = typed(some).length
        if (length > 0) requests.push(styleText(where, at, at + length, style, TEXT_FIELDS))
        at += length
      }
    } else if (!isAlike) requests.push(styleText(where, placed, placed + put.length, look, TEXT_FIELDS))
  }
  if (end > begin) {
    const cut = placed === null ? end : placed
    if (end > cut) requests.push({ deleteContentRange: { range: rangeAt(where, cut + put.length, end + put.length) } })
    if (cut > begin) requests.push({ deleteContentRange: { range: rangeAt(where, begin, cut) } })
  }
  const turn: Turn = { from: from + part.from, take: put.length, put: styledOf(taken) }
  const about = { from: units[from]?.at ?? begin, to: units[to - 1]?.end ?? end }
  draft.swap(place, { from: begin, to: end }, put.length, about, requests, () => spliced(paragraph, from + part.from, from + part.to, styles ?? [{ text: put, style: look }]))
  return turn
}
/** Letters that look the same stand together. */
export function styledOf(units: readonly Unit[]): Styled[] {
  const all: Styled[] = []
  let last: Piece | null = null
  for (const { sign, piece } of units) {
    if (last === piece) all.at(-1)!.text += sign
    else all.push({ text: sign, style: piece.look })
    last = piece
  }
  return all
}
/** Does to what was read what the requests do to the document. The places in it are not right any more afterwards, and nobody needs them. */
function spliced(paragraph: Paragraph, from: number, to: number, put: readonly Styled[]): void {
  const units = unitsOf(paragraph)
  const kept = (some: readonly Unit[]): Piece[] => {
    const pieces: Piece[] = []
    let last: Piece | null = null
    for (const { sign, piece } of some) {
      if (last === piece && piece.kind === 'text') pieces.at(-1)!.text += sign
      else pieces.push(piece.kind === 'text' ? { ...piece, text: sign } : piece)
      last = piece
    }
    return pieces
  }
  paragraph.pieces = [...kept(units.slice(0, from)), ...put.map(({ text, style }) => pieceOf(text, style)), ...kept(units.slice(to))]
}
export const pieceOf = (text: string, look: JsonObject): Piece => ({ kind: 'text', text, at: 0, end: 0, look, id: '', isNew: false, isGone: false, proposals: [] })

/** Several changes of one paragraph, each counted before all of them, as they stand afterwards. */
export function turnsAfter(turns: readonly Turn[]): Turn[] {
  let by = 0
  return turns.toSorted((a, b) => a.from - b.from).map((turn) => {
    const now = { ...turn, from: turn.from + by }
    by += turn.take - turn.put.reduce((sum, { text }) => sum + text.length, 0)
    return now
  })
}
