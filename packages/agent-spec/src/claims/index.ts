/**
 * Whether every sentence of an answer rests on what was read (SAF-5, docs/agents/sources-of-answers.md). Here is what needs no model: the sentences
 * of an answer, the passages of what was read, and what a program can hold against each other: numbers, days, times, codes, addresses and names.
 * `packages/agent-runtime/src/claims` asks the model what a sentence means.
 */
export { factsIn, type Fact, type FactKind } from './facts.ts'
export { type Claim, claimsOf, type Elsewhere, type NumberedPassage, ReadIndex, type ReadSource } from './hold.ts'
export { type CheckedTexts, linesOf, type SentenceLine } from './lines.ts'
export { markOf, type Passage, passagesOf, type ReadText } from './passages.ts'
export { isEnough, percentOf, type Share } from './score.ts'
export { type Sentence, sentencesOf } from './sentences.ts'
export { type AnswerText, type StretchOfField, textsIn, withoutSentences } from './texts.ts'
