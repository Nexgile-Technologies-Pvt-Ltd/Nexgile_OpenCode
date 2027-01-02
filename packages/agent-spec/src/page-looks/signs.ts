/** The signs of a style that say something else than they show. https://www.w3.org/TR/css-syntax-3/ */

/** "p/**\/.b" is for the same as "p.b": a note is no space. */
export const withoutNotes = (css: string, instead = ''): string => css.replace(/\/\*[^]*?(?:\*\/|$)/g, instead)
const signOf = (code: number): string => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '')
/** "\69" is an i, and "\:" a colon that ends nothing. */
export const unescaped = (css: string): string =>
  css.includes('\\') ? css.replace(/\\(?:([\da-f]{1,6})\s?|([^\n]))/gi, (_, code: string | undefined, sign: string | undefined) => sign ?? signOf(Number.parseInt(code!, 16))) : css
