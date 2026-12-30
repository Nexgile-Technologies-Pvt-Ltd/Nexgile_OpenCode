/**
 * PDFs with plain lines, for machines on which nothing prints. Company E writes letters as PDFs, and LibreOffice prints them. Where it is not installed, as
 * on the machines of CI, this service stands in for it: the same door and the same key, and the words of the letter without its look.
 */
import { unzipSync } from 'fflate'
import { type PdfPage, pdfFile } from '@nexgile/file-readers/testing/pdf-file'
import { serveOffice } from '../../packages/agent-runtime/src/documents/office/service.ts'

const LINES_OF_PAGE = 34
const LETTERS_OF_LINE = 72

function broken(line: string): string[] {
  const lines = ['']
  for (const word of line.split(' ')) {
    if (lines.at(-1) !== '' && lines.at(-1)!.length + word.length >= LETTERS_OF_LINE) lines.push('')
    lines.push(`${lines.pop()!} ${word}`.trimStart())
  }
  return lines
}

export function plainPages(text: string): Uint8Array {
  // the letters of the file are those of Western Europe
  const lines = text.replaceAll('€', 'EUR').replace(/[–—]/g, '-').replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").split('\n').flatMap((line) => broken(line.replace(/\s+/g, ' ').trim()))
  const pages: PdfPage[] = []
  for (let from = 0; from < Math.max(lines.length, 1); from += LINES_OF_PAGE) pages.push({ lines: lines.slice(from, from + LINES_OF_PAGE) })
  return pdfFile(pages)
}

const SIGNS: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
/** The words of a Word file: a line for each paragraph, and one for each row of a table. */
export const wordsOf = (docx: Uint8Array): string =>
  new TextDecoder()
    .decode(unzipSync(docx)['word/document.xml'])
    .replace(/<\/w:p>\s*<\/w:tc>/g, ' ')
    .replace(/<\/w:(?:p|tr)>|<w:br\/>/g, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(\w+);/g, (whole, sign: string) => SIGNS[sign] ?? whole)

/** Takes files of Word only, which is what company E prints. */
export const plainOffice = (port: number, key: string): { stop(): Promise<void> } =>
  serveOffice({
    reader: { run: async (bytes) => ({ ok: true, said: JSON.stringify({ ok: true, pdf: Buffer.from(plainPages(wordsOf(bytes))).toString('base64') }) }) },
    atOnce: 2,
    key,
    version: 'plain pages',
    listen: { host: '127.0.0.1', port },
    onError: (error) => console.error(error),
  })
