/** Where a text ends in a system that keeps only so many letters of it (docs/agents/kept-otherwise.md). */

/** Lines end in different ways, and spaces say nothing. */
export const unified = (text: string): string => text.normalize('NFC').replace(/\s+/gu, ' ').trim()
export const lettersOf = (text: string): number => [...unified(text)].length

/** What stays when the system keeps `by` letters, and what is lost. */
export function endOf(text: string, by: number): { stays: string; lost: string } {
  const letters = [...unified(text)]
  return { stays: letters.slice(0, by).join(''), lost: letters.slice(by).join('') }
}
