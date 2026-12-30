/**
 * The first words of an encrypted line (TLS, https://www.rfc-editor.org/rfc/rfc8446#section-4.1.2): which host a program wants to speak with. A box
 * names the host to its door first, and says it again here. When the two differ, the line is meant for somebody else behind the same address, so it
 * is not let through. The rest of the line is encrypted, and nobody here reads it.
 */

export type Hello =
  /** The rest is still on its way. */
  | { is: 'more' }
  | { is: 'named'; host: string }
  /** `none`: it names nobody. `hidden`: it says that the true name stands in an encrypted part (ECH). `other`: these are no words of TLS. */
  | { is: 'none' | 'hidden' | 'other' }

/** A program says hello in less than this. One with keys for the time after quantum computers needs two thousand bytes. */
export const MOST_HELLO = 32 * 1024
const HANDSHAKE = 22
const CLIENT_HELLO = 1
const SERVER_NAME = 0
/** https://www.rfc-editor.org/rfc/rfc9849: `encrypted_client_hello`. */
const ENCRYPTED_HELLO = 0xfe0d

export function helloOf(bytes: Buffer): Hello {
  // the pieces of the handshake, without the heads of the records around them
  const pieces: Buffer[] = []
  let kept = 0
  for (let at = 0; ; ) {
    if (bytes.length < at + 5) {
      if (bytes.length > at && bytes[at] !== HANDSHAKE) return { is: 'other' }
      return bytes.length > MOST_HELLO ? { is: 'other' } : { is: 'more' }
    }
    if (bytes[at] !== HANDSHAKE || bytes[at + 1] !== 3) return { is: 'other' }
    const size = bytes.readUInt16BE(at + 3)
    if (size === 0 || size > 16_384 + 256) return { is: 'other' }
    const piece = bytes.subarray(at + 5, at + 5 + size)
    pieces.push(piece)
    kept += piece.length
    if (kept >= 4) {
      const hello = Buffer.concat(pieces)
      if (hello[0] !== CLIENT_HELLO) return { is: 'other' }
      const length = hello.readUIntBE(1, 3)
      if (length > MOST_HELLO) return { is: 'other' }
      if (hello.length >= 4 + length) return nameIn(hello.subarray(4, 4 + length))
    }
    if (piece.length < size) return bytes.length > MOST_HELLO ? { is: 'other' } : { is: 'more' }
    at += 5 + size
  }
}

function nameIn(hello: Buffer): Hello {
  try {
    // its version and 32 bytes of chance
    let at = 34
    at += 1 + hello.readUInt8(at)
    at += 2 + hello.readUInt16BE(at)
    at += 1 + hello.readUInt8(at)
    if (at >= hello.length) return { is: 'none' }
    const end = at + 2 + hello.readUInt16BE(at)
    if (end !== hello.length) return { is: 'other' }
    let named: Hello = { is: 'none' }
    for (at += 2; at < end; ) {
      const kind = hello.readUInt16BE(at)
      const size = hello.readUInt16BE(at + 2)
      const body = hello.subarray(at + 4, at + 4 + size)
      if (body.length !== size) return { is: 'other' }
      if (kind === ENCRYPTED_HELLO) return { is: 'hidden' }
      if (kind === SERVER_NAME) {
        // a list with one name, of the kind 0
        const length = body.readUInt16BE(3)
        const name = body.subarray(5, 5 + length)
        if (named.is === 'named' || body[2] !== 0 || body.readUInt16BE(0) !== body.length - 2 || body.length !== 5 + length || !/^[\x21-\x7e]+$/.test(name.toString('latin1'))) return { is: 'other' }
        named = { is: 'named', host: name.toString('latin1').toLowerCase().replace(/\.$/, '') }
      }
      at += 4 + size
    }
    return named
  } catch (error) {
    if (error instanceof RangeError) return { is: 'other' }
    throw error
  }
}
