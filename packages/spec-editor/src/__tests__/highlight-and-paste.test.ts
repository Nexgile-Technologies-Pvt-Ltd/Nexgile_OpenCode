/**
 * EDT-5 in the codec: the highlight mark (`==text==`) and its round trip, and pasted Markdown read as blocks.
 */
import { describe, expect, it } from 'bun:test'
import type { JSONContent } from '@tiptap/core'
import { Editor } from '@tiptap/core'
import { parseSpecMarkdown, roundTrip, serializeSpecDoc } from '../codec.ts'
import { parseInline, writeInline } from '../inline.ts'
import { N, SOURCE_ATTRS } from '../nodes.ts'
import { blocksOfPastedMarkdown } from '../paste.ts'
import { HIGHLIGHT_INPUT, specEditorExtensions, specSchema } from '../schema.ts'
import { stripSources } from './corpus.ts'

const highlighted = (text: string, marks: JSONContent['marks'] = []) => ({ type: N.text, text, marks: [...(marks ?? []), { type: N.highlight }] })

describe('the highlight mark', () => {
  it('is in the schema of every kind and draws as <mark>', () => {
    const schema = specSchema('requirements')
    expect(schema.marks[N.highlight]).toBeDefined()
    expect(specSchema('product').marks[N.highlight]).toBeDefined()
    const mark = schema.marks[N.highlight]!.create()
    expect(mark.type.spec.toDOM?.(mark, true)).toEqual(['mark', { class: 'spec-highlight' }, 0])
  })

  it('reads `==text==` as highlighted text, and `~~`, `**` and links around or inside it', () => {
    expect(parseInline('a ==key== b')).toEqual([{ type: N.text, text: 'a ' }, highlighted('key'), { type: N.text, text: ' b' }])
    expect(parseInline('**==both==**')).toEqual([highlighted('both', [{ type: N.bold, attrs: { delim: '**' } }])])
    expect(parseInline('==[link](https://x.test)==')).toEqual([{ type: N.text, text: 'link', marks: [{ type: N.link, attrs: { href: 'https://x.test', title: null } }, { type: N.highlight }] }])
  })

  it('leaves other runs of `=` as text: one, three, spaced, unclosed', () => {
    for (const text of ['a = b', 'a == b', 'x === y', '===', 'a ==b', '=x=', '==open only']) {
      expect(parseInline(text)).toEqual([{ type: N.text, text }])
    }
  })

  it('round-trips byte for byte in every document kind, and survives an edit of its block', () => {
    const markdown = '# Rate limits\n\nRequests are limited to ==100 a minute== per token.\n\n- a ==listed== item\n'
    for (const kind of ['requirements', 'design', 'tasks', 'system_design'] as const) expect(roundTrip(markdown, kind)).toBe(markdown)
    // the canonical text (sources taken off: an edited block) writes the highlight as `==…==` too
    const { doc, meta } = parseSpecMarkdown(markdown, 'design')
    expect(serializeSpecDoc(stripSources(doc), meta)).toBe(markdown)
  })

  it('a new highlight is written `==…==` and reads back as the same highlight (export, then import)', () => {
    const doc: JSONContent = {
      type: N.doc,
      content: [{ type: N.paragraph, content: [{ type: N.text, text: 'Keep ' }, highlighted('this part'), { type: N.text, text: ' marked.' }] }],
    }
    const exported = serializeSpecDoc(doc)
    expect(exported).toBe('Keep ==this part== marked.\n')
    const imported = parseSpecMarkdown(exported, 'requirements').doc
    expect(imported.content![0]!.content).toEqual(doc.content![0]!.content)
  })

  it('text holding `==` that is not a highlight is escaped so it reads back as text', () => {
    const nodes = [{ type: N.text, text: 'see ==b== here' }]
    const written = writeInline(nodes, { eol: '\n' })
    expect(written).toBe('see \\=\\=b\\=\\= here')
    expect(parseInline(written)).toEqual(nodes)
  })

  it('Mod+Shift+H’s command highlights the selection, and again removes it', () => {
    const editor = new Editor({ extensions: specEditorExtensions('requirements'), content: { type: N.doc, content: [{ type: N.paragraph, content: [{ type: N.text, text: 'one two' }] }] } })
    try {
      editor.chain().setTextSelection({ from: 5, to: 8 }).toggleHighlight().run()
      expect(serializeSpecDoc(editor.state.doc)).toBe('one ==two==\n')
      editor.chain().setTextSelection({ from: 5, to: 8 }).toggleHighlight().run()
      expect(serializeSpecDoc(editor.state.doc)).toBe('one two\n')
    } finally {
      editor.destroy()
    }
  })

  it('typing the closing `==` of `==text==` after a space or at the start of a block highlights the text', () => {
    expect(HIGHLIGHT_INPUT.exec('one ==new==')?.[2]).toBe('new')
    expect(HIGHLIGHT_INPUT.exec('==start==')?.[2]).toBe('start')
    for (const text of ['a==b==', 'one == two ==', 'one ====', 'one ==new=']) expect(HIGHLIGHT_INPUT.exec(text)).toBeNull()
  })

  it('costs no more for 100,000 `=` than for plain text', () => {
    const start = performance.now()
    parseInline('='.repeat(100_000))
    parseInline('==a '.repeat(25_000))
    expect(performance.now() - start).toBeLessThan(2_000)
  })
})

describe('blocksOfPastedMarkdown', () => {
  const types = (blocks: JSONContent[]) => blocks.map((block) => block.type)

  it('reads headings, lists, fences, quotes and tables as the blocks a document holds', () => {
    const blocks = blocksOfPastedMarkdown('## Limits\n\n- one\n- two\n\n```ts\nconst a = 1\n```\n\n> quoted\n\n| a | b |\n| - | - |\n| 1 | 2 |\n')
    expect(types(blocks)).toEqual([N.heading, N.bulletList, N.specCodeBlock, N.blockquote, N.specTable])
    expect(blocks[0]!.attrs?.level).toBe(2)
    expect(blocks[2]!.attrs?.info).toBe('ts')
    expect(blocks[2]!.content).toEqual([{ type: N.text, text: 'const a = 1' }])
  })

  it('carries no source attributes, so the blocks are written as new text', () => {
    const seen: string[] = []
    const visit = (node: JSONContent) => {
      for (const key of Object.keys(node.attrs ?? {})) if ((SOURCE_ATTRS as readonly string[]).includes(key) || key === 'suggestion') seen.push(key)
      node.content?.forEach(visit)
    }
    blocksOfPastedMarkdown('# A\n\n1. one\n2. two\n\n- [ ] 1. Task\n  - _Requirements: 1.1_\n').forEach(visit)
    expect(seen).toEqual([])
  })

  it('reads task lines, and inline formatting with highlights', () => {
    const blocks = blocksOfPastedMarkdown('- [ ] 1. Build it\n\nSome **bold** and ==marked== text.')
    expect(types(blocks)).toEqual([N.specTaskList, N.paragraph])
    expect(blocks[1]!.content!.map((n) => n.marks?.[0]?.type ?? null)).toEqual([null, N.bold, null, N.highlight, null])
  })

  it('never reads front matter, leaves out leading blank lines, and reads CRLF text', () => {
    expect(types(blocksOfPastedMarkdown('---\ntitle: x\n---\n'))).toEqual([N.horizontalRule, N.heading])
    expect(types(blocksOfPastedMarkdown('\n\n# Title\r\n\r\n- a\r\n- b\r\n'))).toEqual([N.heading, N.bulletList])
  })

  it('every block fits the schema of every kind', () => {
    const blocks = blocksOfPastedMarkdown('# A\n\n- one\n\n```\ncode\n```\n\n<div>raw</div>\n')
    for (const kind of ['requirements', 'tasks', 'product', 'steering'] as const) {
      const schema = specSchema(kind)
      for (const block of blocks) expect(() => schema.nodeFromJSON(block).check()).not.toThrow()
    }
  })
})

describe('blocksOfPastedMarkdown and unsafe links', () => {
  it('pastes a link with an unsafe href as its text, and keeps safe and relative ones', () => {
    const [paragraph] = blocksOfPastedMarkdown('[bad](javascript:alert(1)) [good](https://x.test) [rel](../a.md) [mail](mailto:a@b.test)')
    const links = paragraph!.content!.filter((n) => n.marks?.some((m) => m.type === N.link)).map((n) => n.text)
    expect(links).toEqual(['good', 'rel', 'mail'])
    expect(paragraph!.content![0]).toEqual({ type: N.text, text: 'bad' })
    // read with the schema, the text joins the text after it
    expect(specSchema('design').nodeFromJSON(paragraph!).firstChild?.text).toBe('bad ')
  })
})
