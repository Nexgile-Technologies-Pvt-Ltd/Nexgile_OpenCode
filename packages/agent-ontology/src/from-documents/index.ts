/** Drafts of rules from written procedures, each with the sentence that it comes from (ONT-4, docs/agents/drafts-from-documents.md). */
export { amountsIn, type WrittenAmount } from './amounts.ts'
export type { FoundRole, ThrownAway } from './answer.ts'
export { readDocument, type Block, type OpenChange, type ReadDocument, type WrittenDocument } from './document.ts'
export * from './draft.ts'
export { PROMPT_VERSION } from './model.ts'
export { QuoteBook, signsOf, type FoundQuote, type QuoteProblem } from './quotes.ts'
export { sayRule, type RuleForm } from './reading.ts'
export { NOBODY_NAMED, type DraftedRule } from './rules.ts'
