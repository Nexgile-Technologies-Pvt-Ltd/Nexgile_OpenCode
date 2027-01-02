/** The style sheets of a page: which rules are for an element, and what the strongest of them say. https://www.w3.org/TR/css-cascade-4/ */
import { type Style, styleOf } from './looks.ts'
import { isFor, listed, type Selector, selectorIn, type Tag, type Work } from './selectors.ts'
import { withoutNotes } from './signs.ts'

const MOST_RULES = 5_000
const MOST_STEPS = 5_000_000
/** A person looks at it in a window of this width, in pixels. */
const WIDTH = 1_000

interface Rule extends Selector { order: number; style: Style }
const COLOURS = ['color', 'background', 'background-color', 'background-image']

export class Sheet {
  private readonly rules = new Map<string, Rule[]>()
  private readonly work: Work = { left: MOST_STEPS }
  private count = 0
  private gives = false
  /** A rule that nobody can follow here gives colours to something. Then no colour of the page is known. */
  get hasOthers(): boolean { return this.gives || this.work.left <= 0 }
  get hasRules(): boolean { return this.rules.size > 0 }

  read(text: string): void { this.take(withoutNotes(text).replace(/<!--|-->/g, ' '), 0) }
  private take(css: string, deep: number): void {
    for (let at = 0; at < css.length && this.count < MOST_RULES; ) {
      const begin = css.indexOf('{', at)
      if (begin < 0) return
      // "@import …;" and "@charset …;" stand before the next rule, and have no block
      const before = css.slice(at, begin)
      const said = before.slice(before.lastIndexOf(';') + 1).trim()
      if (said.startsWith('@')) {
        at = afterBlock(css, begin)
        if (deep < 10 && isForUs(said)) this.take(css.slice(begin + 1, css[at - 1] === '}' ? at - 1 : at), deep + 1)
        continue
      }
      const end = css.indexOf('}', begin)
      this.add(said, styleOf(css.slice(begin + 1, end < 0 ? css.length : end)))
      if (end < 0) return
      at = end + 1
    }
  }
  private add(selectors: string, style: Style): void {
    if (this.count++ >= MOST_RULES || style.size === 0) return
    for (const one of listed(selectors)) {
      if (this.count++ >= MOST_RULES) return
      const selector = one === '' ? null : selectorIn(one)
      if (selector === 'never') continue
      if (selector === null) {
        this.gives ||= COLOURS.some((name) => style.has(name))
        continue
      }
      const { key } = selector.parts.at(-1)!
      const all = this.rules.get(key)
      if (all) all.push({ ...selector, order: this.count, style })
      else this.rules.set(key, [{ ...selector, order: this.count, style }])
    }
  }
  /** What the rules and the element itself say, the stronger one last. */
  styleFor(tag: Tag, own: Style): Style {
    if (this.rules.size === 0 || this.work.left <= 0) return own
    const keys = ['*', tag.name, ...new Set(tag.classes.map((one) => `.${one}`)), ...(tag.id === undefined ? [] : [`#${tag.id}`])]
    const found = keys.flatMap((key) => (this.rules.get(key) ?? []).filter((rule) => isFor(rule, tag, this.work))).sort((a, b) => a.weight - b.weight || a.order - b.order)
    if (found.length === 0) return own
    const all: Style = new Map()
    for (const { style } of [...found, { style: own }]) for (const [property, said] of style) if (said.isImportant || !all.get(property)?.isImportant) all.set(property, said)
    return all
  }
}

/** A block of rules that a person gets who looks at the page on a screen. */
function isForUs(said: string): boolean {
  const [, name = '', asked = ''] = /^@([\w-]+)\s*([^]*)$/.exec(said) ?? []
  const own = name.toLowerCase()
  if (own === 'media') return listed(asked.toLowerCase()).some(isShown)
  return own === 'layer' || (own === 'supports' && !/^not\b/i.test(asked))
}
/** "only screen and (max-width: 600px)". */
function isShown(query: string): boolean {
  const isNot = /^not\s/.test(query)
  const [kind, ...asked] = query.replace(/^(?:not|only)\s+/, '').split(/\s*\band\b\s*/)
  const all = [kind ?? '', ...asked].map((one) => one.trim())
  return all.every((one, at) => (at === 0 && /^(?:all|screen|)$/.test(one)) || (one.startsWith('(') && holds(one.slice(1, one.lastIndexOf(')')).trim()))) !== isNot
}
function holds(asked: string): boolean {
  const [, name = '', value = ''] = /^([\w-]+)\s*:\s*(.*)$/.exec(asked) ?? []
  const size = /^(\d{1,6}(?:\.\d{1,4})?)(px|em|rem)?$/.exec(value)
  const points = size ? Number(size[1]) * (size[2] === undefined || size[2] === 'px' ? 1 : 16) : null
  if (/^min-(?:device-)?width$/.test(name)) return points !== null && points <= WIDTH
  if (/^max-(?:device-)?width$/.test(name)) return points !== null && points >= WIDTH
  if (/min-device-pixel-ratio$/.test(name)) return points !== null && points <= 1
  const between = /^(?:width\s*(<=?|>=?)\s*(\d{1,6})px|(\d{1,6})px\s*(<=?|>=?)\s*width)$/.exec(asked)
  if (between) {
    const isLess = between[1] ? between[1].startsWith('<') : between[4]!.startsWith('>')
    const other = Number(between[2] ?? between[3])
    return isLess ? WIDTH <= other : WIDTH >= other
  }
  return /^(?:orientation:\s*landscape|prefers-color-scheme:\s*light|prefers-reduced-motion:\s*no-preference|hover:\s*hover|pointer:\s*fine|color|hover|min-(?:device-)?height:\s*[01](?:px)?)$/.test(asked)
}

/** Behind the sign that closes the block which begins at `begin`. */
function afterBlock(css: string, begin: number): number {
  const sign = /[{}]/g
  sign.lastIndex = begin
  for (let deep = 0, found = sign.exec(css); found; found = sign.exec(css)) {
    deep += found[0] === '{' ? 1 : -1
    if (deep === 0) return sign.lastIndex
  }
  return css.length
}
