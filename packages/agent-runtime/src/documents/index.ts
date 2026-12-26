/** From files to the parts of their text that fit a question. What is done with a text alone stands in the package format, because Studio does it too. */
export { formOf, type Form } from './convert.ts'
export { addHtml } from './html.ts'
export { createDocumentReader, type DocumentReader } from './reader.ts'
export { Blocks, chooseParts, convertPlain, cut, likeness, WHY_UNREADABLE, withoutStruck, wordsOf } from '@nexgile/agent-spec/documents'
export type { Block, Choice, Chosen, Converted, FileText, Part, ReadFile, Unreadable } from '@nexgile/agent-spec/documents'
