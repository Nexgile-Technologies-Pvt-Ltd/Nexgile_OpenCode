/** What people wrote down before there was a map, in notes and in terms, as entries of it (CMP-6, docs/cloud/company-map-notes.md). */
export { compareTexts, otherMeaning, type Compared } from './differ.ts'
export { findOf, noEntryBecause, sourcesOfSaying, tableOfRule, textOfEntry, wordsOfEntry, type NoEntry, type Saying } from './find.ts'
export { SAYINGS_PROMPT_VERSION } from './model.ts'
export { readSayings, type Became, type JoinedTo, type KnownEntry, type ReadOptions, type SayingsRun } from './read.ts'
export { isSameTerm, isSameWord, Terms, wordsOf } from './words.ts'
