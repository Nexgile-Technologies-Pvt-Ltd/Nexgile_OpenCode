export * from './design.ts'
export { cleanMailHtml, type CleanHtml, type Finding, type PlaceProblem, TAKEN_OUT, type TakenOut } from './clean.ts'
export { type Colour, contrastOf, readColour, readableOn, wordsOn, writeColour } from './colours.ts'
export { hasDarkColours, onScreen, turnColours } from './dark.ts'
export { cleanOf, designedMail, type DesignedMail, type DesignedWords, drawMail, namesOfPictures, type PictureAt, picturesOf, sizeOfMail } from './draw.ts'
export { type MailToDesign, sampleToDesign, sizeOfDesign, throughFront, wordsToDesign } from './words.ts'
export {
  cleanedDesign, DESIGN_FILE_MOST_BYTES, DESIGN_FORMAT, DESIGN_REFUSALS, DESIGN_TYPE, type DesignHead, type DesignRefusal, type DesignResult, type DesignVersion, prepareDesign, type PreparedDesign, type ReadDesign, readDesignFile, signedDesign, verifyDesign,
} from './version-file.ts'
