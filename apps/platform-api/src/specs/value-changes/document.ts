/**
 * SOU-3: the places of a changed value in the live text of a page. A place is found again by its words and those beside it, for somebody may
 * have typed since. Only the signs that differ are written ("5" becomes "10" in "5,000 euros"), so everything else keeps its marks, comments
 * stay where they are, and somebody who types beside it is not disturbed. Nothing is written where a suggestion waits on one of these signs.
 */
import { suggestionPartKind, type CollabDocAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { besideOf, isBeside, type PlaceMark } from '@nexgile/spec-model/value-places'
import { lineAt, rewordLine, type LiveWriter, type TextLine } from '../rule-checks/correction.ts'
import type { LiveDoc } from '../rule-ids.ts'
import type { SavedLine } from '../word-changes/document.ts'
import type { SavedPart } from './store.ts'

type Transaction = Parameters<Parameters<CollabDocAdapter['edit']>[2]>[0]
type Doc = ReturnType<CollabDocAdapter['read']>
export type LiveText = { doc: LiveDoc; adapter: CollabDocAdapter; kind: SpecDocumentKind }

export interface PlaceEdit {
  id: string
  mark: PlaceMark
  /** What shall stand there. */
  right: string
  /** Its line as it was before the change that is taken back. */
  saved: SavedLine | null
}
export interface PlacesWritten {
  done: Map<string, SavedPart>
  /** `there`: it has the new words already. `in_the_way`: a suggestion waits on it. */
  refused: Map<string, 'there' | 'in_the_way' | 'changed_meanwhile'>
}

/** Where words stand in a text; `at` counts its UTF-16 units. */
export interface Spot {
  from: number
  to: number
}
/** The words beside a place without their numbers: another place of the same sentence may have the new value already. */
const wordsBeside = ({ before, after }: Pick<PlaceMark, 'before' | 'after'>) => ({ before: before.replace(/\p{N}+/gu, ''), after: after.replace(/\p{N}+/gu, '') })
/** Every place of a text with these words and the same ones beside them: those that are exactly the same first, then those whose neighbours have other numbers. */
function spotsIn(text: string, mark: PlaceMark): { exact: Spot[]; near: Spot[]; loose: Spot[] } {
  const out = { exact: [] as Spot[], near: [] as Spot[], loose: [] as Spot[] }
  const words = wordsBeside(mark)
  if (mark.written === '') return out
  for (let from = text.indexOf(mark.written); from !== -1; from = text.indexOf(mark.written, from + 1)) {
    const to = from + mark.written.length
    // "15,000" does not say "5,000"
    if (/[\p{L}\p{N}]/u.test(text[from]!) && /[\p{L}\p{N}]$/u.test(text.slice(0, from))) continue
    if (/[\p{L}\p{N}]$/u.test(mark.written) && /^[\p{L}\p{N}]/u.test(text.slice(to))) continue
    const beside = besideOf(text, from, to)
    if (beside.before === mark.before && beside.after === mark.after) out.exact.push({ from, to })
    else if (isBeside(beside, mark) && mark.before.length + mark.after.length > 0) out.near.push({ from, to })
    else if (isBeside(wordsBeside(beside), words) && words.before.length + words.after.length > 0) out.loose.push({ from, to })
  }
  return out
}
/** The place that a mark means among the texts of a page, by the number of the text and the place in it. */
export function spotOf(texts: readonly string[], mark: PlaceMark): (Spot & { text: number }) | null {
  const exact: Array<Spot & { text: number }> = []
  const near: Array<Spot & { text: number }> = []
  const loose: Array<Spot & { text: number }> = []
  texts.forEach((text, i) => {
    const found = spotsIn(text, mark)
    exact.push(...found.exact.map((s) => ({ ...s, text: i })))
    near.push(...found.near.map((s) => ({ ...s, text: i })))
    loose.push(...found.loose.map((s) => ({ ...s, text: i })))
  })
  const list = exact.length > 0 ? exact : near
  // of two that differ in their numbers only nobody can say which one it was
  return list[mark.nth] ?? list.at(-1) ?? (loose.length === 1 ? loose[0]! : null)
}
/** The mark of a place as it stands now, counted over all of them. */
export function markAt(texts: readonly string[], at: Spot & { text: number }): PlaceMark {
  const text = texts[at.text]!
  const mark = { ...besideOf(text, at.from, at.to), written: text.slice(at.from, at.to), nth: 0 }
  let nth = 0
  for (let i = 0; i <= at.text; i++) for (const s of spotsIn(texts[i]!, mark).exact) if (i < at.text || s.from < at.from) nth++
  return { ...mark, nth }
}

/** A line of the live text, as `textPieces` reads it: of code each line of its block. */
interface LiveLine {
  /** Where its block starts. */
  block: number
  text: string
  letters: TextLine['letters']
  inserted: number[]
}
function liveLines(doc: Doc): LiveLine[] {
  const out: LiveLine[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    const line = lineAt(doc, pos + 1)
    if (line === null || line.letters.length === 0) return false
    const text = line.letters.map((l) => (l.char === '\ufffc' ? ' ' : l.char)).join('')
    if (node.type.spec.code !== true) {
      // a line break inside a paragraph reads as a space
      out.push({ block: pos + 1, text: text.replaceAll('\n', ' '), letters: line.letters, inserted: line.inserted })
      return false
    }
    let from = 0
    for (const part of text.split('\n')) {
      if (part !== '') out.push({ block: pos + 1, text: part, letters: line.letters.slice(from, from + part.length), inserted: line.inserted })
      from += part.length + 1
    }
    return false
  })
  return out
}

/** The signs that differ: what two texts begin and end with alike stays. */
export function changedSigns(before: string, after: string): Spot & { text: string } {
  const most = Math.min(before.length, after.length)
  let start = 0
  while (start < most && before[start] === after[start]) start++
  // half of an emoji is no sign
  if (start > 0 && /[\ud800-\udbff]/.test(before[start - 1]!)) start--
  let end = 0
  while (end < most - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  if (end > 0 && /[\udc00-\udfff]/.test(before[before.length - end]!)) end--
  return { from: start, to: before.length - end, text: after.slice(start, after.length - end) }
}

type Marks = ReturnType<Doc['resolve']>['parent']['marks']
const sameMarks = (a: Marks, b: Marks): boolean => a.length === b.length && a.every((m, i) => m.eq(b[i]!))

/** Writes the new words into one place. False when something waits there; `mixed`: some of what went had marks of its own. */
function writeAt(tr: Transaction, line: LiveLine, { from: start, to: end }: Spot, right: string): { mixed: boolean } | false {
  const change = changedSigns(line.text.slice(start, end), right)
  const gone = line.letters.slice(start + change.from, start + change.to)
  const near = gone[0] ?? line.letters[start + change.from] ?? line.letters[start + change.from - 1]
  if (!near) return false
  const from = gone[0]?.pos ?? (line.letters[start + change.from]?.pos ?? near.pos + 1)
  const to = gone.length > 0 ? gone.at(-1)!.pos + 1 : from
  if (gone.some((l) => l.fixed) || near.fixed || line.inserted.some((at) => (gone.length > 0 ? at > from && at < to : at === from))) return false
  const marksAt = (pos: number) => tr.doc.nodeAt(pos)!.marks
  const marks = marksAt(near.pos).filter((m) => suggestionPartKind(m) === null)
  const mixed = gone.some((l) => !sameMarks(marksAt(l.pos), marks))
  if (change.text === '') tr.delete(from, to)
  else tr.replaceWith(from, to, tr.doc.type.schema.text(change.text, marks))
  return { mixed }
}

/** Writes the new words into these places. To be called inside a change of the document. */
export function writePlacesIn({ doc, adapter, kind }: LiveText, edits: readonly PlaceEdit[]): PlacesWritten {
  const out: PlacesWritten = { done: new Map(), refused: new Map() }
  const before = adapter.read(doc, kind)
  const lines = liveLines(before)
  const texts = lines.map((l) => l.text)
  const found: Array<{ edit: PlaceEdit; at: Spot & { text: number } }> = []
  const taken = new Set<string>()
  for (const edit of edits) {
    const at = spotOf(texts, edit.mark)
    const key = at && `${at.text}:${at.from}`
    if (at && !taken.has(key!)) {
      taken.add(key!)
      found.push({ edit, at })
      continue
    }
    // written before a process ended, or by a person in between
    const there = spotOf(texts, { ...edit.mark, written: edit.right })
    out.refused.set(edit.id, there ? 'there' : 'changed_meanwhile')
  }
  if (found.length === 0) return out
  // from the end, so that the places before stay as they are
  found.sort((a, b) => b.at.text - a.at.text || b.at.from - a.at.from)
  const saved = new Map<string, SavedLine | null>()
  adapter.edit(
    doc,
    kind,
    (tr) => {
      for (const [index, group] of Map.groupBy(found, (f) => f.at.text)) {
        const line = lines[index]!
        const { parent } = tr.doc.resolve(line.block)
        // a line whose marks were mixed comes back as it was, when nothing else of it changed
        const whole = group.find((f) => f.edit.saved)?.edit.saved ?? null
        if (whole && group.length === found.filter((f) => f.at.text === index).length) {
          const right = group.reduce((text, f) => text.slice(0, f.at.from) + f.edit.right + text.slice(f.at.to), line.text)
          const node = tr.doc.type.schema.nodeFromJSON({ type: parent.type.name, attrs: parent.attrs, content: whole })
          let waits = false
          parent.descendants((child) => void (waits ||= child.marks.some((m) => suggestionPartKind(m) !== null)))
          if (!waits && node.textContent === right) {
            tr.replaceWith(line.block, line.block + parent.content.size, node.content)
            for (const f of group) saved.set(f.edit.id, null)
            continue
          }
        }
        const old = parent.content.toJSON() as SavedLine
        for (const { edit, at } of group) {
          const written = writeAt(tr, line, at, edit.right)
          if (written === false) out.refused.set(edit.id, 'in_the_way')
          else saved.set(edit.id, written.mixed ? old : null)
        }
      }
    },
    'value-changes',
  )
  // where each of them stands now, for going back: its line is the same one, and what was written before it in the line moved it
  const now = liveLines(adapter.read(doc, kind)).map((l) => l.text)
  for (const { edit, at } of found) {
    if (!saved.has(edit.id)) continue
    const moved = found.filter((f) => f.at.text === at.text && f.at.from < at.from && saved.has(f.edit.id)).reduce((n, f) => n + f.edit.right.length - (f.at.to - f.at.from), 0)
    const spot = { text: at.text, from: at.from + moved, to: at.from + moved + edit.right.length }
    const isThere = now.length === texts.length && now[spot.text]?.slice(spot.from, spot.to) === edit.right
    out.done.set(edit.id, { mark: isThere ? markAt(now, spot) : { ...edit.mark, written: edit.right }, line: saved.get(edit.id)! })
  }
  return out
}

/** Suggests the new words for one place; '' takes the sentence out. The writer answers false when something waits there already. */
export const suggestPlace =
  (mark: PlaceMark, right: string): LiveWriter =>
  (live, adapter, kind) => {
    const lines = liveLines(adapter.read(live, kind))
    const at = spotOf(lines.map((l) => l.text), mark)
    return (tr, id) => {
      if (!at) return false
      const line = lines[at.text]!
      const [first, last] = [line.letters[at.from]!, line.letters[at.to - 1]!]
      if (first.fixed || last.fixed) return false
      return rewordLine(tr, id, { start: line.block, letters: line.letters, inserted: line.inserted }, { start: at.from, end: at.to }, right)
    }
  }

export type WrittenInText = { mark: PlaceMark } | 'there' | null
/** The new words in the places of a text that is no page: a step of a test, the purpose of a work item. What became of each, in their order. */
export function writeInText(text: string, edits: ReadonlyArray<Pick<PlaceEdit, 'mark' | 'right'>>): { text: string; places: WrittenInText[] } {
  const lines = text.split('\n')
  const taken = new Set<string>()
  const spots = edits.map(({ mark }) => {
    const at = spotOf(lines, mark)
    const key = at && `${at.text}:${at.from}`
    if (!at || taken.has(key!)) return null
    taken.add(key!)
    return at
  })
  const next = [...lines]
  const found = spots.flatMap((at, i) => (at ? [{ at, right: edits[i]!.right }] : []))
  // from the end, so that the places before stay where they are
  for (const { at, right } of found.toSorted((a, b) => b.at.from - a.at.from)) next[at.text] = next[at.text]!.slice(0, at.from) + right + next[at.text]!.slice(at.to)
  const places = spots.map((at, i): WrittenInText => {
    const { mark, right } = edits[i]!
    if (!at) return spotOf(lines, { ...mark, written: right }) ? 'there' : null
    const moved = found.filter((f) => f.at.text === at.text && f.at.from < at.from).reduce((n, f) => n + f.right.length - (f.at.to - f.at.from), 0)
    return { mark: markAt(next, { text: at.text, from: at.from + moved, to: at.from + moved + right.length }) }
  })
  return { text: next.join('\n'), places }
}

/** Where a mark is in the live text: its place in the document, for a comment on it. Null when it is not there any more. */
export function placeInLive({ doc, adapter, kind }: LiveText, mark: PlaceMark): { from: number; to: number } | null {
  const lines = liveLines(adapter.read(doc, kind))
  const at = spotOf(lines.map((l) => l.text), mark)
  if (!at) return null
  const { letters } = lines[at.text]!
  return { from: letters[at.from]!.pos, to: letters[at.to - 1]!.pos + 1 }
}
