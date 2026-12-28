/** Markdown as slides: each heading begins one, and what has no room on it goes on on the next one. */
import { markdownInSlide, paragraphInSlide, runsInSlide } from './powerpoint.ts'
import { type Block, blocksOf, plainWords, type Words } from './markdown.ts'
import { OfficeFile } from './office-file.ts'
import { escapeXml, mapXml, elementsNamed, attributeIn } from './xml-map.ts'
import { widthsOf } from './word-words.ts'

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const NO_GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'

/** Lines of the body of a slide, and the signs of one, with letters of 20 points. */
const [LINES, SIGNS] = [12, 75]
const linesOf = (text: string, signs = SIGNS): number => text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / signs)), 0)
const linesOfBlock = (block: Block): number => (block.kind === 'line' ? 0 : block.kind === 'code' ? linesOf(block.text, 60) : block.kind === 'table' ? 0 : linesOf(plainWords(block.words)))

type Table = Extract<Block, { kind: 'table' }>
interface Slide {
  layout: 'title' | 'obj' | 'titleOnly'
  title: Words[]
  body: Block[]
  table?: Table
}

/** Which slides a text gives. */
function slidesOf(blocks: readonly Block[]): Slide[] {
  const slides: Slide[] = []
  let title: Words[] = []
  let body: Block[] = []
  let [lines, isShown] = [0, true]
  const end = () => {
    if (body.length > 0 || !isShown) slides.push({ layout: 'obj', title, body })
    ;[body, lines, isShown] = [[], 0, true]
  }
  /** Those that stand on the first slide, under its title. */
  let under: readonly Block[] = []
  for (const [index, block] of blocks.entries()) {
    if (under.includes(block)) continue
    if (block.kind === 'heading' && block.level <= 2) {
      end()
      ;[title, isShown] = [block.words, false]
      const next = blocks.findIndex((one, at) => at > index && one.kind === 'heading' && one.level <= 2)
      const following = blocks.slice(index + 1, next < 0 ? undefined : next)
      // a text that begins with its title and one or two sentences has a slide for them
      if (slides.length === 0 && block.level === 1 && next > 0 && following.length <= 2 && following.every(({ kind }) => kind === 'paragraph')) {
        slides.push({ layout: 'title', title, body: following })
        ;[under, isShown] = [following, true]
      }
      continue
    }
    if (block.kind === 'table') {
      if (body.length > 0) end()
      isShown = true
      slides.push(...tablesOf(block).map((table): Slide => ({ layout: 'titleOnly', title, body: [], table })))
      continue
    }
    const need = linesOfBlock(block)
    if (need === 0) continue
    if (lines > 0 && lines + need > LINES) end()
    body.push(block)
    lines += need
  }
  end()
  return slides.length > 0 ? slides : [{ layout: 'obj', title: [], body: [] }]
}

/** A table with more rows than a slide has room for, in several, each with its head. */
function tablesOf(table: Table): Table[] {
  const signs = Math.max(8, Math.floor(110 / table.sides.length))
  const heightOf = (cells: readonly (readonly Words[])[]) => Math.max(1, ...cells.map((words) => linesOf(plainWords(words), signs)))
  const tables: Table[] = []
  let [rows, lines] = [[] as Table['rows'], heightOf(table.head)]
  for (const cells of table.rows) {
    const need = heightOf(cells)
    if (rows.length > 0 && lines + need > LINES + 1) {
      tables.push({ ...table, rows })
      ;[rows, lines] = [[], heightOf(table.head)]
    }
    rows.push(cells)
    lines += need
  }
  return [...tables, { ...table, rows }]
}

interface Room { x: number; y: number; width: number; height: number }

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

  const ids = slidesOf(blocksOf(markdown)).map((slide, index) => {
    const [name, layout] = [`ppt/slides/slide${index + 1}.xml`, layoutOf(slide.layout)!]
    const id = look.add(name, slideXml(slide, roomIn(look, layout)), { type: 'presentationml.slide+xml', kind: 'slide', of: presentation })
    look.relate(name, 'slideLayout', layout)
    return `<p:sldId id="${256 + index}" r:id="${id}"/>`
  })
  const list = `<p:sldIdLst>${ids.join('')}</p:sldIdLst>`
  const xml = look.text(presentation).replace(/<p:sldIdLst\b[^>]*?(?:\/>|>[\s\S]*?<\/p:sldIdLst>)/, '')
  // the list stands behind those of the masters and before the size of the slides
  look.write(presentation, xml.replace(/<p:sldSz\b|<p:notesSz\b/, (next) => `${list}${next}`))
  return look
}

const placeholder = (id: number, name: string, type: string, paragraphs: string) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${type}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/>${paragraphs}</p:txBody></p:sp>`
const text = (words: readonly Words[]) => paragraphInSlide(words, '', '')

function slideXml({ layout, title, body, table }: Slide, room: Room): string {
  const shapes = [placeholder(2, 'Title 1', layout === 'title' ? 'type="ctrTitle"' : 'type="title"', text(title))]
  if (layout === 'title') shapes.push(placeholder(3, 'Subtitle 2', 'type="subTitle" idx="1"', body.map((block) => text('words' in block ? block.words : [])).join('') || '<a:p/>'))
  else if (layout === 'obj') shapes.push(placeholder(3, 'Content 2', 'idx="1"', markdownInSlide(body, { runHead: '', paragraphHead: '' }, { isBody: true })))
  if (table) shapes.push(tableXml(table, room))
  return `${XML}<p:sld ${P}><p:cSld><p:spTree>${NO_GROUP}${shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`
}

const LINE = (side: string) => `<a:${side} w="6350"><a:solidFill><a:srgbClr val="BFBFBF"/></a:solidFill></a:${side}>`
const ROW_HEIGHT = 370_840

function tableXml({ sides, head, rows }: Table, { x, y, width }: Room): string {
  const widths = widthsOf([head, ...rows].map((cells) => cells.map(plainWords)), sides.length, width)
  const cell = (words: readonly Words[], column: number, isHead: boolean) =>
    `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="${{ left: 'l', center: 'ctr', right: 'r' }[sides[column]!]}"/>${runsInSlide(words.map((one) => (isHead ? { ...one, bold: true } : one)), '<a:rPr sz="1400"/>')}<a:endParaRPr sz="1400"/></a:p></a:txBody><a:tcPr>${['lnL', 'lnR', 'lnT', 'lnB'].map(LINE).join('')}${isHead ? '<a:solidFill><a:srgbClr val="F2F2F2"/></a:solidFill>' : '<a:noFill/>'}</a:tcPr></a:tc>`
  const row = (cells: readonly (readonly Words[])[], isHead: boolean) => `<a:tr h="${ROW_HEIGHT}">${sides.map((_, column) => cell(cells[column] ?? [], column, isHead)).join('')}</a:tr>`
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Table 3"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${width}" cy="${ROW_HEIGHT * (rows.length + 1)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${widths.map((one) => `<a:gridCol w="${one}"/>`).join('')}</a:tblGrid>${row(head, true)}${rows.map((cells) => row(cells, false)).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
}

/** Where the body of the slides stands: in the layout, or in the master above it. */
function roomIn(look: OfficeFile, layout: string): Room {
  const master = look.relationsOf(layout).find(({ kind }) => kind === 'slideMaster')?.target
  for (const name of [layout, ...(master ? [master] : [])]) {
    const xml = look.text(name)
    const root = mapXml(xml)
    for (const shape of root ? elementsNamed(root, 'p:sp') : []) {
      const [holder] = elementsNamed(shape, 'p:ph')
      const type = holder ? (attributeIn(xml, holder, 'type') ?? 'obj') : ''
      const [off, size] = [elementsNamed(shape, 'a:off')[0], elementsNamed(shape, 'a:ext').find((one) => attributeIn(xml, one, 'cx') !== null)]
      if ((type === 'body' || type === 'obj') && off && size) return { x: Number(attributeIn(xml, off, 'x')), y: Number(attributeIn(xml, off, 'y')), width: Number(attributeIn(xml, size, 'cx')), height: Number(attributeIn(xml, size, 'cy')) }
    }
  }
  return { x: 838_200, y: 1_825_625, width: 10_515_600, height: 4_351_338 }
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
