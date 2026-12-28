/**
 * What goes into a box and comes out of it: frames. Four bytes with the length of the head, the head as JSON, and as many bytes after it as
 * the head says in `bytes`. infra/agent-runtime/box/inside.py is the other end. The way from the Runtime to the service of the boxes has the
 * same frames.
 *
 * Whatever comes out of a box was perhaps written by a program that wants to do harm. So each length is looked at before anything is kept.
 */

/** The largest head, and the largest body of one frame. A file comes in pieces. */
export const MOST_HEAD = 64 * 1024
export const MOST_BODY = 1024 * 1024

export interface Frame {
  head: { [name: string]: unknown }
  body: Uint8Array
}

/** What came is no frame. Whoever sent it is not listened to any more. */
export class BadFrame extends Error {
  override readonly name = 'BadFrame'
}

const NOTHING = new Uint8Array(0)

export function frameOf(head: object, body: Uint8Array = NOTHING): Uint8Array {
  const text = Buffer.from(JSON.stringify({ ...head, bytes: body.byteLength }))
  if (text.byteLength > MOST_HEAD || body.byteLength > MOST_BODY) throw new BadFrame('A frame is too large.')
  const frame = Buffer.allocUnsafe(4 + text.byteLength + body.byteLength)
  frame.writeUInt32BE(text.byteLength, 0)
  text.copy(frame, 4)
  frame.set(body, 4 + text.byteLength)
  return frame
}

/** A file in as many frames as it needs. An empty one is one frame, too. */
export function* fileFrames(head: object, bytes: Uint8Array): Generator<Uint8Array> {
  for (let at = 0; at === 0 || at < bytes.byteLength; at += MOST_BODY) yield frameOf(head, bytes.subarray(at, at + MOST_BODY))
}

export class FrameReader {
  private readonly pieces: Uint8Array[] = []
  private kept = 0
  /** Of the frame that is on its way: how many bytes it has to have before the next look. */
  private wanted = 4

  /** The frames that are complete with this piece. */
  push(piece: Uint8Array): Frame[] {
    const frames: Frame[] = []
    this.pieces.push(piece)
    this.kept += piece.byteLength
    while (this.kept >= this.wanted) {
      const all = this.pieces.length === 1 ? Buffer.from(this.pieces[0]!.buffer, this.pieces[0]!.byteOffset, this.pieces[0]!.byteLength) : Buffer.concat(this.pieces)
      this.pieces.splice(0, this.pieces.length, all)
      const size = all.readUInt32BE(0)
      if (size > MOST_HEAD) throw new BadFrame('The head of a frame is too long.')
      if (all.byteLength < 4 + size) {
        this.wanted = 4 + size
        break
      }
      const head = headOf(all.subarray(4, 4 + size))
      const end = 4 + size + head.bytes
      if (all.byteLength < end) {
        this.wanted = end
        break
      }
      frames.push({ head, body: new Uint8Array(all.subarray(4 + size, end)) })
      this.wanted = 4
      this.kept = all.byteLength - end
      this.pieces.splice(0, this.pieces.length, all.subarray(end))
    }
    return frames
  }
}

function headOf(bytes: Buffer): Frame['head'] & { bytes: number } {
  let head: unknown
  try {
    head = JSON.parse(bytes.toString('utf8'))
  } catch {
    throw new BadFrame('The head of a frame is not JSON.')
  }
  if (typeof head !== 'object' || head === null || Array.isArray(head)) throw new BadFrame('The head of a frame is no object.')
  const { bytes: size } = head as { bytes?: unknown }
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || size > MOST_BODY) throw new BadFrame('A frame does not say how long it is.')
  return head as Frame['head'] & { bytes: number }
}

/** What a request or an answer brings, piece by piece. A browser's own types do not know that its body can be gone through. */
export const piecesOf = (body: ReadableStream<Uint8Array> | null): AsyncIterable<Uint8Array> => (body ?? []) as unknown as AsyncIterable<Uint8Array>
