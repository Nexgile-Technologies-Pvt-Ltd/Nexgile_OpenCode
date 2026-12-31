/**
 * The part of CSS that the own HTML of a design can use. What may stand in it is a list, because mail programs know little of it, and because whatever can
 * hide, cover or fetch something has no place in an email that asks for an answer. Everything else is named with its line.
 */
import { type Colour, readColour, writeColour } from './colours.ts'

export type StyleProblem = 'style' | 'picture'
export interface Declaration {
  name: string
  value: string
  isImportant: boolean
}
/** What a style says about whether something can be seen. It never gets into an email: the cleaner takes out what it hides. */
export const HIDING = ['display', 'visibility', 'opacity', 'max-height', 'height'] as const
type Read = Pick<Declaration, 'name' | 'value'>[] | StyleProblem

const LENGTH = /^(?:0|\d{1,4}(?:\.\d{1,3})?(?:px|pt|em|rem|%))$/
const inPoints: Record<string, number> = { px: 1, pt: 4 / 3, em: 16, rem: 16 }
/** The length in pixels, where it does not depend on what is around it. */
export function pixelsOf(value: string): number | null {
  const [, number, unit = 'px'] = /^(\d+(?:\.\d+)?)(px|pt|em|rem)?$/.exec(value) ?? []
  return number === undefined ? null : Number(number) * inPoints[unit]!
}

const oneOf = (...words: string[]) => (value: string) => (words.includes(value) ? value : null)
const colour = (value: string): string | null => { const read = readColour(value); return read && writeColour(read) }
const lengths = (most: number, more: readonly string[] = []) => (value: string) => {
  const parts = value.split(/\s+/)
  return parts.length <= most && parts.every((part) => LENGTH.test(part) || more.includes(part)) ? parts.join(' ') : null
}
const between = (least: number, most: number) => (value: string) => { const pixels = pixelsOf(value); return pixels !== null && pixels >= least && pixels <= most ? value : null }
const border = (value: string): string | null => {
  if (/^(?:0|0px|none)$/.test(value)) return 'none'
  const [, width, style, of] = /^(\d{1,2}(?:\.\d+)?px)\s+(solid|dashed|dotted|double)\s+(.+)$/.exec(value) ?? []
  const read = of === undefined ? null : colour(of)
  return read && `${width} ${style} ${read}`
}
/** In a font of signs nobody can read who asks. */
const SIGNS = /wingdings|webdings|symbol|dingbat|emoji|barcode|icon|blank/i
const family = (value: string): string | null => (/^[\w\s,'"-]{1,200}$/.test(value) && !SIGNS.test(value) && (value.match(/["']/g)?.length ?? 0) % 2 === 0 ? value.replaceAll('"', "'") : null)
const lineHeight = (value: string): string | null => (/^(?:normal|[1-3](?:\.\d{1,3})?|1\d\d%|2\d\d%)$/.test(value) || (pixelsOf(value) ?? 0) >= 1 ? value : null)

const KNOWN: Readonly<Record<string, (value: string) => string | null>> = {
  color: colour, 'background-color': colour,
  'font-family': family, 'font-size': (value) => (LENGTH.test(value) ? value : null), 'font-weight': oneOf('normal', 'bold', '400', '500', '600', '700', '800', '900'), 'font-style': oneOf('normal', 'italic'), 'line-height': lineHeight,
  'text-align': oneOf('left', 'right', 'center', 'start', 'end'), 'text-decoration': oneOf('none', 'underline'), 'text-transform': oneOf('none', 'uppercase', 'lowercase', 'capitalize'), 'letter-spacing': (value) => (value === 'normal' ? value : between(0, 6)(value)),
  'vertical-align': oneOf('top', 'middle', 'bottom', 'baseline'), 'white-space': oneOf('normal', 'pre-line'),
  padding: lengths(4), 'padding-top': lengths(1), 'padding-right': lengths(1), 'padding-bottom': lengths(1), 'padding-left': lengths(1),
  margin: lengths(4, ['auto']), 'margin-top': lengths(1), 'margin-right': lengths(1, ['auto']), 'margin-bottom': lengths(1), 'margin-left': lengths(1, ['auto']),
  border, 'border-top': border, 'border-right': border, 'border-bottom': border, 'border-left': border, 'border-radius': lengths(4), 'border-collapse': oneOf('collapse', 'separate'), 'border-spacing': lengths(2),
  width: (value) => (value === 'auto' || value.endsWith('%') ? lengths(1, ['auto'])(value) : between(16, 1_000)(value)), 'max-width': (value) => (value === 'none' || value.endsWith('%') ? lengths(1, ['none'])(value) : between(16, 1_000)(value)),
  display: oneOf('block', 'inline', 'inline-block', 'table', 'table-row', 'table-cell', 'none'), visibility: oneOf('visible', 'hidden', 'collapse'), opacity: (value) => (/^(?:0|1|0?\.\d+|1\.0+|\d{1,3}%)$/.test(value) ? value : null),
  height: (value) => (value === 'auto' ? value : lengths(1)(value)), 'max-height': (value) => (value === 'none' ? value : lengths(1)(value)),
}

/** Reads one property. A list: what is written of it. */
export function readProperty(name: string, raw: string): Read {
  const value = raw.trim().replace(/\s+/g, ' ').toLowerCase()
  if (/url\s*\(|image|src\s*\(/.test(value)) return 'picture'
  // a letter can be written as a number, and a comment can stand in a word
  if (/[\\<>{}@]|\/\*|--|expression|javascript|var\s*\(|calc\s*\(/.test(value)) return 'style'
  if (name === 'background') {
    const read = colour(value)
    return read ? [{ name: 'background-color', value: read }] : 'style'
  }
  // only Outlook hides it, so it is there for one reader and not for another
  if (name === 'mso-hide') return [{ name: 'display', value: 'none' }]
  if (name === 'color' && (value === 'transparent' || /^(?:rgba|hsla)\(.*[,/]\s*0(?:\.0+)?%?\s*\)$/.test(value))) return [{ name: 'display', value: 'none' }]
  const known = Object.hasOwn(KNOWN, name) ? KNOWN[name]!(value) : null
  return known === null ? 'style' : [{ name, value: known }]
}

export interface Said {
  /** In the text that was read. */
  at: number
  text: string
}
/** Splits at a sign that stands in no quotes and in no brackets. */
function split(text: string, sign: string): Said[] {
  const found: Said[] = []
  let [begin, quote, depth] = [0, '', 0]
  for (let at = 0; at <= text.length; at++) {
    const one = text[at]
    if (quote !== '') { if (one === quote) quote = '' }
    else if (one === '"' || one === "'") quote = one
    else if (one === '(') depth++
    else if (one === ')') depth = Math.max(0, depth - 1)
    if (one === undefined || (one === sign && quote === '' && depth === 0)) {
      const part = text.slice(begin, at)
      if (part.trim() !== '') found.push({ at: begin + (part.length - part.trimStart().length), text: part.trim() })
      begin = at + 1
    }
  }
  return found
}

export type Refuse = (at: number, what: StyleProblem, text: string) => void
/** `color: #333; padding: 8px !important` */
export function readDeclarations(text: string, refuse: Refuse): Declaration[] {
  return split(text, ';').flatMap(({ at, text: one }) => {
    const colon = one.indexOf(':')
    const name = one.slice(0, colon).trim().toLowerCase()
    const [, raw, important] = /^([\s\S]*?)(\s*!\s*important)?$/i.exec(one.slice(colon + 1).trim())!
    const read = colon < 1 || !/^[a-z-]+$/.test(name) ? 'style' : readProperty(name, raw!)
    if (typeof read === 'string') {
      refuse(at, read, one)
      return []
    }
    return read.map((each) => ({ ...each, isImportant: important !== undefined }))
  })
}

// ── a block <style> ──────────────────────────────────────────────────────────

/** `td.box`, `td` or `.box`. */
export interface Selector {
  tag: string | null
  className: string | null
}
/** When a rule holds. Null for each that it does not ask. */
export interface When {
  dark: boolean | null
  /** The email is at most, or at least, so many pixels wide. */
  most: number | null
  least: number | null
}
export interface Rule {
  selectors: Selector[]
  declarations: Declaration[]
  when: When
}
const ALWAYS: When = { dark: null, most: null, least: null }
export const isAlways = ({ dark, most, least }: When): boolean => dark === null && most === null && least === null

function readWhen(text: string): When | null {
  const when = { ...ALWAYS }
  for (const part of text.toLowerCase().split(/\band\b/).map((one) => one.trim())) {
    const [, side, width] = /^\((max|min)-width\s*:\s*(\d{2,4})px\s*\)$/.exec(part) ?? []
    if (/^(?:only\s+)?(?:screen|all)$/.test(part)) continue
    if (/^\(prefers-color-scheme\s*:\s*(?:dark|light)\s*\)$/.test(part)) when.dark = part.includes('dark')
    else if (side) when[side === 'max' ? 'most' : 'least'] = Number(width)
    else return null
  }
  return when
}

function readSelector(text: string): Selector | null {
  const [, tag, className] = /^([a-z][a-z0-9]*)?(?:\.([A-Za-z][\w-]{0,60}))?$/.exec(text) ?? []
  return tag === undefined && className === undefined ? null : { tag: tag ?? null, className: className ?? null }
}

const withoutComments = (text: string): string => text.replace(/\/\*[\s\S]*?(?:\*\/|$)|<!--|-->/g, (one) => one.replace(/[^\n]/g, ' '))
/** Every rule of a block. `refuse` hears what is left out, with its place in the text. */
export function readSheet(raw: string, refuse: Refuse): Rule[] {
  const text = withoutComments(raw)
  const rules: Rule[] = []
  const blocks = (from: number, to: number, when: When): void => {
    for (let at = from; at < to; ) {
      const open = text.indexOf('{', at)
      if (open === -1 || open >= to) {
        const rest = text.slice(at, to)
        if (rest.trim() !== '') refuse(at + (rest.length - rest.trimStart().length), 'style', rest.trim())
        return
      }
      let depth = 1
      let end = open + 1
      for (; end < to && depth > 0; end++) depth += text[end] === '{' ? 1 : text[end] === '}' ? -1 : 0
      const inside = depth === 0 ? end - 1 : end
      const before = text.slice(at, open)
      // what ends with ";" before a rule, such as "@import", stands for itself
      const last = before.lastIndexOf(';') + 1
      if (last > 0) refuse(at + (before.length - before.trimStart().length), /url|import/i.test(before) ? 'picture' : 'style', before.slice(0, last).trim())
      const head = before.slice(last).trim()
      const headAt = at + last + (before.slice(last).length - before.slice(last).trimStart().length)
      if (head.startsWith('@')) {
        const inner = /^@media\b/i.test(head) && isAlways(when) ? readWhen(head.slice(6).trim()) : null
        if (inner) blocks(open + 1, inside, inner)
        else refuse(headAt, 'style', head)
      } else {
        const selectors = head.split(',').flatMap((one) => {
          const read = readSelector(one.trim())
          if (!read) refuse(headAt, 'style', one.trim() || '{')
          return read ?? []
        })
        const declarations = readDeclarations(text.slice(open + 1, inside), (inAt, what, said) => refuse(open + 1 + inAt, what, said))
        if (selectors.length > 0 && declarations.length > 0) rules.push({ selectors, declarations, when })
      }
      at = end
    }
  }
  blocks(0, text.length, ALWAYS)
  return rules
}

// ── what holds for one element ───────────────────────────────────────────────

/** Where an email is read. */
export interface Reader {
  dark: boolean
  width: number
}
export const holds = ({ dark, most, least }: When, reader: Reader): boolean => (dark === null || dark === reader.dark) && (most === null || reader.width <= most) && (least === null || reader.width >= least)

/** So many widths at which something changes, and so many rules: more would take long to look at, and no email needs them. */
export const MOST_WIDTHS = 8
export const MOST_RULES = 300
/** The widths at which a rule begins or ends to hold. */
export const widthsOf = ({ when: { most, least } }: Pick<Rule, 'when'>): number[] => [...(most === null ? [] : [most, most + 1]), ...(least === null ? [] : [least - 1, least])]

export interface Styled {
  tag: string
  classes: readonly string[]
  style: readonly Declaration[]
}
type Ranked = Declaration & { rank: number }
/** The rules of a design, and for whom they hold: on a light and on a dark screen, at each width at which something changes. */
export class Sheet {
  readonly readers: readonly Reader[]
  /** By the tag, the classes and the reader. Most elements of an email look like others of it. */
  private readonly known = new Map<string, readonly Ranked[]>()

  private readonly rules: readonly Rule[]

  constructor(rules: readonly Rule[]) {
    this.rules = rules
    this.readers = [...new Set([320, 1_280, ...rules.flatMap(widthsOf)])].flatMap((width) => [{ dark: false, width }, { dark: true, width }])
  }

  /** The values that win for this element, by the order of CSS: important before all, then its own style, then the more exact rule, then the later one. */
  valuesOf({ tag, classes, style }: Styled, reader: Reader): Map<string, string> {
    const best = new Map<string, { value: string; rank: number }>()
    const put = ({ name, value, isImportant }: Declaration, rank: number): void => {
      const all = rank + (isImportant ? 1_000_000_000 : 0)
      if (all >= (best.get(name)?.rank ?? -1)) best.set(name, { value, rank: all })
    }
    for (const one of this.ruledFor(tag, classes, reader)) put(one, one.rank)
    for (const one of style) put(one, 500_000_000)
    return new Map([...best].map(([name, { value }]) => [name, value]))
  }

  private ruledFor(tag: string, classes: readonly string[], reader: Reader): readonly Ranked[] {
    const key = `${tag}.${classes.join('.')} ${reader.width} ${reader.dark}`
    const known = this.known.get(key)
    if (known) return known
    const found = this.rules.flatMap((rule, order): Ranked[] => {
      if (!holds(rule.when, reader)) return []
      const exact = Math.max(-1, ...rule.selectors.map((one) => ((one.tag === null || one.tag === tag) && (one.className === null || classes.includes(one.className)) ? (one.className === null ? 0 : 2) + (one.tag === null ? 0 : 1) : -1)))
      return exact < 0 ? [] : rule.declarations.map((one) => ({ ...one, rank: exact * 10_000 + order }))
    })
    this.known.set(key, found)
    return found
  }
}

export const colourOf = (value: string | undefined): Colour | null => (value === undefined ? null : readColour(value))
