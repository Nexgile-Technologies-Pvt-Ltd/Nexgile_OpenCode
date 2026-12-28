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

export function hasInk({ grey, width, height }: { grey: Uint8Array; width: number; height: number }): boolean {
  const [left, top] = [Math.floor(width * MARGIN), Math.floor(height * MARGIN)]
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
  return ink > pixels * LEAST_INK
}
