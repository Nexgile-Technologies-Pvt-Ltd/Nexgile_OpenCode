/** The words that went and came in a changed part of a file, so that a person can follow them. */
import { changedWords, type TextPiece } from '@nexgile/agent-spec/words'

/**
 * As `changedWords`, but a new line begins where it begins. Words alone do not say it: of `A.` and `A.` with `B.` in the line below, ".\nB" came as well as "\nB.",
 * and only the second one is what somebody has written.
 */
export function changedInLines(before: string, after: string): TextPiece[] {
  const pieces = changedWords(before, after).map((piece) => ({ ...piece }))
  for (const [at, piece] of pieces.entries()) {
    const [last, next] = [pieces[at - 1], pieces[at + 1]]
    if (piece.kind === 'same' || last?.kind !== 'same' || next?.kind !== 'same') continue
    const line = piece.text.indexOf('\n')
    // what stands before the new line in it stands behind it too: it moves over
    const moved = piece.text.slice(0, line)
    if (line < 1 || !next.text.startsWith(moved)) continue
    last.text += moved
    piece.text = piece.text.slice(line) + moved
    next.text = next.text.slice(line)
  }
  return pieces.filter(({ text }) => text !== '')
}
