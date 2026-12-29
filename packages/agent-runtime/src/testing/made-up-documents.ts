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

/** `password`: the file opens only with it. */
export function pdfFile(pages: readonly PdfPage[], { password }: { password?: string } = {}): Uint8Array {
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
    objects.push(encryption(password))
    trailer += ` /Encrypt ${objects.length} 0 R /ID [<${FILE_ID}> <${FILE_ID}>]`
  }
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

const FILE_ID = '00112233445566778899aabbccddeeff'
const PADDING = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex')

/** The first way that PDF knew (ISO 32000-1, 7.6.3, revision 2). */
function encryption(password: string): string {
  const md5 = (...parts: Buffer[]) => createHash('md5').update(Buffer.concat(parts)).digest()
  const padded = Buffer.concat([Buffer.from(password, 'latin1'), PADDING]).subarray(0, 32)
  const rights = Buffer.from([0xfc, 0xff, 0xff, 0xff])
  const owner = rc4(md5(padded).subarray(0, 5), padded)
  const key = md5(padded, owner, rights, Buffer.from(FILE_ID, 'hex')).subarray(0, 5)
  return `<< /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O <${owner.toString('hex')}> /U <${rc4(key, PADDING).toString('hex')}> >>`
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
