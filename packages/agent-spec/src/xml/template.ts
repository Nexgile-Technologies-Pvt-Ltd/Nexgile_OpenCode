/**
 * What is sent as XML: a text that a person wrote, with references where a value belongs. A value is written with every sign escaped, so it
 * stays the text of its element or attribute, whatever is in it. It can never be the name of an element, a comment or another element.
 *
 * | What stands there | What is sent |
 * | --- | --- |
 * | `<No>${input.no}</No>`, and there is no value | nothing: the element is left out. So is an attribute |
 * | the same with a list | the element once for each entry |
 * | the same with an object | the element with an element for each field, and an attribute for each field that begins with "_" |
 */
import type { RunPerson } from '../expr/evaluate.ts'
import { type FieldOfFile, fillFromInput } from '../expr/fill.ts'
import type { Json } from '../schema/values.ts'
import { asXml } from './read.ts'
import { ATTRIBUTE_SIGN, OWN_TEXT } from './value.ts'

const NAME = String.raw`[\p{L}_][\p{L}\p{N}_.\-\u00b7]*(?::[\p{L}_][\p{L}\p{N}_.\-\u00b7]*)?`
const TAG = new RegExp(String.raw`<(${NAME})((?:\s+${NAME}\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(/?)>`, 'uy')
const END = new RegExp(String.raw`</(${NAME})\s*>`, 'uy')
const ATTRIBUTE = new RegExp(String.raw`(${NAME})\s*=\s*(?:"([^"]*)"|'([^']*)')`, 'gu')
const REFERENCE = /\$\{[^}]*\}/g
const BUILT_IN: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** A piece of text or the value of an attribute: as it is meant, without `&amp;`, and where it begins in the template. */
export interface TextPiece {
  text: string
  from: number
}
export interface TemplateElement {
  /** With its prefix. */
  tag: string
  from: number
  attributes: Array<TextPiece & { name: string }>
  content: Array<TextPiece | TemplateElement>
}
export interface TemplateProblem {
  message: string
  from: number
}
/** Several elements can stand beside each other: the body of a SOAP call has none around them. */
export type TemplateRead = { ok: true; elements: TemplateElement[]; /** Prefixes that the text uses and does not name, each where it stands first. */ unknown: Array<{ name: string; from: number }> } | { ok: false; problem: TemplateProblem }

class Wrong extends Error {
  readonly from: number
  constructor(message: string, from: number) {
    super(message)
    this.from = from
  }
}

export const isElement = (piece: TextPiece | TemplateElement): piece is TemplateElement => 'tag' in piece
export const elementsIn = ({ content }: TemplateElement): TemplateElement[] => content.filter(isElement)
/** The only reference of a text that holds nothing else. */
export const aloneIn = (text: string): string | null => {
  const bare = text.trim()
  return /^\$\{[^}]*\}$/.test(bare) ? bare : null
}
/** An element whose value is one reference: `<No>${input.no}</No>`. */
export function referenceOf({ content }: TemplateElement): TextPiece | null {
  const [only] = content
  if (content.length !== 1 || !only || isElement(only)) return null
  const bare = aloneIn(only.text)
  return bare === null ? null : { text: bare, from: only.from + only.text.indexOf('$') }
}

export function readTemplate(source: string): TemplateRead {
  try {
    const unknown = new Map<string, number>()
    return { ok: true, elements: read(source, unknown), unknown: [...unknown].map(([name, from]) => ({ name, from })) }
  } catch (error) {
    if (!(error instanceof Wrong)) throw error
    return { ok: false, problem: { message: error.message, from: error.from } }
  }
}

/** The text without `&lt;` and the like. Inside of a reference nothing is changed. */
function meant(text: string, from: number): string {
  return text.replaceAll(/\$\{[^}]*\}|&(?:(#x?)?([0-9a-zA-Z]+);)?/g, (all, number: string | undefined, name: string | undefined, at: number) => {
    if (all.startsWith('$')) return all
    if (name === undefined) throw new Wrong('Write "&amp;" for a "&" in XML.', from + at)
    if (number === undefined) {
      if (Object.hasOwn(BUILT_IN, name)) return BUILT_IN[name]!
      throw new Wrong(`XML does not know "&${name};". Write the sign itself.`, from + at)
    }
    const code = Number.parseInt(name, number === '#x' ? 16 : 10)
    if (!(code <= 0x10ffff) || code === 0 || (code >= 0xd800 && code <= 0xdfff)) throw new Wrong(`"${all}" is no sign.`, from + at)
    return String.fromCodePoint(code)
  })
}

const STRUCTURE = 'A value can only be the text of an element or of an attribute.'

function read(source: string, unknown: Map<string, number>): TemplateElement[] {
  const roots: TemplateElement[] = []
  const open: Array<{ element: TemplateElement; prefixes: ReadonlySet<string> }> = []
  const put = (piece: string, from: number) => {
    if (piece === '') return
    const inside = open.at(-1)
    if (inside) inside.element.content.push({ text: meant(piece, from), from })
    else if (piece.trim() !== '') throw new Wrong('This text stands outside of every element.', from + piece.search(/\S/))
  }
  const hasReference = (from: number, to: number, what: string) => {
    const at = source.slice(from, to).indexOf('${')
    if (at >= 0) throw new Wrong(`${STRUCTURE} This one stands in ${what}.`, from + at)
  }
  for (let at = 0; at < source.length;) {
    const next = source.indexOf('<', at)
    put(source.slice(at, next < 0 ? source.length : next), at)
    if (next < 0) break
    const until = (end: string, what: string): number => {
      const found = source.indexOf(end, next)
      if (found < 0) throw new Wrong(`This ${what} has no end.`, next)
      hasReference(next, found, `a ${what}`)
      return found + end.length
    }
    // a comment is for whoever reads the package, and is not sent
    if (source.startsWith('<!--', next)) at = until('-->', 'comment')
    else if (source.startsWith('<![CDATA[', next)) {
      at = until(']]>', 'CDATA section')
      const inside = open.at(-1)
      if (!inside) throw new Wrong('This text stands outside of every element.', next)
      inside.element.content.push({ text: source.slice(next + 9, at - 3), from: next + 9 })
    } else if (source.startsWith('<?', next)) throw new Wrong('Leave out "<?xml … ?>": the program writes it.', next)
    else if (source.startsWith('<!', next)) throw new Wrong('A document type has no place here.', next)
    else if (source.startsWith('</', next)) {
      END.lastIndex = next
      const found = END.exec(source)
      const last = open.pop()
      if (!last) throw new Wrong('This ends an element that never began.', next)
      if (found?.[1] !== last.element.tag) throw new Wrong(`"</${last.element.tag}>" has to stand here: "<${last.element.tag}>" is still open.`, next)
      at = END.lastIndex
    } else {
      TAG.lastIndex = next
      const found = TAG.exec(source)
      if (!found) {
        const name = /^<[^\s/>]*\$\{/.test(source.slice(next, next + 200))
        throw new Wrong(name ? `${STRUCTURE} This one stands in the name of an element.` : 'This is no element of XML. Write "&lt;" for a "<" in a text, and each attribute as name="value".', next)
      }
      const [, tag = '', said = '', closed] = found
      const attributes: TemplateElement['attributes'] = []
      const begin = next + 1 + tag.length
      for (const { 0: whole, 1: name = '', 2: double, 3: single, index } of said.matchAll(ATTRIBUTE)) {
        const from = begin + index
        if (attributes.some((one) => one.name === name)) throw new Wrong(`The attribute "${name}" stands here twice.`, from)
        if (isOfSpace(name)) hasReference(from, from + whole.length, 'the name of a namespace')
        const value = double ?? single ?? ''
        const start = from + whole.length - value.length - 1
        attributes.push({ name, text: meant(value.replaceAll(/[\t\r\n]/g, ' '), start), from: start })
      }
      const before = open.at(-1)?.prefixes ?? new Set(['xml'])
      const own = attributes.flatMap(({ name }) => (name.startsWith('xmlns:') ? [name.slice(6)] : []))
      const prefixes = own.length === 0 ? before : new Set([...before, ...own])
      for (const name of [tag, ...attributes.map((one) => one.name)]) {
        const colon = name.indexOf(':')
        const prefix = name.slice(0, colon)
        if (colon > 0 && !isOfSpace(name) && !prefixes.has(prefix) && !unknown.has(prefix)) unknown.set(prefix, next)
      }
      const element: TemplateElement = { tag, from: next, attributes, content: [] }
      const around = open.at(-1)
      if (around) around.element.content.push(element)
      else roots.push(element)
      if (closed === '') open.push({ element, prefixes })
      at = TAG.lastIndex
    }
  }
  const last = open.at(-1)
  if (last) throw new Wrong(`"<${last.element.tag}>" has no end.`, last.element.from)
  if (roots.length === 0) throw new Wrong('There is no element here.', 0)
  for (const element of roots) tidy(element)
  return roots
}

const isOfSpace = (name: string): boolean => name === 'xmlns' || name.startsWith('xmlns:')

/** Spaces and lines between elements are there for whoever reads the package. */
function tidy(element: TemplateElement): void {
  if (element.content.some(isElement)) element.content = element.content.filter((piece) => isElement(piece) || piece.text.trim() !== '')
  for (const piece of element.content) if (isElement(piece)) tidy(piece)
}

/** Every text and every attribute with a reference, in the order in which they stand there. `isAlone`: nothing else stands there. */
export function piecesWithReferences(elements: readonly TemplateElement[]): Array<TextPiece & { isAlone: boolean; isAttribute: boolean }> {
  return elements.flatMap((element) => {
    const alone = referenceOf(element)
    const inside = alone ? [{ ...alone, isAlone: true, isAttribute: false }] : element.content.flatMap((piece) => (isElement(piece) ? piecesWithReferences([piece]) : piece.text.includes('${') ? [{ ...piece, isAlone: false, isAttribute: false }] : []))
    return [...element.attributes.filter(({ text }) => text.includes('${')).map(({ text, from }) => ({ text, from, isAlone: aloneIn(text) === text, isAttribute: true })), ...inside]
  })
}

/** The elements without a value and without attributes that have this name: the place for our key against repeats. */
export function emptyElements(elements: readonly TemplateElement[], name: string): TemplateElement[] {
  return elements.flatMap((element) => [...(localName(element.tag) === name && element.content.length === 0 ? [element] : []), ...emptyElements(element.content.filter(isElement), name)])
}
const localName = (tag: string): string => tag.slice(tag.indexOf(':') + 1)

/** Why these values cannot be sent as this template says. The message never holds a value. */
export class XmlValueError extends Error {
  readonly code: 'missing' | 'wrong_value'
  constructor(code: 'missing' | 'wrong_value', message: string) {
    super(message)
    this.code = code
  }
}

export interface FillOptions {
  /** Our key against repeats, and the empty element that takes it. */
  key?: { name: string; value: string }
  /** For a connector that opens the files of the input. */
  fieldOfFile?: FieldOfFile
  /** For a call that names the person for whom the run works. */
  person?: RunPerson | null
}

/** The elements with their values, as they are sent. */
export function fillTemplate(elements: readonly TemplateElement[], input: Json, { key, fieldOfFile, person }: FillOptions = {}): string {
  const place = key === undefined ? undefined : emptyElements(elements, key.name)[0]

  const filled = (text: string, name: string): Json | undefined => {
    const result = fillFromInput(text, input, { fieldOfFile, person })
    if (result.ok) return result.value ?? undefined
    // without the person nothing is sent: a system would take the empty place for "nobody asked"
    if (result.code === 'missing' && aloneIn(text)?.startsWith('${input.')) return undefined
    throw new XmlValueError(result.code, `"${name}": ${result.message}`)
  }
  const attributesOf = (element: TemplateElement): string =>
    element.attributes
      .map(({ name, text }) => {
        const value = filled(text, name)
        return value === undefined ? '' : ` ${name}="${written(value, `the attribute "${name}"`)}"`
      })
      .join('')

  const one = (element: TemplateElement): string => {
    const { tag, content } = element
    const alone = referenceOf(element)
    const attributes = attributesOf(element)
    if (alone === null) {
      if (element === place) return `<${tag}${attributes}>${written(key!.value, `"${tag}"`)}</${tag}>`
      const inside = content.map((piece) => (isElement(piece) ? one(piece) : written(filled(piece.text, tag) ?? '', `"${tag}"`))).join('')
      return inside === '' ? `<${tag}${attributes}/>` : `<${tag}${attributes}>${inside}</${tag}>`
    }
    const value = filled(alone.text, tag)
    return value === undefined ? '' : elementOf(tag, value, attributes)
  }
  return elements.map(one).join('')
}

const FIELD_AS_NAME = /^[\p{L}_][\p{L}\p{N}_.\-\u00b7]*$/u
const MOST_LEVELS = 90

/** An element with a value: the way back of `valueOfXml`. */
export function elementOf(tag: string, value: Json, attributes = '', level = 0): string {
  if (level > MOST_LEVELS) throw new XmlValueError('wrong_value', `"${tag}": This value is too deep.`)
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (Array.isArray(item)) throw new XmlValueError('wrong_value', `"${tag}": a list inside of a list has no form in XML.`)
        return item === null ? '' : elementOf(tag, item, attributes, level + 1)
      })
      .join('')
  }
  if (typeof value !== 'object' || value === null) {
    const text = written(value, `"${tag}"`)
    return text === '' ? `<${tag}${attributes}/>` : `<${tag}${attributes}>${text}</${tag}>`
  }
  // they belong to the same namespace as the element around them
  const prefix = tag.includes(':') ? tag.slice(0, tag.indexOf(':') + 1) : ''
  let own = attributes
  let inside = ''
  for (const [name, item] of Object.entries(value)) {
    if (item === null) continue
    if (name === OWN_TEXT) {
      inside = written(item, `"${tag}"`) + inside
      continue
    }
    const isAttribute = name.startsWith(ATTRIBUTE_SIGN)
    const bare = isAttribute ? name.slice(1) : name
    if (!FIELD_AS_NAME.test(bare)) throw new XmlValueError('wrong_value', `The field "${name}" cannot be the name of ${isAttribute ? 'an attribute' : 'an element'}.`)
    if (isAttribute) own += ` ${bare}="${written(item, `the attribute "${bare}"`)}"`
    else inside += elementOf(prefix + bare, item, '', level + 1)
  }
  return inside === '' ? `<${tag}${own}/>` : `<${tag}${own}>${inside}</${tag}>`
}

/** What XML has no way to write. A sign put in its place would be another value. */
const NO_SIGN = /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/

function written(value: Json, place: string): string {
  if (typeof value === 'object' && value !== null) throw new XmlValueError('wrong_value', `In ${place} stands ${Array.isArray(value) ? 'a list' : 'an object'}, and it has room for one value.`)
  const text = String(value ?? '')
  if (NO_SIGN.test(text) || !text.isWellFormed()) throw new XmlValueError('wrong_value', `The value for ${place} has a sign in it that XML cannot hold.`)
  return asXml(text)
}
