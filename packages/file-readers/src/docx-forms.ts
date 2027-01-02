/**
 * Forms and templates in Word. What a person chose or a program filled in does not always stand in the text: the entry of a list is a number beside the field, and a program that fills a
 * template writes into the data beside the document (`w:dataBinding`). Word puts it in its place when somebody opens the file.
 */
import { partText, relationships, type Parts } from './office-package.ts'
import { allOf, isWord, runsOf, runText, textRun, wordElement } from './word-xml.ts'
import { attribute, child, children, parseXml, remove, type XmlDocument, type XmlElement } from './xml.ts'

/** Each part with data, by its id in capital letters. */
export type DataParts = ReadonlyMap<string, XmlDocument>

/** Parts that every document has, under ids of their own: its properties, which a cover page shows. */
const CORE_PROPERTIES = '{6C3C8BC8-F283-45AE-878A-BAB7291924A1}'
const OTHER_PROPERTIES = '{6668398D-A668-4E3E-A5EB-62B293D839F1}'

/** The entry that somebody chose in a list of an old form, which Word draws over the field. */
export function writeChosenEntries(document: XmlDocument): void {
  for (const begin of allOf(document, 'fldChar')) {
    const list = child(child(begin, 'ffData'), 'ddList')
    if (!list) continue
    const entries = children(list).filter((el) => isWord(el, 'listEntry'))
    const chosen = Number(attribute(child(list, 'result') ?? child(list, 'default'), 'val') || '0')
    const text = attribute(entries[chosen] ?? null, 'val')
    const run = begin.parentNode as XmlElement
    if (text) run.parentNode!.insertBefore(textRun(run, text), run)
  }
}

/** Content that is more than one text: a picture, a part that repeats, a list of sources. */
const NO_TEXT = ['picture', 'docPartObj', 'docPartList', 'group', 'repeatingSection', 'repeatingSectionItem', 'equation', 'bibliography', 'citation']

/** Puts the text of the data into each field that shows one of them. */
export function fillFromData(document: XmlDocument, data: () => DataParts): void {
  for (const control of allOf(document, 'sdt')) {
    const properties = child(control, 'sdtPr')
    const binding = child(properties, 'dataBinding')
    const content = child(control, 'sdtContent')
    if (!properties || !binding || !content) continue
    const store = data().get(attribute(binding, 'storeItemID').toUpperCase())
    if (!store || children(properties).some(({ localName }) => NO_TEXT.includes(localName))) continue
    const value = valueAt(store, attribute(binding, 'xpath'), attribute(binding, 'prefixMappings'))
    if (value === null) continue
    const box = child(properties, 'checkbox')
    if (box) {
      tick(box, ['1', 'true'].includes(value.trim().toLowerCase()))
      continue
    }
    // a field of several paragraphs has a whole document as its value
    if (/^\s*<(?:\?xml|pkg:)/.test(value)) continue
    const shown = shownAs(properties, value)
    if (shown !== null && oneLine(shown) !== oneLine(runsIn(content).map(runText).join(''))) write(content, shown)
  }
}

/** A field stands in a line, or around whole paragraphs. */
function runsIn(content: XmlElement): XmlElement[] {
  const paragraphs = allOf(content, 'p')
  return paragraphs.length === 0 ? runsOf(content) : paragraphs.flatMap(runsOf)
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

function tick(box: XmlElement, isOn: boolean): void {
  const like = child(box, 'checked')
  const prefix = box.tagName.includes(':') ? `${box.tagName.split(':')[0]}:` : ''
  const checked = box.ownerDocument.createElementNS(box.namespaceURI, `${prefix}checked`)
  checked.setAttribute(`${prefix}val`, isOn ? '1' : '0')
  box.insertBefore(checked, like)
  if (like) remove(like)
}

/** Null: what stands in the text says the same. */
function shownAs(properties: XmlElement, value: string): string | null {
  const date = child(properties, 'date')
  const day = /^\d{4}-\d\d-\d\d/.exec(value.trim())?.[0]
  if (date && day) return attribute(date, 'fullDate').startsWith(day) ? null : day
  const list = child(properties, 'dropDownList') ?? child(properties, 'comboBox')
  const entry = children(list).find((el) => isWord(el, 'listItem') && attribute(el, 'value') === value)
  return (entry && attribute(entry, 'displayText')) || value
}

/** In the look of what stood there. */
function write(content: XmlElement, text: string): void {
  const [first, ...others] = runsIn(content)
  const paragraph = allOf(content, 'p')[0]
  const run = first ?? (paragraph ?? content).appendChild(wordElement(content, 'r')) as XmlElement
  for (const el of children(run)) if (!isWord(el, 'rPr')) remove(el)
  for (const other of others) remove(other)
  text.split(/\r?\n/).forEach((line, index) => {
    if (index > 0) run.appendChild(wordElement(content, 'br'))
    for (const el of children(textRun(content, line))) run.appendChild(el)
  })
}

/** The text at a place such as `/ns0:offer[1]/ns0:customer[1]/@name`, the only form that Word writes. Null: nothing is there. */
function valueAt(store: XmlDocument, path: string, mappings: string): string | null {
  const spaces = new Map(Array.from(mappings.matchAll(/xmlns:([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g), ([, prefix, one, other]) => [prefix!, one ?? other ?? '']))
  const steps = path.trim().replace(/\/text\(\)(?:\[1\])?$/, '').split('/').slice(1)
  let at: XmlElement | null = null
  for (const [index, step] of steps.entries()) {
    const [, isAttribute, prefix, name, place = '1'] = /^(@)?(?:([\w.-]+):)?([\w.-]+)(?:\[(\d+)\])?$/.exec(step) ?? []
    if (name === undefined) return null
    const space = prefix === undefined ? null : spaces.get(prefix)
    if (space === undefined) return null
    if (isAttribute) return (index === steps.length - 1 && at && (space === null ? at.getAttribute(name) : at.getAttributeNS(space, name))) || null
    at = (index === 0 ? [store.documentElement!] : children(at)).filter((el) => el.localName === name && (el.namespaceURI ?? '') === (space ?? ''))[Number(place) - 1] ?? null
    if (!at) return null
  }
  return at && children(at).length === 0 ? (at.textContent ?? '') : null
}

/** The parts with data, which programs of companies write: a damaged one fills no field. */
export function dataOf(parts: Parts, main: string): DataParts {
  const read = (path: string | undefined): XmlDocument | null => {
    const text = path === undefined ? null : partText(parts, path)
    try {
      return text === null ? null : parseXml(text)
    } catch {
      return null
    }
  }
  const inFile = (path: string, kind: string): string[] => relationships(parts, path).filter((r) => r.kind === kind && !r.external).map((r) => r.target)
  const own = inFile(main, 'customXml').map((path) => [attribute(read(inFile(path, 'customXmlProps')[0])?.documentElement ?? null, 'itemID').toUpperCase(), read(path)] as const)
  const all = [...own, [CORE_PROPERTIES, read(inFile('', 'core-properties')[0])] as const, [OTHER_PROPERTIES, read(inFile('', 'extended-properties')[0])] as const]
  return new Map(all.flatMap(([id, part]) => (id && part ? [[id, part] as const] : [])))
}
