/** The text of scans and photos (FIL-2): each page is recognised once, in a process of its own, and kept with its case. */
export { type PageForm } from './draw.ts'
export { createPageReader, type PageAnswer, type PageReader } from './page-reader.ts'
export { type Languages, NoRoomToRead, type OwnerOfFile, ReadPages, type ReadPagesOptions } from './read-pages.ts'
export { linesOf, type PageOfFile, textOfPages } from './text.ts'
export { isUnclear, type KeptPage, type KeptWord, wordsOf } from './words.ts'
