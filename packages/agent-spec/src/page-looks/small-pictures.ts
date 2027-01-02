/** The logo of a company and the signs of its networks, which stand below each of its mails. A strip of a screenshot is as low as they are, and wider. */
const SMALL_POINTS = 15_000
const SMALL_SIDE = 32

/** In points of a page. Null: nobody has said it. */
export interface PictureSize { width: number | null; height: number | null }

/** Whether a picture of this size says nothing that a reader of the mail would miss. */
export const isSmallPicture = ({ width, height }: PictureSize): boolean =>
  (width !== null && width < SMALL_SIDE) || (height !== null && height < SMALL_SIDE) || (width !== null && height !== null && width * height < SMALL_POINTS)
