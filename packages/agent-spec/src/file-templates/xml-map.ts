/**
 * Where the elements of an XML text stand in it. A template is changed in its text, at a few places, and everything else stays as the program of
 * its author wrote it: no parser and no writer in between could lose something.
 */
export interface MappedElement {
  /** With its prefix, as it stands there: `w:p`. */
  readonly name: string
  readonly parent: MappedElement | null
  readonly children: MappedElement[]
  /** The place of its first `<`, and the one behind its last `>`. */
  readonly from: number
  to: number
  /** What stands between its two tags. For `<w:p/>` both are `to`. */
  readonly inside: number
  outside: number
}

const TAG = /<(?:!--[\s\S]*?-->|!\[CDATA\[[\s\S]*?\]\]>|\?[\s\S]*?\?>|(!)|(\/?)([^\s/>!?]+)(?![^\s/>!?"'])((?:[^<>"']|"[^"]*"|'[^']*')*?)(\/?)>)/g

/** Null: this is no XML that a program of an office writes. */
export function mapXml(xml: string): MappedElement | null {
  let root: MappedElement | null = null
  let open: MappedElement | null = null
  for (const { 0: tag, 1: declares, 2: closes, 3: name, 5: alone, index } of xml.matchAll(TAG)) {
    // a file of an office has no DOCTYPE, and one that names a value of its own could become any size
    if (declares !== undefined) return null
    if (name === undefined) continue
    const to = index + tag.length
    if (closes === '/') {
      if (open?.name !== name) return null
      open.outside = index
      open.to = to
      open = open.parent
      continue
    }
    if (root !== null && open === null) return null
    const element: MappedElement = { name, parent: open, children: [], from: index, to, inside: to, outside: to }
    open?.children.push(element)
    root ??= element
    if (alone !== '/') open = element
  }
  return open === null ? root : null
}

/** Those with this name, wherever they stand below, in the order of the text. `enter`: false for one whose inside is somebody else's. */
export function elementsNamed(from: MappedElement, name: string, enter: (element: MappedElement) => boolean = () => true): MappedElement[] {
  const found: MappedElement[] = []
  const waiting = [...from.children].reverse()
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    if (next.name === name) found.push(next)
    if (enter(next)) for (let i = next.children.length - 1; i >= 0; i--) waiting.push(next.children[i]!)
  }
  return found
}

export const childNamed = (of: MappedElement | null | undefined, name: string): MappedElement | null => of?.children.find((one) => one.name === name) ?? null

export function above(element: MappedElement, isWanted: (one: MappedElement) => boolean): MappedElement | null {
  for (let one = element.parent; one; one = one.parent) if (isWanted(one)) return one
  return null
}

const KNOWN: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const ENTITY = /&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-z]+));/y

/** The text of a piece of XML that has no elements, and where each of its signs stands in the XML. */
export function readText(xml: string, from: number, to: number): { text: string; places: Int32Array | null } {
  const raw = xml.slice(from, to)
  if (!raw.includes('&')) return { text: raw, places: null }
  let text = ''
  const places: number[] = []
  for (let at = 0; at < raw.length; ) {
    ENTITY.lastIndex = at
    const entity = raw[at] === '&' ? ENTITY.exec(raw) : null
    const code = entity?.[1] ?? (entity?.[2] && String(Number.parseInt(entity[2], 16)))
    const sign = code ? String.fromCodePoint(Math.min(Number(code), 0x10ffff)) : (entity && KNOWN[entity[3]!]) || raw[at]!
    for (let i = 0; i < sign.length; i++) places.push(from + at)
    text += sign
    at += entity ? entity[0].length : 1
  }
  places.push(to)
  return { text, places: Int32Array.from(places) }
}

/** What no XML can hold, and halves of a sign that has two. */
const FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g
export const clean = (text: string): string => text.replace(FORBIDDEN, '')
/** Any text as the text of an element or of an attribute. */
export const escapeXml = (text: string): string => clean(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/** The value of an attribute in the tag that begins at `from`, as it stands there, or null. */
export function attributeIn(xml: string, element: MappedElement, name: string): string | null {
  const tag = xml.slice(element.from, element.inside)
  const found = new RegExp(String.raw`\s${name.replace(/[.]/g, '\\.')}\s*=\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)
  return found ? readText(found[1] ?? found[2]!, 0, (found[1] ?? found[2]!).length).text : null
}
