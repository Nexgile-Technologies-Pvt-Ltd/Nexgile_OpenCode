/**
 * What is in a signed or an encrypted part of an email (S/MIME: RFC 8551, and RFC 5652 for its form). Many mail programs of companies sign each email in a
 * way that puts all of it, with its text and its files, into one file `smime.p7m`. Nobody checks the signature here.
 */

import { inHex, together } from './bytes.ts'

interface Node {
  tag: number
  /** Of what it holds. */
  from: number
  to: number
  /** Behind it. */
  next: number
}

/** A sign that the file goes on inside. */
const CONSTRUCTED = 0x20
const [OBJECT_ID, BYTES, SEQUENCE, FIRST] = [0x06, 0x04, 0x30, 0xa0]
/** Steps that a file goes down; a real one needs six. */
const MOST_STEPS = 12

/** The names of the kinds as they stand in the file. */
const SIGNED = '2a864886f70d010702'
const ENCRYPTED = ['2a864886f70d010703', '2a864886f70d010706', '2a864886f70d0109100117']

/** Null: these bytes are none of both. */
export function openCms(bytes: Uint8Array): { signed: Uint8Array } | 'encrypted' | null {
  try {
    const [kind, content] = childrenOf(bytes, nodeAt(bytes, 0, bytes.length))
    const name = inHex(bytes.subarray(kind!.from, kind!.to))
    if (kind!.tag !== OBJECT_ID) return null
    if (ENCRYPTED.includes(name)) return 'encrypted'
    if (name !== SIGNED || content?.tag !== FIRST) return null
    const [data] = childrenOf(bytes, content)
    // its version, the ways in which it was signed, and what was signed
    const inner = childrenOf(bytes, data!).find(({ tag }) => tag === SEQUENCE)
    const [, wrapped] = inner ? childrenOf(bytes, inner) : []
    // without it only the signature is here, and the text stands beside it
    if (wrapped?.tag !== FIRST) return null
    return { signed: joined(bytes, childrenOf(bytes, wrapped)[0]!, 0) }
  } catch {
    return null
  }
}

/** One value of the file, which ends before `end`. */
function nodeAt(bytes: Uint8Array, at: number, end: number, steps = 0): Node {
  const tag = bytes[at]!
  const first = bytes[at + 1]!
  if (at + 2 > end || steps > MOST_STEPS) throw new RangeError('no value')
  if (first === 0x80) {
    // its length is not said: it ends with two zeros behind what it holds
    let next = at + 2
    while (bytes[next] !== 0 || bytes[next + 1] !== 0) next = nodeAt(bytes, next, end, steps + 1).next
    return { tag, from: at + 2, to: next, next: next + 2 }
  }
  const more = first < 0x80 ? 0 : first & 0x7f
  if (more > 4) throw new RangeError('no length')
  let length = more === 0 ? first : 0
  for (let digit = 0; digit < more; digit++) length = length * 256 + bytes[at + 2 + digit]!
  const from = at + 2 + more
  if (!(from + length <= end)) throw new RangeError('no end')
  return { tag, from, to: from + length, next: from + length }
}

function childrenOf(bytes: Uint8Array, { from, to }: Node): Node[] {
  const nodes: Node[] = []
  for (let at = from; at < to; at = nodes.at(-1)!.next) nodes.push(nodeAt(bytes, at, to))
  return nodes
}

/** A long content comes in pieces. */
function joined(bytes: Uint8Array, node: Node, steps: number): Uint8Array {
  if (node.tag === BYTES) return bytes.slice(node.from, node.to)
  if (node.tag !== (BYTES | CONSTRUCTED) || steps > MOST_STEPS) throw new RangeError('no bytes')
  return together(childrenOf(bytes, node).map((piece) => joined(bytes, piece, steps + 1)))
}
