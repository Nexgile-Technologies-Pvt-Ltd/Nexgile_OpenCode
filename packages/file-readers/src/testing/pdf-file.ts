/** Small PDF files for the tests of text recognition (DRD-5), written by hand: pages of lines in Helvetica, or empty ones. */

export interface PdfPage {
  lines?: string[]
  /** A drawing on it: without lines, the page is one that text recognition reads. */
  drawn?: boolean
  /** The page's own /Rotate, clockwise. */
  rotate?: 0 | 90 | 180 | 270
  /** The lines are drawn turned by this much, as a sheet put wrongly into a scanner. */
  turned?: 0 | 90 | 180 | 270
  /** In points; A4 when absent. */
  width?: number
  height?: number
  /** The page's object is broken. */
  damaged?: boolean
}

const TURNS: Record<number, (w: number, h: number) => string> = {
  0: () => '1 0 0 1 0 0',
  90: (w) => `0 1 -1 0 ${w} 0`,
  180: (w, h) => `-1 0 0 -1 ${w} ${h}`,
  270: (_w, h) => `0 -1 1 0 0 ${h}`,
}

export function pdfFile(pages: readonly PdfPage[]): Uint8Array {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>']
  const kids: string[] = []
  for (const { lines = [], drawn = false, rotate = 0, turned = 0, width = 595, height = 842, damaged = false } of pages) {
    const flat = turned % 180 === 0 ? height : width
    const text = lines.map((line) => `(${line.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ')
    const content = `q ${TURNS[turned]!(width, height)} cm BT /F 14 Tf 60 ${flat - 90} Td 20 TL ${text} ET${drawn ? ' 60 60 200 120 re S' : ''} Q`
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
    const stream = objects.length
    objects.push(damaged ? '(not a page)' : `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Rotate ${rotate} /Resources << /Font << /F 3 0 R >> >> /Contents ${stream} 0 R >>`)
    kids.push(`${objects.length} 0 R`)
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n'
  const starts = objects.map((body, i) => {
    const at = out.length
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const table = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`
  return new Uint8Array(Buffer.from(out, 'latin1'))
}
