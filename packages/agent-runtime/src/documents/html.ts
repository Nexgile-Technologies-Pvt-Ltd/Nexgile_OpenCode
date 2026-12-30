/**
 * From HTML to text: headings, paragraphs, lists and the rows of tables. What a browser does not show is left out, because a person who
 * checks the document would not see it either: an agent must not read a hidden instruction.
 */
import { areSetApart } from '@nexgile/file-readers/set-apart'
import { Parser } from 'htmlparser2'
import { Blocks, type Converted } from '@nexgile/agent-spec/documents'
import { plainWords, struck } from '@nexgile/agent-spec/documents'
import { Tables } from './tables.ts'

const SKIPPED = new Set(['script', 'style', 'noscript', 'template', 'svg', 'math', 'head', 'select', 'iframe', 'object', 'canvas'])
/** Elements that run on in the middle of a line. Every other one begins a new one. */
const IN_LINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'font', 'i', 'img', 'ins', 'kbd', 'label', 'mark', 'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'time', 'tt', 'u', 'var', 'wbr'])
/** Those of them that a style sheet sets apart, on lines or in boxes of their own. */
const SET_APART = new Set(['a', 'span', 'strong', 'b', 'em', 'i', 'small', 'time', 'label'])
const STRUCK = new Set(['s', 'strike', 'del'])
const LINE_THROUGH = /(?:^|;)\s*text-decoration(?:-line)?\s*:[^;]*\bline-through\b/i
const SECTIONS = new Set(['thead', 'tbody', 'tfoot'])
/** Over how many rows or columns a cell lies. */
const numberOf = (written: string | undefined): number => Math.max(1, Number.parseInt(written ?? '1', 10) || 1)
const HIDDEN = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|font-size\s*:\s*0(?:[a-z%]*)?\s*(?:;|$|!)|opacity\s*:\s*0(?:\.0+)?\s*(?:;|$|!))/i

type Attributes = Readonly<Record<string, string>>
/** Which part of a page counts. */
export interface OfPage {
  /** What stands in none of these is left out. Without it, everything counts. */
  isIn?(name: string, attributes: Attributes): boolean
  /** What stands in one of these is left out, such as a menu. `within`: which of these are open around it. */
  isOut?(name: string, attributes: Attributes, within: { article: boolean; section: boolean }): boolean
}

/** An `<ol>`: the number of its next item, and how it writes its numbers. */
interface Numbers { next: number; by: 1 | -1; type: string }
const letters = (n: number): string => String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1)
const ROMAN: ReadonlyArray<readonly [number, string]> = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
function roman(n: number): string {
  let [left, signs] = [n, '']
  for (const [value, sign] of ROMAN) for (; left >= value; left -= value) signs += sign
  return signs
}
/** As a browser shows it: a rule says "see (b)" or "step 3", and nothing else in the text says which one that is. */
function numbered(n: number, type: string): string {
  const signs = n < 1 || n > 1_000 ? String(n) : /^a$/i.test(type) ? letters(n) : /^i$/i.test(type) ? roman(n) : String(n)
  return `${type === 'A' || type === 'I' ? signs.toUpperCase() : signs}. `
}
const wholeOf = (written: string | undefined): number | null => (/^\s*[+-]?\d{1,9}\s*$/.test(written ?? '') ? Number(written) : null)
const BULLET = '- '
/** Items that begin with an item have the signs of both. More than this is nobody's list. */
const MOST_SIGNS = 40

/** Where an element of `SET_APART` ends in the text and the next one begins, with nothing between them. */
interface Seam {
  at: number
  /** Where the first one began, and where the next one ends. */
  from: number
  to: number
  areLinks: boolean
}

/** So much of each side says whether it is more than a word. */
const MOST_AROUND = 200
/** The text with a space at each seam where a browser shows two words. */
function unglued(text: string, seams: readonly Seam[]): string {
  let [whole, done] = ['', 0]
  for (const { at, from, to, areLinks } of seams) {
    const [before, after] = [text.slice(Math.max(from, at - MOST_AROUND), at), text.slice(at, Math.min(to, at + MOST_AROUND))]
    if (/\s/.test(before.at(-1)!) || after === '' || /^\s/.test(after) || !(areLinks || areSetApart(before, after))) continue
    whole += `${text.slice(done, at)} `
    done = at
  }
  return whole + text.slice(done)
}

export function addHtml(html: string, blocks: Blocks, { isIn, isOut }: OfPage = {}): void {
  let text = ''
  let level: number | undefined
  /** How many of the open elements hide what is in them; each open element says whether it is one. */
  let hidden = isIn ? 1 : 0
  const open: Array<{ isHidden: boolean; isStruck: boolean; isIn: boolean; nth: number; from: number; seam?: Seam }> = []
  let preformatted = 0
  let quoted = 0
  let struckOut = 0
  /** The open lists. Null: one whose items have no numbers. */
  const lists: Array<Numbers | null> = []
  /** What stands before the first words of an item. They can come in a paragraph of their own, or never: an item with nothing but a sign to press. */
  let sign = ''
  const within = { article: 0, section: 0 }
  let seams: Seam[] = []
  /** The number of this text. An element can begin in one and end in another. */
  let nth = 0
  /** The last element of `SET_APART` that had words, until others come. */
  let ended: { from: number; at: number; isLink: boolean } | null = null
  /** The rules of a `<style>`, and the classes that draw a line through words, as Google Docs writes them. */
  let rules: string | null = null
  const struckClasses = new Set<string>()
  const tables = new Tables(blocks)

  const flush = () => {
    ended = null
    nth++
    if (seams.length > 0) text = unglued(text, seams)
    seams = []
    if (text.trim() === '') return void (text = '')
    // a heading in a list is one without its dot, and its number is a part of it
    if (sign !== '') text = `${level !== undefined && sign === BULLET ? '' : sign}${text.trimStart()}`
    sign = ''
    tables.add({ text, ...(level === undefined ? {} : { level }), ...(quoted > 0 ? { isQuoted: true } : {}) })
    text = ''
  }
  const parser = new Parser({
    onopentag(name, attributes) {
      const isHidden = SKIPPED.has(name) || 'hidden' in attributes || HIDDEN.test(attributes.style ?? '') || isOut?.(name, attributes, { article: within.article > 0, section: within.section > 0 }) === true
      const isInside = isIn?.(name, attributes) === true
      const isStruck = STRUCK.has(name) || LINE_THROUGH.test(attributes.style ?? '') || (struckClasses.size > 0 && (attributes.class ?? '').split(/\s+/).some((one) => struckClasses.has(one)))
      const own: (typeof open)[number] = { isHidden, isStruck, isIn: isInside, nth, from: 0 }
      open.push(own)
      if (name === 'article' || name === 'section') within[name]++
      if (name === 'style') rules = ''
      if (isHidden) hidden++
      if (isInside) hidden--
      if (hidden > 0) return
      if (name === 'br') text += '\n'
      else if (name === 'img' && attributes.alt) text += ` [picture: ${plainWords(attributes.alt)}] `
      else if (!IN_LINE.has(name)) flush()
      if (SET_APART.has(name) && ended?.at === text.length && text !== '' && preformatted === 0) {
        if (seams.at(-1)?.at !== text.length) seams.push({ at: text.length, from: ended.from, to: text.length, areLinks: false })
        own.seam = seams.at(-1)!
        own.seam.areLinks ||= name === 'a' && ended.isLink
      }
      own.nth = nth
      own.from = text.length
      if (name === 'table') {
        if (sign !== '' && sign !== BULLET) tables.add({ text: sign })
        sign = ''
        tables.openTable()
      } else if (SECTIONS.has(name)) tables.openSection(name === 'thead')
      else if (name === 'tr') tables.openRow()
      else if (name === 'td' || name === 'th') tables.openCell({ across: numberOf(attributes.colspan), down: attributes.rowspan?.trim() === '0' ? Infinity : numberOf(attributes.rowspan), isName: name === 'th' })
      if (name === 'ul' || name === 'menu') lists.push(null)
      if (name === 'ol') lists.push({ next: wholeOf(attributes.start) ?? 1, by: 'reversed' in attributes ? -1 : 1, type: attributes.type?.trim() ?? '' })
      if (name === 'li') {
        const list = lists.at(-1)
        const before = sign === BULLET || sign.length > MOST_SIGNS ? '' : sign
        if (list) {
          const number = wholeOf(attributes.value) ?? list.next
          list.next = number + list.by
          sign = before + numbered(number, list.type)
        } else sign = before + BULLET
      }
      if (name === 'blockquote') quoted++
      if (name === 'pre') preformatted++
      if (isStruck) struckOut++
      const heading = /^h([1-6])$/.exec(name)
      if (heading) level = Number(heading[1])
    },
    ontext(part) {
      if (rules !== null) rules += part
      if (hidden > 0) return
      const words = plainWords(preformatted > 0 ? part : part.replace(/\s+/g, ' '))
      text += struckOut > 0 ? struck(words) : words
    },
    onclosetag(name) {
      const { isHidden: wasHidden = false, isStruck = false, isIn: wasIn = false, nth: of = -1, from: began = 0, seam } = open.pop() ?? {}
      if (name === 'article' || name === 'section') within[name]--
      if (name === 'style' && rules !== null) {
        for (const rule of rules.split('}')) {
          const [names, look] = rule.split('{').slice(-2)
          if (look !== undefined && LINE_THROUGH.test(look)) for (const [, one] of names!.matchAll(/(?:^|,)\s*[a-z]*\.([\w-]+)\s*(?=,|$)/gi)) struckClasses.add(one!)
        }
        rules = null
      }
      if (hidden === 0) {
        if (!IN_LINE.has(name) && name !== 'br') flush()
        const from = of === nth ? began : 0
        if (seam && of === nth) seam.to = text.length
        if (SET_APART.has(name) && from < text.length) ended = { from, at: text.length, isLink: name === 'a' }
        if (name === 'td' || name === 'th') tables.closeCell()
        else if (name === 'tr') tables.closeRow()
        else if (name === 'table') tables.closeTable()
        else if (SECTIONS.has(name)) tables.openSection()
        if (name === 'ul' || name === 'menu' || name === 'ol') lists.pop()
        if (name === 'li') sign = ''
        if (name === 'blockquote') quoted--
        if (name === 'pre') preformatted--
        if (isStruck) struckOut--
        if (/^h[1-6]$/.test(name)) level = undefined
      }
      if (wasHidden) hidden--
      if (wasIn) hidden++
    },
  })
  parser.write(html)
  parser.end()
  flush()
}

export function convertHtml(html: string): Converted {
  const blocks = new Blocks()
  addHtml(html, blocks)
  return blocks.result()
}
