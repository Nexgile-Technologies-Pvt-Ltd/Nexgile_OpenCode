/**
 * Whether a page without words is blank (DRD-5): the empty back of a sheet needs no note, but a blurred page, a signature
 * or a drawing holds something that nobody reads (`reportOfPages` in file-pages.ts names it).
 */

/** What lies this near the edges, as a part of the page, does not count: a scanner's shadow, the holes of a file. */
const MARGIN = 0.1
/** Ink is this much darker than the paper, of 255; on a photo it can be lighter. */
const DIFFERS_BY = 60
/** The part of the page inside the margins that has to be ink: a few specks of dust are less, a signature is more. */
const LEAST_INK = 0.0005

/** Less than this on the whole sheet, and there is not even a full stop on it. */
const NO_INK = 0.000_01

interface Sheet {
  grey: Uint8Array
  width: number
  height: number
}

export const hasInk = (sheet: Sheet): boolean => inkOf(sheet, MARGIN) > LEAST_INK
/** Whether there is anything to look for: one word on a large sheet has less ink than some dust, so it takes a look to tell them apart. */
export const isEmpty = (sheet: Sheet): boolean => inkOf(sheet, 0) <= NO_INK

/** The part of the sheet inside of the margin that is ink. */
function inkOf({ grey, width, height }: Sheet, margin: number): number {
  const [left, top] = [Math.floor(width * margin), Math.floor(height * margin)]
  const counts = new Uint32Array(256)
  let pixels = 0
  for (let y = top; y < height - top; y++) {
    for (let x = left; x < width - left; x++) counts[grey[y * width + x]!]!++
    pixels += Math.max(0, width - 2 * left)
  }
  // The paper: half of the page is this shade or darker
  let paper = 0
  for (let below = 0; paper < 255; paper++) if ((below += counts[paper]!) * 2 >= pixels) break
  let ink = 0
  for (const [shade, count] of counts.entries()) if (Math.abs(shade - paper) >= DIFFERS_BY) ink += count
  return pixels === 0 ? 0 : ink / pixels
}
