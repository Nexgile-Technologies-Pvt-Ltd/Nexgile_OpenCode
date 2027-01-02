/** Files of a sheet that the browser makes by itself: a chart as a picture or as a page to print, and a text as it is. Loaded when somebody saves one. */
import { type Chart, diagramIn, drawChart, pictureOf, type SheetContent, type SheetData, sizeOfDiagram } from '@nexgile/agent-spec/sheets'
import { addressOfPicture, cellsOfSheet } from './copied.ts'
import { chartWords, headed, type SheetWords } from './words.ts'

/** So wide a chart is as a file, whatever the window is. */
const WIDTH = 960
const HEIGHT = 460

export interface Picture { svg: string; width: number; height: number }
export interface Named { title: string; words: SheetWords; /** What stands under a chart: where the numbers come from. */ under: readonly string[] }

/** In the colours of the light: a file is printed, and stands in documents. Null: it cannot be drawn. */
export function pictureOfSheet(content: SheetContent, { title, words, under }: Named): Picture | null {
  if (content.kind === 'chart') return ofChart(content.data, content.chart, { title, words, under })
  if (content.kind !== 'diagram' || content.drawn === null) return null
  const size = sizeOfDiagram(content.drawn)
  return size && { svg: diagramIn(content.drawn, 'light', { ground: true }), ...size }
}
function ofChart(data: SheetData, chart: Chart, { title, words, under }: Named): Picture | null {
  const drawn = drawChart(data, chart, { width: WIDTH, height: HEIGHT, words: chartWords(words) })
  return drawn.ok ? pictureOf(drawn.drawing, { title, under, legend: (line) => headed(line, words) }) : null
}

/** The picture in dots, twice as fine as a page shows it. A large one is made smaller: a browser has a limit. */
async function painted({ svg, width, height }: Picture, type: 'image/png' | 'image/jpeg'): Promise<{ blob: Blob; width: number; height: number }> {
  const scale = Math.min(2, 8_000 / width, 8_000 / height)
  const image = new Image()
  image.src = addressOfPicture(svg)
  await image.decode()
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) })
  const context = canvas.getContext('2d')!
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.94))
  if (!blob) throw new Error('the browser has not made the picture')
  return { blob, width: canvas.width, height: canvas.height }
}
export const asPng = async (picture: Picture): Promise<Blob> => (await painted(picture, 'image/png')).blob
/** What a picture says in words, for whoever hears a file and does not see it: the numbers of a chart, as its table has them. */
const MOST_SAID = 8_000
export function saidOfSheet(content: SheetContent, { title, words, under }: Named): string {
  const all = [title, ...(content.kind === 'chart' ? cellsOfSheet(content.data, {}, words).split('\n').map((line) => line.split('\t').join('; ')) : []), ...under].join('\n')
  return all.length <= MOST_SAID ? all : `${all.slice(0, MOST_SAID).replace(/[\ud800-\udbff]$/, '')}…`
}

export async function asPdf(picture: Picture, about: { title: string; language: string; said: string }): Promise<Blob> {
  const { blob, width, height } = await painted(picture, 'image/jpeg')
  return new Blob([pdfOf(new Uint8Array(await blob.arrayBuffer()), { width, height, ...about }) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })
}

const EDGE = 36
/** In UTF-16, because it can have any letter. */
const pdfText = (text: string): string => `<FEFF${[...Array(text.length).keys()].map((at) => text.charCodeAt(at).toString(16).padStart(4, '0')).join('')}>`
/** A page of A4 with one picture, as wide as it can be. It is tagged: a program that reads a page aloud says `said` where the picture stands. */
export function pdfOf(jpeg: Uint8Array, { width, height, title, language, said }: { width: number; height: number; title: string; language: string; said: string }): Uint8Array {
  const [across, down] = width > height ? [842, 595] : [595, 842]
  const scale = Math.min((across - 2 * EDGE) / width, (down - 2 * EDGE) / height)
  const [w, h] = [width * scale, height * scale].map((one) => Number(one.toFixed(2)))
  const [x, y] = [(across - w!) / 2, down - EDGE - h!]
  const drawn = `/Figure <</MCID 0>> BDC q ${w} 0 0 ${h} ${x.toFixed(2)} ${y.toFixed(2)} cm /P Do Q EMC`
  const encoder = new TextEncoder()
  const parts: Uint8Array[] = []
  const starts: number[] = []
  let size = 0
  const add = (part: string | Uint8Array): void => { const bytes = typeof part === 'string' ? encoder.encode(part) : part; parts.push(bytes); size += bytes.length }
  const object = (text: string, stream?: Uint8Array): void => {
    starts.push(size)
    add(`${starts.length} 0 obj\n${text}\n`)
    if (stream) { add('stream\n'); add(stream); add('\nendstream\n') }
    add('endobj\n')
  }
  add('%PDF-1.4\n')
  add(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))
  object(`<</Type/Catalog/Pages 2 0 R/ViewerPreferences<</DisplayDocTitle true>>/MarkInfo<</Marked true>>/StructTreeRoot 7 0 R/Lang(${language.replace(/[^\w-]/g, '')})>>`)
  object('<</Type/Pages/Kids[3 0 R]/Count 1>>')
  object(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${across} ${down}]/Resources<</XObject<</P 4 0 R>>>>/Contents 5 0 R/StructParents 0/Tabs/S>>`)
  object(`<</Type/XObject/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.length}>>`, jpeg)
  object(`<</Length ${drawn.length}>>`, encoder.encode(drawn))
  object(`<</Title ${pdfText(title)}>>`)
  object('<</Type/StructTreeRoot/K 8 0 R/ParentTree<</Nums[0[9 0 R]]>>/ParentTreeNextKey 1>>')
  object('<</Type/StructElem/S/Document/P 7 0 R/K 9 0 R>>')
  object(`<</Type/StructElem/S/Figure/P 8 0 R/Pg 3 0 R/K 0/Alt ${pdfText(said)}/A<</O/Layout/Placement/Block/BBox[${[x, y, x + w!, y + h!].map((one) => one.toFixed(2)).join(' ')}]>>>>`)
  const from = size
  add(`xref\n0 ${starts.length + 1}\n0000000000 65535 f \n${starts.map((start) => `${String(start).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${starts.length + 1}/Root 1 0 R/Info 6 0 R>>\nstartxref\n${from}\n%%EOF\n`)
  const all = new Uint8Array(size)
  let at = 0
  for (const part of parts) { all.set(part, at); at += part.length }
  return all
}

/** A title as the name of a file, on every system. */
export function fileName(title: string, end: string): string {
  const clean = title.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[/\\:*?"<>|]+/g, '-').replace(/\s+/g, ' ').replace(/^[. -]+|[. -]+$/g, '')
  const letters = [...clean].slice(0, 100).join('').trimEnd()
  return `${/^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(letters) ? `${letters}-` : letters || 'sheet'}.${end}`
}

export function saveFile(name: string, what: Blob | string, type = 'text/plain;charset=utf-8'): void {
  const address = URL.createObjectURL(typeof what === 'string' ? new Blob([what], { type }) : what)
  const link = Object.assign(document.createElement('a'), { href: address, download: name })
  document.body.append(link)
  link.click()
  link.remove()
  // a browser begins to read it only after this turn
  setTimeout(() => URL.revokeObjectURL(address), 60_000)
}
