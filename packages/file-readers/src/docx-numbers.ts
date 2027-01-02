/**
 * The numbers Word works out for headings and lists (SCP-1): "3.2.1", "(b)", "REQ-012". They stand in no text of the file,
 * and mammoth leaves them out, so nobody could find or quote "requirement 3.2.1" of a tender. They are written in front of
 * their paragraph as Word shows them.
 *
 * A list that Markdown shows with the same numbers (1., 2., 3. without a break) stays a list, and so do bullets. A bullet that is a tick, a cross or a box
 * says something about its line, so it stands in the text too.
 */
import { isAnswer, signsIn } from '@nexgile/agent-spec/page-looks'
import { allOf, hasWords, isWord, MOST_BASED_ON, textRun, wordElement } from './word-xml.ts'
import { attribute, child, children, type XmlDocument, type XmlElement } from './xml.ts'

/** Levels of a list in Word. */
const LEVELS = 9

interface Level {
  start: number
  format: string
  /** `%1.%2`: what stands around the counts of the levels. */
  text: string
  /** All counts as plain numbers, whatever their own level says ("legal" numbering). */
  isLegal: boolean
  /** The level after which it starts again; 0: never. Null: after any level above it. */
  restartsAfter: number | null
  style: string
}
interface List {
  /** Lists that count together. */
  counts: string
  levels: Map<number, Level>
  /** Counts that begin anew where this list begins, by level. */
  startsAt: Map<number, number>
}
interface Item {
  paragraph: XmlElement
  counts: string
  level: Level
  label: string
  /** Its count, and the place it has among the items right before it, as Markdown would number it. */
  count: number
  place: number
}

const numberIn = (element: XmlElement | null, otherwise: number): number => {
  const text = attribute(element, 'val')
  return /^\d{1,9}$/.test(text) ? Number(text) : otherwise
}

export const letters = (n: number) => String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1)
const ROMAN: ReadonlyArray<[number, string]> = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
export function roman(n: number): string {
  let [left, out] = [n, '']
  for (const [value, sign] of ROMAN) for (; left >= value; left -= value) out += sign
  return out
}

/** A count as its format writes it. Formats of other scripts are written as plain numbers. */
function written(count: number, format: string): string {
  if (count < 1 || count > 3_000) return String(count)
  if (format === 'lowerLetter') return letters(count)
  if (format === 'upperLetter') return letters(count).toUpperCase()
  if (format === 'lowerRoman') return roman(count)
  if (format === 'upperRoman') return roman(count).toUpperCase()
  if (format === 'decimalZero') return String(count).padStart(2, '0')
  return format === 'none' ? '' : String(count)
}

function levelOf(element: XmlElement): Level {
  const fonts = child(child(element, 'rPr'), 'rFonts')
  const format = attribute(child(element, 'numFmt'), 'val') || 'decimal'
  const text = attribute(child(element, 'lvlText'), 'val')
  return {
    start: numberIn(child(element, 'start'), 0),
    format,
    text: format === 'bullet' ? signsIn(attribute(fonts, 'hAnsi') || attribute(fonts, 'ascii'), text) : text,
    isLegal: child(element, 'isLgl') !== null && !['0', 'false', 'off'].includes(attribute(child(element, 'isLgl'), 'val')),
    restartsAfter: child(element, 'lvlRestart') ? numberIn(child(element, 'lvlRestart'), 0) : null,
    style: attribute(child(element, 'pStyle'), 'val'),
  }
}

const levelsIn = (element: XmlElement) =>
  new Map(children(element).flatMap((el): Array<[number, Level]> => (isWord(el, 'lvl') ? [[Number(attribute(el, 'ilvl') || '0'), levelOf(el)]] : [])))

interface Style {
  name: string
  basedOn: string
  listId: string
  level: number | null
}

class Numbering {
  readonly #lists = new Map<string, List>()
  readonly #styles = new Map<string, Style>()

  constructor(numbering: XmlDocument, styles: XmlDocument | null) {
    for (const el of children(styles?.documentElement)) {
      if (!isWord(el, 'style')) continue
      const properties = child(child(el, 'pPr'), 'numPr')
      const level = child(properties, 'ilvl')
      this.#styles.set(attribute(el, 'styleId'), {
        name: attribute(child(el, 'name'), 'val'),
        basedOn: attribute(child(el, 'basedOn'), 'val'),
        listId: attribute(child(properties, 'numId'), 'val'),
        level: level && numberIn(level, 0),
      })
    }
    const kinds = new Map<string, { levels: Map<number, Level>; link: string }>()
    const named = new Map<string, string>()
    for (const el of children(numbering.documentElement)) {
      const id = attribute(el, 'abstractNumId')
      if (isWord(el, 'abstractNum')) kinds.set(id, { levels: levelsIn(el), link: attribute(child(el, 'numStyleLink'), 'val') })
      if (isWord(el, 'num')) named.set(attribute(el, 'numId'), attribute(child(el, 'abstractNumId'), 'val'))
    }
    for (const el of children(numbering.documentElement)) {
      if (!isWord(el, 'num')) continue
      let kind = attribute(child(el, 'abstractNumId'), 'val')
      const linked = this.#styles.get(kinds.get(kind)?.link ?? '')?.listId
      if (linked) kind = named.get(linked) ?? kind
      const levels = new Map(kinds.get(kind)?.levels ?? [])
      const startsAt = new Map<number, number>()
      for (const over of children(el)) {
        if (!isWord(over, 'lvlOverride')) continue
        const at = Number(attribute(over, 'ilvl') || '0')
        const own = child(over, 'lvl')
        if (own) levels.set(at, levelOf(own))
        const start = child(over, 'startOverride')
        if (start) startsAt.set(at, numberIn(start, 1))
      }
      this.#lists.set(attribute(el, 'numId'), { counts: kind, levels, startsAt })
    }
  }

  isHeading(styleId: string): boolean {
    return /^heading [1-9]$/i.test(this.#styles.get(styleId)?.name ?? '')
  }

  /** The list and level of a paragraph: its own, or its style's; null for a paragraph without a number. */
  of(paragraph: XmlElement): { id: string; list: List; at: number } | null {
    const properties = child(paragraph, 'pPr')
    const own = child(properties, 'numPr')
    const styleId = attribute(child(properties, 'pStyle'), 'val')
    let id = attribute(child(own, 'numId'), 'val')
    let at = child(own, 'ilvl') ? numberIn(child(own, 'ilvl'), 0) : null
    const seen = new Set<string>()
    for (let name = styleId; name && !seen.has(name) && seen.size < MOST_BASED_ON && (!id || at === null); name = this.#styles.get(name)?.basedOn ?? '') {
      seen.add(name)
      const style = this.#styles.get(name)
      if (!style?.listId) continue
      if (id && id !== style.listId) break
      id = style.listId
      const levels = this.#lists.get(id)?.levels ?? new Map<number, Level>()
      at ??= [...levels].find(([, level]) => level.style === name)?.[0] ?? style.level
    }
    const list = this.#lists.get(id)
    return id !== '0' && list?.levels.has(at ?? 0) ? { id, list, at: at ?? 0 } : null
  }
}

/** Counts the paragraphs of a document as Word does. */
class Counter {
  readonly #counts = new Map<string, Array<number | undefined>>()
  readonly #begun = new Set<string>()

  next(id: string, list: List, at: number): number {
    const counts = this.#counts.get(list.counts) ?? []
    this.#counts.set(list.counts, counts)
    if (!this.#begun.has(id)) {
      this.#begun.add(id)
      for (const [level, start] of list.startsAt) counts[level] = start - 1
    }
    counts[at] = (counts[at] ?? (list.levels.get(at)?.start ?? 1) - 1) + 1
    for (let below = at + 1; below < LEVELS; below++) {
      const after = list.levels.get(below)?.restartsAfter ?? null
      if (after === null || (after > 0 && at < after)) counts[below] = undefined
    }
    return counts[at]
  }

  /** "3.2.1" of the counts now. A level above that nobody used yet counts as begun. */
  label(list: List, at: number): string {
    const level = list.levels.get(at)!
    const counts = this.#counts.get(list.counts) ?? []
    return level.text
      .replace(/%([1-9])/g, (_, digit: string) => {
        const above = Number(digit) - 1
        const its = list.levels.get(above)
        return written(counts[above] ?? its?.start ?? 1, level.isLegal ? 'decimal' : (its?.format ?? 'decimal'))
      })
      .trim()
  }
}

/** Whether Markdown's own list shows the same number, or Word shows none. */
const showsItself = (item: Item) => item.label === '' || (item.level.format === 'decimal' && /^%[1-9][.)]?$/.test(item.level.text) && item.count === item.place)

const nextTo = (a: XmlElement, b: XmlElement) => {
  let at = a.nextSibling
  while (at && at.localName === null) at = at.nextSibling
  return at === b
}

/** The numbered paragraphs of a document in order, each with its label and its place in a list without a break; and those whose bullet says yes or no. */
function itemsOf(document: XmlDocument, numbering: Numbering, counter: Counter): { items: Item[]; answers: Array<[paragraph: XmlElement, sign: string]> } {
  const items: Item[] = []
  const answers: Array<[paragraph: XmlElement, sign: string]> = []
  /** The paragraph before, and how many items of each level stand right above. */
  let last: XmlElement | null = null
  let places: number[] = []
  for (const paragraph of allOf(document, 'p')) {
    const found = numbering.of(paragraph)
    if (!found) continue
    const { id, list, at } = found
    const level = list.levels.get(at)!
    const count = counter.next(id, list, at)
    if (!last || !nextTo(last, paragraph)) places = []
    places = [...Array.from({ length: at }, (_, i) => places[i] ?? 0), (places[at] ?? 0) + 1]
    last = paragraph
    if (level.format === 'bullet') {
      if (isAnswer(level.text)) answers.push([paragraph, level.text])
    } else items.push({ paragraph, counts: list.counts, level, label: counter.label(list, at), count, place: places[at]! })
  }
  return { items, answers }
}

/** The numbers of a file. A long one is read in parts (DRD-12), and its numbers go on from one part to the next. */
export class Numbers {
  readonly #numbering: Numbering | null
  readonly #counter = new Counter()
  /** How many parts of the file were counted. */
  counted = 0

  constructor(numberingPart: XmlDocument | null, styles: XmlDocument | null) {
    this.#numbering = numberingPart && new Numbering(numberingPart, styles)
  }

  /** Counts the parts before part `index` that nobody counted: ones that are not read now, or could not be read. */
  passTo(index: number, read: (index: number) => XmlDocument): void {
    while (this.counted < index) {
      const at = this.counted++
      if (!this.#numbering) continue
      try {
        itemsOf(read(at), this.#numbering, this.#counter)
      } catch {
        // a part that cannot be read is named in the file's notes
      }
    }
  }

  /** Writes the numbers of the next part into it. */
  write(document: XmlDocument): void {
    this.counted++
    if (this.#numbering) writeNumbers(document, this.#numbering, this.#counter)
  }
}

/** Writes the numbers of headings, and of lists that Markdown would number in another way, into the text. */
function writeNumbers(document: XmlDocument, numbering: Numbering, counter: Counter): void {
  const isHeading = (item: Item) => numbering.isHeading(attribute(child(child(item.paragraph, 'pPr'), 'pStyle'), 'val'))
  const { items, answers } = itemsOf(document, numbering, counter)
  for (const [paragraph, sign] of answers) if (hasWords(paragraph.textContent ?? '')) paragraph.insertBefore(textRun(paragraph, `${sign} `), child(paragraph, 'pPr')?.nextSibling ?? paragraph.firstChild)
  const differs = new Set(items.filter((item) => !isHeading(item) && !showsItself(item)).map((item) => item.counts))
  for (const item of items) {
    if (!isHeading(item) && !differs.has(item.counts)) continue
    const { paragraph, label } = item
    const isCell = paragraph.parentNode !== null && (paragraph.parentNode as XmlElement).localName === 'tc'
    let properties = child(paragraph, 'pPr')
    if (!properties) {
      properties = wordElement(paragraph, 'pPr')
      paragraph.insertBefore(properties, paragraph.firstChild)
    }
    // the number is in the text now: no list
    const own = child(properties, 'numPr')
    if (own) properties.removeChild(own)
    const none = wordElement(paragraph, 'numPr')
    for (const name of ['ilvl', 'numId']) {
      const el = wordElement(paragraph, name)
      el.setAttribute(`${paragraph.tagName.includes(':') ? `${paragraph.tagName.split(':')[0]}:` : ''}val`, '0')
      none.appendChild(el)
    }
    properties.appendChild(none)
    // Word shows the number of an empty paragraph too; it says something in a table's cell only
    if (label && (isCell || hasWords(paragraph.textContent ?? ''))) paragraph.insertBefore(textRun(paragraph, `${label} `), properties.nextSibling)
  }
}
