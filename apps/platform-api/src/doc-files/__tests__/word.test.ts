/**
 * Word files (SGN-3): one case for every kind of block (`BLOCKS`: a new kind of the editor fails the type check until it
 * has one), read back with mammoth and from the XML; then what stands around them: the contents, comments, tracked
 * changes, tables wider than the page, pictures, links, right-to-left text, and that nothing is loaded from outside.
 */
import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { acceptedTree, documentTree, parseSpecMarkdown, type SpecDocumentKind, type TreeBlock, type TreeBlockType } from '@nexgile/spec-editor'
import mammoth from 'mammoth'
import { attribute, descendants, parseXml } from '@nexgile/file-readers/xml'
import { ZipWriter } from '@nexgile/file-readers/zip-parts'
import type { DocFileComment, DocFileHead } from '../content.ts'
import { DiagramDrawer } from '../diagrams.ts'
import { pictureOf } from '../pictures.ts'
import type { FileItem } from '../items.ts'
import { makeWord } from '../word.ts'
import { fileWords, languageTag, translator } from '../../specs/doc-files/words.ts'
import { PIXEL } from './template-fixtures.ts'
import { wordFile, zipMarks } from './word-files.ts'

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
  /** Further documents, by title. */
  more?: Record<string, string>
}

const blocksOf = (markdown: string, kind: SpecDocumentKind = 'design') => documentTree(parseSpecMarkdown(markdown, kind).doc)

async function word(source: string | TreeBlock[], { kind, head, more = {}, ...parts }: Options = {}) {
  const drawer = new DiagramDrawer()
  try {
    const item = (id: string, title: string, blocks: TreeBlock[]): FileItem => ({
      id,
      group: null,
      title,
      revision: 3,
      line: null,
      blocks: async () => blocks,
      parts: async () => {
        const diagrams = new Map()
        for (const b of blocks) if (b.type === 'diagram') diagrams.set(b.text, await drawer.draw(b.text))
        return { comments: [], changes: null, pictures: new Map(), links: {}, videos: new Set<string>(), diagrams: new Map([...diagrams].filter(([, d]) => d)), ...(id === 'd0' ? parts : {}) }
      },
    })
    const items = [item('d0', 'Design', typeof source === 'string' ? blocksOf(source, kind) : source), ...Object.entries(more).map(([title, markdown], i) => item(`d${i + 1}`, title, blocksOf(markdown)))]
    const made = await makeWord({ ...HEAD, ...head }, items, null)
    const html = (await mammoth.convertToHtml({ buffer: Buffer.from(made.bytes) }, { convertImage: mammoth.images.imgElement(async () => ({ src: 'x' })) })).value
    return { ...made, file: wordFile(made.bytes), html }
  } finally {
    drawer.close()
  }
}

type Made = Awaited<ReturnType<typeof word>>

/** What each kind of block becomes. A kind of the editor without a case here is a type error. */
const BLOCKS: Record<TreeBlockType, { markdown: string; kind?: SpecDocumentKind; check: (made: Made) => void }> = {
  heading: {
    markdown: '# One\n\n## Two\n\n###### Six',
    check: ({ html, file }) => {
      expect(html).toMatch(/<h1>.*One<\/h1>.*<h2>.*Two<\/h2>.*<h6>.*Six<\/h6>/s)
      expect(file.xml('word/document.xml')).toContain('<w:pStyle w:val="Heading6"/>')
    },
  },
  paragraph: {
    markdown: 'A **bold** _italic_ ~~struck~~ ==marked== `code` [link](https://x.example/a?b=1&c=2)\\\nnext & <line>',
    check: ({ html, file }) => {
      expect(html).toContain('<strong>bold</strong>')
      expect(html).toContain('<em>italic</em>')
      expect(html).toContain('<s>struck</s>')
      expect(html).toContain('<a href="https://x.example/a?b=1&amp;c=2">link</a><br />next &amp; &lt;line&gt;')
      const xml = file.xml('word/document.xml')
      expect(xml).toMatch(/<w:highlight w:val="yellow"\/>(?:(?!<\/w:r>).)*marked/)
      expect(xml).toMatch(/<w:rStyle w:val="NexgileCodeText"\/>(?:(?!<\/w:r>).)*code/)
    },
  },
  quote: { markdown: '> Said\n>\n> - a point', check: ({ file }) => expect(file.xml('word/document.xml')).toMatch(/<w:pStyle w:val="Quote"\/>(?:(?!<\/w:p>).)*Said/) },
  list: {
    markdown: '3) three\n4) four\n   - inner\n\n- bullet',
    check: ({ html, file }) => {
      expect(html).toMatch(/<ol><li>.*three<\/li><li>.*four<ul><li>.*inner<\/li><\/ul><\/li><\/ol>.*<ul>/s)
      expect(file.xml('word/numbering.xml')).toMatch(/<w:start(?:Override)? w:val="3"\/>/)
      expect(file.xml('word/numbering.xml')).toContain('w:val="%1)"')
    },
  },
  tasks: {
    markdown: '- [x] 1. Build\n  - Steps\n  - _Requirements: 1.1_\n  - [ ]* 1.1 Part\n- [-] 2. Now',
    kind: 'tasks',
    check: ({ file }) => {
      expect(file.paragraphs.filter((p) => /Build|Steps|Requirements|Part|Now/.test(p))).toEqual(['☒1. Build', '•Steps', 'Requirements: 1.1', '☐1.1 Part (optional)', '☐2. Now (in progress)'])
    },
  },
  rule: { markdown: 'a\n\n***\n\nb', check: ({ file }) => expect(file.xml('word/document.xml')).toMatch(/<w:pBdr><w:bottom /) },
  code: {
    markdown: '```ts\nif (a < b) {\n\treturn  "x"\n}\n```',
    check: ({ file }) => {
      const xml = file.xml('word/document.xml')
      expect(xml).toMatch(/<w:pStyle w:val="NexgileCode"\/>/)
      expect(xml).toContain('if (a &lt; b) {')
      expect(xml).toMatch(/return {2}"x"|return {2}&quot;x&quot;/)
    },
  },
  diagram: {
    markdown: '```mermaid\nflowchart TD\n  A[Order] --> B[Pay]\n```\n\n```mermaid\nnonsense that is no diagram\n```',
    check: ({ file }) => {
      expect(file.names.filter((name) => /^word\/media\/.*\.png$/.test(name))).toHaveLength(1)
      expect(file.xml('word/document.xml')).toContain('descr="Diagram: flowchart TD')
      // one that cannot be drawn is there as its source
      expect(file.text).toContain('nonsense that is no diagram')
    },
  },
  design: {
    markdown: '```component\nname: BillingService\nresponsibility: Makes the invoices.\ninterfaces:\n  - POST /invoices\ndepends_on:\n  - Ledger\n```\n\n```model\nname: Invoice\nfields:\n  - name: id\n    type: uuid\n    note: The key\n```\n\n```integration\nname: Bank\npurpose: Pays out\n```\n\n```component\nname: [broken\n```',
    check: ({ html, file }) => {
      for (const words of ['BillingService', 'Makes the invoices.', 'POST /invoices', 'Ledger', 'Invoice', 'uuid', 'The key', 'Bank', 'Pays out', 'name: [broken']) expect(file.text).toContain(words)
      expect(html.match(/<table>/g)).toHaveLength(3)
    },
  },
  table: {
    markdown: '| Left | Right |\n| :-- | --: |\n| a **b** | 1 |',
    check: ({ html, file }) => {
      expect(html).toMatch(/<table><thead><tr><th>.*Left.*<\/th>.*<\/thead><tbody><tr><td>.*a <strong>b<\/strong>/s)
      expect(file.xml('word/document.xml')).toContain('<w:tblHeader/>')
      expect(file.xml('word/document.xml')).toMatch(/<w:jc w:val="(?:right|end)"\/>/)
    },
  },
  embed: { markdown: '[Checkout flow](/api/v1/orgs/x/attachments/y){embed}', check: ({ file }) => expect(file.text).toContain('Prototype: Checkout flow') },
  raw: { markdown: '<div align="center">as it is</div>', check: ({ file }) => expect(file.text).toContain('<div align="center">as it is</div>') },
}

test('SCP-7.2: a file about something frozen says when it was made, and is the same file each time', async () => {
  const madeAt = '2026-12-01T09:08:06.500Z'
  const first = await word('# Payments', { head: { madeAt } })
  // two seconds is the finest a zip can say
  await Bun.sleep(2_100)
  const again = await word('# Payments', { head: { madeAt } })
  expect(Buffer.from(first.bytes).equals(Buffer.from(again.bytes))).toBe(true)
  expect([...first.file.xml('docProps/core.xml').matchAll(/<dcterms:(\w+)[^>]*>([^<]*)/g)].map((m) => [m[1], m[2]])).toEqual([['created', '2026-12-01T09:08:06Z'], ['modified', '2026-12-01T09:08:06Z']])
  // without it, it is made now
  expect((await word('# Payments')).file.xml('docProps/core.xml')).not.toContain('2026-12-01')
})

describe('every kind of block', () => {
  for (const [type, { markdown, kind, check }] of Object.entries(BLOCKS)) {
    test(type, async () => {
      expect(blocksOf(markdown, kind).map((b) => b.type)).toContain(type as TreeBlockType)
      check(await word(markdown, kind ? { kind } : {}))
    })
  }

  // SCP-10: such a list is kept line by line
  test('criteria with a mark keep their numbers', async () => {
    const { file } = await word('1. THE shop SHALL refund it\n   _Variants: DE_\n2. THE shop SHALL answer\n1000. THE shop SHALL end', { kind: 'requirements' })
    expect(file.paragraphs.filter((p) => /THE shop|Variants/.test(p))).toEqual(['1.THE shop SHALL refund it', 'Variants: DE', '2.THE shop SHALL answer', '1000.THE shop SHALL end'])
  })

  test('a file says the same of each part in front of it and in the list at its end, or LibreOffice does not open it', async () => {
    const { bytes } = await word(Object.values(BLOCKS).flatMap(({ markdown, kind }) => blocksOf(markdown, kind)))
    // an Office file from which personal data are taken out is written with this one
    const filled = new ZipWriter()
    filled.addText('word/document.xml', (push) => push('<w:document/>'))
    filled.add('word/media/picture1.png', (push) => push(PIXEL), { packed: true })
    for (const marks of [zipMarks(bytes), zipMarks(filled.end())]) {
      expect(marks.map((m) => m.name)).toEqual(expect.arrayContaining(['word/document.xml', 'word/media/picture1.png']))
      for (const { name, before, inList } of marks) expect({ name, marks: inList }).toEqual({ name, marks: before })
    }
  })

  // where LibreOffice is installed, and in cloud-ci's unit job, which installs it (OFFICE_TESTS=required)
  const office = Bun.which('soffice')
  test.skipIf(!office && process.env.OFFICE_TESTS !== 'required')(
    'a file with all of them opens in LibreOffice, with its words',
    async () => {
      const folder = await mkdtemp(join(tmpdir(), 'word-office-'))
      try {
        const made = await word(Object.values(BLOCKS).flatMap(({ markdown, kind }) => blocksOf(markdown, kind)))
        await Bun.write(join(folder, 'made.docx'), made.bytes)
        const child = Bun.spawn([office ?? 'soffice', `-env:UserInstallation=${pathToFileURL(join(folder, 'profile'))}`, '--headless', '--convert-to', 'txt:Text (encoded):UTF8', '--outdir', folder, join(folder, 'made.docx')], { stdout: 'ignore', stderr: 'ignore' })
        expect(await child.exited).toBe(0)
        const text = await Bun.file(join(folder, 'made.txt')).text()
        for (const words of ['Six', 'next & <line>', 'Said', 'inner', '1. Build', 'if (a < b) {', 'nonsense that is no diagram', 'BillingService', 'Left', 'Prototype: Checkout flow', '<div align="center">']) expect(text).toContain(words)
      } finally {
        await rm(folder, { recursive: true, force: true })
      }
    },
    60_000,
  )
})

const twips = (xml: string, pattern: RegExp) => [...xml.matchAll(pattern)].map((m) => Number(m[1]))

describe('a table', () => {
  const wide = (columns: number, cell = (i: number) => `Value ${i}`) =>
    `Before\n\n| ${Array.from({ length: columns }, (_, i) => `Column ${i + 1}`).join(' | ')} |\n|${' --- |'.repeat(columns)}\n| ${Array.from({ length: columns }, (_, i) => cell(i)).join(' | ')} |\n\nAfter`

  /** Each table's width beside the room on the page of its section. */
  function fits(made: Made): { table: number; room: number; landscape: boolean }[] {
    const root = parseXml(made.file.xml('word/document.xml')).documentElement
    const out: { table: number; room: number; landscape: boolean }[] = []
    let waiting: number[] = []
    for (const el of descendants(root)) {
      if (el.tagName === 'w:tblGrid') waiting.push(descendants(el).reduce((sum, col) => sum + Number(attribute(col, 'w')), 0))
      if (el.tagName !== 'w:sectPr') continue
      const [size, margins] = ['w:pgSz', 'w:pgMar'].map((name) => descendants(el).find((d) => d.tagName === name)!)
      const room = Number(attribute(size, 'w')) - Number(attribute(margins, 'left')) - Number(attribute(margins, 'right'))
      out.push(...waiting.map((table) => ({ table, room, landscape: attribute(size, 'orient') === 'landscape' })))
      waiting = []
    }
    return out
  }

  test('that fits stays upright; a wide one gets a page on its side, and one wider than that a wider page', async () => {
    const [small] = fits(await word(wide(3)))
    expect(small!.landscape).toBe(false)
    expect(small!.table).toBeLessThanOrEqual(small!.room)
    const [middle] = fits(await word(wide(12, (i) => `Internationalisation value ${i}`)))
    expect(middle!.landscape).toBe(true)
    expect(middle!.table).toBeLessThanOrEqual(middle!.room)
    const made = await word(wide(30, (i) => `Donaudampfschiff ${i}`))
    const [large] = fits(made)
    expect(large!.table).toBeLessThanOrEqual(large!.room)
    // each column still has room for a word, so the table is read and not only there
    expect(large!.table / 30).toBeGreaterThan(700)
    expect(made.file.text).toContain('Before')
    expect(made.file.text).toContain('After')
  })

  test('rows of different lengths, and a cell with a word that is longer than any column', async () => {
    const made = await word(`| a | b |\n| --- | --- |\n| ${'x'.repeat(500)} | 1 |\n| only |`)
    const [table] = fits(made)
    expect(table!.table).toBeLessThanOrEqual(table!.room)
    expect(made.file.text).toContain('only')
  })
})

describe('pictures', () => {
  test('are at most as large as the page allows, keep their shape, and carry their text', async () => {
    // a real picture of 4,000 by 2,000 pixels
    const { Resvg } = await import('@resvg/resvg-wasm').then(async (resvg) => {
      const path = Bun.resolveSync('@resvg/resvg-wasm/index_bg.wasm', import.meta.dir)
      await resvg.initWasm(await Bun.file(path).arrayBuffer()).catch(() => {})
      return resvg
    })
    const png = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="2000"><rect width="4000" height="2000" fill="red"/></svg>').render().asPng()
    const made = await word('![A **red** wall](/wall.png "The wall")', { pictures: new Map([['/wall.png', (await pictureOf(png))!]]) })
    const xml = made.file.xml('word/document.xml')
    const [width] = twips(xml, /<wp:extent cx="(\d+)"/g)
    const [height] = twips(xml, /<wp:extent cx="\d+" cy="(\d+)"/g)
    const room = (11906 - 2 * 1247) * 635
    expect(width).toBeLessThanOrEqual(room)
    expect(width).toBeGreaterThan(room * 0.9)
    expect(width! / height!).toBeCloseTo(2, 1)
    expect(xml).toMatch(/descr="A (?:\*\*)?red(?:\*\*)? wall"/)
  })

  test('that are not there are named; the same one twice is in the file once', async () => {
    const pixel = (await pictureOf(PIXEL))!
    const made = await word('![one](/a.png) ![two](/a.png) ![Far away](https://elsewhere.example/b.png)', { pictures: new Map([['/a.png', pixel]]) })
    expect(made.file.names.filter((name) => name.startsWith('word/media/'))).toHaveLength(1)
    expect(made.file.text).toContain('[Picture: Far away]')
  })
})

describe('around the text', () => {
  test('the contents have every heading with its page, as links; so has a file of several documents', async () => {
    const made = await word('# Design\n\n## Rate limits\n\ntext\n\n> ### In a quote', { more: { Ledger: 'No heading of its own', Pay: '# Pay\n\n## Rate limits\n' } })
    const xml = made.file.xml('word/document.xml')
    expect(made.headings).toBe(6)
    const entries = [...xml.matchAll(/<w:hyperlink w:anchor="(_Toc\d+)"[^>]*>(.*?)<\/w:hyperlink>/g)].map((m) => [...m[2]!.matchAll(/<w:t\b[^>]*>([^<]*)<\/w:t>/g)].map((t) => t[1]))
    expect(entries).toEqual([['Design', '2'], ['Rate limits', '2'], ['In a quote', '2'], ['Ledger', '3'], ['Pay', '4'], ['Rate limits', '4']].map(([title]) => [title, expect.stringMatching(/^\d+$/)]))
    for (const [, name] of xml.matchAll(/w:anchor="(_Toc\d+)"/g)) expect(xml).toContain(`w:name="${name}"`)
    expect(xml).toContain('TOC \\o "1-3" \\h \\z \\u')
  })

  test('each document begins on a page of its own, also the second of a spec in a set', async () => {
    const item = (id: string, group: string | null, title: string): FileItem => ({ id, group, title, revision: 1, line: null, blocks: async () => blocksOf('text'), parts: async () => ({ comments: [], changes: null, pictures: new Map(), diagrams: new Map(), links: {}, videos: new Set<string>() }) })
    const made = await makeWord(HEAD, [item('a', 'Cart', 'Requirements'), item('b', null, 'Design'), item('c', 'Pay', 'Requirements')], null)
    const paragraphs = [...wordFile(made.bytes).xml('word/document.xml').matchAll(/<w:p>(?:(?!<\/w:p>).)*<\/w:p>/gs)].map(([p]) => [/<w:pageBreakBefore\/>/.test(p), [...p.matchAll(/<w:t\b[^>]*>([^<]*)</g)].map((t) => t[1]).join('')] as const)
    expect(paragraphs.filter(([breaks]) => breaks).map(([, text]) => text)).toEqual(['Cart', 'Design', 'Pay'])
  })

  test('DOC-7: folders are headings above what is in them, with their line, and only the first of what stands above a document begins a page', async () => {
    const item = (id: string, more: Partial<FileItem>): FileItem => ({ id, group: null, title: id, revision: 1, line: null, blocks: async () => blocksOf('## Rules'), parts: async () => ({ comments: [], changes: null, pictures: new Map(), diagrams: new Map(), links: {}, videos: new Set<string>() }), ...more })
    const made = await makeWord(HEAD, [
      item('Overview', { chapters: [{ level: 1, text: '1 Product', about: 'What it is for.' }], shift: 1 }),
      item('Requirements', { group: '1.1.1 Checkout', chapters: [{ level: 2, text: '1.1 Selling', about: null }], shift: 3 }),
      item('Design', { chapters: [], shift: 3 }),
      item('Notes', { chapters: [], shift: 0 }),
    ], null)
    const paragraphs = [...wordFile(made.bytes).xml('word/document.xml').matchAll(/<w:p>(?:(?!<\/w:p>).)*<\/w:p>/gs)].map(([p]) => ({
      text: [...p.matchAll(/<w:t\b[^>]*>([^<]*)</g)].map((t) => t[1]).join(''),
      style: /<w:pStyle w:val="([^"]+)"/.exec(p)?.[1] ?? '',
      breaks: /<w:pageBreakBefore\/>/.test(p),
    }))
    const body = paragraphs.slice(paragraphs.findIndex((p) => p.breaks))
    expect(body.filter((p) => p.text).map((p) => `${p.breaks ? '| ' : ''}${/^Heading\d$/.test(p.style) ? `${p.style.slice(-1)} ` : ''}${p.text}`)).toEqual([
      '| 1 1 Product', 'What it is for.', '2 Overview', '3 Rules',
      '| 2 1.1 Selling', '3 1.1.1 Checkout', '4 Requirements', '5 Rules',
      '| 4 Design', '5 Rules',
      '| 1 Notes', '2 Rules',
    ])
    expect(made.headings).toBe(11)
  })

  test('links lead to a heading, to another document of the file, to an address, or nowhere', async () => {
    const markdown = '[here](#rate-limits) [there](pay.md) [out](https://x.example/) [app](design.md) [code](src/a.ts#L3) [script](javascript:alert(1))\n\n## Rate limits'
    const made = await word(markdown, { links: { 'pay.md': 'document:d1', 'design.md': 'https://app.example/o/a/specs/B/s/c/design' }, more: { Pay: 'x' } })
    const xml = made.file.xml('word/document.xml')
    const linkOf = (words: string) => new RegExp(`<w:hyperlink ([^>]*)>(?:(?!</w:hyperlink>).)*>${words}<`).exec(xml)?.[1]
    const [heading] = [...xml.matchAll(/w:name="([^"]*)"\/>(?:(?!<\/w:p>).)*>Rate limits</g)].map((m) => m[1])
    expect(heading).toBeString()
    expect(linkOf('here')).toMatch(/w:anchor="/)
    expect(xml).toContain(`w:name="${/w:anchor="([^"]+)"/.exec(linkOf('here')!)![1]}"`)
    expect(linkOf('there')).toContain('w:anchor="_nxd2"')
    expect(made.file.links.sort()).toEqual(['https://app.example/o/a/specs/B/s/c/design', 'https://x.example/'])
    expect(linkOf('code')).toBeUndefined()
    expect(linkOf('script')).toBeUndefined()
    expect(made.file.text).toContain('script')
  })

  test('nothing in the file is loaded from outside, and it says which documents of which version it is of', async () => {
    const made = await word(`${Object.values(BLOCKS).map((b) => (b.kind ? '' : b.markdown)).join('\n\n')}\n\n![x](https://elsewhere.example/x.png)`)
    for (const name of made.file.names) {
      if (!name.endsWith('.rels')) continue
      for (const [, type, target] of made.file.xml(name).matchAll(/Type="[^"]*\/(\w+)"[^>]*Target="([^"]*)"[^>]*TargetMode="External"/g)) expect([type, target]).toEqual(['hyperlink', expect.any(String)])
    }
    expect(made.file.xml('word/document.xml')).not.toMatch(/INCLUDEPICTURE|INCLUDETEXT|DDE|r:link=/)
    expect(made.file.xml('docProps/custom.xml')).toMatch(/name="nexgile\.document\.1"[^>]*><vt:lpwstr>d0 revision=3</)
  })

  test('Arabic runs from right to left, Japanese has a font of its own, and the file is in the language of its text', async () => {
    const xml = (await word('## العربية\n\nمرحبا بالعالم version 2 للنص\n\nこれは日本語の段落です。', { head: { language: 'ar-SA' } })).file.xml('word/document.xml')
    expect(xml).toMatch(/<w:bidi\/>(?:(?!<\/w:p>).)*<w:rtl\/>(?:(?!<\/w:p>).)*مرحبا/s)
    expect(xml).toMatch(/w:eastAsia="Yu Gothic"/)
    expect(languageTag('مرحبا بالعالم، هذا اختبار للنص العربي في هذا المستند')).toBe('ar-SA')
    expect(languageTag('Der Kunde bezahlt die Rechnung und bekommt dann eine Quittung, die er behalten kann.')).toBe('de-DE')
    expect(languageTag('')).toBe('en-US')
  })

  test('a line that begins with a name in Arabic and is held in its place runs from the left, and what follows the name is not of its run (#2509)', async () => {
    const line = '\u200eشركة\u200e, 30 December'
    const { file } = await word([{ type: 'paragraph', place: 0, inline: [{ type: 'text', text: line }] }])
    const xml = file.xml('word/document.xml')
    const paragraph = /<w:p>(?:(?!<\/w:p>).)*شركة.*?<\/w:p>/s.exec(xml)![0]
    expect(paragraph).not.toContain('<w:bidi/>')
    expect([...paragraph.matchAll(/<w:r>(.*?)<\/w:r>/gs)].map(([, run]) => [run!.includes('<w:rtl/>'), /<w:t[^>]*>(.*)<\/w:t>/s.exec(run!)![1]])).toEqual([[false, '\u200e'], [true, 'شركة'], [false, '\u200e, 30 December']])
  })

  test('characters XML cannot hold are left out', async () => {
    const made = await word([{ type: 'paragraph', place: 0, inline: [{ type: 'text', text: 'a\u0000b\u0007c\ud800d\ufffee 🛡️' }] }])
    expect(made.file.text).toContain('🛡')
    expect(made.file.text).toMatch(/a.?b.?c.?d.?e/)
  })

  test('a file of megabytes is packed as it is written; its contents have every heading, and no page numbers until Word updates them', async () => {
    const paragraph = `${'A sentence that is repeated many times over. '.repeat(10)}\n\n`
    const more = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`Part ${i}`, `# Part ${i}\n\n${paragraph.repeat(1000)}`]))
    const made = await word('# First\n', { more })
    expect(made.file.paragraphs.filter((p) => p.startsWith('A sentence'))).toHaveLength(16_000)
    expect(made.file.xml('word/document.xml')).toContain('w:anchor="_Toc900000017"')
    expect(made.file.xml('word/document.xml')).not.toContain('PAGEREF')
    expect(made.file.text).toContain('Part 15')
  }, 60_000)

  test('an empty document still makes a file, and takes the comments on it', async () => {
    const made = await word('', { comments: [{ place: null, from: null, to: null, entries: [{ author: 'Mia', at: '2026-12-20T10:00:00Z', when: '20 December 2026', text: 'Why is it empty?' }] }] })
    expect(made.file.comments).toEqual([{ author: 'Mia', text: 'Why is it empty?', parent: null, on: expect.any(String) }])
  })

  test('the appendices are tables under headings, with a line where there is nothing', async () => {
    const made = await word('x', { head: { appendices: [{ title: 'Approvals', groups: [{ title: 'Checkout', columns: ['Phase', 'Person'], rows: [['Design', 'Mia & Co']], empty: 'none' }, { title: 'Refunds', columns: ['Phase'], rows: [], empty: 'Nobody yet.' }] }] } })
    expect(made.html).toMatch(/<h1>.*Approvals<\/h1>.*<h2>.*Checkout<\/h2><table>.*Mia &amp; Co.*<\/table>.*<h2>.*Refunds<\/h2><p>Nobody yet\.<\/p>/s)
  })
})

describe('comments', () => {
  const at = '2026-12-20T10:00:00.123Z'
  const entry = (author: string, text: string) => ({ author, at, when: '20 December 2026', text })
  const comment = (place: number, from: number, to: number, ...entries: ReturnType<typeof entry>[]): DocFileComment => ({ place, from, to, entries })

  test('stand on their words, with their answers, over several paragraphs and over each other', async () => {
    const made = await word('The shop takes cards.\n\nAnd cash.', {
      comments: [
        comment(0, 4, 8, entry('Mia', 'Which?\nThis one?'), entry('Bob', 'That one')),
        { ...comment(0, 9, 3, entry('Eve', 'Both')), endPlace: 1 },
        comment(0, 0, 21, entry('Mia', 'All of it')),
      ],
    })
    expect(made.comments).toBe(4)
    expect(made.file.comments).toEqual([
      { author: 'Mia', text: 'Which?\nThis one?', parent: null, on: 'shop' },
      { author: 'Bob', text: 'That one', parent: 0, on: 'shop' },
      { author: 'Eve', text: 'Both', parent: null, on: 'takes cards.And' },
      { author: 'Mia', text: 'All of it', parent: null, on: 'The shop takes cards.' },
    ].map((c) => expect.objectContaining({ text: c.text, author: c.author, on: c.on })))
    expect(made.file.comments[made.file.comments.findIndex((c) => c.text === 'That one')]!.parent).toBe(made.file.comments.findIndex((c) => c.text.startsWith('Which?')))
  })

  test('on words that are nowhere to be put stand at the start; none is lost in any kind of block', async () => {
    for (const [type, { markdown, kind }] of Object.entries(BLOCKS)) {
      const comments = [comment(0, 0, 1, entry('Mia', `On ${type}`)), comment(999, 0, 1, entry('Mia', 'Beyond the end'))]
      const made = await word(markdown, { comments, ...(kind ? { kind } : {}) })
      expect([type, made.file.comments.map((c) => c.text).sort()]).toEqual([type, ['Beyond the end', `On ${type}`]])
    }
  })
})

describe('suggestions', () => {
  const insert = { type: 'suggestionInsert', attrs: { suggestionId: 's1' } }
  const remove = { type: 'suggestionDelete', attrs: { suggestionId: 's2' } }
  const blocks = documentTree({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Pay ' }, { type: 'text', text: 'soon', marks: [remove] }, { type: 'text', text: 'now', marks: [insert] }] },
      { type: 'paragraph', attrs: { suggestion: 'insert:s3' }, content: [{ type: 'text', text: 'A new paragraph' }] },
      { type: 'specCodeBlock', attrs: { suggestion: 'delete:s4' }, content: [{ type: 'text', text: 'old code' }] },
    ],
  })
  const by = (author: string) => ({ author, at: '2026-12-20T10:00:00Z' })

  test('are tracked changes by their author, whole blocks too', async () => {
    const made = await word(blocks, { changes: { s1: by('Mia'), s2: by('Bob'), s3: by('Mia'), s4: by('Bob') } })
    expect(made.file.inserted).toEqual(['now', 'A new paragraph'])
    expect(made.file.deleted).toEqual(['soon', 'old code'])
    const xml = made.file.xml('word/document.xml')
    expect(xml).toMatch(/<w:ins [^>]*w:author="Mia"[^>]*>(?:(?!<\/w:ins>).)*now/)
    expect(xml).toMatch(/<w:del [^>]*w:author="Bob"[^>]*>(?:(?!<\/w:del>).)*soon/)
    // the mark of an inserted paragraph goes with it
    expect(xml).toMatch(/<w:rPr><w:ins [^>]*\/><\/w:rPr><\/w:pPr>(?:(?!<\/w:p>).)*A new paragraph/)
  })

  test('are left out of the accepted text', async () => {
    const made = await word(acceptedTree(blocks))
    expect(made.file.text).toContain('Pay soon')
    expect(made.file.text).not.toMatch(/now|A new paragraph/)
    expect(made.file.xml('word/document.xml')).not.toMatch(/<w:(?:ins|del) /)
  })
})
