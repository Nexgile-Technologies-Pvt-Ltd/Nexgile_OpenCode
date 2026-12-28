/** How much larger than 16 pixels a person has set the letters of the browser. What is measured in pixels is compared by it with what is in `rem`. */
export const textScale = (): number => (typeof document === 'undefined' ? 1 : (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16)
