/** From files to the parts of their text that fit a question. */
export type { Block, Converted, FileText, Unreadable } from './blocks.ts'
export { Blocks, WHY_UNREADABLE } from './blocks.ts'
export { formOf, type Form } from './convert.ts'
export { addHtml } from './html.ts'
export { chooseParts, type Choice, type Chosen, type Part, type ReadFile } from './parts.ts'
export { createDocumentReader, type DocumentReader } from './reader.ts'
export { withoutStruck } from './struck.ts'
export { likeness, wordsOf } from './words.ts'
