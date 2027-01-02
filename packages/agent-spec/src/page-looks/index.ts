/** What the styles of a page say about its words: whether a person sees them, whether they still count, and how they stand in their line. */
export { isSeen, type Look, lookOf, type Own, ownOf, PLAIN, type Style, styleOf } from './looks.ts'
export { type Tag } from './selectors.ts'
export { Sheet } from './sheet.ts'
export { isSmallPicture, type PictureSize } from './small-pictures.ts'
export { canBeSigns, isAnswer, isSignFont, isWrittenOut, mayHoldSigns, signsIn } from './sign-fonts.ts'
