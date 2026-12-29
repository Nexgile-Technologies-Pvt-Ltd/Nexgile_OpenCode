import { DOMParser, type Node as ProseMirrorNode, type ParseOptions, type Schema } from '@tiptap/pm/model'
import { suggestionRules } from '../suggestions/beside-struck'

/**
 * Reads typing back with a block's line breaks as text. A soft line break in a paragraph, and a suggested line break
 * (SPC-04), are "\n" text. ProseMirror reads a "\n" it finds in the DOM as the schema's `linebreakReplacement`
 * (TipTap's hard break), so typing next to one turned it into a hard break: `\` in the Markdown, or a suggestion that
 * could no longer be tracked. In the editor's own DOM a "\n" is the document's text, so it is read as written
 * ("full" whitespace, as ProseMirror already reads code blocks). Only the reading of typing in a block changes: a
 * paste keeps the default reading (`parseSlice`), and brings no suggestions.
 */
export class LineBreaksAsText extends DOMParser {
  /** Reads the page, where suggestions are elements of the editor's own. */
  private readonly ofPage: DOMParser

  constructor(schema: Schema) {
    const { rules } = DOMParser.fromSchema(schema)
    super(schema, rules)
    this.ofPage = new DOMParser(schema, [...suggestionRules, ...rules])
  }

  override parse(dom: globalThis.Node, options: ParseOptions = {}): ProseMirrorNode {
    const inBlock = options.preserveWhitespace === true && options.topNode?.inlineContent === true
    return this.ofPage.parse(dom, inBlock ? { ...options, preserveWhitespace: 'full' } : options)
  }
}

/** The start of `text`'s last line: its spaces and tabs. */
export const indentOf = (text: string): string => /[ \t]*/.exec(text.slice(text.lastIndexOf('\n') + 1))![0]
