/**
 * What Knowledge makes of the files that `@nexgile/file-readers` reads (its own tests are beside it): the pieces that the
 * search finds, the pictures of a whole PDF, the files of an email on their way from the converter's process, its personal
 * data, and what that process opens and loads. The names and types that the package has are those of the API.
 */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { KNOWLEDGE_ATTACHMENTS_MAX, KNOWLEDGE_EXTENSIONS } from '@nexgile/platform-client'
import * as api from '@nexgile/platform-client/schemas/specs-knowledge'
import { convertDocx } from '@nexgile/file-readers/docx'
import { MESSAGE_CONTENT_TYPES, OLD_OFFICE_CONTENT_TYPES, READABLE_CONTENT_TYPES, TRANSCRIPT_CONTENT_TYPES } from '@nexgile/file-readers/file-types'
import { convertHtml } from '@nexgile/file-readers/html'
import { LOCKED_REASONS } from '@nexgile/file-readers/locked'
import { FILE_NAME_MAX_CHARS } from '@nexgile/file-readers/names'
import { READING_NOTES, READING_PLACES_MAX } from '@nexgile/file-readers/notes'
import { PICTURES_MAX } from '@nexgile/file-readers/pictures'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { digestOf, READ_FIXTURES, textsOfFixtures, typeOfFixture } from '@nexgile/file-readers/testing/fixtures'
import { emlFile, msgFile } from '@nexgile/file-readers/testing/message-file'
import { comment, commentHere, heading, p, run, table, wordFile } from '@nexgile/file-readers/testing/word-file'
import { convertTranscript } from '@nexgile/file-readers/transcript'
import { convertXlsx } from '@nexgile/file-readers/xlsx'
import { packFiles, unpackFiles, type AttachedFile } from '../attached-files.ts'
import { attachedName } from '../attachments.ts'
import { chunkMarkdown } from '../chunker.ts'
import { INGEST_WORKER_PATH, processExtractor } from '../extractor.ts'
import { convertFile } from '../ingest-worker.ts'
import { convertPdf } from './convert-pdf.ts'

const FIXTURES = join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures')
const fixture = (name: string) => Bun.file(join(FIXTURES, name)).bytes()
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const markdownOf = async (body: string) => (await convertDocx(wordFile({ body }))).markdown

test('the types, codes and limits of the package are those of the API', () => {
  expect(OLD_OFFICE_CONTENT_TYPES).toEqual(api.KNOWLEDGE_OLD_OFFICE_CONTENT_TYPES)
  expect(MESSAGE_CONTENT_TYPES).toEqual(api.KNOWLEDGE_MESSAGE_CONTENT_TYPES)
  expect(TRANSCRIPT_CONTENT_TYPES).toEqual(api.KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES)
  expect([...READABLE_CONTENT_TYPES, ...api.KNOWLEDGE_IMAGE_CONTENT_TYPES]).toEqual([...api.KNOWLEDGE_CONTENT_TYPES])
  expect(new Set(Object.values(KNOWLEDGE_EXTENSIONS))).toEqual(new Set(api.KNOWLEDGE_CONTENT_TYPES))
  expect(LOCKED_REASONS).toEqual(api.KNOWLEDGE_LOCKED_REASONS)
  expect(READING_NOTES.filter((code) => !api.KNOWLEDGE_READING_NOTES.includes(code))).toEqual([])
  expect([READING_PLACES_MAX, PICTURES_MAX, FILE_NAME_MAX_CHARS]).toEqual([api.KNOWLEDGE_READING_PLACES_MAX, api.KNOWLEDGE_PICTURES_MAX, api.KNOWLEDGE_NAME_MAX_CHARS])
})

test('every fixture has the text that an agent of the Runtime gets of it too', async () => {
  const texts = await Promise.all(READ_FIXTURES.map(async (name) => [name, digestOf((await convertFile(await fixture(name), typeOfFixture(name)!)).markdown)] as const))
  expect(Object.fromEntries(texts)).toEqual(textsOfFixtures())
}, 60_000)

describe('in search', () => {
  test('a Word table of 1,000 rows: each piece of it begins with the heading row, and no row is cut', async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => [`KEY-${i}`, `Answer within ${i} hours`, `${i * 7}`])
    const started = performance.now()
    const markdown = await markdownOf(heading('Rules') + table([['Key', 'Rule', 'Fee'], ...rows]))
    expect(performance.now() - started).toBeLessThan(10_000)
    const chunks = chunkMarkdown(markdown)
    expect(chunks.length).toBeGreaterThan(20)
    for (const c of chunks) expect(c.text).toStartWith('| Key | Rule | Fee |\n| --- | --- | --- |\n| KEY-')
    const seen = chunks.flatMap((c) => c.text.split('\n').slice(2))
    expect(seen).toEqual(rows.map((r) => `| ${r.join(' | ')} |`))
  }, 20_000)

  test('a comment on a Word heading is not part of the heading', async () => {
    const { markdown } = await convertDocx(wordFile({ body: p(run('Rules') + commentHere(1), '<w:pStyle w:val="Heading1"/>') + p(run('Text')), parts: { comments: comment(1, 'about the title') } }))
    expect(markdown).toBe('# Rules\n\n[Comment 1: about the title]\n\nText')
    expect(chunkMarkdown(markdown).every((c) => c.headingText === 'Rules')).toBe(true)
  })

  test('a row of a long table of a web page is found with its heading', () => {
    const rows = Array.from({ length: 300 }, (_, i) => `<tr><td>Country ${i}</td><td>${i * 7} EUR</td><td>${i % 30}</td></tr>`).join('')
    const chunk = chunkMarkdown(convertHtml(`<h2>Limits</h2><table><tr><th>Country</th><th>Amount</th><th>Days</th></tr>${rows}</table>`).markdown).find((c) => c.text.includes('| Country 250 |'))
    expect(chunk?.text).toContain('| Country 250 | 1750 EUR | 10 |')
    expect(chunk?.text).toContain('| Country | Amount | Days |')
  })

  test('a long Excel table keeps its headings in every piece, and no row is cut', () => {
    const chunks = chunkMarkdown(convertXlsx(excelFile({ sheets: [{ name: 'S', rows: [['Country', 'Limit'], ...Array.from({ length: 300 }, (_, i) => [`Country ${i}`, i])] }] }), { maxChars: 2_000_000 }).markdown)
    expect(chunks.length).toBeGreaterThan(3)
    for (const chunk of chunks) expect(chunk.text).toContain('| Row | Country | Limit |')
  })

  test('a place found in a transcript names the time', () => {
    const transcript = convertTranscript("WEBVTT\n\n00:12:30.120 --> 00:12:33.480\n<v Anna Schmidt>How long may a customer keep a parcel?</v>\n\n00:12:36.000 --> 00:12:39.200\n<v Ben O&#39;Neil>14 days</v>\n", 'text/vtt')
    expect(chunkMarkdown(transcript)).toEqual([expect.objectContaining({ headingText: "00:12:30 Anna Schmidt, Ben O'Neil", text: expect.stringContaining("**Ben O'Neil** (00:12:36): 14 days") })])
  })
})

test('pictures on the pages of a PDF, but not a scan that fills its page nor an icon', async () => {
  const { markdown, pictures, notes, pages } = await convertPdf(await fixture('pictures.pdf'))
  expect(pages).toBe(3)
  expect(markdown).toContain('The way of a return\n\n[Picture 1: not read]')
  expect(notes).toEqual([{ code: 'pictures', count: 2, places: ['picture 1 on page 1', 'picture 2 on page 2'] }])
  expect(pictures.every(({ viewable }) => viewable)).toBe(true)
  expect((await convertPdf(await fixture('scan-2-pages.pdf'))).pictures).toEqual([])
})

describe('the attached files between two processes', () => {
  const file = (name: string, content: string): AttachedFile => ({ name, contentType: 'text/plain', bytes: new TextEncoder().encode(content) })
  const packed = (list: unknown, bytes = '') => new TextEncoder().encode(`${JSON.stringify(list)}\n${bytes}`)

  test('come out as they went in', () => {
    const files = [file('a.txt', 'one\ntwo'), file('ü b.txt', 'three')]
    expect(unpackFiles(packFiles(files))).toEqual(files)
    expect(unpackFiles(packFiles([]))).toEqual([])
    // one that is attached and cannot be read
    expect(unpackFiles(packFiles([file('a.txt', ''), file('b.txt', 'two')]))?.map(({ bytes }) => bytes.byteLength)).toEqual([0, 3])
  })

  test('a list that is damaged or does not fit its bytes is none', () => {
    const one = { name: 'a.txt', contentType: 'text/plain', size: 3 }
    expect(unpackFiles(packed([one], 'abc'))).toHaveLength(1)
    const bad: Uint8Array[] = [
      packed([one], 'ab'),
      packed([one], 'abcd'),
      packed([{ ...one, size: -1 }], ''),
      packed([{ ...one, size: 1.5 }], 'abc'),
      packed([{ ...one, name: 'a/b.txt' }], 'abc'),
      packed([{ ...one, contentType: 'application/x-msdownload' }], 'abc'),
      packed([null], 'abc'),
      packed({ files: [] }),
      packed(Array.from({ length: KNOWLEDGE_ATTACHMENTS_MAX + 1 }, () => ({ ...one, size: 1 })), 'a'.repeat(KNOWLEDGE_ATTACHMENTS_MAX + 1)),
      new TextEncoder().encode('no list'),
      new Uint8Array(0),
    ]
    for (const bytes of bad) expect(unpackFiles(bytes)).toBeNull()
  })

  test('the name of a file beside its email: both names, within 255 characters, the end whole', () => {
    expect(attachedName('Offer from Acme.msg', 'prices.xlsx')).toBe('Offer from Acme - prices.xlsx')
    expect(attachedName('Offer v1.2 final.eml', 'notes')).toBe('Offer v1.2 final - notes')
    for (const [email, attachment] of [['e'.repeat(250) + '.msg', 'a'.repeat(250) + '.xlsx'], ['e'.repeat(250) + '.msg', 'a.xlsx'], ['e.msg', 'a'.repeat(250) + '.xlsx']] as const) {
      const name = attachedName(email, attachment)
      expect(name.length).toBeLessThanOrEqual(255)
      expect(name.length).toBeGreaterThan(240)
      expect(name).toMatch(/^e+ - a+\.xlsx$/)
    }
  })
})

test('personal data is counted in the whole email, of which the stored text shows less', async () => {
  for (const [make, type] of [[emlFile, 'message/rfc822'], [msgFile, 'application/vnd.ms-outlook']] as const) {
    // an address of a made-up domain such as acme.test is no personal data
    const { personalData, markdown } = await convertFile(make({ subject: 'Offer', from: ['Ada Example', 'ada.example@acme-made-up.eu'], to: [['', 'ben@globex-made-up.eu']], text: 'Ask carla@acme-made-up.eu' }), type)
    expect(personalData?.map((f) => [f.kind, f.count])).toEqual([['email', 3]])
    expect(markdown).toBe('# Offer\n\n- From: Ada Example (acme-made-up.eu)\n- To: …@globex-made-up.eu\n\nAsk …@acme-made-up.eu')
    const empty = await convertFile(make({ from: ['Ada Example', 'ada@acme.test'], attachments: [{ name: 'a.pdf', bytes: '%PDF' }] }), type)
    expect(empty.report).toEqual([{ code: 'no_text', count: 1, places: [] }])
  }
})

test('the converter process no longer loads the xlsx package', () => {
  const script = `const { convertFile } = await import(${JSON.stringify(INGEST_WORKER_PATH)}); const { markdown } = await convertFile(await Bun.file(process.argv[1]).bytes(), ${JSON.stringify(XLSX)}, '/nowhere'); console.log(JSON.stringify([markdown.length > 0, Object.keys(require.cache).filter((path) => /node_modules.xlsx/.test(path))]))`
  const run = (code: string) => Bun.spawnSync([process.execPath, '-e', code, join(FIXTURES, 'excel-blanks.xlsx')], { stderr: 'pipe' })
  expect(run(script).stdout.toString().trim()).toBe('[true,[]]')
  // the check itself sees the package when it is loaded
  expect(run(script.replace('console.log', "await import('xlsx'); console.log")).stdout.toString()).toMatch(/node_modules[\\/]+xlsx/)
})

test('the converter opens no network connection, whatever the page asks for', async () => {
  const asked: string[] = []
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => (asked.push(new URL(request.url).pathname), new Response('x')) })
  try {
    const at = `http://127.0.0.1:${server.port}`
    const page = `<html><head><base href="${at}/"><link rel="stylesheet" href="${at}/a.css"><meta http-equiv="refresh" content="0;url=${at}/b"><script src="${at}/c.js"></script><style>@import url(${at}/d.css)</style></head><body background="${at}/e.png"><img src="${at}/f.png" srcset="${at}/g.png 2x"><iframe src="${at}/h"></iframe><object data="${at}/i"></object><video src="${at}/j"></video><svg><image href="${at}/k"/></svg><p style="background:url(${at}/l)">Limit 14 days</p></body></html>`
    const command = [process.execPath, '--preload', join(import.meta.dir, 'converters', 'no-network.ts'), INGEST_WORKER_PATH]
    const extractor = processExtractor({ command, timeoutMs: 30_000, maxChars: 2_000_000, maxRssMb: 1_024 })
    expect((await extractor.extract(new TextEncoder().encode(page), 'text/html')).markdown).toBe('Limit 14 days')
    expect(asked).toEqual([])
  } finally {
    await server.stop(true)
  }
}, 40_000)
