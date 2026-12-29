/**
 * The search in documents by words, by meaning, or by both (#1994): shelves with documents, an index over their parts, and the models that make
 * vectors of them. docs/agents/search.md says how it works.
 */
export { codesOf, hasCode, saysSomething } from './codes.ts'
export { HERE, modelHere, type HereOptions } from './here.ts'
export type { HowToOrder } from './best-of.ts'
export { type AboutReaders, OutsideSearch, type OutsideIndex, type OutsideOfBases, type OutsideSearchParts, readersOf, type RightsIn, WITHIN_MS } from './outside.ts'
export { type FieldProblem, type MatchedField, OUR_FIELDS, type OurField } from './matching.ts'
export { type NotUsable, type TriedIndex, type TriedModel, tryIndex, whyNotUsable } from './try-index.ts'
export { type NotSorted, SecondReader } from './second-reader.ts'
export { joinByRank, RANK_CONSTANT, type FoundBy, type Joined, type Lists } from './join.ts'
export { MOST_PARTS_ASKED, baseCondition, changedSettings, EARLIER_SETTINGS, fixedConditions, settingsProblem, USUAL_PARTS, USUAL_SETTINGS } from './settings.ts'
export { type Scale, UNKNOWN_SCALE } from './order.ts'
export { sortingHere, type SortingModel } from './sorting.ts'
export { type SearchModelTried, trySorting, tryVectors } from './try.ts'
export { createVectorModels, type VectorModels, type VectorModelsParts } from './models.ts'
export { DocumentSearch, type DocumentSearchParts, type FoundPart, type ReleaseIndex, type SearchAnswer, type SearchQuestion, type WithoutMeaning } from './search.ts'
export { digestOf, putDocument, Shelves, type ShelvedDocument } from './shelves.ts'
export { type Asker, type NoVector, QuestionVectors, type QuestionVectorsParts } from './question.ts'
export { passageVectors, type PassageVectorsParts } from './passages.ts'
export { MANY_PARTS, SEARCH_TROUBLES, SearchIndexer, type SearchedRelease, type SearchIndexerParts, type SearchLog } from './indexer.ts'
export { ofLengthOne, passageText, VectorProblem, type Made, type PassageText, type VectorModel, type VectorProblemCode } from './vectors.ts'
export { anyForm, candidatesOf, exactly, findByWords, indexedPart, indexWords, rarityOf, short, type ByWords, type PartHit } from './words.ts'
