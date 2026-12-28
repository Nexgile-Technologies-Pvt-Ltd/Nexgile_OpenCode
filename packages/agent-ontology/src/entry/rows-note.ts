/**
 * How many rows a table that agents may ask has, as the check of the table says it. A result of a check is a sentence and nothing else, so
 * who shows the number beside the name of the table reads it out of that sentence.
 */
const NOTE = /^(About )?(\d[\d,]*) rows?\.$/

/** `isGuess`: what the database believes, without having looked. */
export const rowsNote = (rows: number, isGuess: boolean): string => `${isGuess ? 'About ' : ''}${rows.toLocaleString('en-US')} ${rows === 1 ? 'row' : 'rows'}.`

/** Null: the sentence says something else. */
export function rowsOfNote(note: string | null | undefined): { rows: number; isGuess: boolean } | null {
  const found = NOTE.exec(note ?? '')
  const rows = found ? Number(found[2]!.replaceAll(',', '')) : Number.NaN
  return Number.isSafeInteger(rows) ? { rows, isGuess: found![1] !== undefined } : null
}

/** The name of the check that holds a number against the answer that somebody knows to be right. */
export const KNOWN_ANSWER = 'known answer'
