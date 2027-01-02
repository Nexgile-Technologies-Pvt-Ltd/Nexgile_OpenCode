import { copyPage, copyWords } from './copy-words'

/**
 * An answer, for its Copy button: as it was written for whoever takes only words (an editor, a terminal, a ticket), and as it is drawn for a letter, a mail
 * or a spreadsheet, which would show every star and every line of a table. `around`: what it is drawn in. The part that looks at the drawing is there since
 * the app began (`installCopiedPart`), and comes by itself because a page that only shows Markdown does not need it.
 */
export async function copyAnswer(text: string, around: Element | null): Promise<void> {
  const drawn = around?.querySelector('.markdown-content')
  const part = drawn ? await import('./copied-part').then(({ copiedWhole }) => copiedWhole(drawn), () => null) : null
  return part ? copyPage({ text, html: part.html }) : copyWords(text)
}
