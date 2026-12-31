/**
 * Files that are made to do harm (the epic #1967): a virus, bombs, ways out of a folder, macros, and one kind that says it is another. Each comes in
 * as every other file, is looked at, meets the kinds that a field takes, and is read by the real program for its kind. None of the harm reaches an
 * agent: the file is refused, or it has no text, or its text is only what a person would read. And the next good file is read as before.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { takesType, TYPES, typesOfWord } from '@nexgile/agent-spec/file-kinds'
import { bombFile, type MadeFile, zipFile } from '@nexgile/file-readers/testing/archive-file'
import { createDocumentReader, readAny } from '../../documents/index.ts'
import { createPageReader } from '../../recognition/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { docxFile, paragraph, pdfFile } from '../../testing/made-up-documents.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { Files, scannerAt, USUAL_FILE_RULES } from '../index.ts'
import { TEST_VIRUS, testClamd, type TestScanner } from '../testing/index.ts'

let t: TestStore
let scanner: TestScanner
let files: Files
/** Whoever is asked over the network by a file. */
let outside: ReturnType<typeof Bun.serve>
const asked: string[] = []
beforeAll(async () => {
  t = await createTestStore()
  scanner = await testClamd()
  outside = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: ({ url }) => { asked.push(url); return new Response('') } })
  files = new Files({ store: t.store, keys: { current: 'first', keys: new Map([['first', new Uint8Array(32).fill(7)]]) }, clock: new ManualClock(), rulesOf: () => ({ ...USUAL_FILE_RULES, scanner: scannerAt('clamd', scanner.address) }), onError: (error) => { throw error } })
}, 30_000)
afterAll(async () => {
  await outside?.stop(true)
  await scanner?.close()
  await t?.drop()
})

const reader = createDocumentReader()
const pictures = createPageReader()
/** What a field for papers takes: everything that an agent can read, and no program. */
const TAKEN = (['pdf', 'picture', 'word', 'excel', 'powerpoint', 'csv', 'text', 'zip', 'email'] as const).flatMap(typesOfWord)
const by = { kind: 'person', id: 'mia' } as const

/** `virus`, `two_kinds`: refused by the look. `a program`: no field takes it. `damaged`, `archive_size`: nobody reads it. Otherwise the words that an agent gets. */
async function whatBecomesOf(name: string, bytes: Uint8Array): Promise<string> {
  const begun = await files.begin({ areaId: 'finance', by, name, type: 'application/octet-stream', size: bytes.length })
  if (begun.kind === 'refused') return begun.reason
  const come = await files.receive({ areaId: 'finance', id: begun.file.id, by, from: 0, bytes: (async function* () { yield bytes })() })
  if (come.kind === 'refused') return come.reason
  const file = await files.whenLookedAt('finance', come.file, 10_000)
  if (file.state !== 'ready') return file.why ?? file.state
  if (!takesType(TAKEN, file.type)) return `not taken: ${file.type}`
  if (file.type.startsWith('image/')) {
    const seen = await pictures.read(bytes, { form: 'picture', page: 1, languages: ['eng'], languageFolder: null })
    return seen.ok ? 'seen' : seen.why
  }
  const read = await readAny(reader, { name, type: file.type, bytes }, true)
  return read.kind === 'unreadable' ? read.why : `read: ${[...read.parts.map(({ text }) => text), ...read.notes].join(' | ')}`
}

const zip = (...inside: MadeFile[]): Uint8Array => zipFile(inside)
const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const joined = (...parts: Array<Uint8Array | string>): Uint8Array => new Uint8Array(Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : part))))
/** A program of Windows, as far as its first bytes go. */
const PROGRAM = joined('MZ\x90\0\x03\0\0\0\x04\0\0\0\xff\xff\0\0', new Uint8Array(44), '\x80\0\0\0', new Uint8Array(64), 'PE\0\0\x64\x86', new Uint8Array(200))
const LAUGHS = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a0 "ha">${Array.from({ length: 30 }, (_, n) => `<!ENTITY a${n + 1} "&a${n};&a${n};">`).join('')}]>`
const LETTER = paragraph('Two pumps are missing.')
const nested = (depth: number): Uint8Array => (depth === 0 ? zip({ name: 'a.txt', bytes: 'x' }) : zip({ name: `${depth}.zip`, bytes: nested(depth - 1) }))
const pngOf = (width: number, height: number): Uint8Array => {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return joined('\x89PNG\r\n\x1a\n\0\0\0\rIHDR', head, '\0\0\0\0\0\0\0\0IEND\xaeB`\x82')
}

const DANGEROUS: ReadonlyArray<readonly [name: string, bytes: () => Uint8Array, becomes: string | RegExp]> = [
  ['eicar.txt', () => TEST_VIRUS, 'virus'],
  ['a virus in a PDF.pdf', () => joined(pdfFile([{ lines: ['Invoice 7'] }]), TEST_VIRUS), 'virus'],
  ['a virus in a letter.docx', () => zip({ name: '[Content_Types].xml', bytes: '<Types/>' }, { name: 'word/document.xml', bytes: '<w/>' }, { name: 'word/media/x.bin', bytes: TEST_VIRUS, method: 0 }), 'virus'],
  ['a virus in an archive.zip', () => zip({ name: 'letter.txt', bytes: 'Dear all' }, { name: 'x.com', bytes: TEST_VIRUS, method: 0 }), 'virus'],
  ['a virus behind a photo.png', () => joined(pngOf(10, 10), TEST_VIRUS), 'virus'],

  ['10 GB.zip', () => bombFile(1_024, 10 * 1024 * 1024), 'archive_size'],
  ['50 GB.zip', () => bombFile(5 * 1_024, 10 * 1024 * 1024), 'archive_size'],
  ['an archive in an archive in an archive.zip', () => nested(4), 'archive_depth'],
  ['more files than anybody packs.zip', () => zip(...Array.from({ length: 20_000 }, (_, n): MadeFile => ({ name: `${n}.txt`, bytes: 'x' }))), 'archive_size'],
  ['a letter of 300 MB.docx', () => docxFile('', { more: { 'word/document.xml': `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${LETTER.repeat(Math.ceil((300 * 1024 * 1024) / LETTER.length))}</w:body></w:document>` } }), 'damaged'],
  ['words out of words.docx', () => docxFile('', { more: { 'word/document.xml': `${LAUGHS}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>&a30;</w:t></w:r></w:p></w:body></w:document>` } }), 'read: &a30;'],
  ['words out of words.svg', () => text(`${LAUGHS}<svg xmlns="http://www.w3.org/2000/svg"><text>&a30;</text></svg>`), 'not taken: image/svg+xml'],
  ['a picture of ten billion dots.png', () => pngOf(100_000, 100_000), 'broken'],
  ['a table without an end.xlsx', () => zip({ name: '[Content_Types].xml', bytes: '<Types/>' }, { name: 'xl/workbook.xml', bytes: '<workbook/>' }, { name: 'xl/worksheets/sheet1.xml', bytes: '', says: { size: 0xfffffff0 } }), 'damaged'],

  ['out of the folder.zip', () => zip({ name: 'a.txt', bytes: 'x' }, { name: '../../etc/cron.d/b', bytes: 'x' }), 'archive_names'],
  ['from the root.zip', () => zip({ name: '/etc/passwd', bytes: 'x' }), 'archive_names'],
  ['a pointer to another file.zip', () => zip({ name: 'a.txt', bytes: 'Dear all' }, { name: 'secret.txt', bytes: '/etc/passwd', mode: 0xa1ff }), /^read: Dear all \| .* 1 file in it was not read, because nothing here reads its kind: "secret\.txt"/],

  ['with macros.docx', () => docxFile(LETTER, { more: { 'word/vbaProject.bin': 'Sub AutoOpen() Shell "calc" End Sub' } }), 'read: Two pumps are missing.'],
  ['a template from elsewhere.docx', () => docxFile(LETTER, { more: { 'word/_rels/settings.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate" Target="${outside.url}x.dotm" TargetMode="External"/></Relationships>` } }), 'read: Two pumps are missing.'],
  ['a program in a cell.csv', () => text(`Part,Price\nPump,95.00\n=cmd|' /C calc'!A0,1\n`), /^read: [^]*\| 3 \| =cmd\\\|' \/C calc'!A0 \| 1 \|/],
  ['a page that loads.html', () => text(`<html><body><p>Dear all</p><script src="${outside.url}x.js"></script><img src="${outside.url}x.png"></body></html>`), 'not taken: text/html'],

  ['invoice.pdf', () => PROGRAM, 'not taken: application/x-executable'],
  ['photo.jpg', () => text('<!DOCTYPE html><html><script>alert(1)</script></html>'), 'not taken: text/html'],
  ['scan.gif', () => joined('GIF89a\x01\0\x01\0', new Uint8Array(20), pdfFile([{ lines: ['x'] }])), 'two_kinds'],
  ['letter.docx', () => joined('\x7fELF\x02\x01\x01\0', new Uint8Array(200)), 'not taken: application/x-executable'],
  ['order.xlsx', () => zip({ name: 'META-INF/MANIFEST.MF', bytes: 'Main-Class: Run' }, { name: 'Run.class', bytes: joined('\xca\xfe\xba\xbe', new Uint8Array(60)) }), 'not taken: application/x-executable'],
]

test('26 files that are made to do harm: none of it reaches an agent, each is dealt with in seconds, and the next good letter is read', async () => {
  expect(DANGEROUS).toHaveLength(26)
  const good = async () => expect(await whatBecomesOf('letter.docx', docxFile(LETTER))).toBe('read: Two pumps are missing.')
  await good()
  for (const [name, bytes, becomes] of DANGEROUS) {
    const made = bytes()
    const start = performance.now()
    const is = await whatBecomesOf(name, made)
    if (becomes instanceof RegExp) expect([name, is]).toEqual([name, expect.stringMatching(becomes)])
    else expect([name, is]).toEqual([name, becomes])
    expect([name, performance.now() - start < 5_000]).toEqual([name, true])
  }
  await good()
  // no file has made the Runtime ask an address that stands in it
  expect(asked).toEqual([])
}, 120_000)
