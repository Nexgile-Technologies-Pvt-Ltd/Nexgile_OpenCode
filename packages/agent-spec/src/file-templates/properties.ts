/** The properties of a paragraph, a run or a cell are elements in a fixed order. A program says that a file is broken when one stands elsewhere. */
import { mapXml } from './xml-map.ts'

/** `head`: `<w:pPr>…</w:pPr>` as it stands there, or nothing. `changes`: by the name of the element, with its whole text, or null to take it away. */
export function withProperties(head: string, element: string, order: readonly string[], changes: Readonly<Record<string, string | null>>): string {
  const map = head === '' ? null : mapXml(head)
  const open = map ? head.slice(0, map.inside).replace(/\/>$/, '>') : `<${element}>`
  const all = new Map((map?.children ?? []).map((child) => [child.name, head.slice(child.from, child.to)]))
  for (const [name, xml] of Object.entries(changes)) {
    if (xml === null) all.delete(name)
    else all.set(name, xml)
  }
  if (all.size === 0 && open === `<${element}>`) return ''
  // what this list does not know, a newer program wrote: it stands at the end, as it did
  const place = (name: string) => (order.includes(name) ? order.indexOf(name) : order.length)
  return `${open}${[...all].sort(([a], [b]) => place(a) - place(b)).map(([, xml]) => xml).join('')}</${element}>`
}

export const PARAGRAPH_ORDER = [
  'pStyle', 'keepNext', 'keepLines', 'pageBreakBefore', 'framePr', 'widowControl', 'numPr', 'suppressLineNumbers', 'pBdr', 'shd', 'tabs', 'suppressAutoHyphens', 'kinsoku', 'wordWrap', 'overflowPunct', 'topLinePunct',
  'autoSpaceDE', 'autoSpaceDN', 'bidi', 'adjustRightInd', 'snapToGrid', 'spacing', 'ind', 'contextualSpacing', 'mirrorIndents', 'suppressOverlap', 'jc', 'textDirection', 'textAlignment', 'textboxTightWrap', 'outlineLvl', 'divId',
  'cnfStyle', 'rPr', 'sectPr', 'pPrChange',
].map((name) => `w:${name}`)
export const RUN_ORDER = [
  'rStyle', 'rFonts', 'b', 'bCs', 'i', 'iCs', 'caps', 'smallCaps', 'strike', 'dstrike', 'outline', 'shadow', 'emboss', 'imprint', 'noProof', 'snapToGrid', 'vanish', 'webHidden', 'color', 'spacing', 'w', 'kern', 'position',
  'sz', 'szCs', 'highlight', 'u', 'effect', 'bdr', 'shd', 'fitText', 'vertAlign', 'rtl', 'cs', 'em', 'lang', 'eastAsianLayout', 'specVanish', 'oMath',
].map((name) => `w:${name}`)
