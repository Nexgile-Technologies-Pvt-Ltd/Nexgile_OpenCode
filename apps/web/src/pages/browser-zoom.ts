/**
 * How much the browser's own zoom enlarges the page (Ctrl and +): 1 for not at all. No browser says it, so it is read
 * from the window: a page at 150 percent finds a third less room in the same window.
 *
 * Something beside the page takes room too: Firefox's sidebar, the side panel of Chrome and Edge, the developer tools. The
 * page then is narrower than the window and not zoomed. Its height tells the two apart: enlarged by what the width
 * says, such a page would be higher than its window.
 */
export interface WindowSize {
  innerWidth: number
  innerHeight: number
  outerWidth: number
  outerHeight: number
}

/** The steps that Chrome, Edge and Firefox zoom in. */
const STEPS = [0.25, 0.3, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.2, 1.25, 1.33, 1.5, 1.7, 1.75, 2, 2.4, 2.5, 3, 4, 5]

export function browserZoom({ innerWidth, innerHeight, outerWidth, outerHeight }: WindowSize): number {
  // An embedded page can have a window without a size
  if (!(innerWidth > 0 && innerHeight > 0 && outerWidth > 0 && outerHeight > 0)) return 1
  const byWidth = outerWidth / innerWidth
  // The window's own edge counts in its width: the nearest step is meant, by ratio
  const step = STEPS.reduce((best, next) => Math.abs(Math.log(next / byWidth)) < Math.abs(Math.log(best / byWidth)) ? next : best)
  // Sizes in the page are whole numbers: enlarged, the height can be out by a little more than half the zoom
  return innerHeight * step <= outerHeight + step ? step : 1
}
