/**
 * What is drawn on the sheets of an Excel workbook (DRD-8): the words of its text boxes and shapes, where its arrows lead
 * (`flow.ts`), its pictures (`pictures.ts`), and its charts, each with the cells that it shows (`office-charts.ts`). The cells
 * know nothing of them.
 */
import { cellKey } from '@nexgile/sheet-cells'
import { type FileBytes } from './bytes.ts'
import { DrawingReader, propertiesOf } from './drawing-shapes.ts'
import { drawnList } from './drawing-text.ts'
import { flowMarkdown, labelLine } from './flow.ts'
import { withoutMarks } from './marks.ts'
import { chartsOnSheet } from './office-charts.ts'
import { byId, openPackage, partText, readPart, relationshipId, relationships } from './office-package.ts'
import { EMU_PER_PIXEL, MIN_SIDE, pictureBytes, type Pictures } from './pictures.ts'
import { bodyLine, shownChildren } from './pptx-text.ts'
import { attribute, child, children, parseXml, type XmlElement } from './xml.ts'

const DRAWN = new Set(['sp', 'cxnSp', 'pic', 'grpSp', 'graphicFrame'])
const isHidden = (shape: XmlElement) => ['1', 'true'].includes(attribute(propertiesOf(shape), 'hidden'))
const wordsOf = (shape: XmlElement) => labelLine(bodyLine(child(shape, 'txBody')).split(' / '))

/** The Markdown of what is drawn on each sheet, by the sheet's part. */
export function readDrawings(bytes: FileBytes, sheets: ReadonlyArray<{ name: string; path: string }>, pictures: Pictures, named: (name: string) => string | undefined): Map<string, string> {
  const parts = openPackage(bytes, (path) => /(^|\/)(drawings\/[^/]+\.xml|_rels\/[^/]+\.rels)$/i.test(path))
  const drawn = new Map<string, string>()
  for (const { name, path } of sheets) {
    const sections = relationships(parts, path).filter((r) => r.kind === 'drawing' && !r.external).flatMap((r) => {
      const text = partText(parts, r.target)
      if (text === null) return []
      const images = byId(relationships(parts, r.target).filter((i) => !i.external))
      const reader = new DrawingReader(wordsOf, isHidden)
      const marks: string[] = []
      for (const anchor of children(parseXml(withoutMarks(text)).documentElement)) {
        const shapes = shownChildren(anchor).filter((el) => DRAWN.has(el.localName))
        reader.read(shapes)
        for (const holder of shapes.filter((el) => ['graphicFrame', 'grpSp'].includes(el.localName) && !isHidden(el))) marks.push(...chartsOnSheet(holder, images, (part, max) => readPart(bytes, part, max), named))
        for (const picture of shapes.filter((el) => el.localName === 'pic' && !isHidden(el))) {
          const image = images.get(relationshipId(child(child(picture, 'blipFill'), 'blip') ?? picture, 'embed'))?.target
          const size = child(child(child(picture, 'spPr'), 'xfrm'), 'ext') ?? child(anchor, 'ext')
          // a picture whose size only its cells say is taken for a large one
          const [width, height] = ['cx', 'cy'].map((side) => Number(attribute(size, side)) / EMU_PER_PIXEL || MIN_SIDE)
          if (image) marks.push(pictures.mark({ name: image, bytes: pictureBytes((max) => readPart(bytes, image, max)), width: width!, height: height!, place: `on sheet ${name}${cellOf(anchor)}` }))
        }
      }
      return [drawnList(reader.flow.boxes.map(({ words, box }) => ({ words, box, inside: [] }))), flowMarkdown('Arrows on this sheet:', reader.flow), ...marks]
    })
    const text = sections.filter((section) => section !== '').join('\n\n')
    if (text !== '') drawn.set(path, text)
  }
  return drawn
}

/** The cell a picture starts in: ` at C5`. */
function cellOf(anchor: XmlElement): string {
  const [column, row] = ['col', 'row'].map((name) => child(child(anchor, 'from'), name)?.textContent ?? '')
  return column && row ? ` at ${cellKey(Number(row), Number(column))}` : ''
}
