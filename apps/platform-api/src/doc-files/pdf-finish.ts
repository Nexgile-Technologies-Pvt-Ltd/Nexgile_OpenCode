/**
 * What Typst cannot write into a PDF in this build (SGN-3): that the file says it follows PDF/UA-1, that a reader shows
 * its title and not its name, and the properties that name its documents. It is added the way the format has for it, an
 * update at the end of the file (ISO 32000-1, 7.5.6): a new catalog, a new information dictionary and new metadata, and
 * a table that says where they are. Nothing before it changes.
 */
export interface PdfProperties {
  title: string
  subject: string
  /** Names of letters, digits, dots, dashes and underscores. */
  custom: Record<string, string>
  language: string
}

const latin1 = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1')
const xml = (text: string) => text.toWellFormed().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!)
/** A text string of PDF: UTF-16 with its mark, in hexadecimal digits. */
const pdfText = (text: string) => `<feff${Buffer.from(text.toWellFormed(), 'utf16le').swap16().toString('hex')}>`

/** How many pages a file of this build of Typst has: it writes what a page is in plain words. */
export const pagesOf = (pdf: Uint8Array): number => latin1(pdf).match(/\/Type \/Page\b/g)?.length ?? 0

export class UnknownPdf extends Error {
  constructor(what: string) {
    super(`the PDF is not as this build of Typst writes it: ${what}`)
    this.name = 'UnknownPdf'
  }
}

function found(text: string, pattern: RegExp, what: string): RegExpExecArray {
  const m = pattern.exec(text)
  if (!m) throw new UnknownPdf(what)
  return m
}

export function finishPdf(file: Uint8Array, properties: PdfProperties): Uint8Array {
  const end = latin1(file.subarray(Math.max(0, file.length - 1000)))
  const size = Number(found(end, /\/Size (\d+)/, 'its size')[1])
  const root = Number(found(end, /\/Root (\d+) 0 R/, 'its root')[1])
  const info = Number(found(end, /\/Info (\d+) 0 R/, 'its information')[1])
  const id = found(end, /\/ID \[[^\]]+\]/, 'its id')[0]
  const table = Number(found(end, /startxref\s+(\d+)\s+%%EOF\s*$/, 'where its table is')[1])

  // each line of the table is 20 bytes; the root's says where the catalog is
  const lines = latin1(file.subarray(table, table + 40))
  const first = table + found(lines, /^xref\s+0 \d+\s+(?=\d{10} )/, 'its table')[0].length
  const at = Number(latin1(file.subarray(first + root * 20, first + root * 20 + 10)))
  // it names every place a link leads to, so it is as long as the file has links
  const past = Buffer.from(file.buffer, file.byteOffset, file.byteLength).indexOf('endobj', at)
  const catalog = found(latin1(file.subarray(at, past < 0 ? at : past + 'endobj'.length)), /^\d+ 0 obj\s*<<([\s\S]*?)>>\s*endobj/, 'its catalog')[1]!
  const metadata = Number(found(catalog, /\/Metadata (\d+) 0 R/, 'its metadata')[1])

  const custom = Object.entries(properties.custom)
  const packet = `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about=""
 xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:pdfuaid="http://www.aiim.org/pdfua/ns/id/" xmlns:pdfx="http://ns.adobe.com/pdfx/1.3/">
<pdfuaid:part>1</pdfuaid:part>
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xml(properties.title)}</rdf:li></rdf:Alt></dc:title>
<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${xml(properties.subject)}</rdf:li></rdf:Alt></dc:description>
<dc:language><rdf:Bag><rdf:li>${xml(properties.language)}</rdf:li></rdf:Bag></dc:language>
<dc:format>application/pdf</dc:format>
<xmp:CreatorTool>Nexgile</xmp:CreatorTool><pdf:Producer>Typst</pdf:Producer>
${custom.map(([name, value]) => `<pdfx:${name}>${xml(value)}</pdfx:${name}>`).join('\n')}
</rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="r"?>`
  const packetBytes = Buffer.from(packet, 'utf8')

  const objects: [number, Buffer][] = [
    [root, Buffer.from(`<<${catalog.replace(/\/ViewerPreferences\s*<</, '$&\n    /DisplayDocTitle true')}>>`, 'latin1')],
    [info, Buffer.from(`<<\n  /Title ${pdfText(properties.title)}\n  /Subject ${pdfText(properties.subject)}\n  /Creator (Nexgile)\n  /Producer (Typst)\n${custom.map(([name, value]) => `  /${name} ${pdfText(value)}\n`).join('')}>>`, 'latin1')],
    [metadata, Buffer.concat([Buffer.from(`<<\n  /Type /Metadata\n  /Subtype /XML\n  /Length ${packetBytes.length}\n>>\nstream\n`), packetBytes, Buffer.from('\nendstream')])],
  ]
  if (!objects[0]![1].includes('/DisplayDocTitle')) throw new UnknownPdf('its viewer preferences')
  objects.sort((a, b) => a[0] - b[0])

  const chunks: Uint8Array[] = [file, Buffer.from('\n')]
  let offset = file.length + 1
  let rows = ''
  for (const [n, body] of objects) {
    const object = Buffer.concat([Buffer.from(`${n} 0 obj\n`), body, Buffer.from('\nendobj\n\n')])
    rows += `${n} 1\n${String(offset).padStart(10, '0')} 00000 n\r\n`
    chunks.push(object)
    offset += object.length
  }
  chunks.push(Buffer.from(`xref\n${rows}trailer\n<<\n  /Size ${size}\n  /Root ${root} 0 R\n  /Info ${info} 0 R\n  ${id}\n  /Prev ${table}\n>>\nstartxref\n${offset}\n%%EOF\n`, 'latin1'))
  return Buffer.concat(chunks)
}
