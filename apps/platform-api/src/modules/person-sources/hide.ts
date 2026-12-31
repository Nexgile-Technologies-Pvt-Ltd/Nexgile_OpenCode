/**
 * CTL-7 (#2387): an answer without the words that must not come back, as it arrives. A source that repeats what it was asked with (an
 * echo, a page of an error) would hand a person's sign-in to the workspace otherwise. Whatever could be the beginning of such a word at
 * the end of a piece waits for the next one; everything else goes on at once, so that an answer in events is not held up.
 */
const HIDDEN = Buffer.from('[hidden]')
/** Stands in no word. */
const END = Buffer.from([0])

/** How many bytes at the end of `piece` could begin one of `words`. */
function openEnd(piece: Buffer, words: readonly Buffer[]): number {
  let open = 0
  for (const word of words) {
    for (let size = Math.min(word.length - 1, piece.length); size > open; size--) {
      if (piece[piece.length - size] === word[0] && piece.compare(word, 0, size, piece.length - size) === 0) {
        open = size
        break
      }
    }
  }
  return open
}

/** The piece without the words, and how many bytes at its end wait. A word that could become a longer one waits too. */
function replaced(piece: Buffer, words: readonly Buffer[]): { piece: Buffer; open: number } {
  const out: Buffer[] = []
  let from = 0
  for (;;) {
    let at = -1
    let size = 0
    for (const word of words) {
      const found = piece.indexOf(word, from)
      // the longer one of two that begin at the same place
      if (found >= 0 && (at < 0 || found < at || (found === at && word.length > size))) [at, size] = [found, word.length]
    }
    const left = piece.length - at
    if (at >= 0 && words.some((word) => word.length > left && piece.compare(word, 0, left, at) === 0)) return { piece: Buffer.concat([...out, piece.subarray(from)]), open: left }
    if (at < 0) break
    out.push(piece.subarray(from, at), HIDDEN)
    from = at + size
  }
  const rest = piece.subarray(from)
  return { piece: out.length > 0 ? Buffer.concat([...out, rest]) : piece, open: openEnd(rest, words) }
}

export function withoutWords(stream: ReadableStream<Uint8Array>, words: readonly string[], o: { max: number; onEnd: () => void; onTooLong: () => void }): ReadableStream<Uint8Array> {
  const hidden = words.map((w) => Buffer.from(w)).sort((a, b) => b.length - a.length)
  let left: Buffer = Buffer.alloc(0)
  let size = 0
  return stream.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength
        if (size > o.max) {
          o.onTooLong()
          controller.error(new Error('The answer is too long.'))
          return
        }
        const { piece, open } = replaced(left.length > 0 ? Buffer.concat([left, chunk]) : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength), hidden)
        // a copy: the piece is the stream's own
        left = Buffer.from(piece.subarray(piece.length - open))
        if (piece.length > open) controller.enqueue(new Uint8Array(piece.subarray(0, piece.length - open)))
      },
      flush(controller) {
        // nothing comes after it, so a word in it is no longer one
        if (left.length > 0) controller.enqueue(new Uint8Array(replaced(Buffer.concat([left, END]), hidden).piece.subarray(0, -END.length)))
        o.onEnd()
      },
      cancel: o.onEnd,
    } as Transformer<Uint8Array, Uint8Array>),
  )
}
