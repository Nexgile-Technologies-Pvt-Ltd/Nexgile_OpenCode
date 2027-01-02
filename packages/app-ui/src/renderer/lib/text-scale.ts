/**
 * How much larger than usual the letters are that somebody set in the browser: 1 at 16 pixels, 2 at 32. A width in pixels that has to hold
 * text, or that decides how much fits beside each other, goes by it: at letters of twice the size, a window holds as much as one half as wide.
 */
export const textScale = (): number => (typeof getComputedStyle === 'undefined' ? 1 : (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16)
