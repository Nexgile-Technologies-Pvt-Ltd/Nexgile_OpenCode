/** 60 made-up files, each with a name that says something else than what it is. */
import { strToU8, zipSync } from 'fflate'
import { TYPES } from '../types.ts'

export const joined = (...parts: Array<Uint8Array | string | readonly number[]>): Uint8Array => {
  const all = parts.map((part) => (typeof part === 'string' ? Uint8Array.from([...part].map((one) => one.charCodeAt(0))) : Uint8Array.from(part)))
  const bytes = new Uint8Array(all.reduce((sum, one) => sum + one.length, 0))
  let at = 0
  for (const one of all) {
    bytes.set(one, at)
    at += one.length
  }
  return bytes
}
const empty = (count: number): Uint8Array => new Uint8Array(count)
const words = (text: string): Uint8Array => new TextEncoder().encode(text)

export const zipOf = (files: Record<string, string>): Uint8Array => zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])))
const office = (folder: string, more: Record<string, string> = {}): Uint8Array => zipOf({ '[Content_Types].xml': '<Types/>', '_rels/.rels': '<Relationships/>', [`${folder}/main.xml`]: '<a/>', ...more })
const open = (type: string): Uint8Array => zipSync({ mimetype: [strToU8(type), { level: 0 }], 'content.xml': strToU8('<a/>') })

export const PDF = '%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n'
export const LOCKED_PDF = '%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R /Encrypt 5 0 R >>\n%%EOF\n'
export const PNG = joined([0x89], 'PNG\r\n', [0x1a, 0x0a, 0, 0, 0, 0x0d], 'IHDR', empty(20))
export const JPEG = joined([0xff, 0xd8, 0xff, 0xe0, 0, 0x10], 'JFIF', empty(40), [0xff, 0xd9])

/** A file of an old office: a head, one table of sectors, and the list of names. */
export function compound(names: readonly string[], kind: readonly number[] = []): Uint8Array {
  const head = joined([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], empty(504))
  const at = new DataView(head.buffer)
  at.setUint16(30, 9, true)
  at.setUint32(48, 1, true)
  for (let place = 76; place < 512; place += 4) at.setUint32(place, 0xffffffff, true)
  at.setUint32(76, 0, true)
  const table = new Uint8Array(512).fill(0xff)
  const sectors = Math.ceil((names.length + 1) / 4)
  const next = new DataView(table.buffer)
  next.setUint32(0, 0xfffffffd, true)
  for (let index = 1; index <= sectors; index++) next.setUint32(index * 4, index === sectors ? 0xfffffffe : index + 1, true)
  const list = empty(sectors * 512)
  for (const [index, name] of ['Root Entry', ...names].entries()) {
    const place = index * 128
    for (const [letter, one] of [...name].entries()) new DataView(list.buffer).setUint16(place + letter * 2, one.charCodeAt(0), true)
    list[place + 64] = (name.length + 1) * 2
    list[place + 66] = index === 0 ? 5 : 2
    if (index === 0) list.set(kind, place + 80)
  }
  return joined(head, table, list)
}
const box = (...names: string[]): Uint8Array => joined([0, 0, 0, 12 + names.length * 4], 'ftyp', names[0]!, [0, 0, 0, 0], ...names.slice(1), empty(40))
const MAIL = 'From: Mia Muster <mia@acme.test>\r\nTo: invoices@acme.test\r\nSubject: Invoice 88213\r\nDate: Mon, 28 Dec 2026 09:00:00 +0100\r\nMIME-Version: 1.0\r\n\r\nHello\r\n'

export interface MadeUp {
  name: string
  bytes: Uint8Array
  type: string
}
export const MADE_UP: MadeUp[] = [
  { name: 'letter.docx', bytes: words(PDF), type: TYPES.pdf },
  { name: 'scan.jpg', bytes: words(LOCKED_PDF), type: TYPES.pdf },
  { name: 'photo.png', bytes: joined('  \n\n', PDF), type: TYPES.pdf },
  { name: 'invoice.pdf', bytes: PNG, type: 'image/png' },
  { name: 'photo.png', bytes: JPEG, type: 'image/jpeg' },
  { name: 'photo.jpg', bytes: joined('GIF89a', empty(30)), type: 'image/gif' },
  { name: 'old.pdf', bytes: joined('GIF87a', empty(30)), type: 'image/gif' },
  { name: 'photo.jpg', bytes: joined('RIFF', [40, 0, 0, 0], 'WEBPVP8 ', empty(30)), type: 'image/webp' },
  { name: 'fax.pdf', bytes: joined('II', [0x2a, 0, 8, 0, 0, 0], empty(30)), type: 'image/tiff' },
  { name: 'fax.txt', bytes: joined('MM', [0, 0x2a, 0, 0, 0, 8], empty(30)), type: 'image/tiff' },
  { name: 'table.xlsx', bytes: joined('BM', [90, 0, 0, 0, 0, 0, 0, 0, 54, 0, 0, 0], empty(40)), type: 'image/bmp' },
  { name: 'IMG_0001.jpg', bytes: box('heic', 'mif1', 'heic'), type: 'image/heic' },
  { name: 'IMG_0002.jpg', bytes: box('mif1', 'heic', 'miaf'), type: 'image/heic' },
  { name: 'IMG_0003.png', bytes: box('mif1', 'avif', 'miaf'), type: 'image/avif' },
  { name: 'drawing.png', bytes: words('<?xml version="1.0"?>\n<!-- by hand -->\n<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'), type: TYPES.svg },
  { name: 'logo.jpg', bytes: words('<svg viewBox="0 0 1 1"/>'), type: TYPES.svg },
  { name: 'notes.txt', bytes: words('<!DOCTYPE html>\n<html><body>Hello</body></html>'), type: TYPES.html },
  { name: 'invoice.pdf', bytes: words('<script>alert(1)</script>'), type: TYPES.html },
  { name: 'page.csv', bytes: words('\n  <HTML><head></head></HTML>'), type: TYPES.html },
  { name: 'data.pdf', bytes: words('<?xml version="1.0"?><invoice><id>1</id></invoice>'), type: TYPES.xml },
  { name: 'data.txt', bytes: words('{ "invoice": "88213", "lines": [1, 2] }'), type: TYPES.json },
  { name: 'data.pdf', bytes: words('[1, 2, 3]'), type: TYPES.json },
  { name: 'letter.pdf', bytes: words('Dear Sir or Madam,\n\nplease find enclosed our invoice.\n'), type: TYPES.text },
  { name: 'letter.docx', bytes: joined([0xff, 0xfe], ...[...'Größe: 3'].map((one) => [one.charCodeAt(0) & 255, one.charCodeAt(0) >> 8])), type: TYPES.text },
  { name: 'letter.jpg', bytes: joined('Gr', [0xf6, 0xdf], 'e 42\r\n'), type: TYPES.text },
  { name: 'prices.pdf', bytes: words('sku;name;price\n1;Bolt;0,10\n2;"Nut; small";0,05\n'), type: TYPES.csv },
  { name: 'prices.txt', bytes: words('sku,name\n1,Bolt\n2,Nut'), type: TYPES.csv },
  { name: 'prices.jpg', bytes: words('sku\tname\r\n1\tBolt\r\n'), type: TYPES.csv },
  { name: 'message.txt', bytes: words(MAIL), type: TYPES.eml },
  { name: 'letter.txt', bytes: words('{\\rtf1\\ansi Hello}'), type: TYPES.rtf },
  { name: 'letter.pdf', bytes: office('word'), type: TYPES.docx },
  { name: 'letter.docx', bytes: office('xl'), type: TYPES.xlsx },
  { name: 'table.xlsx', bytes: office('ppt'), type: TYPES.pptx },
  { name: 'letter.docx', bytes: office('word', { 'word/vbaProject.bin': 'x' }), type: TYPES.docm },
  { name: 'table.xlsx', bytes: office('xl', { 'xl/vbaProject.bin': 'x' }), type: TYPES.xlsm },
  { name: 'table.xlsx', bytes: office('xl', { 'xl/macrosheets/sheet1.xml': '<a/>' }), type: TYPES.xlsm },
  { name: 'slides.pptx', bytes: office('ppt', { 'ppt/vbaProject.bin': 'x' }), type: TYPES.pptm },
  { name: 'letter.docx', bytes: open(TYPES.odt), type: TYPES.odt },
  { name: 'table.xlsx', bytes: open(TYPES.ods), type: TYPES.ods },
  { name: 'slides.pptx', bytes: open(TYPES.odp), type: TYPES.odp },
  { name: 'book.pdf', bytes: open(TYPES.epub), type: TYPES.epub },
  { name: 'invoice.pdf', bytes: zipOf({ 'a/invoice.pdf': PDF, 'b.txt': 'Hello' }), type: TYPES.zip },
  { name: 'empty.docx', bytes: zipOf({}), type: TYPES.zip },
  { name: 'cut-off.docx', bytes: office('word').slice(0, 60), type: TYPES.zip },
  { name: 'app.zip', bytes: zipOf({ 'META-INF/MANIFEST.MF': 'Main-Class: A', 'A.class': 'x' }), type: TYPES.program },
  { name: 'letter.docx', bytes: compound(['1Table', 'Data', 'CompObj', 'ObjectPool', 'WordDocument']), type: TYPES.doc },
  { name: 'letter.pdf', bytes: compound(['Workbook']), type: TYPES.xls },
  { name: 'letter.txt', bytes: compound(['PowerPoint Document']), type: TYPES.ppt },
  { name: 'mail.pdf', bytes: compound(['__nameid_version1.0', '__properties_version1.0']), type: TYPES.msg },
  { name: 'letter.doc', bytes: compound(['WordDocument', 'Macros', 'VBA']), type: TYPES.docm },
  { name: 'update.doc', bytes: compound(['x'], [0x84, 0x10, 0x0c, 0, 0, 0, 0, 0, 0xc0, 0, 0, 0, 0, 0, 0, 0x46]), type: TYPES.program },
  { name: 'invoice.pdf', bytes: joined('MZ', [0x90, 0], empty(60), 'PE'), type: TYPES.program },
  { name: 'invoice.pdf', bytes: joined([0x7f], 'ELF', empty(40)), type: TYPES.program },
  { name: 'photo.jpg', bytes: words('#!/bin/sh\necho 1\n'), type: TYPES.program },
  { name: 'invoice.pdf.js', bytes: words('var a = 1\n'), type: TYPES.program },
  { name: 'photo.jpg', bytes: joined([0xcf, 0xfa, 0xed, 0xfe], empty(30)), type: TYPES.program },
  { name: 'more.zip', bytes: joined('7z', [0xbc, 0xaf, 0x27, 0x1c], empty(20)), type: 'application/x-7z-compressed' },
  { name: 'more.zip', bytes: joined([0x1f, 0x8b, 8], empty(20)), type: 'application/gzip' },
  { name: 'photo.jpg', bytes: box('isom', 'mp42'), type: 'video/mp4' },
  { name: 'photo.jpg', bytes: joined([1, 2, 3, 0, 5], empty(30)), type: TYPES.unknown },
]
