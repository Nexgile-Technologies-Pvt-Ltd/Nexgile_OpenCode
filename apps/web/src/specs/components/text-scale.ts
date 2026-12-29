/** How much larger than 16 pixels a person has set the letters of the browser. What is measured in pixels is compared by it with what is in `rem`. */
export const textScale = (): number => (typeof getComputedStyle === 'undefined' ? 1 : (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16)

/** A length for the style that grows with the letters: `px` at letters of 16 pixels. */
export const inLetters = (px: number): string => `${px / 16}rem`

/** How much room a box has for its words: its width as it would be with letters of 16 pixels, as after zooming. */
export const roomIn = (box: { clientWidth: number }): number => box.clientWidth / textScale()

/** The same for the window. The widths at which the style changes are in `rem`, so whoever has larger letters gets the layout of a smaller window. */
export const roomInWindow = (): number => window.innerWidth / textScale()

/** Media queries for a window with room for `px` and more, and for one with less. */
export const windowFrom = (px: number): string => `(min-width: ${inLetters(px)})`
export const windowUnder = (px: number): string => `(max-width: ${inLetters(px - 0.02)})`
