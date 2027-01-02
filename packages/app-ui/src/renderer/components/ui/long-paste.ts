/** A pasted text of more lines than this becomes a file beside the message, not words in it. */
const MOST_LINES = 100

export const isLongPaste = (text: string): boolean => text.split('\n').length > MOST_LINES
