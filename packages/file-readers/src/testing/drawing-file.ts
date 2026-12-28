/**
 * Made-up drawings for the converter's tests (DRD-8): the same boxes and lines as the shapes of a slide, of a Word file or
 * of a sheet, as a Visio file and as a draw.io file. Run it to write the files of `fixtures/` again:
 * `bun packages/file-readers/src/testing/drawing-file.ts`.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { excelFile } from './excel-file.ts'
import { powerPointFile } from './powerpoint-file.ts'
import { heading, p, wordFile } from './word-file.ts'

const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
const EMU = 914_400

export interface MadeBox {
  words: string
  /** The upper left corner, in inches; every box is 2 by 1. */
  at: [x: number, y: number]
}
/** An end is a box by its number, which the line is fastened to, or a point. */
export type MadeEnd = number | [x: number, y: number]
export interface MadeLine {
  from: MadeEnd
  to: MadeEnd
  words?: string
  /** Which ends have an arrowhead; only the last one without it. */
  heads?: 'none' | 'both' | 'start'
  /** `curvedConnector3`, or `line` for a stroke; a straight connector without it. */
  form?: string
}
export interface MadeDrawing {
  boxes: MadeBox[]
  lines: MadeLine[]
}

/** The flow chart of the issue: six boxes, one of them a decision, and six arrows. */
export const RETURNS: MadeDrawing = {
  boxes: [
    { words: 'Order arrives', at: [0, 0] },
    { words: 'Check the stock', at: [4, 0] },
    { words: 'In stock?', at: [8, 0] },
    { words: 'Pack the order', at: [8, 3] },
    { words: 'Order from the supplier', at: [4, 3] },
    { words: 'Send the parcel', at: [8, 5] },
  ],
  lines: [{ from: 0, to: 1 }, { from: 1, to: 2 }, { from: 2, to: 3, words: 'yes' }, { from: 2, to: 4, words: 'no' }, { from: 4, to: 3 }, { from: 3, to: 5 }],
}
/** Its links, the same whatever the file. */
export const RETURNS_LINKS = [
  '- Order arrives -> Check the stock',
  '- Check the stock -> In stock?',
  '- In stock? -> [no] -> Order from the supplier',
  '- In stock? -> [yes] -> Pack the order',
  '- Order from the supplier -> Pack the order',
  '- Pack the order -> Send the parcel',
].join('\n')

/** Where a line starts and ends: at the middle of the sides that face each other. */
function ends({ boxes }: MadeDrawing, { from, to }: MadeLine): [start: [number, number], end: [number, number]] {
  const middle = (end: MadeEnd): [number, number] => (typeof end === 'number' ? [boxes[end]!.at[0] + 1, boxes[end]!.at[1] + 0.5] : end)
  const [a, b] = [middle(from), middle(to)]
  const isAcross = Math.abs(a[0] - b[0]) >= Math.abs(a[1] - b[1])
  const side = (end: MadeEnd, own: [number, number], other: [number, number]): [number, number] => {
    if (typeof end !== 'number') return own
    return isAcross ? [own[0] + Math.sign(other[0] - own[0]), own[1]] : [own[0], own[1] + Math.sign(other[1] - own[1]) / 2]
  }
  return [side(from, a, b), side(to, b, a)]
}
const between = ([[x1, y1], [x2, y2]]: ReturnType<typeof ends>): [number, number] => [(x1 + x2) / 2, (y1 + y2) / 2]

/** The shapes of a slide (`p`), a sheet (`xdr`) or a drawing in a Word file (`wps`). Their ids count from `first`. */
export function officeShapes(drawing: MadeDrawing, tag: 'p' | 'xdr' | 'wps', first = 100): string[] {
  const frame = (x: number, y: number, width: number, height: number, attributes = '') =>
    `<a:xfrm${attributes}><a:off x="${Math.round(x * EMU)}" y="${Math.round(y * EMU)}"/><a:ext cx="${Math.round(width * EMU)}" cy="${Math.round(height * EMU)}"/></a:xfrm>`
  const text = (words: string) => {
    if (tag === 'wps') return `<wps:txbx><w:txbxContent>${p(words)}</w:txbxContent></wps:txbx><wps:bodyPr/>`
    return `<${tag}:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${escaped(words)}</a:t></a:r></a:p></${tag}:txBody>`
  }
  const shape = (id: number, name: string, inside: string, settings: string) => {
    if (tag === 'wps') return `<wps:wsp><wps:cNvPr id="${id}" name="${name}"/>${settings}<wps:spPr>${inside}</wps:spPr>`
    return `<${tag}:sp><${tag}:nvSpPr><${tag}:cNvPr id="${id}" name="${name}"/>${settings}${tag === 'p' ? '<p:nvPr/>' : ''}</${tag}:nvSpPr><${tag}:spPr>${inside}</${tag}:spPr>`
  }
  const close = tag === 'wps' ? '</wps:wsp>' : `</${tag}:sp>`
  const box = (id: number, name: string, words: string, x: number, y: number, width = 2, height = 1) =>
    `${shape(id, name, `${frame(x, y, width, height)}<a:prstGeom prst="rect"/>`, `<${tag}:cNvSpPr/>`)}${text(words)}${close}`

  const boxes = drawing.boxes.map(({ words, at: [x, y] }, i) => box(first + i, `Rectangle ${i}`, words, x, y))
  const lines = drawing.lines.flatMap((line, i) => {
    const [[x1, y1], [x2, y2]] = ends(drawing, line)
    const id = first + drawing.boxes.length + i * 2
    const flips = `${x2 < x1 ? ' flipH="1"' : ''}${y2 < y1 ? ' flipV="1"' : ''}`
    const head = (name: string, isOn: boolean) => (isOn ? `<a:${name} type="triangle"/>` : '')
    const drawn = `${frame(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1), flips)}<a:prstGeom prst="${line.form ?? 'straightConnector1'}"/><a:ln>${head('headEnd', ['both', 'start'].includes(line.heads ?? ''))}${head('tailEnd', !['none', 'start'].includes(line.heads ?? ''))}</a:ln>`
    const fastened = (name: string, end: MadeEnd) => (typeof end === 'number' ? `<a:${name} id="${first + end}" idx="0"/>` : '')
    const glue = `${fastened('stCxn', line.from)}${fastened('endCxn', line.to)}`
    const connector =
      tag === 'wps'
        ? `${shape(id, 'Connector', drawn, `<wps:cNvCnPr>${glue}</wps:cNvCnPr>`)}<wps:bodyPr/>${close}`
        : `<${tag}:cxnSp><${tag}:nvCxnSpPr><${tag}:cNvPr id="${id}" name="Connector"/><${tag}:cNvCxnSpPr>${glue}</${tag}:cNvCxnSpPr>${tag === 'p' ? '<p:nvPr/>' : ''}</${tag}:nvCxnSpPr><${tag}:spPr>${drawn}</${tag}:spPr></${tag}:cxnSp>`
    const [x, y] = between([[x1, y1], [x2, y2]])
    return line.words ? [connector, box(id + 1, 'TextBox', line.words, x - 0.2, y - 0.1, 0.4, 0.2)] : [connector]
  })
  return [...boxes, ...lines]
}

const DRAWING_NAMESPACES = [
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
  'xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas"',
  'xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
].join(' ')

/** A paragraph of a Word file with a drawing: a canvas of its own (`canvas`), or one group. */
export const wordDrawing = (shapes: string[], kind: 'canvas' | 'group' = 'canvas') =>
  p(
    `<w:r><w:drawing ${DRAWING_NAMESPACES}><wp:inline><wp:extent cx="1" cy="1"/><wp:docPr id="1" name="Drawing"/><a:graphic><a:graphicData uri="">${
      kind === 'canvas' ? `<wpc:wpc>${shapes.join('')}</wpc:wpc>` : `<wpg:wgp><wpg:cNvGrpSpPr/><wpg:grpSpPr/>${shapes.join('')}</wpg:wgp>`
    }</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`,
  )
/** A run of a Word file with a picture, shown `width` by `height` pixels large. */
export const wordPicture = (relationship: string, width = 400, height = 300) =>
  `<w:r><w:drawing ${DRAWING_NAMESPACES}><wp:inline><wp:extent cx="${width * 9525}" cy="${height * 9525}"/><wp:docPr id="1" name="Picture"/><a:graphic><a:graphicData uri=""><pic:pic><pic:nvPicPr/><pic:blipFill><a:blip r:embed="${relationship}"/></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${width * 9525}" cy="${height * 9525}"/></a:xfrm></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
/** The relationships of a Word file's document, for files that `wordFile` packs as they are; pictures by default. */
export const wordRelationships = (targets: Record<string, string>, kind = 'image') => ({
  'word/_rels/document.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="styles" Type="${REL}/styles" Target="styles.xml"/>${Object.entries(targets)
    .map(([id, target]) => `<Relationship Id="${id}" Type="${REL}/${kind}" Target="${target}"/>`)
    .join('')}</Relationships>`,
})

/** A workbook with a drawing on its first sheet. `anchors` are what `xdr:wsDr` holds. */
export const drawnSheet = (anchors: string[], files: Record<string, string> = {}, name = 'Process') =>
  excelFile({
    sheets: [{ name, rows: [['Step', 'Days'], ['Pack', 2]] }],
    files: {
      'xl/worksheets/_rels/sheet1.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing1.xml"/></Relationships>`,
      'xl/drawings/drawing1.xml': `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}">${anchors.join('')}</xdr:wsDr>`,
      ...files,
    },
  })
export const anchored = (shapes: string, column = 2, row = 4) => `<xdr:twoCellAnchor><xdr:from><xdr:col>${column}</xdr:col><xdr:row>${row}</xdr:row></xdr:from><xdr:to><xdr:col>9</xdr:col><xdr:row>20</xdr:row></xdr:to>${shapes}<xdr:clientData/></xdr:twoCellAnchor>`

const VISIO = 'http://schemas.microsoft.com/office/visio/2012/main'
const cells = (values: Record<string, string | number>) => Object.entries(values).map(([name, value]) => `<Cell N="${name}" V="${value}"/>`).join('')

/** A Visio file. `more` are shapes in Visio's own XML, `files` parts of the package. */
export function visioFile(pages: Array<{ name: string; drawing: MadeDrawing; more?: string }>, files: Record<string, string | Uint8Array> = {}): Uint8Array {
  const HEIGHT = 11
  const contents = pages.map(({ drawing, more = '' }) => {
    const boxes = drawing.boxes.map(({ words, at: [x, y] }, i) => `<Shape ID="${i + 1}" Type="Shape">${cells({ PinX: x + 1, PinY: HEIGHT - y - 0.5, Width: 2, Height: 1, LocPinX: 1, LocPinY: 0.5 })}<Text>${escaped(words)}\n</Text></Shape>`)
    const connects: string[] = []
    const lines = drawing.lines.map((line, i) => {
      const id = drawing.boxes.length + i + 1
      const [[x1, y1], [x2, y2]] = ends(drawing, line)
      for (const [side, end] of [['BeginX', line.from], ['EndX', line.to]] as const) if (typeof end === 'number') connects.push(`<Connect FromSheet="${id}" FromCell="${side}" ToSheet="${end + 1}" ToCell="PinX"/>`)
      const heads = { BeginArrow: ['both', 'start'].includes(line.heads ?? '') ? 4 : 0, EndArrow: ['none', 'start'].includes(line.heads ?? '') ? 0 : 4 }
      return `<Shape ID="${id}" Type="Shape">${cells({ BeginX: x1, BeginY: HEIGHT - y1, EndX: x2, EndY: HEIGHT - y2, PinX: (x1 + x2) / 2, PinY: HEIGHT - (y1 + y2) / 2, Width: x2 - x1, Height: y1 - y2, ...heads })}${line.words ? `<Text>${escaped(line.words)}</Text>` : ''}</Shape>`
    })
    return `<PageContents xmlns="${VISIO}" xmlns:r="${REL}"><Shapes>${boxes.join('')}${lines.join('')}${more}</Shapes><Connects>${connects.join('')}</Connects></PageContents>`
  })
  const relationships = (list: Array<[id: string, kind: string, target: string]>) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, kind, target]) => `<Relationship Id="${id}" Type="http://schemas.microsoft.com/visio/2010/relationships/${kind}" Target="${target}"/>`).join('')}</Relationships>`
  const parts: Record<string, string | Uint8Array> = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.drawing.main+xml"/></Types>',
    '_rels/.rels': relationships([['rId1', 'document', 'visio/document.xml']]),
    'visio/document.xml': `<VisioDocument xmlns="${VISIO}"/>`,
    'visio/_rels/document.xml.rels': relationships([['rId1', 'pages', 'pages/pages.xml']]),
    'visio/pages/pages.xml': `<Pages xmlns="${VISIO}" xmlns:r="${REL}">${pages.map(({ name }, i) => `<Page ID="${i}" Name="${escaped(name)}"><PageSheet>${cells({ PageWidth: 17, PageHeight: HEIGHT, PageScale: 1, DrawingScale: 1 })}</PageSheet><Rel r:id="rId${i + 1}"/></Page>`).join('')}</Pages>`,
    'visio/pages/_rels/pages.xml.rels': relationships(pages.map((_, i) => [`rId${i + 1}`, 'page', `page${i + 1}.xml`])),
    ...Object.fromEntries(contents.map((xml, i) => [`visio/pages/page${i + 1}.xml`, xml])),
    ...files,
  }
  return zipSync(Object.fromEntries(Object.entries(parts).map(([path, content]) => [path, typeof content === 'string' ? strToU8(content) : content])), { level: 6, mtime: new Date('2026-12-22T00:00:00Z') })
}

/** A draw.io file, 100 of its units to an inch. `more` are cells in draw.io's own XML. */
export function drawioFile(pages: Array<{ name: string; drawing: MadeDrawing; more?: string }>): string {
  const point = ([x, y]: [number, number], as: string) => `<mxPoint x="${x * 100}" y="${y * 100}" as="${as}"/>`
  const diagrams = pages.map(({ name, drawing, more = '' }) => {
    const boxes = drawing.boxes.map(({ words, at: [x, y] }, i) => `<mxCell id="b${i}" value="${escaped(words)}" style="rounded=0;whiteSpace=wrap;html=1;" vertex="1" parent="1"><mxGeometry x="${x * 100}" y="${y * 100}" width="200" height="100" as="geometry"/></mxCell>`)
    const lines = drawing.lines.map((line, i) => {
      const [start, end] = ends(drawing, line)
      const heads = `startArrow=${['both', 'start'].includes(line.heads ?? '') ? 'classic' : 'none'};endArrow=${['none', 'start'].includes(line.heads ?? '') ? 'none' : 'classic'};`
      const glue = `${typeof line.from === 'number' ? ` source="b${line.from}"` : ''}${typeof line.to === 'number' ? ` target="b${line.to}"` : ''}`
      return `<mxCell id="l${i}" value="${escaped(line.words ?? '')}" style="${heads}html=1;" edge="1" parent="1"${glue}><mxGeometry relative="1" as="geometry">${typeof line.from === 'number' ? '' : point(start, 'sourcePoint')}${typeof line.to === 'number' ? '' : point(end, 'targetPoint')}</mxGeometry></mxCell>`
    })
    return `<diagram name="${escaped(name)}" id="${escaped(name)}"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${boxes.join('')}${lines.join('')}${more}</root></mxGraphModel></diagram>`
  })
  return `<mxfile host="app.diagrams.net">${diagrams.join('')}</mxfile>\n`
}

/** The files of `fixtures/` this module writes: the flow chart in every format. */
export const DRAWING_FIXTURES: Readonly<Record<string, () => Uint8Array>> = {
  'flow.pptx': () => powerPointFile({ slides: [{ shapes: officeShapes(RETURNS, 'p') }] }),
  'flow.vsdx': () => visioFile([{ name: 'Orders', drawing: RETURNS }]),
  'flow.drawio': () => strToU8(drawioFile([{ name: 'Orders', drawing: RETURNS }])),
  'flow.docx': () => wordFile({ body: `${heading('Orders')}${p('How an order is sent:')}${wordDrawing(officeShapes(RETURNS, 'wps'))}${p('After that the shop waits 30 days.')}` }),
  'flow.xlsx': () => drawnSheet(officeShapes(RETURNS, 'xdr').map((shape) => anchored(shape))),
}

if (import.meta.main) for (const [name, make] of Object.entries(DRAWING_FIXTURES)) writeFileSync(join(import.meta.dir, '../__tests__/fixtures', name), make())
