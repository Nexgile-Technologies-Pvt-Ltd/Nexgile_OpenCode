/**
 * Made-up PowerPoint files for the converter's tests (DRD-7): `powerPointFile` packs slides as PowerPoint does, with a
 * layout and a master that give the title and the body their place and their bullets. Run it to write the files of
 * `fixtures/` again: `bun packages/file-readers/src/testing/powerpoint-file.ts`.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'

const NAMESPACES =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:p15="http://schemas.microsoft.com/office/powerpoint/2012/main" xmlns:p188="http://schemas.microsoft.com/office/powerpoint/2018/8/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const TYPE = 'application/vnd.openxmlformats-officedocument.presentationml'
/** Boxes are given in inches. */
const EMU = 914_400

export const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
/** `{ x, y, width, height }` in inches. */
export type Place = [x: number, y: number, width: number, height: number]
const xfrm = (place: Place | null, tag = 'a:xfrm', inside = '') => {
  if (!place) return ''
  const [x, y, cx, cy] = place.map((n) => Math.round(n * EMU))
  return `<${tag}><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/>${inside}</${tag}>`
}

export const run = (text: string, properties = '', inside = '') => `<a:r><a:rPr lang="en-GB" ${properties}>${inside}</a:rPr><a:t>${escaped(text)}</a:t></a:r>`
/** A paragraph of a text or of runs; `properties` are the attributes of `a:pPr` and its inside. */
export const paragraph = (content: string, attributes = '', inside = '') => `<a:p><a:pPr ${attributes}>${inside}</a:pPr>${content.startsWith('<') ? content : run(content)}</a:p>`
const body = (content: string | string[], tag = 'p:txBody') => `<${tag}><a:bodyPr/><a:lstStyle/>${[content].flat().map((text) => (text.startsWith('<a:p>') ? text : paragraph(text))).join('')}</${tag}>`

let ids = 1
const named = (kind: string, attributes = '', inside = '', own = '') => `<p:nv${kind}><p:cNvPr id="${++ids}" name="Shape ${ids}" ${attributes}/><p:cNv${kind}/><p:nvPr>${inside}</p:nvPr>${own}</p:nv${kind}>`
/** A shape made from a placeholder of the layout: `type="title"`, `idx="1"`. */
export const placeholder = (ph: string, content: string | string[], place: Place | null = null) => `<p:sp>${named('SpPr', '', `<p:ph ${ph}/>`)}<p:spPr>${xfrm(place)}</p:spPr>${body(content)}</p:sp>`
export const title = (content: string | string[]) => placeholder('type="title"', content)
export const points = (...content: string[]) => placeholder('idx="1"', content)
export const box = (place: Place | null, content: string | string[], attributes = '') => `<p:sp>${named('SpPr', attributes)}<p:spPr>${xfrm(place)}</p:spPr>${body(content)}</p:sp>`
export const group = (place: Place, ...shapes: string[]) => `<p:grpSp>${named('GrpSpPr')}<p:grpSpPr>${xfrm(place, 'a:xfrm', '<a:chOff x="0" y="0"/><a:chExt cx="100" cy="100"/>')}</p:grpSpPr>${shapes.join('')}</p:grpSp>`
export const picture = (place: Place, description: string) => `<p:pic>${named('PicPr', `descr="${escaped(description)}"`)}<p:blipFill/><p:spPr>${xfrm(place)}</p:spPr></p:pic>`
const frame = (place: Place, uri: string, inside: string) => `<p:graphicFrame>${named('GraphicFramePr')}${xfrm(place, 'p:xfrm')}<a:graphic><a:graphicData uri="${uri}">${inside}</a:graphicData></a:graphic></p:graphicFrame>`
/** A cell is a text, or its attributes (`gridSpan="2"`) with its text. */
export type TableCell = string | [attributes: string, content: string | string[]]
export const table = (place: Place, rows: TableCell[][]) =>
  frame(place, 'http://schemas.openxmlformats.org/drawingml/2006/table', `<a:tbl><a:tblPr/>${rows.map((row) => `<a:tr h="1">${row.map((cell) => (typeof cell === 'string' ? `<a:tc>${body(cell, 'a:txBody')}</a:tc>` : `<a:tc ${cell[0]}>${body(cell[1], 'a:txBody')}</a:tc>`)).join('')}</a:tr>`).join('')}</a:tbl>`)
export const smartArt = (place: Place, relationship: string) => frame(place, 'http://schemas.openxmlformats.org/drawingml/2006/diagram', `<dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="${relationship}"/>`)

/** The data of a SmartArt graphic: each box with the boxes below it. */
export type SmartArtBox = [text: string, ...below: SmartArtBox[]]
export function smartArtData(boxes: SmartArtBox[]): string {
  const points = ['<dgm:pt modelId="0" type="doc"/>']
  const links: string[] = []
  const add = ([text, ...below]: SmartArtBox, above: number, place: number) => {
    const id = points.length
    points.push(`<dgm:pt modelId="${id}"><dgm:t>${paragraph(text)}</dgm:t></dgm:pt>`)
    // the file need not hold the boxes in the graphic's order
    links.unshift(`<dgm:cxn modelId="c${id}" srcId="${above}" destId="${id}" srcOrd="${place}" destOrd="0"/>`)
    below.forEach((box, i) => add(box, id, i))
  }
  boxes.forEach((box, i) => add(box, 0, i))
  return `<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" ${NAMESPACES}><dgm:ptLst>${points.join('')}<dgm:pt modelId="p" type="pres"><dgm:t>${paragraph('Never shown')}</dgm:t></dgm:pt></dgm:ptLst><dgm:cxnLst>${links.join('')}<dgm:cxn modelId="x" type="presOf" srcId="1" destId="p"/></dgm:cxnLst></dgm:dataModel>`
}

export interface MadeSlide {
  shapes: string[]
  /** The paragraphs of its speaker notes. */
  notes?: string[]
  /** `show="0"` or `showMasterSp="0"`. */
  attributes?: string
  /** `p:cm` or `p188:cm` elements, in the part of the older or the newer kind. */
  comments?: string
  /** More relationships: id, kind and target (`https:` is outside the file), with the content of a part of the file. */
  related?: Array<{ id: string; kind: string; target: string; content?: string }>
}

const page = (tag: string, shapes: string[], attributes = '', after = '') =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:${tag} ${NAMESPACES} ${attributes}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes.join('')}</p:spTree></p:cSld>${after}</p:${tag}>`
const relationshipsXml = (list: Array<{ id: string; kind: string; target: string }>) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(({ id, kind, target }) => `<Relationship Id="${id}" Type="${REL}/${kind}" Target="${target}"${/^\w+:/.test(target) ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`

const BULLET = '<a:buChar char="•"/>'
export interface MadeDeck {
  slides: MadeSlide[]
  /** The order PowerPoint shows them in, as indexes of `slides`; the files keep their numbers when a slide moves. */
  order?: number[]
  /** Attributes of the presentation, such as `firstSlideNum="0"`. */
  attributes?: string
  /** More shapes of the layout and of the master. */
  layout?: string[]
  master?: string[]
}

export function powerPointFile({ slides, order = slides.map((_, i) => i), attributes = '', layout = [], master = [] }: MadeDeck): Uint8Array {
  ids = 1
  const files: Record<string, string> = {
    '_rels/.rels': relationshipsXml([{ id: 'rId1', kind: 'officeDocument', target: 'ppt/presentation.xml' }]),
    'ppt/presentation.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation ${NAMESPACES} ${attributes}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdM"/></p:sldMasterIdLst><p:sldIdLst>${order.map((i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': relationshipsXml([{ id: 'rIdM', kind: 'slideMaster', target: 'slideMasters/slideMaster1.xml' }, ...slides.map((_, i) => ({ id: `rId${i + 1}`, kind: 'slide', target: `slides/slide${i + 1}.xml` }))]),
    'ppt/slideMasters/slideMaster1.xml': page(
      'sldMaster',
      [placeholder('type="title"', 'Click to edit the title', [0.5, 0.3, 12, 1]), placeholder('type="body" idx="1"', 'Click to edit the text', [0.5, 1.6, 12, 5]), ...master],
      '',
      `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle>${[1, 2, 3].map((n) => `<a:lvl${n}pPr>${BULLET}</a:lvl${n}pPr>`).join('')}</p:bodyStyle><p:otherStyle/></p:txStyles>`,
    ),
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': relationshipsXml([{ id: 'rId1', kind: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' }]),
    // the body has the master's place; the box beside it has one of its own and no bullets
    'ppt/slideLayouts/slideLayout1.xml': page('sldLayout', [
      placeholder('type="title"', 'Click to edit the title'),
      placeholder('idx="1"', 'Click to edit the text'),
      placeholder('type="body" idx="13"', 'Click to edit the text', [0.5, 1.1, 12, 0.4]).replace('<a:lstStyle/>', '<a:lstStyle><a:lvl1pPr><a:buNone/></a:lvl1pPr></a:lstStyle>'),
      ...layout,
    ]),
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': relationshipsXml([{ id: 'rId1', kind: 'slideMaster', target: '../slideMasters/slideMaster1.xml' }]),
  }
  slides.forEach(({ shapes, notes, attributes: own = '', comments, related = [] }, i) => {
    const n = i + 1
    const list = [{ id: 'rIdL', kind: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' }, ...related]
    if (notes) {
      list.push({ id: 'rIdN', kind: 'notesSlide', target: `../notesSlides/notesSlide${n}.xml` })
      files[`ppt/notesSlides/notesSlide${n}.xml`] = page('notes', [
        `<p:sp>${named('SpPr', '', '<p:ph type="sldImg"/>')}<p:spPr/></p:sp>`,
        placeholder('type="body" idx="1"', notes),
        placeholder('type="sldNum" idx="5"', `<a:p><a:fld id="{1}" type="slidenum"><a:t>${n}</a:t></a:fld></a:p>`),
        placeholder('type="ftr" idx="4"', 'A footer of the notes'),
      ])
      files[`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`] = relationshipsXml([{ id: 'rId1', kind: 'slide', target: `../slides/slide${n}.xml` }])
    }
    if (comments) {
      list.push({ id: 'rIdC', kind: 'comments', target: `../comments/comment${n}.xml` })
      files[`ppt/comments/comment${n}.xml`] = comments.includes('<p188:cm') ? `<p188:cmLst ${NAMESPACES}>${comments}</p188:cmLst>` : `<p:cmLst ${NAMESPACES}>${comments}</p:cmLst>`
    }
    for (const { target, content } of related) if (content) files[target.replace('../', 'ppt/')] = content
    files[`ppt/slides/slide${n}.xml`] = page('sld', shapes, own)
    files[`ppt/slides/_rels/slide${n}.xml.rels`] = relationshipsXml(list)
  })
  const typeOf = (path: string) => /^\/ppt\/(slide|slideMaster|slideLayout|notesSlide|comment)s\/\1\d+\.xml$/.exec(path)?.[1] ?? 'presentation'
  files['[Content_Types].xml'] = `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${Object.keys(files)
    .filter((path) => path.endsWith('.xml') && !path.includes('diagrams'))
    .map((path) => `<Override PartName="/${path}" ContentType="${TYPE}.${typeOf(`/${path}`)}${typeOf(`/${path}`) === 'comment' ? 's' : typeOf(`/${path}`) === 'presentation' ? '.main' : ''}+xml"/>`)
    .join('')}</Types>`
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])), { level: 6, mtime: new Date('2026-12-22T00:00:00Z') })
}

const olderComment = (idx: number, text: string, answers?: number) =>
  `<p:cm authorId="1" dt="2026-03-03T09:00:00.000" idx="${idx}"><p:pos x="10" y="10"/><p:text>${escaped(text)}</p:text><p:extLst><p:ext uri="{C676402C-5697-4E1C-873F-D02D1690AC5C}"><p15:threadingInfo timeZoneBias="-60">${answers === undefined ? '' : `<p15:parentCm authorId="1" idx="${answers}"/>`}</p15:threadingInfo></p:ext></p:extLst></p:cm>`

export const POWERPOINT_FIXTURES: Readonly<Record<string, () => Uint8Array>> = {
  // four slides: the decision stands in the notes of the last one
  'slides-notes.pptx': () =>
    powerPointFile({
      master: [box([4, 3, 5, 1], 'DRAFT')],
      slides: [
        { shapes: [title('Returns'), points('What we decided', 'What is open'), placeholder('type="ftr" idx="11"', 'Internal, spring 2026', [4, 7, 4, 0.3])] },
        { shapes: [title('Terms by country'), table([0.5, 1.6, 12, 3], [['Country', 'Limit', 'Days'], ['France', '100', '14'], ['Spain', '', '10']])], comments: olderComment(1, 'Is Spain right?') + olderComment(2, 'Yes, the shop there is new', 1) },
        { shapes: [title('Terms of last year'), points('Refunds within 30 days')], attributes: 'show="0"' },
        { shapes: [title('Refunds'), points('Refunds within 5 days')], notes: ['Decided on 3 March: 5 days, Legal agreed.', 'The shop in Lyon asks for 7 days.'] },
      ],
    }),
  // the files' numbers are 1, 2, 3; PowerPoint shows the third first and the second last
  'slides-moved.pptx': () =>
    powerPointFile({
      order: [2, 0, 1],
      slides: [
        { shapes: [title('Pack the parcel'), points('Label on top')] },
        { shapes: [title('Send the money'), points('Within 5 days')], notes: ['The bank needs one day.'] },
        { shapes: [title('Ask for a return'), points('In the app or by phone')] },
      ],
    }),
}

if (import.meta.main) for (const [name, make] of Object.entries(POWERPOINT_FIXTURES)) writeFileSync(join(import.meta.dir, '../__tests__/fixtures', name), make())
