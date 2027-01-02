/** Markdown as slides. Which ones a text gives is said in `slide-plan.ts`: here they are written into a presentation. */
import { markdownInSlide, paragraphInSlide, runsInSlide } from './drawn.ts'
import { blocksOf, plainWords, runsLeft, type Words } from './markdown.ts'
import { OfficeFile } from './office-file.ts'
import { type Box, CODE_SIZE, indentOf, MARGIN, type Slide, slidesOf, type SlideRoom, type TableOnSlide } from './slide-plan.ts'
import { lettersOfFont, linesIn } from './table-room.ts'
import { escapeXml, mapXml, elementsNamed, attributeIn, childNamed, type MappedElement } from './xml-map.ts'

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const NO_GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'

/** `look`: a presentation whose layouts are used. Its own slides are taken away: they only show what it looks like. */
export function slidesFrom(markdown: string, look: OfficeFile): OfficeFile | null {
  const [presentation] = look.partsOf('presentationml.presentation.main+xml')
  if (presentation === undefined) return null
  for (let slide = look.relationsOf(presentation).find(({ kind }) => kind === 'slide'); slide; slide = look.relationsOf(presentation).find(({ kind }) => kind === 'slide')) {
    look.drop(slide.target, 'notesSlide')
    look.drop(presentation, 'slide')
  }
  const layouts = look.partsOf('presentationml.slideLayout+xml')
  const typeOf = (name: string) => /<p:sldLayout\b[^>]*\stype="([^"]*)"/.exec(look.text(name))?.[1]
  const layoutOf = (type: Slide['layout']): string | undefined => layouts.find((name) => typeOf(name) === type) ?? layouts.find((name) => typeOf(name) === 'obj') ?? layouts[0]
  if (layouts.length === 0) return null

  const rooms = new Map(layouts.map((name) => [name, roomIn(look, name)]))
  const slides = slidesOf(blocksOf(markdown), rooms.get(layoutOf('obj')!)!).map((slide, index) => {
    const layout = layoutOf(slide.layout)!
    return { name: `ppt/slides/slide${index + 1}.xml`, layout, text: slideXml(slide, rooms.get(layout)!) }
  })
  const ids = look.addAll(slides, { type: 'presentationml.slide+xml', kind: 'slide', of: presentation }).map((id, index) => `<p:sldId id="${256 + index}" r:id="${id}"/>`)
  for (const { name, layout } of slides) look.relate(name, 'slideLayout', layout)
  const list = `<p:sldIdLst>${ids.join('')}</p:sldIdLst>`
  const xml = look.text(presentation).replace(/<p:sldIdLst\b[^>]*?(?:\/>|>[\s\S]*?<\/p:sldIdLst>)/, '')
  // the list stands behind those of the masters and before the size of the slides
  look.write(presentation, xml.replace(/<p:sldSz\b|<p:notesSz\b/, (next) => `${list}${next}`))
  return look
}

/** `box`: where it stands, when this is not where the layout has it. `scale`: how much smaller its letters are, in hundredths. */
const placeholder = (id: number, name: string, type: string, paragraphs: string, { box: own, scale = 100 }: { box?: Box | undefined; scale?: number } = {}) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${type}/></p:nvPr></p:nvSpPr>${own ? box([own.x, own.y, own.width, own.height].map((points) => Math.round(points * POINT))) : '<p:spPr/>'}<p:txBody><a:bodyPr><a:normAutofit${scale < 100 ? ` fontScale="${scale * 1000}"` : ''}/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`
const text = (words: readonly Words[]) => paragraphInSlide(words, '', '')

/** PowerPoint makes the letters smaller only when somebody types, so a long title says itself how much smaller its letters are. */
function scaleOfTitle(title: readonly Words[], { title: { width, height, size }, letters }: SlideRoom): number {
  for (let scale = 100; scale > 40; scale -= 10) {
    const own = (size * scale) / 100
    if (linesIn(title, width / (own * letters), true) * own * 1.2 <= height) return scale
  }
  return 40
}

function slideXml({ layout, title, body, table, box: own, scale = 100 }: Slide, room: SlideRoom): string {
  const shapes = [placeholder(2, 'Title 1', layout === 'title' ? 'type="ctrTitle"' : 'type="title"', text(title), { scale: scaleOfTitle(title, room) })]
  if (layout === 'title') shapes.push(placeholder(3, 'Subtitle 2', 'type="subTitle" idx="1"', body.map(({ block }) => paragraphInSlide('words' in block ? block.words : [], '<a:pPr marL="0" indent="0"><a:buNone/></a:pPr>', '')).join('') || '<a:p/>'))
  else if (layout === 'obj') {
    const numbers = new Map(body.map(({ block, number }) => [block, number]))
    shapes.push(placeholder(3, 'Content 2', 'idx="1"', markdownInSlide(body.map(({ block }) => block), { runHead: '', paragraphHead: '' }, { isBody: true, numbers, indent: indentOf(room.size), codeSize: Math.min(CODE_SIZE, (room.size * scale) / 100) / (scale / 100) }), { box: own, scale }))
  }
  if (table) shapes.push(tableXml(table))
  return `${XML}<p:sld ${P}><p:cSld><p:spTree>${NO_GROUP}${shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`
}

/** English Metric Units in a point. */
const POINT = 12_700
const LINE = (side: string) => `<a:${side} w="6350"><a:solidFill><a:srgbClr val="BFBFBF"/></a:solidFill></a:${side}>`

function tableXml({ sides, head, rows, widths, heights, size, box: { x, y, width } }: TableOnSlide): string {
  const isLeft = runsLeft(head.map(plainWords).join(' '))
  const [beside, above] = [MARGIN.beside(size), MARGIN.above].map((points) => Math.round(points * POINT))
  const cell = (words: readonly Words[], column: number, isHead: boolean) => {
    const runsToLeft = runsLeft(plainWords(words))
    const side = { left: runsToLeft ? 'r' : 'l', center: 'ctr', right: runsToLeft ? 'l' : 'r' }[sides[column]!]
    return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="${side}"${runsToLeft ? ' rtl="1"' : ''}/>${runsInSlide(words.map((one) => (isHead ? { ...one, bold: true } : one)), `<a:rPr sz="${size * 100}"/>`)}<a:endParaRPr sz="${size * 100}"/></a:p></a:txBody><a:tcPr marL="${beside}" marR="${beside}" marT="${above}" marB="${above}">${['lnL', 'lnR', 'lnT', 'lnB'].map(LINE).join('')}${isHead ? '<a:solidFill><a:srgbClr val="F2F2F2"/></a:solidFill>' : '<a:noFill/>'}</a:tcPr></a:tc>`
  }
  const row = (cells: readonly (readonly Words[])[], index: number) => `<a:tr h="${Math.round(heights[index]! * POINT)}">${sides.map((_, column) => cell(cells[column] ?? [], column, index === 0)).join('')}</a:tr>`
  const all = [head, ...rows]
  const height = heights.reduce((sum, one) => sum + one, 0)
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Table 3"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${Math.round(x * POINT)}" y="${Math.round(y * POINT)}"/><a:ext cx="${Math.round(width * POINT)}" cy="${Math.round(height * POINT)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"${isLeft ? ' rtl="1"' : ''}/><a:tblGrid>${widths.map((one) => `<a:gridCol w="${Math.round(one * POINT)}"/>`).join('')}</a:tblGrid>${all.map(row).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
}

/** Where the title and the body of the slides stand and how large their letters are: in the layout, or in the master above it. */
function roomIn(look: OfficeFile, layout: string): SlideRoom {
  const master = look.relationsOf(layout).find(({ kind }) => kind === 'slideMaster')?.target
  const levels = [layout, ...(master ? [master] : [])].map((name) => look.text(name)).map((xml) => ({ xml, root: mapXml(xml) }))
  const read = (isWanted: (type: string) => boolean, style: 'p:titleStyle' | 'p:bodyStyle', other: Box & { size: number }) => {
    let found: Box | null = null
    let [size, before]: Array<number | null> = [null, null]
    const readLook = (xml: string, element: MappedElement | undefined) => {
      const [first] = element ? elementsNamed(element, 'a:lvl1pPr') : []
      if (!first) return
      const inside = xml.slice(first.from, first.to)
      size ??= Number(/<a:defRPr\b[^>]*?\ssz="(\d+)"/.exec(inside)?.[1] ?? 0) / 100 || null
      const [, points, percent] = /<a:spcBef>\s*<a:spc(?:Pts val="(\d+)"|Pct val="(\d+)%?")/.exec(inside) ?? []
      before ??= points !== undefined ? Number(points) / 100 : percent !== undefined ? (Number(percent) / 100_000) * (size ?? other.size) : null
    }
    for (const { xml, root } of levels) for (const shape of root ? elementsNamed(root, 'p:sp') : []) {
      const [holder] = elementsNamed(shape, 'p:ph')
      if (!holder || !isWanted(attributeIn(xml, holder, 'type') ?? 'obj')) continue
      const [off, ext] = [elementsNamed(shape, 'a:off')[0], elementsNamed(shape, 'a:ext').find((one) => attributeIn(xml, one, 'cx') !== null)]
      const points = (element: MappedElement, name: string) => Number(attributeIn(xml, element, name)) / POINT
      if (off && ext) found ??= { x: points(off, 'x'), y: points(off, 'y'), width: points(ext, 'cx'), height: points(ext, 'cy') }
      readLook(xml, elementsNamed(shape, 'a:lstStyle')[0])
      break
    }
    for (const { xml, root } of levels) readLook(xml, root ? elementsNamed(root, style)[0] : undefined)
    return { box: found ?? other, size: size ?? other.size, before: before ?? 0 }
  }
  const body = read((type) => type === 'body' || type === 'obj', 'p:bodyStyle', { x: 66, y: 144, width: 828, height: 342, size: 20 })
  const title = read((type) => type === 'title' || type === 'ctrTitle', 'p:titleStyle', { x: 66, y: 28, width: 828, height: 104, size: 28 })
  // what PowerPoint leaves free inside of each box
  const inside = ({ width, height }: Box) => ({ width: width - 14.4, height: height - 7.2 })
  const theme = master ? look.relationsOf(master).find(({ kind }) => kind === 'theme')?.target : undefined
  const letters = lettersOfFont(/<a:minorFont>\s*<a:latin\b[^>]*?\stypeface="([^"]*)"/.exec(theme ? look.text(theme) : '')?.[1] ?? '')
  return { ...body.box, size: body.size, before: body.before, letters, title: { ...inside(title.box), size: title.size } }
}

// --- The presentation that is used when a company has none --------------------------------------------------------------------------------

const [WIDTH, HEIGHT] = [12_192_000, 6_858_000]
const COLORS = { dk1: '1F2937', lt1: 'FFFFFF', dk2: '374151', lt2: 'F2F2F2', accent1: '2563EB', accent2: '0F766E', accent3: 'B45309', accent4: '7C3AED', accent5: 'BE123C', accent6: '4B5563', hlink: '2563EB', folHlink: '7C3AED' }
const FILL = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
const THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Plain"><a:themeElements><a:clrScheme name="Plain">${Object.entries(COLORS).map(([name, color]) => `<a:${name}><a:srgbClr val="${color}"/></a:${name}>`).join('')}</a:clrScheme><a:fontScheme name="Plain">${['major', 'minor'].map((name) => `<a:${name}Font><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:${name}Font>`).join('')}</a:fontScheme><a:fmtScheme name="Plain"><a:fillStyleLst>${FILL.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${[6350, 12700, 19050].map((w) => `<a:ln w="${w}">${FILL}</a:ln>`).join('')}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${FILL.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`
const box = ([x, y, cx, cy]: readonly number[]) => `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm></p:spPr>`
const holder = (id: number, name: string, type: string, place: string, body = '<a:bodyPr/>') => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${type}/></p:nvPr></p:nvSpPr>${place}<p:txBody>${body}<a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${escapeXml(name)}</a:t></a:r></a:p></p:txBody></p:sp>`
const tree = (shapes: string) => `<p:cSld><p:spTree>${NO_GROUP}${shapes}</p:spTree></p:cSld>`
const TITLE_BOX = box([838_200, 457_200, 10_515_600, 1_000_000])
const BODY_BOX = box([838_200, 1_600_200, 10_515_600, 4_572_000])
const LAYOUTS: ReadonlyArray<readonly [type: string, name: string, shapes: string]> = [
  ['title', 'Title Slide', holder(2, 'Title', 'type="ctrTitle"', box([838_200, 2_000_000, 10_515_600, 1_400_000]), '<a:bodyPr anchor="b"/>') + holder(3, 'Subtitle', 'type="subTitle" idx="1"', box([838_200, 3_550_000, 10_515_600, 1_400_000]))],
  ['obj', 'Title and Content', holder(2, 'Title', 'type="title"', '<p:spPr/>') + holder(3, 'Content', 'idx="1"', '<p:spPr/>')],
  ['titleOnly', 'Title Only', holder(2, 'Title', 'type="title"', '<p:spPr/>')],
]
const levels = (size: (level: number) => number) => Array.from({ length: 9 }, (_, level) => `<a:lvl${level + 1}pPr marL="${285_750 * (level + 1)}" indent="-285750" algn="l"><a:spcBef><a:spcPts val="600"/></a:spcBef><a:buFont typeface="Arial"/><a:buChar char="•"/><a:defRPr sz="${size(level)}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl${level + 1}pPr>`).join('')
const MAP = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"'

export function blankPowerPoint(): OfficeFile {
  const [type, office] = ['application/vnd.openxmlformats-officedocument.presentationml', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships']
  const relations = (all: ReadonlyArray<readonly [kind: string, target: string]>) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${all.map(([kind, target], index) => `<Relationship Id="rId${index + 1}" Type="${office}/${kind}" Target="${target}"/>`).join('')}</Relationships>`
  const layouts = LAYOUTS.map((_, index) => `slideLayout${index + 1}.xml`)
  return OfficeFile.of({
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="${type}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${type}.slideMaster+xml"/>${layouts.map((name) => `<Override PartName="/ppt/slideLayouts/${name}" ContentType="${type}.slideLayout+xml"/>`).join('')}<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>`,
    '_rels/.rels': relations([['officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml': `${XML}<p:presentation ${P}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldSz cx="${WIDTH}" cy="${HEIGHT}"/><p:notesSz cx="${HEIGHT}" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': relations([['slideMaster', 'slideMasters/slideMaster1.xml'], ['theme', 'theme/theme1.xml']]),
    'ppt/slideMasters/slideMaster1.xml': `${XML}<p:sldMaster ${P}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${NO_GROUP}${holder(2, 'Title', 'type="title"', TITLE_BOX, '<a:bodyPr anchor="ctr"><a:normAutofit/></a:bodyPr>')}${holder(3, 'Text', 'type="body" idx="1"', BODY_BOX, '<a:bodyPr><a:normAutofit/></a:bodyPr>')}</p:spTree></p:cSld><p:clrMap ${MAP}/><p:sldLayoutIdLst>${layouts.map((_, index) => `<p:sldLayoutId id="${2_147_483_649 + index}" r:id="rId${index + 1}"/>`).join('')}</p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="3200" b="1"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/><a:cs typeface="+mj-cs"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${levels((level) => (level === 0 ? 2000 : 1800))}</p:bodyStyle><p:otherStyle/></p:txStyles></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': relations([...layouts.map((name) => ['slideLayout', `../slideLayouts/${name}`] as const), ['theme', '../theme/theme1.xml']]),
    'ppt/theme/theme1.xml': THEME,
    ...Object.fromEntries(LAYOUTS.flatMap(([kind, name, shapes], index) => [
      [`ppt/slideLayouts/${layouts[index]}`, `${XML}<p:sldLayout ${P} type="${kind}" preserve="1">${tree(shapes).replace('<p:cSld>', `<p:cSld name="${name}">`)}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`],
      [`ppt/slideLayouts/_rels/${layouts[index]}.rels`, relations([['slideMaster', '../slideMasters/slideMaster1.xml']])],
    ])),
  })
}
