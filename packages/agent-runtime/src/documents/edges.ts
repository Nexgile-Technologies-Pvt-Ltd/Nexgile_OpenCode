/**
 * What stands around the text of a file and is no part of it for an agent: the head and the foot of a page of Word, of a slide and of a sheet, the properties of a file of an
 * Office program and of a PDF, and the head of an email. Protective markings stand there (GRD-3). Each line of the answer is one paragraph, one property or one field of a head.
 */
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import type { FileBytes } from '@nexgile/file-readers/bytes'
import { isContainer } from '@nexgile/file-readers/inside'
import { OFFICE_XML_MAX_BYTES, openPackage, partText } from '@nexgile/file-readers/office-package'
import { PdfFile } from '@nexgile/file-readers/pdf-file'
import { insideOf } from './whole/open-inside.ts'

/** Heads and feet are short. Of a file with more of them, the first ones say it. */
const MOST_LETTERS = 200_000
/** So long the pages of a PDF are looked at for attached files. What the PDF says of itself is not lost when it has a thousand drawings. */
const MOST_MS_OF_PAGES = 3_000
const PARTS = /^(?:word\/(?:header|footer)\d*\.xml|docProps\/(?:app|core|custom)\.xml|ppt\/slide(?:Master|Layout)s\/[^/]+\.xml|xl\/worksheets\/[^/]+\.xml|styles\.xml|meta\.xml)$/
const SIGNS: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

const plain = (xml: string): string => xml.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => SIGNS[name]!).trim()
/** Of the paragraphs, of the fields of a property, and of the heads of a sheet (`&L`, `&C` and `&R` say where on the page a text stands). */
function linesOf(path: string, xml: string): string[] {
  if (path.startsWith('xl/')) return [...xml.matchAll(/<(?:odd|even|first)(?:Header|Footer)>([^<]*)</g)].flatMap(([, text]) => plain(text!).split(/&[LCR]/).map((part) => part.replace(/&(?:"[^"]*"|K(?:[0-9A-F]{6}|\d\d[+-]\d{3})|\d+|[A-Z])/g, '').trim()))
  if (path === 'docProps/custom.xml') return [...xml.matchAll(/<property\b[^>]*\bname="([^"]*)"[^>]*>([\s\S]*?)<\/property>/g)].map(([, name, value]) => `${plain(name!)}: ${plain(value!)}`)
  return xml.split(/<\/(?:w:p|a:p|text:p|text:h|dc:\w+|cp:\w+|meta:[\w-]+|Company|Manager)>/).flatMap((part) => plain(part).split(/\s*\n\s*/))
}

/** The head of an email as it was sent, with its long lines whole again. Outlook keeps it as a text of two bytes for each letter. */
function headOf(bytes: FileBytes, type: string): string[] {
  if (type === TYPES.eml) {
    const text = new TextDecoder('latin1').decode(bytes.subarray(0, MOST_LETTERS))
    return text.slice(0, /\r?\n\r?\n/.exec(text)?.index ?? text.length).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)
  }
  return new TextDecoder('utf-16le').decode(bytes.subarray(0, bytes.length - (bytes.length % 2))).match(/X-Protective-Marking:[^\0]{0,600}/i)?.[0].replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).slice(0, 1) ?? []
}

/** `type`: what a look into the bytes has found. Nothing: this kind of file has no such places. Those of the files in an archive, and on an email or a PDF, are among them. */
export async function readEdges(bytes: FileBytes, type: string): Promise<string[]> {
  const lines = await edgesOf(bytes, type)
  if (isContainer(type)) {
    // what cannot be opened has no edges, and the readers of its text say why
    await insideOf(bytes, type, MOST_MS_OF_PAGES).list(async ({ type: kind }, content) => void lines.push(...(await edgesOf(content, kind).catch(() => [])))).catch(() => {})
  }
  let letters = 0
  return [...new Set(lines.filter((line) => line !== ''))].filter((line) => (letters += line.length) <= MOST_LETTERS)
}

async function edgesOf(bytes: FileBytes, type: string): Promise<string[]> {
  if (type === TYPES.eml || type === TYPES.msg) return headOf(bytes, type)
  if (type === TYPES.pdf) return propertiesOfPdf(bytes)
  const [p, k] = type === TYPES.zip ? [] : bytes.subarray(0, 2)
  if (p !== 0x50 || k !== 0x4b) return []
  let room = OFFICE_XML_MAX_BYTES
  const parts = openPackage(bytes, (path) => PARTS.test(path))
  return Object.keys(parts).sort().flatMap((path) => ((room -= parts[path]!.length) < 0 ? [] : linesOf(path, partText(parts, path) ?? '')))
}

/** Title, subject and keywords, where programs that mark files write it. */
async function propertiesOfPdf(bytes: FileBytes): Promise<string[]> {
  const file = await PdfFile.open(bytes)
  try {
    return ['Title', 'Subject', 'Keywords'].flatMap((name) => file.property(name).split(/[\r\n;]+/).map((line) => line.trim()))
  } finally {
    file.close()
  }
}
