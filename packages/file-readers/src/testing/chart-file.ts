/** Charts as Office writes them, for a slide, a Word file and a workbook. */
import { escaped, excelFile, type ExcelParts } from './excel-file.ts'
import { powerPointFile, title } from './powerpoint-file.ts'
import { p, wordFile } from './word-file.ts'

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const OLDER = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
const NEWER = 'http://schemas.microsoft.com/office/drawing/2014/chartex'
const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006/main'

const point = (value: string | number | null, place: number) => (value === null ? '' : `<c:pt idx="${place}"><c:v>${escaped(String(value))}</c:v></c:pt>`)
const kept = (values: ReadonlyArray<string | number | null>) => `<c:ptCount val="${values.length}"/>${values.map(point).join('')}`
/** Words that somebody has written on a chart. */
const words = (text: string) => `<c:title><c:tx><c:rich><a:bodyPr/><a:p>${text.split(' ').map((word, i) => `<a:r><a:t>${i > 0 ? ' ' : ''}${escaped(word)}</a:t></a:r>`).join('')}</a:p></c:rich></c:tx></c:title>`

export const names = (values: string[], cells = '') => (cells ? `<c:strRef><c:f>${escaped(cells)}</c:f><c:strCache>${kept(values)}</c:strCache></c:strRef>` : `<c:strLit>${kept(values)}</c:strLit>`)
export const numbers = (values: Array<number | string | null>, format = 'General', cells = 'Sheet1!$B$2:$B$9') => `<c:numRef><c:f>${escaped(cells)}</c:f><c:numCache><c:formatCode>${escaped(format)}</c:formatCode>${kept(values)}</c:numCache></c:numRef>`
/** One series: what stands in its parts, such as `{ cat: names(['North']), val: numbers([1]) }`. */
export const series = (name: string, parts: Record<string, string>) =>
  `<c:ser><c:idx val="0"/>${name && `<c:tx><c:strRef><c:f>Sheet1!$B$1</c:f><c:strCache>${kept([name])}</c:strCache></c:strRef></c:tx>`}${Object.entries(parts).map(([part, inside]) => `<c:${part}>${inside}</c:${part}>`).join('')}</c:ser>`
export const axis = (kind: 'cat' | 'date' | 'val', place: 'b' | 'l' | 'r', text = '', more = '') => `<c:${kind}Ax>${more}<c:axPos val="${place}"/>${text && words(text)}</c:${kind}Ax>`

/** A chart: its groups (`{ barChart: series(…) }`), its title and its axes. */
export const chart = (groups: Record<string, string>, { text = '', axes = '', more = '' } = {}) =>
  `<c:chartSpace xmlns:c="${OLDER}" xmlns:a="${DRAWING}" xmlns:r="${REL}">${more}<c:chart>${text && words(text)}<c:plotArea><c:layout/>${Object.entries(groups).map(([kind, inside]) => `<c:${kind}>${inside}</c:${kind}>`).join('')}${axes}</c:plotArea></c:chart></c:chartSpace>`

/** A chart of one of the kinds of 2016. `levels`: the names of its points, the innermost first. */
export const newerChart = (kind: string, text: string, levels: Array<Array<string | null>>, values: number[] | null, { cells = 'Sheet1!$B$2:$B$9', type = 'val', hidden = '' } = {}) => {
  const level = (inside: ReadonlyArray<string | number | null>, format = '') => `<cx:lvl ptCount="${inside.length}"${format && ` formatCode="${format}"`}>${inside.map((value, place) => (value === null ? '' : `<cx:pt idx="${place}">${escaped(String(value))}</cx:pt>`)).join('')}</cx:lvl>`
  const one = (name: string, isHidden = '') => `<cx:series layoutId="${kind}" ${isHidden}><cx:tx><cx:txData><cx:f>Sheet1!$B$1</cx:f><cx:v>${name}</cx:v></cx:txData></cx:tx><cx:dataId val="0"/></cx:series>`
  return `<cx:chartSpace xmlns:cx="${NEWER}" xmlns:a="${DRAWING}"><cx:chartData><cx:data id="0"><cx:strDim type="cat"><cx:f>Sheet1!$A$2:$A$9</cx:f>${levels.map((inside) => level(inside)).join('')}</cx:strDim><cx:numDim type="${type}"><cx:f>${cells}</cx:f>${values ? level(values, '#,##0') : ''}</cx:numDim></cx:data></cx:chartData><cx:chart><cx:title><cx:tx><cx:rich><a:p><a:r><a:t>${text}</a:t></a:r></a:p></cx:rich></cx:tx></cx:title><cx:plotArea><cx:plotAreaRegion>${one('Change')}${hidden && one(hidden, 'hidden="1"')}</cx:plotAreaRegion></cx:plotArea></cx:chart></cx:chartSpace>`
}

const isNewer = (xml: string) => xml.startsWith('<cx:')
const nameOf = (xml: string, place: number) => `chart${isNewer(xml) ? 'Ex' : ''}${place + 1}.xml`
/** What a drawing holds for a chart: where its part is. Office writes the newer kinds twice, for older programs as a picture with a sentence. */
const graphic = (xml: string, id: string) => `<a:graphic xmlns:a="${DRAWING}"><a:graphicData uri="${isNewer(xml) ? NEWER : OLDER}"><x:chart xmlns:x="${isNewer(xml) ? NEWER : OLDER}" xmlns:r="${REL}" r:id="${id}"/></a:graphicData></a:graphic>`
const twice = (xml: string, inside: string, older: string) => (isNewer(xml) ? `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="cx1">${inside}</mc:Choice><mc:Fallback>${older}</mc:Fallback></mc:AlternateContent>` : inside)
const linksXml = (links: ReadonlyArray<[id: string, kind: string, target: string]>) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links.map(([id, kind, target]) => `<Relationship Id="${id}" Type="${REL}/${kind}" Target="${target}"/>`).join('')}</Relationships>`

/** One slide with charts, each below the one before. */
export const slideWithCharts = (...charts: string[]) =>
  powerPointFile({
    slides: [{
      shapes: [title('Results'), ...charts.map((xml, i) => twice(xml, `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${90 + i}" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="${(i + 2) * 914_400}"/><a:ext cx="914400" cy="900000"/></p:xfrm>${graphic(xml, `c${i}`)}</p:graphicFrame>`, ''))],
      related: charts.map((xml, i) => ({ id: `c${i}`, kind: 'chart', target: `../charts/${nameOf(xml, i)}`, content: xml })),
    }],
  })

const SAYS_NOT = '<w:r><w:t>This chart isn’t available in your version of Word.</w:t></w:r>'
/** A Word file with a paragraph, a chart, and a paragraph. */
export const wordWithChart = (xml: string, { before = 'Before it.', after = 'After it.' } = {}) =>
  wordFile({
    body: `${p(before)}${p(`<w:r>${twice(xml, `<w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="1" cy="1"/><wp:docPr id="1" name="Chart"/>${graphic(xml, 'one')}</wp:inline></w:drawing>`, `<w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox><w:txbxContent>${p(SAYS_NOT)}</w:txbxContent></v:textbox></v:shape></w:pict>`)}</w:r>`)}${p(after)}`,
    leadsTo: { 'one chart': `charts/${nameOf(xml, 0)}` },
    files: { [`word/charts/${nameOf(xml, 0)}`]: xml },
  })

/** A workbook whose first sheet has charts. */
export function sheetWithCharts(charts: string[], more: Partial<ExcelParts> = {}): Uint8Array {
  const anchors = charts.map((xml, i) => `<xdr:twoCellAnchor><xdr:from><xdr:col>3</xdr:col><xdr:row>${i * 20}</xdr:row></xdr:from>${twice(xml, `<xdr:graphicFrame><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Chart"/></xdr:nvGraphicFramePr>${graphic(xml, `c${i}`)}</xdr:graphicFrame>`, '<xdr:sp><xdr:txBody><a:p><a:r><a:t>This chart isn’t available</a:t></a:r></a:p></xdr:txBody></xdr:sp>')}</xdr:twoCellAnchor>`)
  return excelFile({
    sheets: [{ name: 'Fees', rows: [['Port', 'Fee'], ['Kiel', 20]] }],
    ...more,
    files: {
      'xl/worksheets/_rels/sheet1.xml.rels': linksXml([['d', 'drawing', '../drawings/drawing1.xml']]),
      'xl/drawings/drawing1.xml': `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="${DRAWING}">${anchors.join('')}</xdr:wsDr>`,
      'xl/drawings/_rels/drawing1.xml.rels': linksXml(charts.map((xml, i) => [`c${i}`, 'chart', `../charts/${nameOf(xml, i)}`])),
      ...Object.fromEntries(charts.map((xml, i) => [`xl/charts/${nameOf(xml, i)}`, xml])),
      ...more.files,
    },
  })
}
