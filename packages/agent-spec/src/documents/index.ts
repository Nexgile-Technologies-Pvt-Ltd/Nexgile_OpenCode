/** From the text of a document to the parts of it that fit a question. */
export type { Block, Converted, FileText, NotRead, Unreadable } from './blocks.ts'
export { Blocks, MOST_CHARACTERS, unreadable, WHY_UNREADABLE } from './blocks.ts'
export { convertPlain, decoded } from './plain.ts'
export { chooseParts, cut, partsOf, type Choice, type Chosen, type Part, type ReadFile } from './parts.ts'
export { fitting, partsOfDocument, searchDocuments, searchWords, type Found, type Shelved } from './search.ts'
export { eachStruck, plainWords, struck, withoutStruck } from './struck.ts'
export { tellingWords } from './telling-words.ts'
export { Finder, likeness, wordsOf } from './words.ts'
