/**
 * The neutral tree of a document (SGN-3): one case for every kind of block, for which a new kind fails the type check,
 * every kind of node in `NODE_USE`, the places as the editor's document numbers them, and suggestions left out or kept.
 */
import { describe, expect, it } from 'bun:test'
import type { JSONContent } from '@tiptap/core'
import { parseSpecMarkdown } from '../codec.ts'
import { acceptedOffset, acceptedTree, documentTree, headingsOfTree, inlineByPlace, inlineText, NODE_USE, placeFingerprint, placeOfPosition, textBlocks, type TreeBlock, type TreeBlockType } from '../document-tree.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { specSchema } from '../schema.ts'

const parse = (markdown: string, kind: SpecDocumentKind = 'design') => parseSpecMarkdown(markdown, kind).doc
const tree = (markdown: string, kind?: SpecDocumentKind) => documentTree(parse(markdown, kind))
const text = (value: string) => ({ type: 'text' as const, text: value })

/** Every kind of block, as it is written and as the tree has it. */
const CASES: Record<TreeBlockType, { markdown: string; block: unknown; kind?: 'tasks' }> = {
  heading: { markdown: '## Rate *limits*', block: { type: 'heading', level: 2, place: 0, inline: [text('Rate '), { ...text('limits'), italic: true }] } },
  paragraph: {
    markdown: 'A **b** ~~c~~ ==d== `e` [f](https://x.example)\\\n![g](/p.png "h")',
    block: {
      type: 'paragraph',
      place: 0,
      inline: [
        text('A '),
        { ...text('b'), bold: true },
        text(' '),
        { ...text('c'), strike: true },
        text(' '),
        { ...text('d'), highlight: true },
        text(' '),
        { ...text('e'), code: true },
        text(' '),
        { ...text('f'), href: 'https://x.example' },
        { type: 'break' },
        { type: 'picture', src: '/p.png', alt: 'g', title: 'h' },
      ],
    },
  },
  quote: { markdown: '> Said', block: { type: 'quote', blocks: [{ type: 'paragraph', place: 0, inline: [text('Said')] }] } },
  list: {
    markdown: '3) three\n4) four\n   - inner',
    block: {
      type: 'list',
      ordered: true,
      start: 3,
      delimiter: ')',
      items: [
        [{ type: 'paragraph', place: 0, inline: [text('three')] }],
        [{ type: 'paragraph', place: 1, inline: [text('four')] }, { type: 'list', ordered: false, start: 1, delimiter: '.', items: [[{ type: 'paragraph', place: 2, inline: [text('inner')] }]] }],
      ],
    },
  },
  tasks: {
    markdown: '- [x] 1. Build\n  - Steps first\n  - _Requirements: 1.1_\n  - [-]* 1.1 Part\n  ```ts\n  x\n  ```\n- [~] Later',
    kind: 'tasks',
    block: {
      type: 'tasks',
      lines: [
        { type: 'task', place: 0, depth: 0, state: 'done', optional: false, id: '1.', inline: [text('Build')] },
        { type: 'line', place: 1, depth: 1, mark: '•', inline: [text('Steps first')] },
        { type: 'meta', place: 2, depth: 1, key: 'Requirements', value: '1.1', bullet: true },
        { type: 'task', place: 3, depth: 1, state: 'doing', optional: true, id: '1.1', inline: [text('Part')] },
        { type: 'code', depth: 1, block: { type: 'code', place: 4, language: 'ts', text: 'x' } },
        { type: 'task', place: 5, depth: 0, state: 'queued', optional: false, id: null, inline: [text('Later')] },
      ],
    },
  },
  rule: { markdown: '***', block: { type: 'rule', place: 0 } },
  code: { markdown: '```ts title\nconst a = 1\n```', block: { type: 'code', place: 0, language: 'ts', text: 'const a = 1' } },
  diagram: { markdown: '```mermaid\nflowchart TD\n  A --> B\n```', block: { type: 'diagram', place: 0, text: 'flowchart TD\n  A --> B' } },
  design: { markdown: '```component\nname: Billing\n```', block: { type: 'design', place: 0, text: 'name: Billing', parsed: expect.objectContaining({ ok: true }) } },
  table: {
    markdown: '| a | b |\n| :-- | --: |\n| 1 | **2** |',
    block: {
      type: 'table',
      rows: [
        { header: true, cells: [{ place: 0, align: 'left', inline: [text('a')] }, { place: 1, align: 'right', inline: [text('b')] }] },
        { header: false, cells: [{ place: 2, align: 'left', inline: [text('1')] }, { place: 3, align: 'right', inline: [{ ...text('2'), bold: true }] }] },
      ],
    },
  },
  embed: { markdown: '[Prototype: checkout](/api/v1/orgs/x/attachments/y){embed}', block: { type: 'embed', place: 0, href: '/api/v1/orgs/x/attachments/y', label: 'Prototype: checkout' } },
  raw: { markdown: '<div>as it is</div>', block: { type: 'raw', place: 0, text: '<div>as it is</div>' } },
}

describe('the numbers of acceptance criteria', () => {
  const listsOf = (markdown: string) => tree(markdown, 'requirements').flatMap((b) => (b.type === 'list' ? [[b.start, ...b.items.flat().map((item) => (item.type === 'paragraph' ? `${item.place} ${inlineText(item.inline)}` : item.type))]] : []))

  it('are the ones written, since a file counts by itself: a list for each stretch that counts on', () => {
    const criteria = '#### Acceptance Criteria\n\n1. one\n3. three\n4. four\n2. two\n\n#### Steps\n\n1. first\n1. second\n'
    expect(listsOf(`### Requirement 1: Pay\n\n${criteria}`)).toEqual([
      [1, '2 one'],
      [3, '3 three', '4 four'],
      [2, '5 two'],
      [1, '7 first', '8 second'],
    ])
  })
})

describe('documentTree', () => {
  it('a numbered line of a list that is kept line by line has its number (SCP-10)', () => {
    const { doc } = parseSpecMarkdown('3) THE shop SHALL refund it\n   _Variants: DE_', 'requirements')
    expect(documentTree(doc)).toEqual([
      { type: 'tasks', lines: [{ type: 'line', place: 0, depth: 0, mark: '3)', inline: [text('THE shop SHALL refund it')] }, { type: 'meta', place: 1, depth: 1, key: 'Variants', value: 'DE', bullet: false }] },
    ])
  })

  for (const [type, { markdown, block, kind }] of Object.entries(CASES)) {
    it(`reads a ${type}`, () => {
      expect(tree(markdown, kind)).toEqual([block] as never)
    })
  }

  it('has a use for every node and mark of the schema, and every node it calls a block comes out as one', () => {
    // a contract's schema has the one block that no other document has
    const { nodes, marks } = { nodes: { ...specSchema('skill').nodes, ...specSchema('contract').nodes }, marks: specSchema('skill').marks }
    expect(Object.keys(NODE_USE).sort()).toEqual([...Object.keys(nodes), ...Object.keys(marks)].sort())
    const seen = new Set<string>()
    const visit = (node: JSONContent) => {
      seen.add(node.type!)
      for (const mark of node.marks ?? []) seen.add(mark.type)
      for (const child of node.content ?? []) visit(child)
    }
    for (const { markdown, kind } of Object.values(CASES)) visit(parse(markdown, kind))
    visit(parse('openapi: 3.1.0\n', 'contract'))
    const unread = Object.entries(NODE_USE).filter(([name, use]) => use !== 'left_out' && !name.startsWith('suggestion') && !seen.has(name))
    expect(unread).toEqual([])
  })

  it('reads an API contract as one block of code, as it is written', () => {
    expect(tree('openapi: 3.1.0\ninfo: { title: "# A" }', 'contract')).toEqual([{ type: 'code', place: 0, language: null, text: 'openapi: 3.1.0\ninfo: { title: "# A" }' }])
  })

  it('leaves out a comment of the Markdown, such as the guidance of a template, and keeps its place', () => {
    expect(tree('<!-- Numbered tasks, e.g. "1.1" -->\n\nText')).toEqual([{ type: 'paragraph', place: 1, inline: [text('Text')] }])
    expect(tree('<!-- a\nb --> <!-- c -->')).toEqual([])
    // text beside a comment stays
    expect(tree('<!-- a --><div>b</div><!-- c -->')).toMatchObject([{ type: 'raw', place: 0 }])
  })

  it('leaves front matter out, and its place is not given to the text after it', () => {
    expect(tree('---\nname: a\n---\n\n# Title', 'skill')).toEqual([{ type: 'heading', level: 1, place: 1, inline: [text('Title')] }])
  })
})

describe('places', () => {
  const all = Object.values(CASES)
    .filter((c) => !c.kind)
    .map((c) => c.markdown)
    .join('\n\n')

  it('are the numbers of the text blocks of the document the editor holds', () => {
    const doc = specSchema('design').nodeFromJSON(parse(all))
    const blocks = textBlocks(doc)
    const byPlace = inlineByPlace(documentTree(parse(all)))
    expect(blocks.map((b) => b.place)).toEqual(blocks.map((_, i) => i))
    expect(byPlace.size).toBeGreaterThan(8)
    // the same words at the same place, a picture and a break aside
    for (const [place, inline] of byPlace) {
      const words = inline.map((i) => (i.type === 'text' ? i.text : '')).join('')
      expect(blocks[place]!.node.textContent).toBe(words)
    }
  })

  it('a position is in its block, and a picture counts as one', () => {
    const doc = specSchema('design').nodeFromJSON(parse('One\n\n- Two ![p](/p.png) three'))
    const blocks = textBlocks(doc)
    for (const { place, node, pos } of blocks) {
      for (let offset = 0; offset <= node.content.size; offset++) expect(placeOfPosition(blocks, pos + 1 + offset)).toEqual({ place, offset })
    }
    expect(placeOfPosition(blocks, 10_000)).toBeNull()
    expect(placeOfPosition([], 1)).toBeNull()
  })

  it('a fingerprint is the same for the same words, whatever the white space, and of letters a bookmark may have', () => {
    expect(placeFingerprint('A  shop\ntakes cards ')).toBe(placeFingerprint('A shop takes cards'))
    expect(placeFingerprint('Cafe\u0301')).toBe(placeFingerprint('Café'))
    expect(placeFingerprint('A shop')).not.toBe(placeFingerprint('A shoq'))
    expect(placeFingerprint('漢字')).toMatch(/^[A-Za-z0-9_]{1,20}$/)
  })
})

describe('suggestions', () => {
  const insert = { type: 'suggestionInsert', attrs: { suggestionId: 's1' } }
  const remove = { type: 'suggestionDelete', attrs: { suggestionId: 's2' } }
  const doc: JSONContent = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [text('Pay '), { ...text('soon'), marks: [remove] }, { ...text('now'), marks: [insert] }, text(' please')] },
      { type: 'horizontalRule', attrs: { suggestion: 'insert:s3' } },
      { type: 'horizontalRule', attrs: { suggestion: 'delete:s4' } },
      { type: 'paragraph', content: [{ ...text('both'), marks: [remove, insert] }] },
    ],
  }

  it('stand on the texts and blocks they change; what one inserts and another takes out is an insertion', () => {
    const [paragraph, added, gone, both] = documentTree(doc)
    expect((paragraph as { inline: unknown }).inline).toEqual([text('Pay '), { ...text('soon'), change: { kind: 'delete', id: 's2' } }, { ...text('now'), change: { kind: 'insert', id: 's1' } }, text(' please')])
    expect(added).toMatchObject({ type: 'rule', change: { kind: 'insert', id: 's3' } })
    expect(gone).toMatchObject({ type: 'rule', change: { kind: 'delete', id: 's4' } })
    expect((both as { inline: unknown[] }).inline).toEqual([{ ...text('both'), change: { kind: 'insert', id: 's1' } }])
  })

  /** The inline content of a paragraph. */
  const inlineOf = (block: TreeBlock | undefined) => (block?.type === 'paragraph' ? block.inline : [])

  it('the accepted tree has neither, in every block that holds text; its places stay', () => {
    const accepted = acceptedTree(documentTree(doc))
    expect(JSON.stringify(accepted)).not.toContain('change')
    expect(accepted.map((b) => ('inline' in b ? inlineText(b.inline) : b.type))).toEqual(['Pay soon please', 'rule', ''])
    expect((accepted[1] as { place: number }).place).toBe(2)
    const nested: TreeBlock[] = [
      { type: 'quote', blocks: documentTree(doc) },
      { type: 'list', ordered: false, start: 1, delimiter: '.', items: [documentTree(doc)] },
      { type: 'table', rows: [{ header: false, cells: [{ place: 9, align: null, inline: inlineOf(documentTree(doc)[0]) }] }] },
      { type: 'tasks', lines: [{ type: 'line', place: 10, depth: 0, mark: '•', inline: inlineOf(documentTree(doc)[0]) }] },
    ]
    expect(JSON.stringify(acceptedTree(nested))).not.toMatch(/change|now/)
    const row = (id: string, suggestion: string | null) => ({ type: 'specTableRow', attrs: { suggestion }, content: [{ type: 'specTableCell', content: [{ type: 'text', text: id }] }] })
    const table = documentTree({ type: 'doc', content: [{ type: 'specTable', content: [row('stays', null), row('comes', 'insert:s5'), row('goes', 'delete:s6')] }] })
    expect(table).toMatchObject([{ rows: [{}, { change: { kind: 'insert', id: 's5' } }, { change: { kind: 'delete', id: 's6' } }] }])
    expect(acceptedTree(table)).toEqual([{ type: 'table', rows: [0, 2].map((place) => ({ header: false, cells: [{ place, align: null, inline: [text(place ? 'goes' : 'stays')] }] })) }])
  })

  it('an offset moves back by what is left out before it', () => {
    const inline = inlineOf(documentTree(doc)[0])
    expect([0, 4, 8, 9, 11, 13, 18].map((offset) => acceptedOffset(inline, offset))).toEqual([0, 4, 8, 8, 8, 10, 15])
  })
})

it('headingsOfTree finds those in quotes and lists too', () => {
  expect(headingsOfTree(tree('# A\n\n> ## B\n\n- ### C')).map((h) => [h.level, inlineText(h.inline)])).toEqual([[1, 'A'], [2, 'B'], [3, 'C']])
})
