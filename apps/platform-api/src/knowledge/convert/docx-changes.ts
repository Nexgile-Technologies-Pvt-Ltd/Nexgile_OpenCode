/**
 * The open tracked changes of a Word part (DRD-2.2): text somebody inserted, deleted or moved and nobody accepted or
 * rejected yet. Both the old and the new text stay in the file's text, each between marks (`marks.ts`): a reader sees
 * `[deleted: 2 days][inserted: 5 days]`, where mammoth alone would read the change as accepted.
 *
 * What counts as one change is what a person made in one go: runs that Word split for their formatting, an insertion
 * that goes on over the next paragraphs, and rows of a table next to each other are one; text that was moved is one,
 * not two. A change of formatting alone is none, nor is one of a paragraph's end without any text.
 */
import { CHANGE_END, CHANGE_START, type ChangeKind } from './marks.ts'
import { allOf, hasWords, isWord, runsOf, runText, textRun, wordElement } from './word-xml.ts'
import { attribute, child, children, descendants, remove, rename, type XmlDocument, type XmlElement, type XmlNode } from './xml.ts'

const KINDS: Readonly<Record<string, ChangeKind>> = { ins: 'inserted', del: 'deleted', moveFrom: 'movedFrom', moveTo: 'movedTo' }
const kindOf = (el: XmlElement): ChangeKind | null => (Object.hasOwn(KINDS, el.localName) && isWord(el, el.localName) ? KINDS[el.localName]! : null)

/** The change around a paragraph's runs, not the note in its properties that its end was inserted or deleted. */
const isChange = (el: XmlElement) => kindOf(el) !== null && !['rPr', 'trPr'].includes((el.parentNode as XmlElement).localName)

/** What may stand between two parts of one change without being text. */
const SILENT = new Set(['bookmarkStart', 'bookmarkEnd', 'proofErr', 'permStart', 'permEnd', 'commentRangeStart', 'commentRangeEnd', 'moveFromRangeStart', 'moveFromRangeEnd', 'moveToRangeStart', 'moveToRangeEnd'])

const isPicture = (el: XmlElement) => descendants(el).some((d) => isWord(d, 'drawing') || isWord(d, 'pict') || isWord(d, 'object'))

/** A row or cell that was inserted or deleted whole (`w:trPr`, `w:tcPr`): its text gets the change itself, and mammoth does not drop the row. */
function changesOfRows(document: XmlDocument): Set<XmlElement> {
  const whole = new Set<XmlElement>()
  for (const properties of descendants(document).filter((el) => isWord(el, 'trPr') || isWord(el, 'tcPr'))) {
    for (const [name, change] of [['ins', 'ins'], ['del', 'del'], ['cellIns', 'ins'], ['cellDel', 'del']] as const) {
      const note = child(properties, name)
      if (!note) continue
      const place = properties.parentNode as XmlElement
      for (const paragraph of allOf(place, 'p')) {
        for (const part of children(paragraph)) {
          if (part.localName === 'pPr' || SILENT.has(part.localName) || kindOf(part) !== null) continue
          const around = wordElement(paragraph, change)
          around.setAttribute('author', attribute(note, 'author'))
          paragraph.insertBefore(around, part)
          around.appendChild(part)
        }
      }
      remove(note)
      whole.add(place)
    }
  }
  return whole
}

/** Two changes of one kind and one author next to each other are one. */
function joinNeighbours(document: XmlDocument): void {
  for (const change of descendants(document).filter(isChange)) {
    if (!change.parentNode) continue
    for (;;) {
      const between: XmlNode[] = []
      let next = change.nextSibling
      while (next && (next.nodeType !== 1 || SILENT.has((next as XmlElement).localName))) {
        between.push(next)
        next = next.nextSibling
      }
      const other = next as XmlElement | null
      if (!other || kindOf(other) !== kindOf(change) || attribute(other, 'author') !== attribute(change, 'author')) break
      for (const node of between) change.appendChild(node)
      while (other.firstChild) change.appendChild(other.firstChild)
      remove(other)
    }
  }
}

/** The paragraph a node is in, and the inserted or deleted row or cell around it, if there is one. */
function around(node: XmlElement, whole: Set<XmlElement>): { paragraph: XmlElement | null; row: XmlElement | null } {
  let paragraph: XmlElement | null = null
  for (let at = node.parentNode as XmlElement | null; at; at = at.parentNode as XmlElement | null) {
    if (!paragraph && at.localName === 'p') paragraph = at
    if (whole.has(at)) return { paragraph, row: at }
  }
  return { paragraph, row: null }
}

/** How many changes there are, before they are taken apart. */
function countChanges(document: XmlDocument, whole: Set<XmlElement>): number {
  const says = (change: XmlElement) => runsOf(change).some((r) => hasWords(runText(r))) || isPicture(change)
  const changes = descendants(document).filter((el) => isChange(el) && says(el))
  let count = 0
  // text that was moved: its old and new place have one name
  const moves = new Set(descendants(document).flatMap((el) => (isWord(el, 'moveFromRangeStart') || isWord(el, 'moveToRangeStart') ? [attribute(el, 'name')] : [])))
  const from = changes.filter((el) => kindOf(el) === 'movedFrom').length
  const to = changes.filter((el) => kindOf(el) === 'movedTo').length
  if (from + to > 0) count += moves.size || Math.max(from, to)

  const paragraphs = allOf(document, 'p')
  const order = new Map(paragraphs.map((p, i) => [p, i]))
  /** The change that the paragraph's end belongs to. */
  const endOf = (paragraph: XmlElement) => children(child(child(paragraph, 'pPr'), 'rPr')).map(kindOf).find((kind) => kind) ?? null
  /** The first and the last run with text of each paragraph, and whether a change holds it: no other text is on that side. */
  const edges = new Map(paragraphs.map((p) => [p, runsOf(p).filter((r) => hasWords(runText(r)))] as const).map(([p, runs]) => [p, [runs[0], runs.at(-1)]]))
  const reaches = (change: XmlElement, side: 0 | 1) => {
    const edge = edges.get(around(change, whole).paragraph!)?.[side]
    return edge === undefined || holds(change, edge)
  }
  let last: { change: XmlElement; paragraph: number; row: XmlElement | null } | null = null
  for (const change of changes) {
    const kind = kindOf(change)!
    if (kind === 'movedFrom' || kind === 'movedTo') continue
    const { paragraph, row } = around(change, whole)
    const at = order.get(paragraph!) ?? -1
    const goesOn =
      last !== null &&
      kindOf(last.change) === kind &&
      attribute(last.change, 'author') === attribute(change, 'author') &&
      // in the same row, or in the next one
      ((row !== null && last.row !== null && (row === last.row || nextElement(last.row) === row)) ||
        // or over the end of every paragraph between them, with no other text beside it
        (at > last.paragraph && paragraphs.slice(last.paragraph, at).every((p) => endOf(p) === kind) && reaches(last.change, 1) && reaches(change, 0) && paragraphs.slice(last.paragraph + 1, at).every((p) => edges.get(p)![0] === undefined)))
    if (!goesOn) count += 1
    last = { change, paragraph: at, row }
  }
  return count
}

function holds(outer: XmlElement, el: XmlElement): boolean {
  for (let at: XmlElement | null = el; at; at = at.parentNode as XmlElement | null) if (at === outer) return true
  return false
}
function nextElement(el: XmlElement): XmlElement | null {
  let next = el.nextSibling
  while (next && next.nodeType !== 1) next = next.nextSibling
  return next as XmlElement | null
}
/** Deleted text and field codes under the names that readers of the text know. */
function restoreDeletedText(change: XmlElement): void {
  for (const [deleted, name] of [['delText', 't'], ['delInstrText', 'instrText']] as const) {
    for (const el of allOf(change, deleted)) {
      const restored = wordElement(el, name)
      restored.appendChild(el.ownerDocument.createTextNode(el.textContent ?? ''))
      el.parentNode!.insertBefore(restored, el)
      remove(el)
    }
  }
}

/**
 * Puts the marks around the text of every open change and makes it an element without a meaning, so that all its text is
 * read. Answers how many changes there are, and the runs that no longer hold (deleted, or moved away).
 */
export function markChanges(document: XmlDocument): { changes: number; gone: Set<XmlElement> } {
  const whole = changesOfRows(document)
  joinNeighbours(document)
  const changes = countChanges(document, whole)
  const gone = new Set<XmlElement>()
  for (const change of descendants(document).filter(isChange)) {
    const kind = kindOf(change)!
    restoreDeletedText(change)
    const runs = runsOf(change)
    if (kind === 'deleted' || kind === 'movedFrom') for (const run of runs) gone.add(run)
    const words = runs.some((r) => hasWords(runText(r)))
    const marked = words || isPicture(change)
    if (marked) {
      if (!words) change.insertBefore(textRun(change, 'picture'), change.firstChild)
      change.insertBefore(textRun(change, CHANGE_START[kind]), change.firstChild)
      change.appendChild(textRun(change, CHANGE_END))
    }
    // an element that only holds others: mammoth reads what is in it
    rename(change, 'smartTag')
  }
  // mammoth joins a paragraph whose end was deleted with the next one: that change is still open too
  for (const el of descendants(document)) if (kindOf(el) !== null && (el.parentNode as XmlElement).localName === 'rPr') remove(el)
  return { changes, gone }
}
