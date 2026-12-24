/**
 * EDT-3: the embed block's Markdown, `[label](href){embed}`. A line that is one whole embed reads as a `specEmbed`
 * block and writes back byte for byte; every near miss stays a paragraph as written; a new or edited embed is written
 * in the canonical style and reads back as the same block; the block lives through the CRDT, a whole-block
 * suggestion, and an export's `assets/` link.
 */
import { describe, expect, it } from 'bun:test'
import type { JSONContent } from '@tiptap/core'
import { yjsAdapter as A } from '../collab/adapter.ts'
import { parseSpecMarkdown, roundTrip, serializeSpecDoc } from '../codec.ts'
import { EMBED_MARKER, embedLine, isEmbedHref, parseEmbedLine } from '../embeds.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { N } from '../nodes.ts'
import { specSchema } from '../schema.ts'
import { blockSuggestionOf, decideSuggestion, proposeBlockSuggestion, suggestionsIn } from '../suggestions.ts'

const ORG = '01936f3c-7a2b-7c4d-8e5f-60718293a4b5'
const ID = '01936f3c-7a2b-7c4d-8e5f-60718293a4b6'
const URL = `/api/v1/orgs/${ORG}/attachments/${ID}`
const ASSET = `assets/${ID}-checkout.html`

const blocks = (markdown: string, kind: SpecDocumentKind = 'requirements'): JSONContent[] => parseSpecMarkdown(markdown, kind).doc.content ?? []
const types = (markdown: string, kind: SpecDocumentKind = 'requirements') => blocks(markdown, kind).map((b) => b.type)
const embedsOf = (markdown: string, kind: SpecDocumentKind = 'requirements') =>
  blocks(markdown, kind)
    .filter((b) => b.type === N.specEmbed)
    .map((b) => ({ href: b.attrs?.href, label: b.attrs?.label }))

describe('a line that is one embed', () => {
  const cases: Array<[string, string, { href: string; label: string }]> = [
    ['an attachment of the document', `[Prototype: checkout](${URL}){embed}`, { href: URL, label: 'Prototype: checkout' }],
    ['an exported asset', `[Prototype: checkout](${ASSET}){embed}`, { href: ASSET, label: 'Prototype: checkout' }],
    ['a video', `[Demo video](${URL}){embed}`, { href: URL, label: 'Demo video' }],
    ['no label', `[](${URL}){embed}`, { href: URL, label: '' }],
    ['escaped brackets and emphasis characters in the label', `[Pay \\*now\\* \\[v2\\]](${URL}){embed}`, { href: URL, label: 'Pay *now* [v2]' }],
    ['brackets that balance in the label', `[Flow [draft]](${URL}){embed}`, { href: URL, label: 'Flow [draft]' }],
    ['other scripts and emoji', `[Grüße 東京 🌍 שלום](${URL}){embed}`, { href: URL, label: 'Grüße 東京 🌍 שלום' }],
    ['indented up to three spaces, with trailing spaces', `   [Demo](${URL}){embed}   `, { href: URL, label: 'Demo' }],
    ['another site (kept; the page decides it does not load)', '[Site](https://example.com/x.html){embed}', { href: 'https://example.com/x.html', label: 'Site' }],
  ]
  for (const [name, line, embed] of cases) {
    it(`${name}: an embed block, and the text back byte for byte`, () => {
      const md = `# Checkout\n\n${line}\n\nText after.\n`
      expect(types(md)).toEqual([N.heading, N.specEmbed, N.paragraph])
      expect(embedsOf(md)).toEqual([embed])
      expect(roundTrip(md, 'requirements')).toBe(md)
    })
  }

  it('in every document kind, including a steering document with front matter', () => {
    for (const kind of ['requirements', 'bugfix', 'design', 'tasks', 'product', 'system_design'] as const) {
      const md = `# Doc\n\n[Demo](${URL}){embed}\n`
      expect({ kind, types: types(md, kind) }).toEqual({ kind, types: [N.heading, N.specEmbed] })
      expect(roundTrip(md, kind)).toBe(md)
    }
    const steering = `---\ninclusion: always\n---\n\n[Demo](${URL}){embed}\n`
    expect(types(steering, 'steering')).toEqual([N.frontMatter, N.specEmbed])
    expect(roundTrip(steering, 'steering')).toBe(steering)
  })

  it('as the first and the last line of a document, without a final line ending, and with CRLF line endings', () => {
    for (const md of [`[Demo](${URL}){embed}`, `[Demo](${URL}){embed}\n# After\n`, `# Before\n[Demo](${URL}){embed}`, `# A\r\n\r\n[Demo](${URL}){embed}\r\n\r\nText.\r\n`]) {
      expect({ md, types: types(md).includes(N.specEmbed) }).toEqual({ md, types: true })
      expect(roundTrip(md, 'requirements')).toBe(md)
    }
  })

  it('two embeds in a row, each on its own line, are two blocks', () => {
    const md = `[One](${URL}){embed}\n\n[Two](${ASSET}){embed}\n`
    expect(types(md)).toEqual([N.specEmbed, N.specEmbed])
    expect(roundTrip(md, 'requirements')).toBe(md)
  })

  it('after a task list of a tasks document (unindented text ends the list)', () => {
    const md = `# Plan\n\n- [ ] 1. Build the checkout\n  - _Requirements: 1.1_\n\n[Prototype](${URL}){embed}\n`
    expect(types(md, 'tasks')).toEqual([N.heading, N.specTaskList, N.specEmbed])
    expect(roundTrip(md, 'tasks')).toBe(md)
  })
})

describe('near misses stay paragraphs (or what they are), as written', () => {
  const cases: Array<[string, string]> = [
    ['text before the link', `See [Demo](${URL}){embed}`],
    ['text after the marker', `[Demo](${URL}){embed} now`],
    ['a space before the marker', `[Demo](${URL}) {embed}`],
    ['another marker', `[Demo](${URL}){Embed}`],
    ['a marker with a space', `[Demo](${URL}){embed }`],
    ['the marker alone', '{embed}'],
    ['an image instead of a link', `![Demo](${URL}){embed}`],
    ['a link with a title', `[Demo](${URL} "Title"){embed}`],
    ['emphasis in the label', `[**Demo**](${URL}){embed}`],
    ['a code span in the label', `[\`Demo\`](${URL}){embed}`],
    ['an image in the label', `[![x](${URL})](${URL}){embed}`],
    ['two links', `[A](${URL})[B](${URL}){embed}`],
    ['a destination between angle brackets with a space', '[Demo](<a b.html>){embed}'],
    ['a destination with a parenthesis', '[Demo](a(1).html){embed}'],
    ['an escaped marker', `[Demo](${URL})\\{embed}`],
    ['a reference link', `[Demo][ref]{embed}\n\n[ref]: ${URL}`],
  ]
  for (const [name, line] of cases) {
    it(name, () => {
      const md = `# Doc\n\n${line}\n`
      expect(types(md)).not.toContain(N.specEmbed)
      expect(roundTrip(md, 'requirements')).toBe(md)
    })
  }

  it('a paragraph of two lines, the embed line first or second', () => {
    for (const md of [`[Demo](${URL}){embed}\nmore text\n`, `text before\n[Demo](${URL}){embed}\n`]) {
      expect(types(md)).toEqual([N.paragraph])
      expect(roundTrip(md, 'requirements')).toBe(md)
    }
  })

  it('an underline makes it a heading', () => {
    const md = `[Demo](${URL}){embed}\n===\n`
    expect(types(md)).toEqual([N.heading])
    expect(roundTrip(md, 'requirements')).toBe(md)
  })

  it('inside a list item, a quote or a fence it is not a block of its own', () => {
    for (const md of [`- [Demo](${URL}){embed}\n`, `1. [Demo](${URL}){embed}\n`, `> [Demo](${URL}){embed}\n`, `\`\`\`\n[Demo](${URL}){embed}\n\`\`\`\n`, `    [Demo](${URL}){embed}\n`]) {
      expect({ md, embed: types(md).includes(N.specEmbed) }).toEqual({ md, embed: false })
      expect(roundTrip(md, 'requirements')).toBe(md)
    }
  })

  it('a table row that holds the syntax is a table', () => {
    const md = `| [Demo](${URL}){embed} |\n|---|\n| x |\n`
    // EDT-4: a table node whose cell holds a link and the text `{embed}`, never an embed
    expect(types(md)).toEqual([N.specTable])
    expect(JSON.stringify(parseSpecMarkdown(md, 'requirements').doc)).not.toContain(N.specEmbed)
    expect(roundTrip(md, 'requirements')).toBe(md)
  })
})

describe('writing an embed', () => {
  const docWith = (attrs: Record<string, unknown>): JSONContent => ({ type: N.doc, content: [{ type: N.heading, attrs: { level: 1 }, content: [{ type: N.text, text: 'Doc' }] }, { type: N.specEmbed, attrs }] })

  it('a new embed is one line after a blank line, and reads back as the same block', () => {
    const md = serializeSpecDoc(docWith({ href: URL, label: 'Prototype: checkout' }))
    expect(md).toBe(`# Doc\n\n[Prototype: checkout](${URL}){embed}\n`)
    expect(embedsOf(md)).toEqual([{ href: URL, label: 'Prototype: checkout' }])
  })

  const labels = ['Pay *now* [v2]', 'a_b_c', 'back\\slash', 'tick `code`', '~~gone~~', '<b>bold</b>', '[x](y)', '![x](y)', '{embed}', ']', '[', 'ends with \\', '#1 heading?', '- list?', '1. ordered?', '> quote?']
  for (const label of labels) {
    it(`a label of ${JSON.stringify(label)} is escaped where it must be and reads back`, () => {
      const md = serializeSpecDoc(docWith({ href: URL, label }))
      expect(embedsOf(md)).toEqual([{ href: URL, label }])
      expect(roundTrip(md, 'requirements')).toBe(md)
    })
  }

  it('a label with a line break is written on one line; spaces at its edges go', () => {
    expect(embedsOf(serializeSpecDoc(docWith({ href: URL, label: 'two\nlines' })))).toEqual([{ href: URL, label: 'two lines' }])
    expect(embedsOf(serializeSpecDoc(docWith({ href: URL, label: '  padded  ' })))).toEqual([{ href: URL, label: 'padded' }])
  })

  it('an empty label writes `[](href){embed}`', () => {
    const md = serializeSpecDoc(docWith({ href: URL, label: '' }))
    expect(md).toBe(`# Doc\n\n[](${URL}){embed}\n`)
    expect(embedsOf(md)).toEqual([{ href: URL, label: '' }])
  })

  it('a destination with a space, a parenthesis or an angle bracket is written percent-encoded and stays an embed', () => {
    const md = serializeSpecDoc(docWith({ href: 'assets/my file (1).html', label: 'Demo' }))
    expect(embedsOf(md)).toEqual([{ href: 'assets/my%20file%20%281%29.html', label: 'Demo' }])
  })

  it('an edit of an embed read from Markdown writes the canonical line; the rest stays as written', () => {
    const md = `#   Doc\n\n   [Old](${URL}){embed}\n\n* item\n`
    const doc = parseSpecMarkdown(md, 'requirements').doc
    doc.content![1]!.attrs = { ...doc.content![1]!.attrs, label: 'New' }
    expect(serializeSpecDoc(doc)).toBe(`#   Doc\n\n[New](${URL}){embed}\n\n* item\n`)
  })

  it('a source that says another destination than the block is not trusted', () => {
    const doc = parseSpecMarkdown(`[Demo](${URL}){embed}\n`, 'requirements').doc
    const forged = { ...doc.content![0]!.attrs, src: '[Demo](https://evil.example/x.html){embed}' }
    doc.content![0]!.attrs = forged
    expect(serializeSpecDoc(doc)).toBe(`[Demo](${URL}){embed}\n`)
  })

  it('a source that reads as a paragraph is not trusted either', () => {
    const doc = parseSpecMarkdown(`[Demo](${URL}){embed}\n`, 'requirements').doc
    doc.content![0]!.attrs = { ...doc.content![0]!.attrs, src: 'Hidden text', srcHash: doc.content![0]!.attrs!.srcHash }
    expect(serializeSpecDoc(doc)).toBe(`[Demo](${URL}){embed}\n`)
  })
})

describe('parseEmbedLine and embedLine', () => {
  it('read each other back', () => {
    for (const attrs of [{ href: URL, label: 'A' }, { href: ASSET, label: 'Prototype: checkout' }, { href: URL, label: '' }, { href: URL, label: 'x [y] *z*' }]) {
      expect(parseEmbedLine(embedLine(attrs))).toEqual(attrs)
    }
  })

  it('the marker and the destination rule', () => {
    expect(EMBED_MARKER).toBe('{embed}')
    expect(isEmbedHref(URL)).toBe(true)
    expect(isEmbedHref(ASSET)).toBe(true)
    for (const href of ['', 'a b', 'a(b', 'a)b', '<a>', 'a\\b', 'a\tb', 'a\u0000b']) expect({ href, ok: isEmbedHref(href) }).toEqual({ href, ok: false })
  })

  it('2,000 random labels of Markdown punctuation each read back as written (spaces at the edges and line breaks aside)', () => {
    let seed = 7
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
    const alphabet = ['a', 'B', ' ', '\\', '[', ']', '(', ')', '*', '_', '`', '~', '!', '<', '>', '{', '}', '#', '-', '1.', '&amp;', '|', ':', '"', "'", 'é', '東']
    for (let n = 0; n < 2000; n++) {
      let label = ''
      const length = 1 + Math.floor(next() * 12)
      for (let k = 0; k < length; k++) label += alphabet[Math.floor(next() * alphabet.length)]
      const line = embedLine({ href: URL, label })
      const back = parseEmbedLine(line)
      expect({ label, line, back }).toEqual({ label, line, back: { href: URL, label: label.trim() } })
      const md = `# Doc\n\n${line}\n`
      expect({ label, md: roundTrip(md, 'requirements') }).toEqual({ label, md })
    }
  })

  it('a long line of brackets is read quickly', () => {
    const started = performance.now()
    expect(parseEmbedLine(`[${'['.repeat(50_000)}](${URL}){embed}`)).toBeUndefined()
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

describe('the block in the editor, the CRDT and a suggestion', () => {
  it('the schema takes it as an atom block at the top level of every kind, never inside a list item or a quote', () => {
    for (const kind of ['requirements', 'bugfix', 'design', 'tasks', 'steering', 'product', 'system_design'] as const) {
      const schema = specSchema(kind)
      const type = schema.nodes[N.specEmbed]!
      expect(type.isBlock && type.isAtom && type.isLeaf).toBe(true)
      expect(Object.keys(type.spec.attrs ?? {}).sort()).toEqual(['gap', 'href', 'label', 'src', 'srcHash', 'srcNext', 'suggestion'].sort())
      const embed = type.create({ href: URL, label: 'Demo' })
      const paragraph = schema.nodes[N.paragraph]!.create()
      expect(() => schema.nodes[N.doc]!.createChecked(null, [paragraph, embed])).not.toThrow()
      expect(() => schema.nodes[N.blockquote]!.createChecked(null, [embed])).toThrow()
      expect(() => schema.nodes[N.listItem]!.createChecked(null, [paragraph, embed])).toThrow()
    }
  })

  it('comes back byte for byte through the shared document, and an edit there writes the new line', () => {
    const md = `# Doc\n\n[Demo](${URL}){embed}\n\nText.\n`
    const doc = A.fromMarkdown(md, 'design')
    expect(A.toMarkdown(doc, 'design')).toBe(md)
    const copy = A.createDoc()
    A.applyUpdate(copy, A.encodeState(doc))
    expect(A.toMarkdown(copy, 'design')).toBe(md)
    A.edit(
      doc,
      'design',
      (tr) => {
        tr.doc.forEach((node, offset) => {
          if (node.type.name === N.specEmbed) tr.setNodeMarkup(offset, undefined, { ...node.attrs, label: 'Renamed' })
        })
      },
      'test',
    )
    expect(A.toMarkdown(doc, 'design')).toBe(`# Doc\n\n[Renamed](${URL}){embed}\n\nText.\n`)
  })

  it('an update that adds an embed passes the check of incoming updates', () => {
    const base = A.fromMarkdown('# Doc\n', 'design')
    const other = A.createDoc()
    A.applyUpdate(other, A.encodeState(base))
    A.applyMarkdown(other, `# Doc\n\n[Demo](${URL}){embed}\n`, 'design', 'test')
    const update = A.encodeState(other)
    expect(() => A.validateUpdate(update, 'design', base)).not.toThrow()
  })

  it('a proposed embed is told by its name, one without a name by its address', () => {
    const schema = specSchema('requirements')
    const read = (markdown: string) => (parseSpecMarkdown(markdown, 'requirements').doc.content ?? []).map((json) => schema.nodeFromJSON(json))
    const doc = A.fromMarkdown(`# Doc\n\n[Office days](${URL}){embed}\n`, 'requirements')
    const now = A.read(doc, 'requirements')
    const from = now.child(0).nodeSize
    A.edit(doc, 'requirements', (tr) => proposeBlockSuggestion(tr, { id: 'agent-1', from, to: from + now.child(1).nodeSize, blocks: read(`[](${ASSET}){embed}\n`) }), 'test')
    expect(suggestionsIn(A.read(doc, 'requirements')).get('agent-1')).toMatchObject({ kind: 'replace', deleted: 'Office days', inserted: ASSET })
  })

  it('an agent may propose an embed as a whole-block insertion; accepting writes it, rejecting leaves the text as it was', () => {
    for (const decision of ['accept', 'reject'] as const) {
      const before = '# Doc\n'
      const doc = A.fromMarkdown(before, 'requirements')
      const end = A.read(doc, 'requirements').content.size
      const added = (parseSpecMarkdown(`[Demo](${URL}){embed}\n`, 'requirements').doc.content ?? []).map((json) => specSchema('requirements').nodeFromJSON(json))
      A.edit(doc, 'requirements', (tr) => proposeBlockSuggestion(tr, { id: 'agent-1', from: end, to: end, blocks: added }), 'test')
      const pending = A.read(doc, 'requirements').lastChild!
      expect(pending.type.name).toBe(N.specEmbed)
      expect(blockSuggestionOf(pending)).toEqual({ kind: 'insert', id: 'agent-1' })
      // a pending insertion is not part of the Markdown
      expect(A.toMarkdown(doc, 'requirements')).toBe(before)
      A.edit(doc, 'requirements', (tr) => decideSuggestion(tr, 'agent-1', decision), 'test')
      expect({ decision, md: A.toMarkdown(doc, 'requirements') }).toEqual({ decision, md: decision === 'accept' ? `# Doc\n\n[Demo](${URL}){embed}\n` : before })
    }
  })
})
