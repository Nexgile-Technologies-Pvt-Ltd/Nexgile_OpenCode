/** OLD-2: how many pieces of code one agent reads at once. Pure. */

/** Pieces of one job, and their characters: an answer of one sentence for each fits well into one turn. */
export const BATCH_PIECES = 30
export const BATCH_CHARS = 40_000

/** The first pieces that fit into one job, in their order; at least one. */
export function firstBatch<T extends { chars: number }>(pieces: readonly T[], most = BATCH_PIECES): T[] {
  const out: T[] = []
  let chars = 0
  for (const piece of pieces) {
    if (out.length > 0 && (out.length >= most || chars + piece.chars > BATCH_CHARS)) break
    out.push(piece)
    chars += piece.chars
  }
  return out
}
