/**
 * SRC-17 (#920): a document as a page of Confluence. One case for every kind of block (`BLOCKS`: a new kind of the editor
 * fails the type check until it has one), then links, pictures, and that a text stays text.
 */
import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { documentTree, parseSpecMarkdown, type SpecDocumentKind, type TreeBlockType } from '@nexgile/spec-editor'
import { descendants, parseXml } from '../../knowledge/convert/xml.ts'
import { fileWords, translator } from '../../specs/doc-files/words.ts'
import type { DocFileDocument, PageBanner, PagesJob, PagesMade } from '../content.ts'
import { DiagramDrawer } from '../diagrams.ts'
import type { DocumentParts } from '../items.ts'
import { pictureOf } from '../pictures.ts'
import { runMaker } from '../run-maker.ts'
import { bannerStorage, indexStorage, storagePage } from '../storage.ts'
import { PIXEL } from './template-fixtures.ts'

const BANNER: PageBanner = { text: 'Published from Specs, version 7.', notice: null, link: { href: 'https://app.example/o/x?a=1&b=2', text: 'Open in Specs' } }
const NONE: DocumentParts = { comments: [], changes: null, pictures: new Map(), links: {}, videos: new Set(), diagrams: new Map() }

const blocksOf = (markdown: string, kind: SpecDocumentKind = 'design') => documentTree(parseSpecMarkdown(markdown, kind).doc)
/** Storage format is XML without its namespaces. */
const wellFormed = (storage: string) => parseXml(`<page xmlns:ac="urn:ac" xmlns:ri="urn:ri">${storage}</page>`).documentElement
const elements = (storage: string, name: string) => descendants(wellFormed(storage)).filter((e) => e.localName === name).length

async function page(markdown: string, { kind, pages = {}, ...parts }: Partial<DocumentParts> & { kind?: SpecDocumentKind; pages?: Record<string, string> } = {}) {
  const drawer = new DiagramDrawer()
  try {
    const blocks = blocksOf(markdown, kind)
    const diagrams = new Map()
    for (const b of blocks) {
      const drawn = b.type === 'diagram' ? await drawer.draw(b.text) : null
      if (b.type === 'diagram' && drawn) diagrams.set(b.text, drawn)
    }
    const made = storagePage(blocks, { words: fileWords(translator()), banner: BANNER, pages: new Map(Object.entries(pages)), parts: { ...NONE, diagrams, ...parts } })
    const start = bannerStorage(BANNER)
    expect(made.storage).toStartWith(start)
    wellFormed(made.storage)
    return { ...made, body: made.storage.slice(start.length) }
  } finally {
    drawer.close()
  }
}
type Made = Awaited<ReturnType<typeof page>>

const code = (text: string, language = '') =>
  `<ac:structured-macro ac:name="code">${language && `<ac:parameter ac:name="language">${language}</ac:parameter>`}<ac:plain-text-body><![CDATA[${text}]]></ac:plain-text-body></ac:structured-macro>`

/** What each kind of block becomes. A kind of the editor without a case here is a type error. */
const BLOCKS: Record<TreeBlockType, { markdown: string; kind?: SpecDocumentKind; body: string | ((made: Made) => void) }> = {
  heading: { markdown: '# One\n\n## Two\n\n###### Six', body: '<h1>One</h1><h2>Two</h2><h6>Six</h6>' },
  paragraph: {
    markdown: 'A **bold** _italic_ ~~struck~~ ==marked== `code` [link](https://x.example/a?b=1&c=2)\\\nnext & <line>',
    body: '<p>A <strong>bold</strong> <em>italic</em> <del>struck</del> <span style="background-color: rgb(255,240,179);">marked</span> <code>code</code> <a href="https://x.example/a?b=1&amp;c=2">link</a><br/>next &amp; &lt;line&gt;</p>',
  },
  quote: { markdown: '> Said\n>\n> - a point', body: '<blockquote><p>Said</p><ul><li><p>a point</p></li></ul></blockquote>' },
  list: {
    markdown: '3) three\n4) four\n   - inner\n\n- bullet',
    body: '<ol start="3"><li><p>three</p></li><li><p>four</p><ul><li><p>inner</p></li></ul></li></ol><ul><li><p>bullet</p></li></ul>',
  },
  tasks: {
    markdown: '- [x] 1. Build\n  - Steps\n  - _Requirements: 1.1_\n  - [ ]* 1.1 Part\n- [-] 2. Now',
    kind: 'tasks',
    body: '<ul><li><p>☒ <strong>1.</strong> Build</p><ul><li><p>Steps</p></li><li><p><em>Requirements: 1.1</em></p></li><li><p>☐ <strong>1.1</strong> Part <em>(optional)</em></p></li></ul></li><li><p>☐ <strong>2.</strong> Now <em>(in progress)</em></p></li></ul>',
  },
  rule: { markdown: 'a\n\n***\n\nb', body: '<p>a</p><hr/><p>b</p>' },
  code: { markdown: '```ts\nif (a < b) {\n\treturn  "x"\n}\n```\n\n```python\nx = "]]>"\n```', body: code('if (a < b) {\n\treturn  "x"\n}') + code('x = "]]]]><![CDATA[>"', 'py') },
  diagram: {
    markdown: '```mermaid\nflowchart TD\n  A[Order] --> B[Pay]\n```\n\n```mermaid\nnonsense that is no diagram\n```',
    body: ({ body, files }) => {
      expect(files).toHaveLength(1)
      expect(files[0]).toMatchObject({ name: expect.stringMatching(/^diagram-[0-9a-f]{16}\.png$/), type: 'image/png' })
      expect(files[0]!.bytes.byteLength).toBeGreaterThan(500)
      expect(body).toMatch(/^<p><ac:image ac:alt="Diagram: flowchart TD A\[Order\] --&gt; B\[Pay\]" ac:width="\d+"><ri:attachment ri:filename="diagram-[0-9a-f]{16}\.png"\/><\/ac:image><\/p>/)
      // one that cannot be drawn is there as its source
      expect(body).toEndWith(code('nonsense that is no diagram'))
    },
  },
  design: {
    markdown: '```component\nname: BillingService\nresponsibility: Makes the invoices.\ninterfaces:\n  - POST /invoices\n  - GET /invoices\ndepends_on:\n  - Ledger\n```\n\n```component\nname: [broken\n```',
    body: ({ body }) => {
      expect(body).toMatch(/^<table><tbody><tr><th><p>.*BillingService.*<\/th><\/tr><tr>.*Makes the invoices\..*<p>POST \/invoices<\/p><p>GET \/invoices<\/p>.*Ledger.*<\/tbody><\/table>/s)
      expect(body).toEndWith(code('name: [broken'))
    },
  },
  table: {
    markdown: '| Left | Right |\n| :-- | --: |\n| a **b** | 1 |',
    body: '<table><tbody><tr><th><p>Left</p></th><th><p style="text-align: right;">Right</p></th></tr><tr><td><p>a <strong>b</strong></p></td><td><p style="text-align: right;">1</p></td></tr></tbody></table>',
  },
  embed: { markdown: '[Checkout flow](/api/v1/orgs/x/attachments/y){embed}', body: '<p><em>Prototype: Checkout flow</em></p>' },
  raw: { markdown: '<div align="center">as it is</div>', body: code('<div align="center">as it is</div>') },
}

describe('every kind of block', () => {
  for (const [type, { markdown, kind, body }] of Object.entries(BLOCKS)) {
    test(type, async () => {
      expect(blocksOf(markdown, kind).map((b) => b.type)).toContain(type as TreeBlockType)
      const made = await page(markdown, kind ? { kind } : {})
      if (typeof body === 'string') expect(made.body).toBe(body)
      else body(made)
    })
  }

  // SCP-10: such a list is kept line by line
  test('criteria with a mark are a numbered list, the mark goes on with its criterion', async () => {
    const { body } = await page('1. THE shop SHALL refund it\n2. THE shop SHALL answer in 300 ms\n   _Quality target: Answer time. Measured by: load test_\n3. THE shop SHALL end', { kind: 'requirements' })
    expect(body).toBe('<ol><li><p>THE shop SHALL refund it</p></li><li><p>THE shop SHALL answer in 300 ms</p><p><em>Quality target: Answer time. Measured by: load test</em></p></li><li><p>THE shop SHALL end</p></li></ol>')
  })

  test('criteria with a mark whose numbers have a gap keep the numbers they are named by', async () => {
    const { body } = await page('1. THE shop SHALL refund it\n   _Variants: DE_\n2. THE shop SHALL answer\n1000. THE shop SHALL end', { kind: 'requirements' })
    expect(body).toBe('<ul><li><p>1. THE shop SHALL refund it</p><p><em>Variants: DE</em></p></li><li><p>2. THE shop SHALL answer</p></li><li><p>1000. THE shop SHALL end</p></li></ul>')
  })
})

describe('links', () => {
  test('to a published document lead to its page by title, others to the address they were given, and one that leads nowhere is text', async () => {
    const { body } = await page('[Rules](requirements.md) [Ledger](../../steering/ledger.md) [Code](../../src/a.ts)', {
      links: { 'requirements.md': 'document:d1', '../../steering/ledger.md': 'https://app.example/ledger' },
      pages: { d1: 'Pay & go: "Requirements"' },
    })
    expect(body).toBe(
      '<p><ac:link><ri:page ri:content-title="Pay &amp; go: &quot;Requirements&quot;"/><ac:link-body>Rules</ac:link-body></ac:link> <a href="https://app.example/ledger">Ledger</a> Code</p>',
    )
  })

  test('inside the document lead to an anchor in the heading, and only such headings have one', async () => {
    const { body } = await page('## Rate limits\n\n## Other\n\n[See](#rate-limits) [nowhere](#gone)')
    expect(body).toBe(
      '<h2><ac:structured-macro ac:name="anchor"><ac:parameter ac:name="">rate-limits</ac:parameter></ac:structured-macro>Rate limits</h2><h2>Other</h2><p><ac:link ac:anchor="rate-limits"><ac:link-body>See</ac:link-body></ac:link> nowhere</p>',
    )
  })
})

test('a picture is attached once and named by what is in it; one that is not there is named', async () => {
  const pixel = (await pictureOf(PIXEL))!
  const { body, files } = await page('![one](/a.png) ![two "2"](/a.png) ![Far away](https://elsewhere.example/b.png)', { pictures: new Map([['/a.png', pixel]]) })
  expect(files).toEqual([{ name: expect.stringMatching(/^picture-[0-9a-f]{16}\.png$/), type: 'image/png', bytes: pixel.bytes }])
  expect(body.match(/<ri:attachment ri:filename="picture-[0-9a-f]{16}\.png"\/>/g)).toHaveLength(2)
  expect(body).toContain('ac:alt="two &quot;2&quot;"')
  expect(body).toContain('<em>[Picture: Far away]</em>')
})

test('a text stays text: no macro, element or end of a part comes from a document', async () => {
  const nasty = '<ac:structured-macro ac:name="html">x</ac:structured-macro>]]><script>alert(1)</script>'
  const { body } = await page(`${nasty.replaceAll('<', '\\<')}\n\n\`${nasty}\`\n\n| ${nasty.replaceAll('<', '\\<')} |\n| --- |\n\n\`\`\`${'x"><script>'}\n${nasty}\n\`\`\``)
  const macros = [...body.matchAll(/<ac:structured-macro ac:name="(\w+)"/g)].map((m) => m[1])
  // the ones in the code's text are inside its CDATA part
  expect(elements(body, 'structured-macro')).toBe(1)
  expect(macros[0]).toBe('code')
  expect(elements(body, 'script')).toBe(0)
  // characters that XML cannot hold are left out, and other scripts and emoji stay
  const { body: words } = await page('a\u0001b \u{1F680} ضريبة 税 \uFFFE.')
  expect(words).toBe('<p>ab \u{1F680} ضريبة 税 .</p>')
})

test('the words above say that a newer version is being worked on, and the page of a spec lists its documents', () => {
  expect(bannerStorage(BANNER)).toBe('<ac:structured-macro ac:name="info"><ac:rich-text-body><p>Published from Specs, version 7. <a href="https://app.example/o/x?a=1&amp;b=2">Open in Specs</a></p></ac:rich-text-body></ac:structured-macro>')
  expect(bannerStorage({ ...BANNER, notice: 'A newer <version>.' })).toEndWith('<ac:structured-macro ac:name="note"><ac:rich-text-body><p><strong>A newer &lt;version&gt;.</strong></p></ac:rich-text-body></ac:structured-macro>')
  const index = indexStorage(BANNER, ['Document', 'Version'], [{ title: 'A & B: Requirements', name: 'Requirements', cells: ['7'] }])
  wellFormed(index)
  expect(index.slice(bannerStorage(BANNER).length)).toBe(
    '<table><tbody><tr><th><p>Document</p></th><th><p>Version</p></th></tr><tr><td><p><ac:link><ri:page ri:content-title="A &amp; B: Requirements"/><ac:link-body>Requirements</ac:link-body></ac:link></p></td><td><p>7</p></td></tr></tbody></table>',
  )
})

test('the maker writes each page and its pictures into the folder', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'storage-'))
  try {
    const document: DocFileDocument = { text: { markdown: '# Pay\n\n![p](/a.png)\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\n[Tasks](tasks.md)' }, changes: null, comments: [], pictures: { '/a.png': 'picture-1' }, links: { 'tasks.md': 'document:t' }, videos: [] }
    await Bun.write(join(folder, 'd.json'), JSON.stringify(document))
    await Bun.write(join(folder, 'picture-1'), PIXEL)
    const job: PagesJob = { words: fileWords(translator()), titles: { t: 'Pay: Tasks' }, pages: [{ kind: 'design', file: 'd.json', banner: BANNER }, { kind: 'design', file: 'd.json', banner: { ...BANNER, notice: 'Newer.' } }] }
    await Bun.write(join(folder, 'job.json'), JSON.stringify(job))
    const answer = await runMaker<PagesMade>(folder, 'pages')
    if (!('ok' in answer)) throw new Error('refused')
    const [one, two] = answer.ok.pages
    expect(one!.files.map((f) => f.type)).toEqual(['image/png', 'image/png'])
    expect(one!.files.map((f) => f.name)).toEqual(two!.files.map((f) => f.name))
    const storage = await Bun.file(join(folder, one!.storage)).text()
    expect(storage).toContain('<ri:page ri:content-title="Pay: Tasks"/>')
    for (const f of one!.files) {
      expect(storage).toContain(`ri:filename="${f.name}"`)
      expect(Bun.file(join(folder, f.file)).size).toBeGreaterThan(50)
    }
    expect(await Bun.file(join(folder, two!.storage)).text()).toContain('Newer.')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}, 60_000)
