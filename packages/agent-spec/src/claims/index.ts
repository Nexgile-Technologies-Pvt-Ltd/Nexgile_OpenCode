/**
 * Whether every sentence of an answer rests on what was read (SAF-5, docs/agents/sources-of-answers.md). Here is what needs no model: the sentences
 * of an answer, the passages of what was read, and what a program can hold against each other: numbers, days, times, codes, addresses and names.
 * `packages/agent-runtime/src/claims` asks the model what a sentence means.
 */
export { type AmountsSeen, AmountsRead, asksForNet, hasAmounts, type WrongAmount, type WrongAmountIs } from './amounts-read.ts'
export { asHeldAnswer, type HeldAnswer, heldByProgram, type HeldByProgram, type HeldClaim } from './by-program.ts'
export { closedPage, type ClosedLink, closedLinksIn, INSTEAD_OF_A_LINK, whyClosed } from './closed-links.ts'
export { canBeCounted, type CountedDay, countedDaysIn, countedFromAnotherDay, type DatedText, dayOfLetter } from './counted-days.ts'
export { type ClockTime, clockTimesIn, momentAt, momentBy, takenByAnotherClock, type TakenMoment } from './clock-times.ts'
export { factsIn, type Fact, type FactKind } from './facts.ts'
export { figuresNotIn } from './figures.ts'
export { forColleagues, type ForColleagues, isOfSupplier, KeptForColleagues, type LetterOutside, staysInside } from './for-colleagues.ts'
export { givenSources, titleLine } from './given.ts'
export { type Claim, claimsOf, type Elsewhere, type NumberedPassage, ReadIndex, type ReadSource, withUnit } from './hold.ts'
export { type AskIs, type AskLine, askLinesOf, type CheckedTexts, linesOf, type SentenceLine } from './lines.ts'
export { canHoldOthers, type LetterTo, ofSomebodyElse, type OfSomebodyElse, OTHERS_KINDS, type OthersKind, type ReadForLetter } from './of-others.ts'
export { canBeOneOf, type ChosenFrom, isNameField, type OneOfSeveral, oneOfSeveral, type OtherRecord, type RecordFound, type SearchedAnswer, standsBesideOthers } from './one-of-several.ts'
export { type DayInField, type MovingGiven, movingWordsIn, type WrittenAt } from './moving-days.ts'
export { markOf, type Passage, passagesOf, type ReadText } from './passages.ts'
export { getsSomething, isAboutMoney, promisesSaid, type SaidPromise } from './promised.ts'
export { promisesConfirmed } from './confirmed.ts'
export { isEnough, percentOf, type Share } from './score.ts'
export { type Sentence, sentencesOf } from './sentences.ts'
export { type GivenAway, type GivenKind, spokenFor, type SpokenForAsked, type SpokenForFound, type Writer } from './spoken-for.ts'
export { type AnswerText, type StretchOfField, textsIn, withoutSentences } from './texts.ts'
export { canBeTwo, type DayOrder, type PartSign, type ReadTwoWays, readTwoWays, type TakenValue, type WrittenHere } from './two-ways.ts'
