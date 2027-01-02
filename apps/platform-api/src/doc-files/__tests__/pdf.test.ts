/**
 * PDF files (SGN-3.2): one case for every kind of block (`BLOCKS`: a new kind of the editor fails the type check until
 * it has one) by the structure a screen reader gets, ten made-up documents read back against their source, and what
 * stands around the text. Where veraPDF is there (`PDF_UA_TESTS`), the ten are checked for PDF/UA-1.
 */
import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acceptedTree, documentTree, headingsOfTree, inlineText, parseSpecMarkdown, type SpecDocumentKind, type TreeBlock, type TreeBlockType } from '@nexgile/spec-editor'
import type { DocFileComment, DocFileHead } from '../content.ts'
import { DiagramDrawer, type Diagram } from '../diagrams.ts'
import { NoFont } from '../fonts.ts'
import { textOfTree, type FileItem } from '../items.ts'
import { makePdf } from '../pdf.ts'
import { finishPdf, UnknownPdf } from '../pdf-finish.ts'
import { lookOfTemplate } from '../pdf-template.ts'
import { pictureOf } from '../pictures.ts'
import { fileWords, translator } from '../../specs/doc-files/words.ts'
import { elements, pdfFile, plainText, type PdfBookmark, type PdfElement, type PdfFile } from './pdf-files.ts'
import { GERMAN_STYLES, line, picture, PIXEL, templateFile } from './template-fixtures.ts'
import { TEN_DOCUMENTS } from './ten-documents.ts'

const HEAD: DocFileHead = {
  title: 'Checkout',
  subtitles: ['Shop', 'Version 3'],
  version: 'Version 3',
  state: 'Approved',
  project: 'Shop',
  date: '22 December 2026',
  label: null,
  language: 'en-US',
  words: fileWords(translator()),
  appendices: [],
}

interface Options extends Partial<Awaited<ReturnType<FileItem['parts']>>> {
  kind?: SpecDocumentKind
  head?: Partial<DocFileHead>
  /** Further documents, by title, each under the name of its spec. */
  more?: Record<string, string>
  template?: Uint8Array
}

const blocksOf = (markdown: string, kind: SpecDocumentKind = 'design') => documentTree(parseSpecMarkdown(markdown, kind).doc)

async function make(source: string | TreeBlock[], { kind, head, more, template, ...parts }: Options = {}) {
  const drawer = new DiagramDrawer()
  try {
    const item = (id: string, title: string, blocks: TreeBlock[], group: string | null): FileItem => ({
      id,
      group,
      title,
      revision: 3,
      line: null,
      blocks: async () => blocks,
      parts: async () => {
        const diagrams = new Map<string, Diagram>()
        for (const b of blocks) {
          const drawn = b.type === 'diagram' ? await drawer.draw(b.text) : null
          if (b.type === 'diagram' && drawn) diagrams.set(b.text, drawn)
        }
        return { comments: [], changes: null, pictures: new Map(), links: {}, videos: new Set<string>(), diagrams, ...(id === 'd0' ? parts : {}) }
      },
    })
    const first = item('d0', 'Design', typeof source === 'string' ? blocksOf(source, kind) : source, more ? 'Cart' : null)
    return await makePdf({ ...HEAD, ...head }, [first, ...Object.entries(more ?? {}).map(([title, markdown], i) => item(`d${i + 1}`, title, blocksOf(markdown), title))], template ?? null)
  } finally {
    drawer.close()
  }
}

type Made = PdfFile & { bytes: Uint8Array; headings: number; comments: number; body: PdfElement[] }

async function pdf(source: string | TreeBlock[], options: Options = {}): Promise<Made> {
  const made = await make(source, options)
  const file = await pdfFile(made.bytes)
  // the document itself: what comes after the title and the contents
  return { ...file, ...made, body: elements(file.pages.slice(1).flatMap((p) => p.tree)) }
}

const outline = (e: PdfElement): string => (e.children.length === 0 ? e.type : `${e.type}(${e.children.map(outline).join(' ')})`)
const of = (made: Made, type: string) => made.body.filter((e) => e.type === type)
const textsOf = (made: Made, type: string) => of(made, type).map((e) => e.text.trim())
/** Text without what a line's end, a page's end or a long word's break leaves in it; PDFium leaves out a hyphen there. */
const packed = (text: string) => plainText(text).replace(/[\s-]+/g, '')

/** What each kind of block becomes. A kind of the editor without a case here is a type error. */
const BLOCKS: Record<TreeBlockType, { markdown: string; kind?: SpecDocumentKind; check: (made: Made) => void }> = {
  heading: {
    markdown: '# One\n\n## Two\n\n###### Six',
    // no level is left out, as PDF/UA asks
    check: (made) => expect(['H1', 'H2', 'H3', 'H6'].map((type) => textsOf(made, type))).toEqual([['One'], ['Two'], ['Six'], []]),
  },
  paragraph: {
    markdown: 'A **bold** _italic_ ~~struck~~ ==marked== `code` [link](https://x.example/a?b=1&c=2)\\\nnext & <line> #let $x$ *y* \\\\ "z"',
    check: (made) => {
      expect(made.text).toMatch(/A bold italic struck marked code link\s+next & <line> #let \$x\$ y \\ "z"/)
      expect(textsOf(made, 'Link')).toEqual(['link'])
      expect(made.pages[1]!.links).toEqual(['https://x.example/a?b=1&c=2'])
    },
  },
  quote: { markdown: '> Said\n>\n> - a point', check: (made) => expect(outline(of(made, 'BlockQuote')[0]!)).toBe('BlockQuote(P L(LI(Lbl LBody(P))))') },
  list: {
    markdown: '3) three\n4) four\n   - inner\n\n- bullet',
    check: (made) => {
      expect(textsOf(made, 'Lbl')).toEqual(['3)', '4)', '•', '•'])
      expect(of(made, 'L').map(outline)[0]).toBe('L(LI(Lbl LBody(P)) LI(Lbl LBody(P)) L(LI(Lbl LBody(P))))')
    },
  },
  tasks: {
    markdown: '- [x] 1. Build\n  - Steps\n  - _Requirements: 1.1_\n  - [ ]* 1.1 Part\n- [-] 2. Now',
    kind: 'tasks',
    check: ({ text }) => expect(text).toMatch(/☒\s*1\. Build\s+•\s*Steps\s+Requirements: 1\.1\s+☐\s*1\.1 Part \(optional\)\s+☐\s*2\. Now \(in progress\)/),
  },
  rule: { markdown: 'a\n\n***\n\nb', check: (made) => expect(textsOf(made, 'P')).toEqual(['a', 'b']) },
  code: {
    markdown: '```ts\nif (a < b) {\n\treturn  "x" // #x\n}\n```',
    check: (made) => {
      expect(packed(of(made, 'Code')[0]!.text)).toBe('if(a<b){return"x"//#x}')
    },
  },
  diagram: {
    markdown: '```mermaid\nflowchart TD\n  A[Order] --> B[Pay]\n```\n\n```mermaid\nnonsense that is no diagram\n```',
    check: (made) => {
      expect(of(made, 'Figure').map((e) => e.alt)).toEqual(['Diagram: flowchart TD\n  A[Order] --> B[Pay]'])
      // one that cannot be drawn is there as its source
      expect(textsOf(made, 'Code')).toEqual(['nonsense that is no diagram'])
    },
  },
  design: {
    markdown: '```component\nname: BillingService\nresponsibility: Makes the invoices.\ninterfaces:\n  - POST /invoices\ndepends_on:\n  - Ledger\n```\n\n```model\nname: Invoice\nfields:\n  - name: id\n    type: uuid\n    note: The key\n```\n\n```integration\nname: Bank\npurpose: Pays out\n```\n\n```component\nname: [broken\n```',
    check: (made) => {
      for (const words of ['BillingService', 'Makes the invoices.', 'POST /invoices', 'Ledger', 'Invoice', 'uuid', 'The key', 'Bank', 'Pays out', 'name: [broken']) expect(made.text).toContain(words)
      expect(of(made, 'Table')).toHaveLength(3)
      expect(textsOf(made, 'TH').slice(0, 2)).toEqual(['Component', 'BillingService'])
    },
  },
  table: {
    markdown: '| Left | Right |\n| :-- | --: |\n| a **b** | 1 |\n| | 2 |',
    check: (made) => {
      expect(outline(of(made, 'THead')[0]!)).toMatch(/^THead\(TR\(TH.* TH.*\)\)$/)
      expect(textsOf(made, 'TH')).toEqual(['Left', 'Right'])
      // PDFium answers no element without words on the page: the empty cell
      expect(textsOf(made, 'TD')).toEqual(['a b', '1', '2'])
    },
  },
  embed: { markdown: '[Checkout flow](/api/v1/orgs/x/attachments/y){embed}', check: ({ text }) => expect(text).toContain('Prototype: Checkout flow') },
  raw: { markdown: '<div align="center">as it is</div>', check: (made) => expect(textsOf(made, 'Code')).toEqual(['<div align="center">as it is</div>']) },
}

describe('every kind of block', () => {
  for (const [type, { markdown, kind, check }] of Object.entries(BLOCKS)) {
    test(type, async () => {
      expect(blocksOf(markdown, kind).map((b) => b.type)).toContain(type as TreeBlockType)
      check(await pdf(markdown, kind ? { kind } : {}))
    })
  }

  // SCP-10: such a list is kept line by line
  test('criteria with a mark keep their numbers', async () => {
    const { text } = await pdf('1. THE shop SHALL refund it\n   _Variants: DE_\n2. THE shop SHALL answer\n1000. THE shop SHALL end', { kind: 'requirements' })
    expect(text).toMatch(/1\.\s*THE shop SHALL refund it\s+Variants: DE\s+2\.\s*THE shop SHALL answer\s+1000\.\s*THE shop SHALL end/)
  })
})

/** The words of a document that have to be in its file: all but the source of a diagram that is drawn, and of the tables of design blocks. */
const wordsOf = (blocks: readonly TreeBlock[]) =>
  plainText(textOfTree(blocks.filter((b) => b.type !== 'diagram' && b.type !== 'design')))
    .split(/\s+/)
    // a sign beside letters that run from the right may be read back on their other side
    .map((word) => (/\p{Script=Arabic}/u.test(word) ? word.replace(/[^\p{L}\p{M}]+$/u, '') : word))
    .filter(Boolean)

/** Every kind of block in one document, each text with a place of its own. */
const everyBlock = (): TreeBlock[] => {
  let place = 0
  return JSON.parse(JSON.stringify(Object.values(BLOCKS).flatMap(({ markdown, kind }) => blocksOf(markdown, kind))), (key, value: unknown) => (key === 'place' ? place++ : value)) as TreeBlock[]
}

/** The bookmarks as Markdown would write them. */
const flat = (bookmarks: readonly PdfBookmark[], level = 1): { title: string; level: number; page: number }[] => bookmarks.flatMap(({ title, page, children }) => [{ title, level, page }, ...flat(children, level + 1)])

/** Each document is made once, for the tests of its words and the check for PDF/UA. */
const ten = new Map<string, ReturnType<typeof make>>()
const madeUp = (d: (typeof TEN_DOCUMENTS)[number]) => ten.get(d.name) ?? ten.set(d.name, make(d.markdown, { kind: d.kind, head: { title: d.name, language: d.language } })).get(d.name)!

describe('ten documents', () => {
  for (const d of TEN_DOCUMENTS) {
    test(d.name, async () => {
      const { bytes, headings } = await madeUp(d)
      const file = await pdfFile(bytes)
      const blocks = blocksOf(d.markdown, d.kind)
      const found = packed(file.text)
      // each word whole, as a search finds it
      expect(wordsOf(blocks).filter((word) => !found.includes(packed(word)))).toEqual([])
      // and a line in the order it is read
      if (d.language === 'ar-SA') expect(file.text).toContain('يستطيع العميل الدفع بالبطاقة في المتجر، ويجب على النظام حفظ الفاتورة لمدة عشر سنوات.')
      if (d.name === 'German') expect(file.text.replace(/\s+/g, ' ')).toContain('WENN der Betrag über 1.000 € liegt, DANN MUSS das System nach der PIN fragen.')
      if (d.name === 'Japanese') expect(found).toContain('お客様は店舗でカードを使って支払うことができます。システムは請求書を十年間保存しなければなりません。')
      expect([file.tagged, file.language]).toEqual([true, d.language])

      const own = headingsOfTree(blocks).filter((h) => inlineText(h.inline).trim())
      const marks = flat(file.bookmarks)
      expect(marks.map((m) => packed(m.title))).toEqual(own.map((h) => packed(inlineText(h.inline))))
      expect(headings).toBeGreaterThanOrEqual(own.length)
      for (const [i, { level, page }] of marks.entries()) {
        expect(level).toBeLessThanOrEqual((marks[i - 1]?.level ?? 0) + 1)
        expect(page).toBeGreaterThan(1)
      }
      // the contents have a link to the page of every heading
      const contents = file.pages.slice(0, Math.min(...marks.map((m) => m.page)) - 1)
      expect([...new Set(contents.flatMap((p) => p.links))]).toEqual([...new Set(marks.map((m) => m.page))])
    }, 30_000)
  }

  test('a hundred pages take less than thirty seconds', async () => {
    const long = TEN_DOCUMENTS.find((d) => d.name === 'A hundred pages')!
    const started = performance.now()
    const { bytes } = await make(long.markdown)
    expect(performance.now() - started).toBeLessThan(30_000)
    expect((await pdfFile(bytes)).pages.length).toBeGreaterThanOrEqual(100)
  }, 60_000)

  // needs Docker, so only where it is asked for: cloud-ci's unit job does (PDF_UA_TESTS=required)
  test.skipIf(process.env.PDF_UA_TESTS !== 'required')(
    'follow PDF/UA-1, by veraPDF',
    async () => {
      const folder = await mkdtemp(join(tmpdir(), 'pdf-ua-'))
      try {
        for (const [i, d] of TEN_DOCUMENTS.entries()) await Bun.write(join(folder, `${i}.pdf`), (await madeUp(d)).bytes)
        await Bun.write(join(folder, 'all.pdf'), (await make(everyBlock(), EVERYTHING)).bytes)
        await Bun.$`chmod -R a+rX ${folder}`
        // the network is off: the file is all it needs
        const names = [...TEN_DOCUMENTS.keys(), 'all'].map((name) => `/data/${name}.pdf`)
        const child = Bun.spawn(['docker', 'run', '--rm', '--network', 'none', '-v', `${folder}:/data:ro`, VERAPDF, '--flavour', 'ua1', '--format', 'text', ...names], { stdout: 'pipe', stderr: 'pipe' })
        const said = await new Response(child.stdout).text()
        expect(said.trim().split('\n').map((l) => l.split(' ').slice(0, 2).join(' ')).sort()).toEqual(names.map((name) => `PASS ${name}`).sort())
      } finally {
        await rm(folder, { recursive: true, force: true })
      }
    },
    180_000,
  )
})

const VERAPDF = 'verapdf/cli@sha256:63368707c56282f201d51c04b6697e0f25ba80fae48a855955cecb31512f2d88'

const entry = (author: string, text: string) => ({ author, at: '2026-12-20T10:00:00Z', when: '20 December 2026', text })
/** Comments, a template with a logo, and appendices, for the check of a file that has everything. */
const EVERYTHING: Options = {
  comments: [{ place: 0, from: 0, to: 2, entries: [entry('Mia', 'Which one?'), entry('Bob', 'هذا')] }, { place: null, from: null, to: null, entries: [entry('Eve', 'On all of it')] }],
  template: templateFile({ header: `${picture('rId9')}${line('Acme')}`, footer: line('Internal', 'Fuzeile'), relationships: [['rId9', 'image', 'media/logo.png']], parts: { 'word/media/logo.png': PIXEL } }),
  head: { appendices: [{ title: 'Approvals', groups: [{ title: 'Checkout', columns: ['Phase', 'Person'], rows: [['Design', 'Mia & Co']], empty: 'none' }, { title: 'Refunds', columns: ['Phase'], rows: [], empty: 'Nobody yet.' }] }] },
}

describe('around the text', () => {
  test('the file has a title that its window shows, a language, a header with a page number that no reader reads out, and names its documents', async () => {
    const made = await pdf('Hello', { head: { title: 'Kasse (neu) & "alt" ✓', language: 'de-DE' } })
    expect(made.language).toBe('de-DE')
    expect(made.stored).toContain('/DisplayDocTitle true')
    expect(made.stored).toContain('<pdfuaid:part>1</pdfuaid:part>')
    expect(made.stored).toContain('<pdfx:nexgile.document.1>d0 revision=3</pdfx:nexgile.document.1>')
    expect(Buffer.from(made.stored, 'latin1').toString('utf8')).toContain('<rdf:li xml:lang="x-default">Kasse (neu) &amp; &quot;alt&quot; ✓</rdf:li>')
    expect(made.pages.map((p) => p.outside.includes(`Page ${made.pages.indexOf(p) + 1} of 2`))).toEqual([true, true])
    expect(made.body.map((e) => e.text).join(' ')).not.toContain('Page 2')
    // no program runs when it is opened, and it takes nothing from elsewhere
    expect(made.stored).not.toMatch(/\/(?:JavaScript|JS|Launch|EmbeddedFile|OpenAction|GoToR|SubmitForm)\b/)
  })

  test('the same content makes the same file', async () => {
    const [a, b] = [await make(everyBlock(), EVERYTHING), await make(everyBlock(), EVERYTHING)]
    expect(Bun.SHA256.hash(a.bytes, 'hex')).toBe(Bun.SHA256.hash(b.bytes, 'hex'))
  })

  test('links lead to a heading, to another document of the file, to an address, or nowhere; specs of a set are bookmarks above their documents', async () => {
    const markdown = '[here](#rate-limits) [there](pay.md) [out](https://x.example/) [app](design.md) [code](src/a.ts#L3) [script](javascript:alert(1)) [mail](mailto:a@x.example)\n\n## Rate limits'
    const made = await pdf(markdown, { links: { 'pay.md': 'document:d1', 'design.md': 'https://app.example/o/a/specs/B/s/c/design' }, more: { Pay: 'x', Ledger: '# Ledger book\n\n## Rows' } })
    expect(made.pages[1]!.links).toEqual([2, 3, 'https://x.example/', 'https://app.example/o/a/specs/B/s/c/design', 'mailto:a@x.example'])
    expect(made.text).toContain('code')
    expect(flat(made.bookmarks)).toEqual([
      { title: 'Cart', level: 1, page: 2 },
      { title: 'Design', level: 2, page: 2 },
      { title: 'Rate limits', level: 3, page: 2 },
      { title: 'Pay', level: 1, page: 3 },
      { title: 'Pay', level: 2, page: 3 },
      { title: 'Ledger', level: 1, page: 4 },
      { title: 'Ledger book', level: 2, page: 4 },
      { title: 'Rows', level: 3, page: 4 },
    ])
  })

  test('DOC-7: folders are bookmarks above what is in them, with their line on the page', async () => {
    const item = (id: string, more: Partial<FileItem>): FileItem => ({ id, group: null, title: id, revision: 1, line: null, blocks: async () => blocksOf('text'), parts: async () => ({ comments: [], changes: null, pictures: new Map(), diagrams: new Map(), links: {}, videos: new Set<string>() }), ...more })
    const made = await makePdf(HEAD, [
      item('Overview', { chapters: [{ level: 1, text: '1 Product', about: 'What it is for.' }], shift: 1 }),
      item('Requirements', { group: '1.1.1 Checkout', chapters: [{ level: 2, text: '1.1 Selling', about: null }], shift: 3 }),
      item('Notes', { chapters: [], shift: 0 }),
    ], null)
    const file = await pdfFile(made.bytes)
    expect(flat(file.bookmarks)).toEqual([
      { title: '1 Product', level: 1, page: 2 },
      { title: 'Overview', level: 2, page: 2 },
      { title: '1.1 Selling', level: 2, page: 3 },
      { title: '1.1.1 Checkout', level: 3, page: 3 },
      { title: 'Requirements', level: 4, page: 3 },
      { title: 'Notes', level: 1, page: 4 },
    ])
    expect(file.text).toContain('What it is for.')
  })

  test('each part is in its language, and signs of no direction are where they belong', async () => {
    const made = await pdf('## العربية\n\nمرحبا بالعالم version 2 للنص.\n\nこれは日本語の段落です。\n\nEnglish with العربية inside.')
    expect(made.body.filter((e) => e.language).map((e) => [e.type, e.language])).toEqual(expect.arrayContaining([['H2', 'ar'], ['P', 'ar'], ['P', 'ja']]))
    // where the file's own language runs from the left, PDFium reads the words of an Arabic line from the left too
    expect(made.text).toContain('بالعالم مرحبا')
    expect(made.text).toContain('English with العربية inside.')
    expect((await pdf('مرحبا بالعالم version 2 للنص.', { head: { language: 'ar-SA' } })).text).toContain('مرحبا بالعالم 2 version للنص.')
  })

  test('letters no font has refuse the file; signs no font has are a box, and what is not seen is left out', async () => {
    expect(await make('สวัสดี').catch((err: unknown) => err)).toBeInstanceOf(NoFont)
    expect(await make('x', { head: { title: 'שלום' } }).catch((err: unknown) => err)).toBeInstanceOf(NoFont)
    const made = await pdf([{ type: 'paragraph', place: 0, inline: [{ type: 'text', text: 'a\u0000b\u0007c\ud800d \u{1d200} soft\u00adhyphen 🛡️' }] }])
    expect(made.text).toMatch(/abc\ufffdd □ soft\u00adhyphen 🛡/)
  })

  test('Chinese has its own characters, which Japanese writes otherwise or not at all, in the title, a heading, the text and a table', async () => {
    const made = await make('# 取消未付款订单\n\n系统在三十分钟后关闭订单，并退回优惠券。\n\n| 状态 | 说明 |\n| --- | --- |\n| 已关闭 | 订单超时，買家未付款 |\n', { head: { title: '取消未付款订单' } })
    const { text } = await pdfFile(made.bytes)
    // the reader gives a wide comma as a plain one
    for (const words of ['取消未付款订单', '系统在三十分钟后关闭订单,并退回优惠券。', '状态', '已关闭', '订单超时,買家未付款']) expect(text).toContain(words)
    expect(text).not.toContain('□')
  })

  test('the appendices are tables under headings, with a line where there is nothing', async () => {
    const made = await pdf('x', { head: EVERYTHING.head! })
    expect(textsOf(made, 'TH').concat(textsOf(made, 'TD'))).toEqual(['Phase', 'Person', 'Design', 'Mia & Co'])
    expect(textsOf(made, 'P').at(-1)).toBe('Nobody yet.')
    expect(flat(made.bookmarks).map((m) => m.title)).toEqual(['Design', 'Approvals', 'Checkout', 'Refunds'])
  })

  test('an empty document still makes a file, and takes the comments on it', async () => {
    const made = await pdf('', { comments: [{ place: null, from: null, to: null, entries: [entry('Mia', 'Why is it empty?')] }] })
    expect(made.comments).toBe(1)
    expect(made.text).toContain('Why is it empty?')
  })
})

describe('tables and pictures', () => {
  const wide = (columns: number, cell: (i: number) => string) => `Before\n\n| ${Array.from({ length: columns }, (_, i) => `Column ${i + 1}`).join(' | ')} |\n|${' --- |'.repeat(columns)}\n| ${Array.from({ length: columns }, (_, i) => cell(i)).join(' | ')} |\n\nAfter`

  test('QAL-2: a reference to a file of the code is the name of the file, in text, bold, a table and beside words; a code span keeps what it says', async () => {
    const text = (await pdf('Error log: #[[file:cobol/ERRLOG01.cbl]]. Takes the area.\n\n**#[[folder:acme/api//src/orders#L10-L20]]** and #[[file:app/[slug]/page.tsx]]#[[file:b.ts]]\n\n| File |\n| --- |\n| #[[file:jcl/NIGHTPOL.jcl]] |\n\nWritten as `#[[file:x.ts]]`, and #[[file:]] is none.')).pages.map((page) => plainText(page.text)).join('\n').replace(/\s+/g, ' ')
    for (const words of ['Error log: cobol/ERRLOG01.cbl. Takes the area.', 'acme/api/src/orders#L10-L20', 'app/[slug]/page.tsx', 'jcl/NIGHTPOL.jcl', 'Written as #[[file:x.ts]], and #[[file:]] is none.']) expect(text).toContain(words)
    expect(text.match(/#\[\[/g)).toHaveLength(2)
  })

  test('a key in the font of code that fits its line is one piece when it is copied; a longer one is broken, not cut off', async () => {
    const key = (length: number) => 'a1b2c3d4e5'.repeat(20).slice(0, length)
    // as it is copied, with what nobody sees
    const raw = async (markdown: string) => (await pdf(markdown)).pages.map((page) => page.text).join('\n')
    expect(await raw(`The key \`${key(80)}\``)).toContain(key(80))
    expect(await raw(`| Key | Of |\n| --- | --- |\n| \`${key(64)}\` | A file |`)).toContain(key(64))
    const long = await raw(`The key \`${key(150)}\``)
    expect(long).not.toContain(key(150))
    expect(plainText(long).replace(/\s+/g, '')).toContain(key(150))
  })

  test('a table that fits stays upright; a wide one gets a page on its side, and one wider than that a wider page', async () => {
    const shapes = async (columns: number, cell: (i: number) => string) => (await pdf(wide(columns, cell))).pages.slice(1).map(({ width, height }) => [Math.round(width), Math.round(height)])
    expect(await shapes(3, (i) => `Value ${i}`)).toEqual([[595, 842]])
    expect(await shapes(11, (i) => `Donaudampf ${i}`)).toEqual([[595, 842], [842, 595], [595, 842]])
    const [, [width] = []] = await shapes(30, (i) => `Donaudampfschiff ${i}`)
    // no word in a cell is broken
    expect(width).toBeGreaterThan(30 * 70)
  })

  test('a picture is at most as large as the page, has its words, and one that is not there is named', async () => {
    const pixel = (await pictureOf(PIXEL))!
    const made = await pdf('![A red wall](/a.png) ![two](/a.png)\n\n![Far away](https://elsewhere.example/b.png)', { pictures: new Map([['/a.png', { ...pixel, width: 9000, height: 4500 }]]) })
    expect(of(made, 'Figure').map((e) => e.alt)).toEqual(['A red wall', 'two'])
    // it is there once, with what of it is see-through
    expect(made.stored.match(/\/Subtype \/Image/g)).toHaveLength(2)
    expect(made.text).toContain('[Picture: Far away]')
  })

  test('a picture whose file ends too early is none: the PDF is made, and names it', async () => {
    const whole = await new Bun.Image(PIXEL).resize(300, 200, { fit: 'fill' }).png().bytes()
    expect(await pictureOf(whole)).toMatchObject({ width: 300, height: 200 })
    const photo = await new Bun.Image(whole).jpeg().bytes()
    expect(await pictureOf(photo)).toMatchObject({ extension: 'jpeg' })
    // it still says its size
    const cut = whole.subarray(0, 60)
    expect(await new Bun.Image(cut).metadata()).toMatchObject({ width: 300, height: 200 })
    expect(await pictureOf(cut)).toBeNull()
    // a photo that lacks its end is read as far as it goes, by the PDF too
    const made = await pdf('![A photo](/b.jpg)', { pictures: new Map([['/b.jpg', (await pictureOf(photo.subarray(0, photo.length - 40)))!]]) })
    expect(of(made, 'Figure').map((e) => e.alt)).toEqual(['A photo'])
  })

  test('a picture in a heading is in the text once, and in the contents by its words', async () => {
    const pixel = (await pictureOf(PIXEL))!
    const made = await pdf('# Orders ![订单截图](/a.png) today\n\nText.', { pictures: new Map([['/a.png', { ...pixel, width: 9000, height: 4500 }]]) })
    expect(of(made, 'Figure').map((e) => e.alt)).toEqual(['订单截图'])
    expect(made.pages[0]!.text).toMatch(/Orders\s*订单截图\s*today/)
  })
})

describe('comments and suggestions', () => {
  const comment = (place: number | null, from: number | null, to: number | null, ...entries: ReturnType<typeof entry>[]): DocFileComment => ({ place, from, to, entries })

  test('comments are numbered at their words and listed at the end with their answers, with links both ways', async () => {
    const made = await pdf('The shop takes cards.\n\nAnd cash.', {
      comments: [comment(0, 4, 8, entry('Mia', 'Which?\nThis one?'), entry('Bob', 'That one')), { ...comment(0, 9, 3, entry('Eve', 'Both')), endPlace: 1 }, comment(null, null, null, entry('Mia', 'All of it'))],
    })
    expect(made.comments).toBe(4)
    expect(made.pages[1]!.text.replace(/\s+/g, ' ')).toContain('The shop[1] takes cards.[3] And[2] cash.')
    expect(made.pages[1]!.links.filter((to) => to === 3)).toHaveLength(3)
    expect(made.pages[2]!.links).toEqual([2, 2, 2])
    expect(made.pages[2]!.text.replace(/\s+/g, ' ')).toMatch(/Comments.*\[1\] shop.*Mia · 20 December 2026 Which\? This one\? Bob · 20 December 2026 That one.*\[2\] takes cards\..*Eve.*Both.*\[3\] Design.*All of it/)
    expect(flat(made.bookmarks).map((m) => m.title)).toEqual(['Design', 'Comments'])
  })

  test('the day stands behind a name in Arabic, as behind any other (#2509)', async () => {
    const made = await pdf('The shop takes cards.', { comments: [comment(null, null, null, entry('كريم', 'All of it'))] })
    const { boxes } = made.pages[2]!
    const [name, day] = ['كريم', ' · 20 December 2026'].map((words) => boxes.find((box) => box.words?.trimEnd() === words))
    expect(day!.left).toBeGreaterThanOrEqual(name!.right)
  })

  for (const inside of ['itself', 'a quote', 'a list'] as const) {
    test(`none is lost in any kind of block, in ${inside}`, async () => {
      for (const [type, { markdown, kind }] of Object.entries(BLOCKS)) {
        // a task list stands in nothing else
        if (kind && inside !== 'itself') continue
        const source = inside === 'itself' ? markdown : inside === 'a quote' ? `> ${markdown.replaceAll('\n', '\n> ')}` : `- ${markdown.replaceAll('\n', '\n  ')}`
        const made = await pdf(source, { comments: [comment(0, 0, 1, entry('Mia', `On ${type}`)), comment(999, 0, 1, entry('Mia', 'Beyond the end'))], ...(kind ? { kind } : {}) })
        const last = made.pages.at(-1)!
        expect([type, last.text.includes(`On ${type}`), last.text.includes('Beyond the end')]).toEqual([type, true, true])
        // both numbers stand in the text and lead there
        expect([type, made.pages.slice(1, -1).flatMap((p) => p.links).filter((to) => to === made.pages.length).length]).toEqual([type, 2])
      }
    }, 30_000)
  }

  test('the head of a long table is on each of its pages, unless it has a comment or a link, which a reader could not follow there', async () => {
    const rows = Array.from({ length: 120 }, (_, i) => `| ${i} | row |`).join('\n')
    const heads = async (head: string, comments: DocFileComment[] = []) => {
      const made = await pdf(`| Number | ${head} |\n| --- | --- |\n${rows}`, { comments })
      expect(made.pages.length).toBeGreaterThan(3)
      return made.pages.filter((p) => /Number\S* What/.test(p.text)).length
    }
    expect(await heads('What')).toBeGreaterThan(2)
    expect(await heads('[What](https://x.example)')).toBe(1)
    expect(await heads('What', [comment(0, 0, 6, entry('Mia', 'Which one?'))])).toBe(1)
  })

  const blocks = documentTree({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Pay ' }, { type: 'text', text: 'soon', marks: [{ type: 'suggestionDelete', attrs: { suggestionId: 's2' } }] }, { type: 'text', text: 'now', marks: [{ type: 'suggestionInsert', attrs: { suggestionId: 's1' } }] }] },
      { type: 'paragraph', attrs: { suggestion: 'insert:s3' }, content: [{ type: 'text', text: 'A new paragraph' }] },
      { type: 'specCodeBlock', attrs: { suggestion: 'delete:s4' }, content: [{ type: 'text', text: 'old code' }] },
    ],
  })
  const by = (author: string) => ({ author, at: '2026-12-20T10:00:00Z' })

  test('suggestions are shown with who made them, and are left out of the accepted text', async () => {
    const made = await pdf(blocks, { changes: { s1: by('Mia'), s2: by('Bob'), s3: by('Mia'), s4: by('Bob') } })
    expect(made.pages[0]!.text.replace(/\s+/g, ' ')).toContain('Suggestions: added text · deleted text · Bob, Mia')
    expect(made.text).toContain('Pay soonnow')
    // the words a comment is about, in the list of comments: as the text says it now
    const noted = await pdf(blocks, { changes: { s1: by('Mia'), s2: by('Bob'), s3: by('Mia'), s4: by('Bob') }, comments: [comment(0, null, null, entry('Eve', 'When?')), comment(0, 8, 11, entry('Eve', 'Now?'))] })
    expect(noted.pages.at(-1)!.text.replace(/\s+/g, ' ')).toMatch(/\[1\] Pay soon Eve.*\[2\] now Eve/)
    const accepted = await pdf(acceptedTree(blocks))
    expect(accepted.text).toContain('Pay soon')
    expect(accepted.text).not.toMatch(/now|A new paragraph|Suggestions/)
  })
})

describe("an organisation's Word template", () => {
  test('gives its page, its colours, and the words, numbers and logo of its header and footer', async () => {
    const field = (name: string) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${name} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>7</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`
    const template = templateFile({
      styles: GERMAN_STYLES,
      header: `${picture('rId9')}${line('{{title}} for Acme')}`,
      footer: `<w:p><w:r><w:t>Internal</w:t></w:r><w:r><w:tab/></w:r><w:r><w:tab/></w:r><w:r><w:t xml:space="preserve">Sheet </w:t></w:r>${field('PAGE')}<w:r><w:t xml:space="preserve"> / </w:t></w:r>${field('NUMPAGES')}</w:p>`,
      relationships: [['rId9', 'image', 'media/logo.png']],
      parts: { 'word/media/logo.png': PIXEL },
    })
    const made = await pdf('# Design\n\ntext', { template })
    expect(made.pages.map(({ width, height }) => [Math.round(width), Math.round(height)])).toEqual([[612, 792], [612, 792]])
    expect(made.pages[1]!.outside).toMatch(/for Acme/)
    expect(made.pages[1]!.text.replace(/\s+/g, ' ')).toMatch(/Internal Sheet 2 \/ 2/)
    expect(made.stored.match(/\/Subtype \/Image/g)).toHaveLength(2)
    expect(await lookOfTemplate(HEAD, template, () => '/a.png')).toMatchObject({ ink: '1f2937', headingColour: 'aa0000', header: [[[{ type: 'picture', file: '/a.png' }], [], []], [[{ type: 'text' }, { type: 'text', text: 'Checkout' }, { type: 'text', text: ' for Acme' }], [], []]] })
  })
})

describe('words beside a logo in the header', () => {
  const tab = '<w:r><w:tab/></w:r>'
  const words = '<w:r><w:t>{{title}}</w:t></w:r>'
  /** The first page's logo and words of a header whose line has both. */
  const header = async (title: string, runs: (logo: string) => string) => {
    const logo = /<w:r>.*<\/w:r>/s.exec(picture('rId9'))![0].replaceAll('cx="360000"', 'cx="1440000"')
    const template = templateFile({ styles: GERMAN_STYLES, header: `<w:p>${runs(logo)}</w:p>`, relationships: [['rId9', 'image', 'media/logo.png']], parts: { 'word/media/logo.png': PIXEL } })
    const { boxes, width } = (await pdf('# Design\n\ntext', { template, head: { title } })).pages[0]!
    const drawn = boxes.find((b) => b.words === null)!
    const said = boxes.filter((b) => b.words?.trim() && b.bottom > drawn.bottom - 6)
    return { logo: drawn, left: Math.min(...said.map((b) => b.left)), right: Math.max(...said.map((b) => b.right)), width }
  }
  const LONG = 'Country rules that every registry of the alliance has to follow from now on: Requirements'

  test('stand in the middle of the page where they fit, and never on the logo', async () => {
    const short = await header('Design', (logo) => logo + tab + words)
    expect((short.left + short.right) / 2).toBeCloseTo((short.logo.left + (short.width - short.logo.left)) / 2, 0)
    const long = await header(LONG, (logo) => logo + tab + words)
    expect(long.logo.right - long.logo.left).toBeGreaterThan(100)
    expect(long.left).toBeGreaterThan(long.logo.right)
    expect(long.right).toBeLessThan(long.width - 30)
  })

  test('at the right keep clear of a logo at the left, and words at the left of one at the right', async () => {
    const right = await header(LONG, (logo) => logo + tab + tab + words)
    expect(right.left).toBeGreaterThan(right.logo.right)
    const left = await header(LONG, (logo) => words + tab + tab + logo)
    expect(left.right).toBeLessThan(left.logo.left)
  })
})

test('a logo higher than the margin stands whole on the page, and the text begins under it', async () => {
  // the picture is as high as it is wide: four centimetres, in a margin of two and a half
  const logo = picture('rId9').replaceAll('360000', '1440000')
  const template = templateFile({ styles: GERMAN_STYLES, header: logo, footer: logo, relationships: [['rId9', 'image', 'media/logo.png']], parts: { 'word/media/logo.png': PIXEL } })
  const { boxes, height } = (await pdf(`# Design\n\n${'text\n\n'.repeat(80)}`, { template })).pages[2]!
  const [foot, head] = boxes.filter((b) => b.words === null).sort((a, b) => a.bottom - b.bottom) as [(typeof boxes)[number], (typeof boxes)[number]]
  const words = boxes.filter((b) => b.words?.trim())
  expect(words.length).toBeGreaterThan(5)
  expect(head.top).toBeLessThanOrEqual(height)
  expect(Math.max(...words.map((b) => b.top))).toBeLessThan(head.bottom)
  expect(foot.bottom).toBeGreaterThanOrEqual(0)
  expect(Math.min(...words.map((b) => b.bottom))).toBeGreaterThan(foot.top)
  // an ordinary header leaves the template's own margins as they are
  const plain = await lookOfTemplate(HEAD, templateFile({ styles: GERMAN_STYLES, header: line('Acme') }), () => '/a.png')
  expect(plain.headerGap).toBeUndefined()
  expect(plain.page.margins.top).toBe(1440)
})

describe('what is added to the file at its end', () => {
  test('a catalog that names thousands of headings is read whole', async () => {
    const made = await pdf(Array.from({ length: 1500 }, (_, i) => `# Heading number ${i}`).join('\n\n'), { head: { appendices: [] } })
    expect(made.bookmarks).toHaveLength(1500)
    expect(made.stored).toContain('/DisplayDocTitle true')
  }, 60_000)

  test('a file that is not as Typst writes it is refused, not broken', () => {
    const properties = { title: 'T', subject: 'S', language: 'en', custom: {} }
    expect(() => finishPdf(Buffer.from('%PDF-1.7\nhello'), properties)).toThrow(UnknownPdf)
  })
})
