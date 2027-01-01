/** The smallest Word file that holds one picture: https://learn.microsoft.com/en-us/openspecs/office_standards/ms-docx */
import { BadInput } from '../../../calls/fill.ts'

export interface Picture { type: 'image/png' | 'image/jpeg' | 'image/gif'; width: number; height: number }

/** What a picture says about itself. Null: it is none that Google Docs takes. */
export function pictureIn(bytes: Uint8Array): Picture | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const begins = (...signs: number[]) => signs.every((sign, i) => bytes[i] === sign)
  if (begins(0x89, 0x50, 0x4e, 0x47) && bytes.length > 24) return { type: 'image/png', width: view.getUint32(16), height: view.getUint32(20) }
  if (begins(0x47, 0x49, 0x46, 0x38) && bytes.length > 10) return { type: 'image/gif', width: view.getUint16(6, true), height: view.getUint16(8, true) }
  if (!begins(0xff, 0xd8)) return null
  for (let at = 2; at + 9 < bytes.length;) {
    if (bytes[at] !== 0xff) return null
    const kind = bytes[at + 1]!
    if (kind === 0xff) at++
    // the frame says how large it is. Three of these signs mean something else
    else if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return { type: 'image/jpeg', width: view.getUint16(at + 7), height: view.getUint16(at + 5) }
    else at += 2 + (kind === 0x01 || (kind >= 0xd0 && kind <= 0xd8) ? 0 : view.getUint16(at + 2))
  }
  return null
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let sum = n
  for (let i = 0; i < 8; i++) sum = sum & 1 ? (sum >>> 1) ^ 0xedb88320 : sum >>> 1
  return sum >>> 0
})
function crcOf(data: Uint8Array): number {
  let sum = 0xffffffff
  for (const byte of data) sum = CRC[(sum ^ byte) & 0xff]! ^ (sum >>> 8)
  return (sum ^ 0xffffffff) >>> 0
}
/** A ZIP file whose parts are not made smaller: a picture is small already. */
export function zipOf(files: ReadonlyArray<{ name: string; data: Uint8Array }>): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = []
  const list: Uint8Array[] = []
  let at = 0
  for (const { name, data } of files) {
    const path = new TextEncoder().encode(name)
    const about = new DataView(new ArrayBuffer(26))
    // version 2.0, a name in UTF-8, stored, 1 January 1980
    about.setUint16(0, 20, true)
    about.setUint16(2, 0x0800, true)
    about.setUint16(8, 0x21, true)
    about.setUint32(10, crcOf(data), true)
    about.setUint32(14, data.length, true)
    about.setUint32(18, data.length, true)
    about.setUint16(22, path.length, true)
    const head = new Uint8Array(about.buffer)
    parts.push(Uint8Array.of(0x50, 0x4b, 3, 4), head, path, data)
    const where = new DataView(new ArrayBuffer(14))
    where.setUint32(10, at, true)
    list.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), head, new Uint8Array(where.buffer), path)
    at += 30 + path.length + data.length
  }
  const size = list.reduce((sum, { length }) => sum + length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, size, true)
  end.setUint32(16, at, true)
  const all = new Uint8Array(at + size + 22)
  let to = 0
  for (const one of [...parts, ...list, new Uint8Array(end.buffer)]) {
    all.set(one, to)
    to += one.length
  }
  return all
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const OFFICE = 'http://schemas.openxmlformats.org'
/** At most so wide on its page, in the units of Office: 914,400 for an inch. */
const WIDEST = 5_486_400
export function wordFileWith(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const picture = pictureIn(bytes)
  if (picture === null || picture.width < 1 || picture.height < 1) throw new BadInput('This is no picture that Google Docs takes. It takes PNG, JPEG and GIF.')
  const ending = picture.type.slice(6)
  const width = Math.min(WIDEST, picture.width * 9525)
  const size = `cx="${Math.round(width)}" cy="${Math.max(1, Math.round((width * picture.height) / picture.width))}"`
  const text = (words: string) => new TextEncoder().encode(XML + words)
  return zipOf([
    { name: '[Content_Types].xml', data: text(`<Types xmlns="${OFFICE}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="${ending}" ContentType="${picture.type}"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`) },
    { name: '_rels/.rels', data: text(`<Relationships xmlns="${OFFICE}/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`) },
    { name: 'word/_rels/document.xml.rels', data: text(`<Relationships xmlns="${OFFICE}/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument/2006/relationships/image" Target="media/image1.${ending}"/></Relationships>`) },
    { name: 'word/document.xml', data: text(`<w:document xmlns:w="${OFFICE}/wordprocessingml/2006/main" xmlns:r="${OFFICE}/officeDocument/2006/relationships" xmlns:wp="${OFFICE}/drawingml/2006/wordprocessingDrawing" xmlns:a="${OFFICE}/drawingml/2006/main" xmlns:pic="${OFFICE}/drawingml/2006/picture"><w:body><w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent ${size}/><wp:docPr id="1" name="Picture 1"/><a:graphic><a:graphicData uri="${OFFICE}/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="Picture 1"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:body></w:document>`) },
    { name: `word/media/image1.${ending}`, data: bytes },
  ])
}
