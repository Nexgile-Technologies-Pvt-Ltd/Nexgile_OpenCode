/**
 * Lines that a person suggested with Enter at the end of a list item (QAL). A suggestion is text in the lines that are there, so a new
 * criterion below criterion 5 waits as a second line of criterion 5; accepted, it is what they meant: an item of its own, with a number
 * of its own. A line that goes on with the sentence above it (`THEN …`, or one that begins with spaces) stays in the item.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { criterionLanguage, EARS_LANGUAGES, SPEC_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { N } from './nodes.ts'
import { isNamedItem, numbersOf, suggestionIdOf, suggestionPartKind, type SuggestionInDoc } from './suggestions.ts'

/** The start of an item as it is typed or pasted: `- `, `• `, `3. `. */
const MARKER = /^(?:[-*+•]|\d{1,9}[.)])[ \t]+/
const keywords = (parts: ReadonlyArray<'while' | 'when' | 'if' | 'where' | 'then' | 'shall'>, more = '') =>
  new RegExp(`^(?:${[...SPEC_LANGUAGES.flatMap((language) => parts.flatMap((part) => EARS_LANGUAGES[language].keywords[part])), ...more.split('|').filter(Boolean)].join('|')})(?:(?<=')|(?!\\p{L}))`, 'u')
/** What goes on with the criterion above it, in each language of the criteria. */
const GOES_ON = keywords(['then', 'shall'], 'AND|OR|BUT|UND|ODER|ABER|ET|OU|MAIS')
/** What a criterion begins with that still needs its SHALL. */
const BEGINS = keywords(['while', 'when', 'if', 'where'])
const OBJECT = '\ufffc'

interface NewLine {
  /** Where its line break stands. */
  from: number
  /** So many characters after the line break belong to its marker. */
  marker: number
  /** Nothing is written in it. */
  isEmpty: boolean
}

const isCriteria = (list: ProseMirrorNode): boolean => list.children.some((item) => isNamedItem(item.firstChild?.textContent ?? '', list.type.name === N.orderedList))

/**
 * The lines of the words at `from..to` that are items of their own once these words are part of the text, from the first to the last;
 * empty when the words are not the end of an item. `id`: the suggestion that waits with them, and whose struck words go then.
 */
function newLinesAt(doc: ProseMirrorNode, from: number, to: number, id?: string): NewLine[] {
  const $to = doc.resolve(to)
  if ($to.depth < 2 || $to.parent.type.name !== N.paragraph || $to.node(-1).type.name !== N.listItem || $to.index(-1) !== 0 || from < $to.start()) return []
  const line = $to.parent
  const start = $to.start()
  // what else waits at the end of the item goes along with the last line
  let isEnd = true
  let above = ''
  line.forEach((node, offset) => {
    if (start + offset + node.nodeSize > to && !node.marks.some((mark) => suggestionPartKind(mark) === 'insert')) isEnd = false
    if (start + offset < from && !node.marks.some((mark) => suggestionPartKind(mark) === 'delete' && suggestionIdOf(mark) === id)) above += node.isText ? node.text!.slice(0, from - start - offset) : OBJECT
  })
  const words = line.textBetween(from - start, to - start, undefined, OBJECT)
  if (!isEnd || !words.includes('\n')) return []
  const list = $to.node(-2)
  const [first, ...rest] = words.split('\n')
  const out: NewLine[] = []
  above += first!
  let at = from + first!.length
  for (const text of rest) {
    const isEmpty = text.trim() === ''
    const isHalf = BEGINS.test(above.trim()) && criterionLanguage(above) === null
    const goesOn = !isEmpty && (/^\s/.test(text) || (isCriteria(list) && GOES_ON.test(text)) || (isHalf && criterionLanguage(text) !== null && !BEGINS.test(text)))
    // an item without any words has nothing that a new one could stand below
    if (!goesOn && (isEmpty || above.trim() !== '')) out.push({ from: at, marker: isEmpty ? text.length : (MARKER.exec(text)?.[0].length ?? 0), isEmpty })
    above = goesOn ? `${above}\n${text}` : isEmpty ? above : text
    at += 1 + text.length
  }
  return out
}

/** The number that the first of `count` new items below item `index` of `list` gets, or null in a list without numbers. */
function numberBelow(list: ProseMirrorNode, index: number): number | null {
  if (list.type.name !== N.orderedList) return null
  const numbers = numbersOf(list)
  // the ID of a criterion never changes: a new one gets a number above all of them, also in the middle
  return (isCriteria(list) ? Math.max(...numbers) : numbers[index]!) + 1
}

/** A line of a waiting suggestion that is an item of its own once it is accepted: where its words begin, and its mark in the list. */
export interface NewItem {
  at: number
  mark: string
}

/** The items that suggestion `s` of a person adds when it is accepted (`decideSuggestion`), from the first to the last. */
export function newItemsOf(doc: ProseMirrorNode, s: Pick<SuggestionInDoc, 'id' | 'parts'>): NewItem[] {
  const words = s.parts.filter((part) => part.kind === 'insert' && !part.block)
  const last = words.at(-1)
  if (!last) return []
  let { from } = last
  for (const part of words.toReversed()) if (part.to === from) from = part.from
  const items = newLinesAt(doc, from, last.to, s.id).filter((line) => !line.isEmpty)
  if (items.length === 0) return []
  const $at = doc.resolve(from)
  const number = numberBelow($at.node(-2), $at.index(-2))
  return items.map((line, i) => ({ at: line.from + 1 + line.marker, mark: number === null ? '•' : `${number + i}.` }))
}

/** Makes items of their own of the lines in `from..to`, words that were accepted just now. */
export function toItems(tr: Transaction, from: number, to: number): void {
  const lines = newLinesAt(tr.doc, from, to)
  if (lines.length === 0) return
  const $from = tr.doc.resolve(from)
  const [item, list] = [$from.node(-1), $from.node(-2)]
  const behind = $from.after(-1)
  // steps are counted anew
  let number = isCriteria(list) ? numberBelow(list, 0) : null
  if (number !== null) number += lines.filter((line) => !line.isEmpty).length - 1
  let end = $from.end()
  let moved = 0
  for (const line of lines.toReversed()) {
    const words = line.from + 1 + line.marker
    if (line.isEmpty) {
      tr.delete(line.from, words)
      moved += words - line.from
      end -= words - line.from
      continue
    }
    const content = tr.doc.slice(words, end).content
    tr.delete(line.from, end)
    moved += end - line.from
    tr.insert(behind - moved, item.type.create(number === null ? null : { number: number-- }, $from.parent.type.create(null, content)))
    end = line.from
  }
}
