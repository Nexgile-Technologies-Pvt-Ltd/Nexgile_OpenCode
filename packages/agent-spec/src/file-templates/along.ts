/**
 * What goes into each file that is made of a template, although whoever made the template may not think of it: the program shows it in another colour,
 * or not at all. It stays there, because only a person knows whether it is meant. The check of a package says it.
 */
import type { OfficeKind } from '../schema/written-files.ts'
import type { OfficeFile } from './office-file.ts'
import { shortly } from './pieces.ts'
import { attributeIn, childNamed, elementsNamed, type MappedElement, mapXml, readText } from './xml-map.ts'

/** What a person should know, and what they can do about it. */
export interface Along {
  message: string
  fix: string
}
type Add = (message: string, fix: string) => void

/** `parts`: those with words in them. */
export function lookAlong(kind: OfficeKind, file: OfficeFile, parts: readonly string[]): Along[] {
  const all: Along[] = []
  const found: Add = (message, fix) => { if (!all.some((one) => one.message === message)) all.push({ message, fix }) }
  const words = parts.filter((name) => file.has(name))
  if (kind === 'docx') for (const name of words.filter((one) => one.startsWith('word/') && !one.includes('/charts/'))) inWord(file.text(name), found)
  else if (kind === 'pptx') inSlides(words.filter((name) => file.text(name).includes('<p:sld ')).map((name) => file.text(name)), file.partsOf('presentationml.notesSlide+xml').map((name) => file.text(name)), found)
  else inSheets(file, found)
  return all
}

const textIn = (xml: string, element: MappedElement, name: string): string => elementsNamed(element, name).map((one) => readText(xml, one.inside, one.outside).text).join('')
const isOn = (xml: string, element: MappedElement): boolean => !/^(?:0|false|off)$/.test(attributeIn(xml, element, 'w:val') ?? '1')

function inWord(xml: string, found: Add): void {
  const hasChanges = /<w:(?:ins|del|moveFrom|moveTo)\s/.test(xml)
  const hasHidden = xml.includes('<w:vanish')
  const fields = new Set([...`${[...xml.matchAll(/<w:instrText\b[^>]*>([^<]*)/g)].map(([, code]) => code).join('')} ${[...xml.matchAll(/<w:fldSimple\b[^>]*\sw:instr="([^"]*)"/g)].map(([, code]) => code).join(' ')}`
    .matchAll(/\bMERGEFIELD\s+(?:&quot;(.+?)&quot;|"([^"]+)"|([^\s\\]+))|\b(ADDRESSBLOCK|GREETINGLINE)\b/g)].map(([, a, b, c, d]) => a ?? b ?? c ?? d!))
  const root = hasChanges || hasHidden ? mapXml(xml) : null
  if (root && hasChanges) {
    const changes = ['w:ins', 'w:del', 'w:moveFrom', 'w:moveTo'].flatMap((name) => elementsNamed(root, name))
    const said = changes.map((one) => (textIn(xml, one, 'w:delText') || textIn(xml, one, 'w:t')).trim()).find((text) => text !== '')
    found(`It has ${changes.length === 1 ? 'a change' : `${changes.length} changes`} that nobody has accepted or rejected${said === undefined ? '' : `, such as at “${shortly(said)}”`}. Whoever gets a file that is made of it sees the old words beside the new ones, and who has written them.`, `Open it in Word, and choose Review, Accept, Accept All Changes and Stop Tracking, or reject them.`)
  }
  if (root && hasHidden) {
    const hidden = elementsNamed(root, 'w:r').flatMap((run) => {
      const vanish = childNamed(childNamed(run, 'w:rPr'), 'w:vanish')
      const text = vanish && isOn(xml, vanish) ? textIn(xml, run, 'w:t') : ''
      return text.trim() === '' ? [] : [text]
    })
    if (hidden.length > 0) found(`Words in it are hidden: “${shortly(hidden.join(''))}”. They are in each file that is made of it, and whoever gets one can show them.`, `Take them out of the template. In Word, the sign ¶ shows them.`)
  }
  if (fields.size > 0) {
    const [first] = fields
    found(`${fields.size === 1 ? `“${first}” is a field` : `${[...fields].slice(0, 5).map((one) => `“${one}”`).join(', ')} are fields`} of a mail merge. Nobody fills ${fields.size === 1 ? 'it' : 'them'}, and the files have what stands there now.`, `Write a place with two braces in its stead, such as {{${/^[A-Z]+$/.test(first!) ? 'address' : first!.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'customer'}}}.`)
  }
}

function inSlides(slides: readonly string[], notes: readonly string[], found: Add): void {
  const hidden = slides.filter((xml) => /<p:sld\b[^>]*\sshow="(?:0|false)"/.test(xml)).length
  if (hidden > 0) found(`${hidden === 1 ? 'A slide of it is hidden. It is' : `${hidden} slides of it are hidden. They are`} in each file that is made of it, and whoever gets one can show ${hidden === 1 ? 'it' : 'them'}.`, `Take ${hidden === 1 ? 'the slide' : 'the slides'} out of the template, or show ${hidden === 1 ? 'it' : 'them'}.`)
  // with a blank to fill in, somebody has written them for just these files
  const [first, ...others] = notes.map(spokenIn).filter((words) => words !== '' && !words.includes('{{'))
  if (first !== undefined) found(`Below ${others.length === 0 ? 'a slide of it stands' : `${others.length + 1} slides of it stands`} what only the speaker should see: “${shortly(first)}”. It is in each file that is made of it, and whoever gets one can read it.`, 'Take the notes out of the template when they are not meant for whoever gets the files.')
}

/** The columns of this sheet to which a formula points: `Lists!$A$2:$B$9` and `'My lists'!$A:$A`. */
const columnsOn = (sheet: string, formula: string): Array<readonly [from: string, to: string]> =>
  [`${sheet}!`, `'${sheet.replaceAll("'", "''")}'!`].flatMap((name) => formula.split(name).slice(1)).flatMap((rest) => {
    const [, from, to = from] = /^\$?([A-Z]{1,3})(?:\$?\d+)?(?::\$?([A-Z]{1,3}))?/.exec(rest) ?? []
    return from === undefined ? [] : [[from, to!] as const]
  })
const numberOf = (column: string): number => [...column].reduce((all, letter) => all * 26 + letter.charCodeAt(0) - 64, 0)

/** What somebody has written for the speaker of a slide. The number of the slide, a date and a line at the edge are no such words. */
function spokenIn(xml: string): string {
  const root = xml.includes('<a:t>') ? mapXml(xml) : null
  const shapes = root ? elementsNamed(root, 'p:sp') : []
  const words = shapes.filter((shape) => !/<p:ph\b[^>]*\stype="(?:sldNum|dt|ftr|hdr)"/.test(xml.slice(shape.from, shape.to)))
  return words.map((shape) => elementsNamed(shape, 'a:p').map((line) => textIn(xml, line, 'a:t')).join(' ')).join(' ').trim()
}

function inSheets(file: OfficeFile, found: Add): void {
  const [workbook] = file.partsOf('spreadsheetml.sheet.main+xml')
  const xml = workbook === undefined ? '' : file.text(workbook)
  const root = xml === '' ? null : mapXml(xml)
  if (workbook === undefined || !root) return
  const parts = new Map(file.relationsOf(workbook).map(({ id, target }) => [id, target]))
  const sheets = (childNamed(root, 'sheets')?.children ?? []).map((one) => ({ name: attributeIn(xml, one, 'name') ?? '', isHidden: /idden/.test(attributeIn(xml, one, 'state') ?? ''), part: parts.get(attributeIn(xml, one, 'r:id') ?? '') ?? '' }))
  // a list to choose from stands on a hidden sheet, and everybody can see it in its cell
  const rules = sheets.flatMap(({ part }) => [...file.text(part).matchAll(/<(formula[12]|xm:f)>([^<]*)/g)].map(([, , formula]) => readText(formula!, 0, formula!.length).text))
  const names = (childNamed(root, 'definedNames')?.children ?? []).map((one) => ({ name: attributeIn(xml, one, 'name') ?? '', formula: readText(xml, one.inside, one.outside).text }))
  // a list that hangs on the choice before it can be each of the names
  const hangs = rules.some((rule) => /\bINDIRECT\(/i.test(rule))
  const lists = [...rules, ...names.filter((one) => hangs || rules.some((rule) => rule.trim() === one.name)).map(({ formula }) => formula)]
  /** What stands beside the choices, such as a price, is in no cell that everybody sees. The reader of a file says it as well (`seenAnyway` of the readers). */
  const isList = (name: string, cells: string) => {
    const columns = lists.flatMap((formula) => columnsOn(name, formula))
    return columns.length > 0 && [...cells.matchAll(/<c\s[^>]*?\br="([A-Z]+)\d+"[^>]*>\s*<(?:v|is|f)\b/g)].every(([, column]) => columns.some(([from, to]) => numberOf(from) <= numberOf(column!) && numberOf(column!) <= numberOf(to)))
  }
  for (const { name, isHidden, part } of sheets) {
    if (isHidden && /<(?:v|is|f)\b/.test(file.text(part)) && !isList(name, file.text(part))) found(`The sheet “${name}” is hidden. It is in each file that is made of it, and whoever gets one can show it.`, `Take the sheet out of the template when it is not meant for whoever gets the file, and give what it holds as a value.`)
    if (file.relationsOf(part).some(({ kind }) => kind === 'threadedComment')) found(`The sheet “${name}” has comments with answers. They are in each file that is made of it, with the names of whoever wrote them.`, `Delete the comments in the template. A note, which says what belongs into a cell, can stay.`)
  }
}
