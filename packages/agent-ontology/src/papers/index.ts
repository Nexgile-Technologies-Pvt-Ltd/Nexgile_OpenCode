/** What the papers of a company say about its words, its numbers and its tables, each with the sentence (DRF-3, docs/cloud/company-map-drafts.md): a model reads, and code looks up every word. */
export * from './evidence.ts'
export * from './leads.ts'
export * from './meanings.ts'
export * from './places.ts'
export { PAPERS_PROMPT_VERSION, paperParts } from './question.ts'
export { isMadeOf, nameKey, standsIn } from './stems.ts'
export { halves, type DocumentPart } from '../from-documents/model.ts'
