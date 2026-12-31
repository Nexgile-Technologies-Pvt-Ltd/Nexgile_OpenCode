/** A PDF with one page, and one attachment that makes it as large as a scan. */
export function largePdf(words: string, attachment: Buffer): Buffer {
  const page = `BT /F1 18 Tf 72 700 Td (${words}) Tj ET`
  const objects: Buffer[] = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>'),
    Buffer.from(`<< /Length ${page.length} >>\nstream\n${page}\nendstream`),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'),
    Buffer.concat([Buffer.from(`<< /Length ${attachment.length} >>\nstream\n`), attachment, Buffer.from('\nendstream')]),
  ]
  const chunks = [Buffer.from('%PDF-1.4\n')]
  const starts: number[] = []
  let at = chunks[0]!.length
  objects.forEach((object, i) => {
    starts.push(at)
    const whole = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), object, Buffer.from('\nendobj\n')])
    chunks.push(whole)
    at += whole.length
  })
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`))
  return Buffer.concat(chunks)
}
