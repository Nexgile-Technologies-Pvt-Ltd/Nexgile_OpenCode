/**
 * Lines that a person suggested with Enter at the end of a list item (QAL). A suggestion is text in the lines that are there, so a new
 * criterion below criterion 5 waits as a second line of criterion 5; accepted, it is what they meant: an item of its own, with a number
 * of its own. A line that goes on with the sentence above it (`THEN …`, or one that begins with spaces) stays in the item, and so does
 * one that says for whom the rule above it holds or what differs (`_Variants: DE_`, SCP-10).
 *
 * A list with quality targets or tasks holds its items as lines (`specListLine`), one below the other: what is indented below one belongs to it.
 */
import type { Fragment, Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { criterionLanguage, EARS_LANGUAGES, SPEC_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { isVariantLine } from '@nexgile/spec-model/variant-marks'
import { N } from './nodes.ts'
import { taskLineIndent } from './serialize.ts'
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

const LINE_NUMBER = /^(\d{1,9})([.)])$/
const indentOf = (line: ProseMirrorNode): number => taskLineIndent(line.type.name, line.attrs).length

/** The last line of `list` that belongs to its line `index`: those indented below it, or only such of them that `belongs` says. */
export function lastBelow(list: ProseMirrorNode, index: number, belongs: (line: ProseMirrorNode) => boolean = () => true): number {
  const indent = indentOf(list.child(index))
  let last = index
  while (last + 1 < list.childCount && indentOf(list.child(last + 1)) > indent && belongs(list.child(last + 1))) last++
  return last
}

/** The list item whose first text a place is in, and the items that count with it. */
interface Item {
  list: ProseMirrorNode
  /** Where the list begins. */
  at: number
  index: number
  /** The text and the number of each item, this one is `items[self]`; without numbers they are null. */
  items: Array<{ text: string; number: number | null }>
  self: number
}

function itemAt($at: ResolvedPos): Item | null {
  const { parent, depth } = $at
  if (depth >= 3 && parent.type.name === N.paragraph && $at.node(-1).type.name === N.listItem && $at.index(-1) === 0) {
    const list = $at.node(-2)
    const numbers = list.type.name === N.orderedList ? numbersOf(list) : null
    return { list, at: $at.before(-2), index: $at.index(-2), items: list.children.map((item, i) => ({ text: item.firstChild?.textContent ?? '', number: numbers?.[i] ?? null })), self: $at.index(-2) }
  }
  // a line without a mark goes on with the one above it
  if (parent.type.name !== N.specListLine || !parent.attrs.marker) return null
  const list = $at.node(-1)
  const index = $at.index(-1)
  const indent = indentOf(parent)
  const isItem = (line: ProseMirrorNode) => line.type.name === N.specListLine && indentOf(line) === indent
  // up and down to the lines of another task
  let [first, last] = [index, index]
  while (first > 0 && (indentOf(list.child(first - 1)) > indent || isItem(list.child(first - 1)))) first--
  while (last + 1 < list.childCount && (indentOf(list.child(last + 1)) > indent || isItem(list.child(last + 1)))) last++
  const lines = list.children.slice(first, last + 1).filter(isItem)
  const items = lines.map((line) => ({ text: line.textContent, number: LINE_NUMBER.test(String(line.attrs.marker)) ? Number.parseInt(String(line.attrs.marker), 10) : null }))
  return { list, at: $at.before(-1), index, items, self: list.children.slice(first, index).filter(isItem).length }
}

/** Whether the words at `from..to` of `line` are the mark of the rule above them: in slanted letters, or typed with the signs of the Markdown. */
function isVariants(line: ProseMirrorNode, from: number, to: number): boolean {
  const text = line.textBetween(from, to, undefined, OBJECT)
  if (isVariantLine(text)) return true
  if (!isVariantLine(`_${text.trim()}_`)) return false
  let isSlanted = true
  line.nodesBetween(from, to, (node, pos) => {
    const words = node.isText ? node.text!.slice(Math.max(0, from - pos), to - pos) : OBJECT
    if (words.trim() !== '' && !node.marks.some((mark) => mark.type.name === N.italic)) isSlanted = false
  })
  return isSlanted
}

const isCriteria = ({ items }: Item): boolean => items.some(({ text, number }) => isNamedItem(text, number !== null))

/**
 * The lines of the words at `from..to` that are items of their own once these words are part of the text, from the first to the last;
 * empty when the words are not the end of an item. `id`: the suggestion that waits with them, and whose struck words go then.
 */
function newLinesAt(doc: ProseMirrorNode, from: number, to: number, id?: string): NewLine[] {
  const $to = doc.resolve(to)
  const item = itemAt($to)
  if (!item || from < $to.start()) return []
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
  const [first, ...rest] = words.split('\n')
  const out: NewLine[] = []
  above += first!
  let at = from + first!.length
  for (const text of rest) {
    const isEmpty = text.trim() === ''
    const isHalf = BEGINS.test(above.trim()) && criterionLanguage(above) === null
    const words = at + 1 - start
    const goesOn = !isEmpty && (/^\s/.test(text) || isVariants(line, words, words + text.length) || (isCriteria(item) && GOES_ON.test(text)) || (isHalf && criterionLanguage(text) !== null && !BEGINS.test(text)))
    // an item without any words has nothing that a new one could stand below
    if (!goesOn && (isEmpty || above.trim() !== '')) out.push({ from: at, marker: isEmpty ? text.length : (MARKER.exec(text)?.[0].length ?? 0), isEmpty })
    above = goesOn ? `${above}\n${text}` : isEmpty ? above : text
    at += 1 + text.length
  }
  return out
}

/** The number that the first new item below `item` gets, or null in a list without numbers. */
function numberBelow(item: Item): number | null {
  const { number } = item.items[item.self]!
  if (number === null) return null
  // the ID of a criterion never changes: a new one gets a number above all of them, also in the middle
  return (isCriteria(item) ? Math.max(...item.items.map((one) => one.number ?? 0)) : number) + 1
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
  const number = numberBelow(itemAt(doc.resolve(from))!)
  return items.map((line, i) => ({ at: line.from + 1 + line.marker, mark: number === null ? '•' : `${number + i}.` }))
}

/** Makes items of their own of the lines in `from..to`, words that were accepted just now. */
export function toItems(tr: Transaction, from: number, to: number): void {
  const lines = newLinesAt(tr.doc, from, to)
  if (lines.length === 0) return
  let end = tr.doc.resolve(from).end()
  const contents: Fragment[] = []
  for (const line of lines.toReversed()) {
    const words = line.from + 1 + line.marker
    if (line.isEmpty) {
      tr.delete(line.from, words)
      end -= words - line.from
      continue
    }
    contents.unshift(tr.doc.slice(words, end).content)
    tr.delete(line.from, end)
    end = line.from
  }
  if (contents.length > 0) addItems(tr, tr.doc.resolve(from), contents)
}

/** Adds an item with each of `contents` below the one at `$at` and all that belongs to it. */
function addItems(tr: Transaction, $at: ResolvedPos, contents: readonly Fragment[]): void {
  const item = itemAt($at)!
  const { list, at, index } = item
  const number = numberBelow(item)
  if ($at.parent.type.name === N.paragraph) {
    // steps are counted anew
    const own = isCriteria(item) ? number : null
    tr.insert($at.after(-1), contents.map((content, i) => $at.node(-1).type.create({ number: own === null ? null : own + i }, $at.parent.type.create(null, content))))
    return
  }
  const line = $at.parent
  const last = lastBelow(list, index)
  const place = (until: number) => at + 1 + list.children.slice(0, until).reduce((size, one) => size + one.nodeSize, 0)
  const isBlank = (gap: unknown): gap is string => typeof gap === 'string' && /\n[^\S\n]*\n/.test(gap)
  const isLast = last === list.childCount - 1
  // the lines stand as far from each other as they did
  const above = index > 0 ? (list.child(index - 1).attrs.gap as unknown) : null
  const gap = isLast ? (isBlank(above) ? above : null) : (list.child(last).attrs.gap as unknown)
  const [, , sign] = LINE_NUMBER.exec(String(line.attrs.marker)) ?? []
  // steps go on counting
  if (number !== null && !isCriteria(item)) {
    let next = number
    for (let i = last + 1; i < list.childCount && indentOf(list.child(i)) >= indentOf(line); i++) {
      const one = list.child(i)
      if (indentOf(one) > indentOf(line)) continue
      if (one.attrs.marker !== `${next}${sign}`) break
      tr.setNodeAttribute(place(i), 'marker', `${next + contents.length}${sign}`)
      next++
    }
  }
  const added = contents.map((content, i) =>
    line.type.create({ marker: number === null ? (line.attrs.marker as string) : `${number + i}${sign}`, indent: line.attrs.indent as string, gap: isLast && i === contents.length - 1 ? null : gap }, content),
  )
  if (isLast && gap !== null) tr.setNodeAttribute(place(last), 'gap', gap)
  tr.insert(place(last + 1), added)
}
