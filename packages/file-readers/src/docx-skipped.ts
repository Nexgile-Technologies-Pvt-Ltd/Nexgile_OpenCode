/**
 * What mammoth leaves out of a Word file without a word (DRD-2), written so that it reads it: formulas, the text of
 * shapes and drawings, the words under ruby signs, and what stands in a simple field, a custom XML element or an
 * element that turns the direction of writing.
 */
import { hasChart } from './office-charts.ts'
import { formulaText } from './office-math.ts'
import { allOf, isWord, runsOf, textRun, wordElement } from './word-xml.ts'
import { child, children, descendants, remove, rename, type XmlDocument, type XmlElement } from './xml.ts'

const VML = 'urn:schemas-microsoft-com:vml'
const isMath = (el: XmlElement, name: string) => el.localName === name && /\/math$/.test(el.namespaceURI ?? '')
const hasTextBox = (el: XmlElement | null) => el !== null && allOf(el, 'txbxContent').length > 0

/**
 * Word writes a drawing twice, for newer (`mc:Choice`) and older readers (`mc:Fallback`). mammoth reads the older one,
 * so the other goes, unless only the newer one is there or has text, or a chart of which the older one says that Word cannot show it.
 */
function keepOneCopy(document: XmlDocument): void {
  for (const el of descendants(document)) {
    if (el.localName !== 'AlternateContent') continue
    const [choice, older] = [child(el, 'Choice'), child(el, 'Fallback')]
    const newer = choice && (!older || (hasTextBox(choice) && !hasTextBox(older)) || hasChart(choice)) ? choice : null
    for (const copy of children(el)) if (copy !== (newer ?? older)) remove(copy)
    if (newer) rename(newer, 'Fallback')
  }
}

/** The text boxes of a drawing, beside it, where mammoth looks for them. */
function takeTextOutOfDrawings(document: XmlDocument): void {
  for (const drawing of allOf(document, 'drawing')) {
    const boxes = descendants(drawing, (el) => !isWord(el, 'txbxContent')).filter((el) => isWord(el, 'txbxContent'))
    if (boxes.length === 0) continue
    const holder = wordElement(drawing, 'pict')
    for (const box of boxes) holder.appendChild(box)
    drawing.parentNode!.insertBefore(holder, drawing.nextSibling)
  }
}

/** Ruby: small signs that say how the ones below them are read. The words below them stay. */
function keepRubyBase(document: XmlDocument): void {
  for (const ruby of allOf(document, 'ruby')) {
    const base = child(ruby, 'rubyBase')
    for (const run of base ? runsOf(base) : []) for (const el of children(run)) if (!isWord(el, 'rPr')) ruby.parentNode!.insertBefore(el, ruby)
    remove(ruby)
  }
}

/** Each formula as a run of text; those of one block (`m:oMathPara`) on lines of their own. */
function writeFormulas(document: XmlDocument): void {
  const all = descendants(document, (el) => !isMath(el, 'oMath')).filter((el) => isMath(el, 'oMath'))
  for (const math of all) {
    const block = isMath(math.parentNode as XmlElement, 'oMathPara') ? (math.parentNode as XmlElement) : null
    const place = block ?? math
    let word = place.parentNode as XmlElement
    while (!word.namespaceURI?.includes('wordprocessingml')) word = word.parentNode as XmlElement
    const run = textRun(word, formulaText(math))
    if (block && children(block).find((el) => isMath(el, 'oMath')) !== math) run.insertBefore(wordElement(word, 'br'), run.firstChild)
    place.parentNode!.insertBefore(run, place)
    if (!block) remove(math)
  }
}

/** Before the marks of `marks.ts` are set, in the document, its notes and its page headers. */
export function showSkipped(document: XmlDocument): void {
  keepOneCopy(document)
  takeTextOutOfDrawings(document)
  keepRubyBase(document)
  writeFormulas(document)
}

/** Elements that mammoth does not know, and the one of the same meaning that it knows. */
const KNOWN_AS: Record<string, string> = { fldSimple: 'smartTag', customXml: 'smartTag', bdo: 'smartTag', dir: 'smartTag', cr: 'br', ptab: 'tab' }
const SHAPES = new Set(['oval', 'line', 'polyline', 'arc', 'curve'])

/** Last, because the page headers' fields are read by their name (`docx-pages.ts`). */
export function renameSkipped(document: XmlDocument): void {
  for (const el of descendants(document)) {
    if (Object.hasOwn(KNOWN_AS, el.localName) && isWord(el, el.localName)) rename(el, KNOWN_AS[el.localName]!)
    else if (SHAPES.has(el.localName) && el.namespaceURI === VML) rename(el, 'shape')
  }
}
