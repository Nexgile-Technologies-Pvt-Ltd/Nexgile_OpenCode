/**
 * What a paste puts in a field where that is not the clipboard's plain text: a field that reads the clipboard another way (a table of a
 * spreadsheet as Markdown, `specs/markdown-paste.ts` of the web app) says so here, and the page's own listeners do the rest: `cut-paste.ts` counts what does
 * not fit, `one-line-paste.ts` puts it in.
 */
const instead = new WeakMap<Event, string>()

export const putInstead = (event: Event, text: string): void => void instead.set(event, text)

/** The text that this paste puts in, before a field of one line makes one line of it. */
export const textOfPaste = (event: ClipboardEvent): string => instead.get(event) ?? event.clipboardData?.getData('text/plain') ?? ''
