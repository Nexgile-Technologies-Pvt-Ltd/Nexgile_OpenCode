/**
 * The pictures of a Word file (DRD-8), each marked where it stands (`pictures.ts`), and the Visio drawings that somebody
 * put into it, which are read like a file of their own (`vsdx.ts`). A chart is its title and the table of its numbers (`office-charts.ts`).
 */
import type { Point } from './flow.ts'
import { htmlToMarkdown } from './html-markdown.ts'
import { chartHtml } from './office-charts.ts'
import { pictureBytes, type Pictures, EMU_PER_PIXEL } from './pictures.ts'
import { byId, relationshipId, type Relationship } from './office-package.ts'
import { convertVsdx } from './vsdx.ts'
import { isWord, textRun } from './word-xml.ts'
import { attribute, child, descendants, type XmlDocument, type XmlElement } from './xml.ts'

export interface WordPictures {
  pictures: Pictures
  related: readonly Relationship[]
  /** A part of the file, whatever it holds. */
  part: (path: string, max: number) => Uint8Array | null
  /** The mark for a text that stands after its paragraph. */
  beside: (text: string) => string
}

const PIXELS: Readonly<Record<string, number>> = { in: 96, pt: 96 / 72, pc: 16, cm: 96 / 2.54, mm: 96 / 25.4, px: 1, '': 1 }
const pixels = (length: string | undefined): number => {
  const [, value, unit] = /^([\d.]+)([a-z]*)$/.exec(length ?? '') ?? []
  return value === undefined ? 0 : Number(value) * (PIXELS[unit!] ?? 1)
}

/** The size a picture is shown with: that of DrawingML, or the style of the VML shape around it. */
function sizeOf(picture: XmlElement): Point {
  if (picture.localName === 'pic') {
    const ext = child(child(child(picture, 'spPr'), 'xfrm'), 'ext')
    return { x: Number(attribute(ext, 'cx')) / EMU_PER_PIXEL, y: Number(attribute(ext, 'cy')) / EMU_PER_PIXEL }
  }
  const style = new Map(attribute(picture.parentNode as XmlElement, 'style').split(';').map((part) => part.split(':', 2).map((s) => s.trim()) as [string, string]))
  return { x: pixels(style.get('width')), y: pixels(style.get('height')) }
}

const HOLDERS = ['drawing', 'pict', 'object']
/** An embedded drawing is not larger than a file may be. */
const DRAWING_MAX_BYTES = 64 * 1024 * 1024

export function markPictures(document: XmlDocument, { pictures, related, part, beside }: WordPictures): void {
  const inFile = byId(related.filter((r) => !r.external))
  const target = (id: string) => inFile.get(id)?.target
  for (const holder of descendants(document, (el) => !HOLDERS.some((name) => isWord(el, name)))) {
    if (!HOLDERS.some((name) => isWord(holder, name))) continue
    const inside = descendants(holder)
    const marks: string[] = []
    const visio = target(relationshipId(inside.find((el) => el.localName === 'OLEObject' && /^Visio\./.test(attribute(el, 'ProgID'))) ?? holder))
    const drawing = visio && /\.vsd[xm]$/i.test(visio) ? drawingText(part(visio, DRAWING_MAX_BYTES)) : ''
    if (drawing) marks.push(beside(drawing))
    const chart = chartHtml(holder, inFile, part)
    if (chart) marks.push(beside(htmlToMarkdown(chart)))
    for (const picture of drawing ? [] : inside.filter((el) => ['pic', 'imagedata'].includes(el.localName))) {
      const image = target(relationshipId(picture.localName === 'pic' ? (child(child(picture, 'blipFill'), 'blip') ?? holder) : picture, picture.localName === 'pic' ? 'embed' : 'id'))
      const { x: width, y: height } = sizeOf(picture)
      if (image) marks.push(pictures.mark({ name: image, bytes: pictureBytes((max) => part(image, max)), width, height, place: null }))
    }
    const text = marks.join('')
    if (text === '') continue
    // what Word writes twice, for newer and older programs, stands between the run and the drawing
    let run = holder.parentNode as XmlElement
    while (!isWord(run, 'r') && run.parentNode?.parentNode) run = run.parentNode as XmlElement
    run.parentNode!.insertBefore(textRun(holder, text), run.nextSibling)
  }
}

/** A drawing's text, its pages named in bold because they are no sections of the file around it; '' for one that cannot be read. */
function drawingText(bytes: Uint8Array | null): string {
  if (!bytes) return ''
  try {
    return convertVsdx(bytes).markdown.replace(/^## (.*)$/gm, 'Visio drawing in this file, page "$1":')
  } catch {
    return ''
  }
}
