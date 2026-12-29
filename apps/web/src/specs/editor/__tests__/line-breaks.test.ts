/**
 * How the page reads typing back from the DOM (`LineBreaksAsText`): a soft line break in a paragraph, and a suggested
 * line break (SPC-04), are "\n" text, and stay text when ProseMirror reads the block again; ProseMirror's own reading
 * makes them hard breaks. A paste and a read of several blocks keep the default reading. The DOM here is the few
 * fields ProseMirror's parser reads (no DOM in unit tests; the end-to-end tests type next to a line break).
 */
import { describe, expect, test } from 'bun:test'
import { DOMParser, type ParseOptions } from '@tiptap/pm/model'
import { N, specSchema } from '@nexgile/spec-editor'
import { LineBreaksAsText } from '../line-breaks'

const schema = specSchema('requirements')

/** An element holding one text node. */
function block(text: string) {
  const node = { nodeType: 3, nodeName: '#text', nodeValue: text, nextSibling: null, previousSibling: null }
  const element = { nodeType: 1, nodeName: 'P', childNodes: [node], firstChild: node }
  Object.assign(node, { parentNode: element })
  return element as unknown as globalThis.Node
}

/** The node types and texts of what was read. */
const read = (parser: DOMParser, text: string, options: ParseOptions) => parser.parse(block(text), options).content.toJSON() as Array<{ type: string; text?: string }>

const inParagraph: ParseOptions = { topNode: schema.nodes[N.paragraph]!.create(), preserveWhitespace: true }

describe('LineBreaksAsText', () => {
  test('a "\\n" in a block is read as text, where ProseMirror’s own reading makes a hard break', () => {
    expect(read(new LineBreaksAsText(schema), 'line one\nline two', inParagraph)).toEqual([{ type: 'text', text: 'line one\nline two' }])
    expect(read(DOMParser.fromSchema(schema), 'line one\nline two', inParagraph).map(n => n.type)).toEqual(['text', N.hardBreak, 'text'])
  })

  test('a suggested line break typed after stays one text with what follows', () => {
    expect(read(new LineBreaksAsText(schema), '\nLinks', inParagraph)).toEqual([{ type: 'text', text: '\nLinks' }])
  })

  test('a paste and a read that is not inside one block keep the default reading', () => {
    const parser = new LineBreaksAsText(schema)
    const pasted = parser.parseSlice(block('a\nb'), { preserveWhitespace: true, context: schema.node(N.doc, null, [schema.nodes[N.paragraph]!.create()]).resolve(1) })
    expect(pasted.content.toJSON().map((n: { type: string }) => n.type)).toEqual(['text', N.hardBreak, 'text'])
    const wide = parser.parse(block('a\nb'), { preserveWhitespace: true })
    expect(wide.firstChild?.content.toJSON().map((n: { type: string }) => n.type)).toEqual(['text', N.hardBreak, 'text'])
  })

  test('the reading of the document’s own code blocks is unchanged ("full" already)', () => {
    const options: ParseOptions = { topNode: schema.nodes[N.specCodeBlock]!.create(), preserveWhitespace: 'full' }
    expect(read(new LineBreaksAsText(schema), 'a\nb', options)).toEqual([{ type: 'text', text: 'a\nb' }])
  })
})
