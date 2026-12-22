/**
 * Pieces of Typst source (SGN-3). A document's text is only ever put into a string literal (`str`), so nothing in it can
 * be read as code; everything else in the source is written here.
 */

/** A string literal. Characters no font shows and no reader reads (controls) are left out. */
export function str(text: string): string {
  const clean = text.toWellFormed().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufeff]/g, '').replace(/\r\n?/g, '\n')
  return `"${clean.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`
}

/** Expressions one after the other, as one piece of content. */
export const block = (parts: readonly string[]): string => (parts.length === 1 ? parts[0]! : `{ ${parts.join('; ')} }`)

/** A length from twentieths of a point. */
export const pt = (twips: number): string => `${Math.round(twips * 5) / 100}pt`
