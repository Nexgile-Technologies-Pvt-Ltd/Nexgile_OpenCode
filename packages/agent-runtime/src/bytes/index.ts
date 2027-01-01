/**
 * Gives the memory of large bytes back at once, instead of when the program tidies up: that is far too late when many files move, and holds everybody up.
 * For whoever has the only copy and is done with it: they are empty from then on, for everybody who still holds them. Bytes that are only a part of
 * something larger stay as they are, because somebody else has the rest.
 */
export function giveBack(bytes: Uint8Array): void {
  const { buffer } = bytes
  if (buffer instanceof ArrayBuffer && bytes.byteLength > 0 && bytes.byteLength === buffer.byteLength) buffer.transfer(0)
}

/** The pieces that a request or an answer came in as one, and their memory back. Each of them has to be the only copy. */
export function joined(pieces: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(pieces.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const piece of pieces) {
    all.set(piece, at)
    at += piece.length
    giveBack(piece)
  }
  return all
}
