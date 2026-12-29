/** Pictures that a model makes for agents (FIL-6): docs/agents/pictures.md. */
export { ENDINGS, isMarked, type MarkedPicture, markPicture, type PictureType } from './mark.ts'
export { type AsksForPictures, createPictureModels, type PictureModel, type PictureModels, type PictureModelsParts, type PicturesMade } from './models.ts'
export { MadeUpPictures, madeUpDrawing } from './stands-in.ts'
export { type PicturesTried, tryPictures } from './try.ts'
export { askForPictures, canMakePictures, DOTS, PICTURE_SIZES, type PicturesAsked, type PictureSize, type PicturesOfVendor } from './vendors.ts'
