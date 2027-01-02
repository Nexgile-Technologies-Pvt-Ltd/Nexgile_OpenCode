/** Made-up files for tests, written by hand, as Word and the programs that write PDF do it. Nothing of them comes from a real document. */
import { createHash } from 'node:crypto'
import { strToU8, zipSync } from 'fflate'

// ── Word ───────────────────────────────────────────────────────────────────

const NAMES = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"'
const xml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
export const run = (text: string, properties = '') => `<w:r>${properties && `<w:rPr>${properties}</w:rPr>`}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`
export const paragraph = (content: string, properties = '') => `<w:p>${properties && `<w:pPr>${properties}</w:pPr>`}${content.startsWith('<') ? content : run(content)}</w:p>`
export const heading = (text: string, level = 1) => paragraph(text, `<w:pStyle w:val="Heading${level}"/>`)
export const table = (rows: string[][]) => `<w:tbl>${rows.map((row) => `<w:tr>${row.map((cell) => `<w:tc>${cell.startsWith('<') ? cell : paragraph(cell)}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`
export const STYLES = `<w:styles ${NAMES}>${[1, 2, 3].map((n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:pPr><w:outlineLvl w:val="${n - 1}"/></w:pPr></w:style>`).join('')}
  <w:style w:type="paragraph" w:styleId="CompanyHeading"><w:name w:val="Company heading"/><w:basedOn w:val="Heading2"/></w:style>
  <w:style w:type="paragraph" w:styleId="RoundA"><w:basedOn w:val="RoundB"/></w:style><w:style w:type="paragraph" w:styleId="RoundB"><w:basedOn w:val="RoundA"/></w:style>
  <w:style w:type="paragraph" w:styleId="Zitat"><w:name w:val="Quote"/></w:style><w:style w:type="paragraph" w:styleId="OldRule"><w:name w:val="Old rule"/><w:basedOn w:val="Zitat"/></w:style></w:styles>`

/** `more`: other parts of the file, by their names. */
export function docxFile(body: string, { main = 'word/document.xml', more = {} }: { main?: string; more?: Record<string, string> } = {}): Uint8Array {
  return zipSync(Object.fromEntries(Object.entries({
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    '_rels/.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="/${main}"/></Relationships>`,
    [main]: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NAMES}><w:body>${body}</w:body></w:document>`,
    'word/styles.xml': STYLES,
    ...more,
  }).map(([name, text]) => [name, strToU8(text)])))
}

/** What Word writes for a file with a password, as far as it can be told without the password: an OLE file with this stream. */
export const lockedDocx = (): Uint8Array => new Uint8Array(Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(1_016), Buffer.from('EncryptedPackage', 'utf16le'), Buffer.alloc(1_000)]))
export const oldWord = (): Uint8Array => new Uint8Array(Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(1_016), Buffer.from('WordDocument', 'utf16le'), Buffer.alloc(1_000)]))

// ── PDF ────────────────────────────────────────────────────────────────────

export interface PdfPage {
  lines?: string[]
  /** A picture over the whole page, as a scanner makes it. */
  isScan?: boolean
  /** The same with this picture. */
  photo?: { jpeg: Uint8Array; width: number; height: number; isGrey?: boolean }
  isDamaged?: boolean
}

/** `password`: the file opens only with it. `info`: what it says about itself, as in `/CreationDate (D:20261212)`. */
export function pdfFile(pages: readonly PdfPage[], { password, info }: { password?: string; info?: string } = {}): Uint8Array {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\n0\nendstream']
  const kids: string[] = []
  for (const { lines = [], isScan = false, photo, isDamaged = false } of pages) {
    if (photo) objects.push(`<< /Type /XObject /Subtype /Image /Width ${photo.width} /Height ${photo.height} /ColorSpace /${photo.isGrey ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${photo.jpeg.length} >>\nstream\n${Buffer.from(photo.jpeg).toString('latin1')}\nendstream`)
    const scan = photo ? objects.length : 4
    const content = `${isScan || photo ? 'q 595 0 0 842 0 0 cm /Scan Do Q ' : ''}BT /F 12 Tf 60 780 Td 16 TL ${lines.map((line) => `(${line.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ')} ET`
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
    objects.push(isDamaged ? '(not a page)' : `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F 3 0 R >> /XObject << /Scan ${scan} 0 R >> >> /Contents ${objects.length} 0 R >>`)
    kids.push(`${objects.length} 0 R`)
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`
  let trailer = '/Root 1 0 R'
  if (password !== undefined) {
    const { key, object } = encryption(password)
    // what stands in a stream is written with a key of its own, which has the number of the object in it
    objects.forEach((one, i) => (objects[i] = one.replace(/(?<=stream\n)[\s\S]*(?=\nendstream$)/, (plain) => rc4(md5(key, Buffer.from([i + 1, (i + 1) >> 8, 0, 0, 0])).subarray(0, 10), Buffer.from(plain, 'latin1')).toString('latin1'))))
    objects.push(object)
    trailer += ` /Encrypt ${objects.length} 0 R /ID [<${FILE_ID}> <${FILE_ID}>]`
  }
  if (info !== undefined) {
    objects.push(`<< ${info} >>`)
    trailer += ` /Info ${objects.length} 0 R`
  }
  return written(objects, trailer)
}

/** The file with these objects, each by its place in the list. */
function written(objects: readonly string[], trailer: string): Uint8Array {
  let out = '%PDF-1.4\n'
  const starts = objects.map((object, i) => {
    const at = out.length
    out += `${i + 1} 0 obj\n${object}\nendobj\n`
    return at
  })
  const at = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((start) => `${String(start).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} ${trailer} >>\nstartxref\n${at}\n%%EOF\n`
  return new Uint8Array(Buffer.from(out, 'latin1'))
}

/** A sign of a drawn line: one letter or several in one, as "لا". Of 1,000 parts of the size of the letters, `width` has 600 and a space 300, unless it says another number. */
export interface DrawnSign {
  text: string
  /** Where it begins, in the units of the page. */
  at: number
  width?: number
  /** So much higher than the line, as a mark on a letter. */
  rise?: number
}

/**
 * A page on which each sign is drawn by itself, in the order of the list: a program decides alone in which one, and only the place says how it is read. The
 * file has boxes in place of letters, and says which letters each one means.
 */
export function drawnPdf(lines: ReadonlyArray<readonly DrawnSign[]>, { turned = false } = {}): Uint8Array {
  const signs = [...new Map(lines.flat().map((sign) => [`${sign.text} ${widthOf(sign)}`, sign])).entries()]
  if (signs.length > 255) throw new Error('A page has 255 different signs at the most.')
  const hex = (number: number, digits: number): string => number.toString(16).padStart(digits, '0')
  const codeOf = (sign: DrawnSign): string => hex(1 + signs.findIndex(([key]) => key === `${sign.text} ${widthOf(sign)}`), 2)
  const matrixOf = (sign: DrawnSign, line: number): string => (turned ? `0 1 -1 0 ${100 + 20 * line} ${sign.at}` : `1 0 0 1 ${sign.at} ${780 - 20 * line + (sign.rise ?? 0)}`)
  const content = lines.map((line, i) => line.map((sign) => `BT /F 12 Tf ${matrixOf(sign, i)} Tm <${codeOf(sign)}> Tj ET`).join('\n')).join('\n')
  const means = signs.map(([, sign]) => `<${codeOf(sign)}> <${Buffer.from(sign.text, 'utf16le').swap16().toString('hex')}>`)
  const some = Array.from({ length: Math.ceil(means.length / 100) }, (_, i) => means.slice(i * 100, (i + 1) * 100))
  const letters = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Own def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange\n${some.map((one) => `${one.length} beginbfchar\n${one.join('\n')}\nendbfchar`).join('\n')}\nendcmap end end`
  const stream = (text: string): string => `<< /Length ${text.length} >>\nstream\n${text}\nendstream`
  const names = signs.map((_, i) => `/s${i + 1}`)
  return written([
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F 5 0 R >> >> /Contents 4 0 R >>', stream(content),
    `<< /Type /Font /Subtype /Type3 /FontBBox [0 -200 1000 800] /FontMatrix [0.001 0 0 0.001 0 0] /FirstChar 1 /LastChar ${signs.length} /Widths [${signs.map(([, sign]) => widthOf(sign)).join(' ')}] /Encoding << /Type /Encoding /Differences [1 ${names.join(' ')}] >> /CharProcs << ${names.map((name, i) => `${name} ${7 + i} 0 R`).join(' ')} >> /ToUnicode 6 0 R >>`,
    stream(letters),
    ...signs.map(([, sign]) => stream(`${widthOf(sign)} 0 0 0 ${widthOf(sign)} 700 d1${sign.text === ' ' ? '' : ` 20 0 ${widthOf(sign) - 40} 700 re f`}`)),
  ], '/Root 1 0 R')
}
const widthOf = ({ text, width }: DrawnSign): number => width ?? (text === ' ' ? 300 : 600)

const FILE_ID = '00112233445566778899aabbccddeeff'
const PADDING = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex')

/** The first way that PDF knew (ISO 32000-1, 7.6.3, revision 2). */
const md5 = (...parts: Buffer[]): Buffer => createHash('md5').update(Buffer.concat(parts)).digest()
function encryption(password: string): { key: Buffer; object: string } {
  const padded = Buffer.concat([Buffer.from(password, 'latin1'), PADDING]).subarray(0, 32)
  const rights = Buffer.from([0xfc, 0xff, 0xff, 0xff])
  const owner = rc4(md5(padded).subarray(0, 5), padded)
  const key = md5(padded, owner, rights, Buffer.from(FILE_ID, 'hex')).subarray(0, 5)
  return { key, object: `<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O <${owner.toString('hex')}> /U <${rc4(key, PADDING).toString('hex')}> >>` }
}

function rc4(key: Buffer, data: Buffer): Buffer {
  const state = Array.from({ length: 256 }, (_, i) => i)
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + state[i]! + key[i % key.length]!) & 255
    ;[state[i], state[j]] = [state[j]!, state[i]!]
  }
  let [i, j] = [0, 0]
  return Buffer.from(data.map((byte) => {
    i = (i + 1) & 255
    j = (j + state[i]!) & 255
    ;[state[i], state[j]] = [state[j]!, state[i]!]
    return byte ^ state[(state[i]! + state[j]!) & 255]!
  }))
}
