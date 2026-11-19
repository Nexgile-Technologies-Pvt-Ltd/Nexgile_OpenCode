import { describe, expect, it } from 'bun:test'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TableKit } from '@tiptap/extension-table'
import { Markdown } from '@tiptap/markdown'
import { tiptapCodeBlock } from '../TiptapCodeBlockView'
import { MermaidBlock } from '../extensions/MermaidBlock'
import { postprocessMarkdownFromOfficial, preprocessMarkdownForOfficial } from '../TiptapMarkdownEditor'
import { preserveUntouchedBlocks, splitMarkdownBlocks } from '../markdown-roundtrip'

const TABLE = '| Plan | Price |\n|------|------:|\n| Basic | 9 |\n| Pro | 29 |'
const MERMAID = '```mermaid\ngraph TD\n  A-->B\n\n  B-->C\n```'
const CODE = '```ts\nconst x = 1\n\nconst y = 2\n```'
const DOC = `# Launch plan\n\nIntro paragraph.\n\n${TABLE}\n\n${MERMAID}\n\n${CODE}\n\n* one\n* two\n\nLast paragraph.\n`

/** The doc editor's engine: official Markdown with tables, code blocks and Mermaid. */
function load(markdown: string) {
  const editor = new Editor({
    extensions: [StarterKit.configure({ codeBlock: false }), TableKit, tiptapCodeBlock, MermaidBlock, Markdown.configure({ markedOptions: { gfm: true } })],
    content: preprocessMarkdownForOfficial(markdown),
    contentType: 'markdown',
  })
  const md = () => postprocessMarkdownFromOfficial(editor.getMarkdown())
  return { editor, md }
}

describe('Markdown round trip (ART-39)', () => {
  it('splits top-level blocks, a fence with blank lines being one', () => {
    const { blocks } = splitMarkdownBlocks(DOC)
    expect(blocks.map((b) => b.text)).toEqual(['# Launch plan', 'Intro paragraph.', TABLE, MERMAID, CODE, '* one\n* two', 'Last paragraph.'])
  })

  it('gives back the original when nothing was edited', () => {
    const { editor, md } = load(DOC)
    const normalized = md()
    expect(normalized).not.toBe(DOC) // the editor writes its own style…
    expect(preserveUntouchedBlocks(DOC, normalized, md())).toBe(DOC) // …which is not saved
    editor.destroy()
  })

  it('keeps a table, a Mermaid fence and a code block byte-identical when a paragraph is edited', () => {
    const { editor, md } = load(DOC)
    const normalized = md()
    const heading = editor.state.doc.child(0)
    editor.chain().setTextSelection(heading.nodeSize + 1 + 'Intro paragraph'.length).insertContent({ type: 'text', text: ', edited by the person' }).run()
    const saved = preserveUntouchedBlocks(DOC, normalized, md())
    expect(saved).toBe(DOC.replace('Intro paragraph.', 'Intro paragraph, edited by the person.'))
    expect(saved).toContain(TABLE)
    expect(saved).toContain(MERMAID)
    expect(saved).toContain(CODE)
    editor.destroy()
  })

  it('writes a new block in the editor style and keeps the rest', () => {
    const { editor, md } = load(DOC)
    const normalized = md()
    editor.chain().setTextSelection(editor.state.doc.content.size - 1).insertContent([{ type: 'paragraph', content: [{ type: 'text', text: 'Added.' }] }]).run()
    const saved = preserveUntouchedBlocks(DOC, normalized, md())
    expect(saved.startsWith(DOC.replace('Last paragraph.\n', ''))).toBe(true)
    expect(saved).toContain('Added.')
    expect(saved.endsWith('\n')).toBe(true)
    editor.destroy()
  })

  it('drops the empty paragraph the editor keeps at the end', () => {
    const original = '# Plan\n\n* one\n* two\n'
    expect(preserveUntouchedBlocks(original, '# Plan\n\n- one\n- two', '# Plan\n\n- one\n- two\n\n&nbsp;\n')).toBe(original)
    expect(preserveUntouchedBlocks(original, '# Plan\n\n- one\n- two\n\n&nbsp;', '# Plan\n\nNew.\n\n- one\n- two\n\n&nbsp;\n')).toBe('# Plan\n\nNew.\n\n* one\n* two\n')
    // One the document had stays
    expect(preserveUntouchedBlocks('a\n\n&nbsp;\n', 'a\n\n&nbsp;', 'b\n\n&nbsp;')).toContain('&nbsp;')
  })

  it('takes an edited table from the editor', () => {
    const { editor, md } = load(DOC)
    const normalized = md()
    const edited = md().replace('| Pro   | 29    |', '| Pro   | 39    |')
    const saved = preserveUntouchedBlocks(DOC, normalized, edited)
    expect(saved).toContain('| Pro   | 39    |')
    expect(saved).toContain(MERMAID)
    expect(saved).toContain('Intro paragraph.\n\n|')
    editor.destroy()
  })
})
