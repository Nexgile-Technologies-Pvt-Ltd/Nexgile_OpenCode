/** Texts that come from outside, such as from a server or a database: how a page writes them, so that nothing in them can hide. */

/** Signs that change the direction, have no width, or are a second alphabet that nobody sees, are written out: `[U+202E]`. */
export const visible = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]/gu, (sign) => (sign === '\n' || sign === '\t' ? sign : `[U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`))

/** `finance-lead`, or the address of a person. */
export const ownerName = (owner: string): string => owner.replace(/^person:/, '')
