/**
 * Made-up files as large as an area may take them (STP-7), for the measurements of docs/agents/sizing.md and the tests that hand them in. Each one comes in pieces, so that
 * whoever makes it holds a few megabytes and not the file. All of it is made of a counter: the same call gives the same bytes on every machine.
 */
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate'

export const MB = 1024 * 1024
const text = new TextEncoder()

/** Bytes that no program packs: those of a photo look like this. */
export function noise(length: number, seed: number): Uint8Array {
  const words = new Uint32Array(Math.ceil(length / 4))
  let state = (seed * 2_654_435_761 + 1) >>> 0
  for (let at = 0; at < words.length; at++) {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    words[at] = state >>>= 0
  }
  return new Uint8Array(words.buffer, 0, length)
}

const WORDS = 'the hall is measured again before each new row of shelves and the plan says which wall may carry how much weight in the north and in the south while a person of the site signs every page'.split(' ')
/** A few lines of plain English that say on which page they stand. */
export function linesOf(page: number, lines: number): string[] {
  return Array.from({ length: lines }, (_, line) => `${page}.${line + 1} ${Array.from({ length: 11 }, (_, word) => WORDS[(page * 7 + line * 13 + word) % WORDS.length]).join(' ')}.`)
}

export interface LargePdf {
  pages: number
  /** All of it together, to within a page. */
  bytes: number
  /** Lines on each page. None: a page is a picture alone, as a scanner makes it. */
  lines?: number
}

/** A PDF with a picture on every page, whose bytes are most of the file. */
export function* largePdf({ pages, bytes, lines = 24 }: LargePdf): Generator<Uint8Array> {
  const starts: number[] = []
  let at = 0
  const say = (piece: Uint8Array): Uint8Array => ((at += piece.length), piece)
  const object = (number: number, body: string): Uint8Array => {
    starts[number] = at
    return say(text.encode(`${number} 0 obj\n${body}\nendobj\n`))
  }
  yield say(text.encode('%PDF-1.7\n'))
  yield object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  yield object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  const side = Math.max(8, Math.floor(Math.sqrt(Math.max(0, bytes / pages - 60 * lines - 700) / 3)))
  const pageAt = (page: number) => 4 + page * 3
  for (let page = 0; page < pages; page++) {
    const [own, content, picture] = [pageAt(page), pageAt(page) + 1, pageAt(page) + 2]
    yield object(own, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F 3 0 R >> /XObject << /P ${picture} 0 R >> >> /Contents ${content} 0 R >>`)
    const words = lines === 0 ? 'q 595 0 0 842 0 0 cm /P Do Q' : `BT /F 10 Tf 50 790 Td 14 TL ${linesOf(page + 1, lines).map((line) => `(${line}) Tj T*`).join(' ')} ET q 200 0 0 200 50 60 cm /P Do Q`
    yield object(content, `<< /Length ${words.length} >>\nstream\n${words}\nendstream`)
    starts[picture] = at
    yield say(text.encode(`${picture} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${side} /Height ${side} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${side * side * 3} >>\nstream\n`))
    yield say(noise(side * side * 3, page + 1))
    yield say(text.encode('\nendstream\nendobj\n'))
  }
  yield object(2, `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, page) => `${pageAt(page)} 0 R`).join(' ')}] >>`)
  const table = at
  yield text.encode(`xref\n0 ${starts.length}\n0000000000 65535 f \n${starts.slice(1).map((start) => `${String(start).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${starts.length} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`)
}

export interface PartOfZip {
  name: string
  /** Its bytes are packed already, such as those of a photo. */
  isPacked?: boolean
  pieces(): Iterable<Uint8Array>
}

/** An archive, also one that is an Office file, written part by part. */
export function* zipped(parts: Iterable<PartOfZip>): Generator<Uint8Array> {
  const ready: Uint8Array[] = []
  const zip = new Zip((error, piece) => {
    if (error) throw error
    ready.push(piece)
  })
  for (const { name, isPacked = false, pieces } of parts) {
    const part = isPacked ? new ZipPassThrough(name) : new ZipDeflate(name, { level: 1 })
    // the same bytes on every day
    part.mtime = new Date(2026, 0, 1)
    zip.add(part)
    for (const piece of pieces()) {
      part.push(piece)
      yield* ready.splice(0)
    }
    part.push(new Uint8Array(0), true)
    yield* ready.splice(0)
  }
  zip.end()
  yield* ready
}

const one = (name: string, content: string): PartOfZip => ({ name, pieces: () => [text.encode(content)] })
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'
const relations = (...targets: Array<[kind: string, target: string]>): string => `${XML}<Relationships xmlns="${PACKAGE}/relationships">${targets.map(([kind, target], at) => `<Relationship Id="rId${at + 1}" Type="${OFFICE}/${kind}" Target="${target}"/>`).join('')}</Relationships>`
const typed = (main: string, part: string): string => `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/${part}" ContentType="${main}"/></Types>`

/** A year of bookings: a number, a day, an account, a text, an amount and a sign in each row. */
export function* largeWorkbook({ rows }: { rows: number }): Generator<Uint8Array> {
  const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  yield* zipped([
    one('[Content_Types].xml', typed('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml', 'xl/workbook.xml')),
    one('_rels/.rels', relations(['officeDocument', 'xl/workbook.xml'])),
    one('xl/workbook.xml', `${XML}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets><sheet name="Bookings" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    one('xl/_rels/workbook.xml.rels', relations(['worksheet', 'worksheets/sheet1.xml'])),
    { name: 'xl/worksheets/sheet1.xml', *pieces() {
      yield text.encode(`${XML}<worksheet xmlns="${MAIN}"><sheetData>`)
      const cell = (name: string) => `<c t="inlineStr"><is><t>${name}</t></is></c>`
      yield text.encode(`<row r="1">${['Number', 'Day', 'Account', 'Text', 'Amount', 'Side'].map(cell).join('')}</row>`)
      let waiting = ''
      for (let row = 2; row <= rows + 1; row++) {
        waiting += `<row r="${row}"><c><v>${row - 1}</v></c><c><v>${46_000 + (row % 365)}</v></c><c><v>${4_000 + (row * 7) % 900}</v></c>${cell(`Booking ${row * 31} of site ${row % 97}`)}<c><v>${((row * 7_919) % 1_000_000) / 100}</v></c>${cell(row % 2 === 0 ? 'debit' : 'credit')}</row>`
        if (waiting.length < 256 * 1024) continue
        yield text.encode(waiting)
        waiting = ''
      }
      yield text.encode(`${waiting}</sheetData></worksheet>`)
    } },
  ])
}

/** The same table as a text with commas. */
export function* largeCsv({ rows }: { rows: number }): Generator<Uint8Array> {
  let waiting = 'Number,Day,Account,Text,Amount,Side\r\n'
  for (let row = 1; row <= rows; row++) {
    waiting += `${row},2026-${String((row % 12) + 1).padStart(2, '0')}-${String((row % 28) + 1).padStart(2, '0')},${4_000 + (row * 7) % 900},"Booking ${row * 31} of site ${row % 97}, north side",${((row * 7_919) % 1_000_000) / 100},${row % 2 === 0 ? 'debit' : 'credit'}\r\n`
    if (waiting.length < 256 * 1024) continue
    yield text.encode(waiting)
    waiting = ''
  }
  if (waiting) yield text.encode(waiting)
}

/** A report in Word with `pages` pages of text, and photos for the rest of its bytes. */
export function* largeDocument({ pages, bytes }: { pages: number; bytes: number }): Generator<Uint8Array> {
  const MAIN = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const photos = Math.max(1, Math.round(bytes / (2 * MB)))
  yield* zipped([
    one('[Content_Types].xml', typed('application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml', 'word/document.xml')),
    one('_rels/.rels', relations(['officeDocument', 'word/document.xml'])),
    one('word/_rels/document.xml.rels', relations(...Array.from({ length: photos }, (_, at): [string, string] => ['image', `media/image${at + 1}.jpeg`]))),
    { name: 'word/document.xml', *pieces() {
      yield text.encode(`${XML}<w:document xmlns:w="${MAIN}"><w:body>`)
      for (let page = 1; page <= pages; page++) {
        yield text.encode(`<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Part ${page}</w:t></w:r></w:p>${linesOf(page, 24).map((line) => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`).join('')}`)
      }
      yield text.encode('</w:body></w:document>')
    } },
    ...photosOf('word/media/image', photos, bytes),
  ])
}

/** Slides with a photo on each. */
export function* largeSlides({ slides, bytes }: { slides: number; bytes: number }): Generator<Uint8Array> {
  const MAIN = 'http://schemas.openxmlformats.org/presentationml/2006/main'
  const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006/main'
  const all = Array.from({ length: slides }, (_, at) => at + 1)
  yield* zipped([
    one('[Content_Types].xml', typed('application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml', 'ppt/presentation.xml')),
    one('_rels/.rels', relations(['officeDocument', 'ppt/presentation.xml'])),
    one('ppt/presentation.xml', `${XML}<p:presentation xmlns:p="${MAIN}" xmlns:r="${OFFICE}"><p:sldIdLst>${all.map((slide) => `<p:sldId id="${255 + slide}" r:id="rId${slide}"/>`).join('')}</p:sldIdLst></p:presentation>`),
    one('ppt/_rels/presentation.xml.rels', relations(...all.map((slide): [string, string] => ['slide', `slides/slide${slide}.xml`]))),
    ...all.flatMap((slide): PartOfZip[] => [
      one(`ppt/slides/slide${slide}.xml`, `${XML}<p:sld xmlns:p="${MAIN}" xmlns:a="${DRAWING}"><p:cSld><p:spTree>${[`Slide ${slide}`, ...linesOf(slide, 6)].map((line, at) => `<p:sp><p:nvSpPr><p:cNvPr id="${at + 2}" name="Text ${at}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>${line}</a:t></a:r></a:p></p:txBody></p:sp>`).join('')}</p:spTree></p:cSld></p:sld>`),
      one(`ppt/slides/_rels/slide${slide}.xml.rels`, relations(['image', `../media/image${slide}.jpeg`])),
    ]),
    ...photosOf('ppt/media/image', slides, bytes),
  ])
}

function* photosOf(name: string, count: number, bytes: number): Generator<PartOfZip> {
  const each = Math.floor(bytes / count)
  for (let photo = 1; photo <= count; photo++) yield { name: `${name}${photo}.jpeg`, isPacked: true, *pieces() {
    yield Uint8Array.of(0xff, 0xd8, 0xff, 0xe0)
    for (let left = each, seed = photo * 1_000; left > 0; left -= MB) yield noise(Math.min(left, MB), seed++)
  } }
}

/** An archive with `files` PDFs of the same size, one folder for each ten of them. */
export const largeArchive = ({ files, bytes, pages = 20 }: { files: number; bytes: number; pages?: number }): Generator<Uint8Array> =>
  zipped(Array.from({ length: files }, (_, at): PartOfZip => ({ name: `binder ${Math.floor(at / 10) + 1}/paper ${at + 1}.pdf`, isPacked: true, pieces: () => largePdf({ pages, bytes: Math.floor(bytes / files) - 200 * pages }) })))

/** An email with one large PDF on it, as mail programs write it: every line of the file has 76 letters. */
export function* largeEmail({ bytes, pages = 200 }: { bytes: number; pages?: number }): Generator<Uint8Array> {
  yield text.encode(`From: Olivia Owner <owner@acme.test>\r\nTo: plans@acme.test\r\nSubject: The plans of the hall\r\nDate: Thu, 1 Jan 2026 10:00:00 +0000\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="plans"\r\n\r\n--plans\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHere are the plans of the hall.\r\n--plans\r\nContent-Type: application/pdf; name="plans.pdf"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="plans.pdf"\r\n\r\n`)
  let rest = Buffer.alloc(0)
  const lines = (all: Buffer): Uint8Array => text.encode(all.toString('base64').replace(/.{76}/g, '$&\r\n'))
  // a line has 57 bytes of the file, and base64 makes four of three
  for (const piece of largePdf({ pages, bytes: Math.floor(bytes * 0.73) })) {
    rest = Buffer.concat([rest, piece])
    const whole = rest.length - (rest.length % 57)
    if (whole < 57 * 1024) continue
    yield lines(rest.subarray(0, whole))
    rest = rest.subarray(whole)
  }
  yield text.encode(`${rest.toString('base64').replace(/.{76}/g, '$&\r\n')}\r\n--plans--\r\n`)
}

/** Writes one to the disk, and says how many bytes it has. */
export async function writeLarge(path: string, pieces: Iterable<Uint8Array>): Promise<number> {
  let size = 0
  // empty first: a writer leaves what stands behind its end
  await Bun.write(path, '')
  const into = Bun.file(path).writer()
  for (const piece of pieces) {
    void into.write(piece)
    size += piece.length
    await into.flush()
  }
  await into.end()
  return size
}
