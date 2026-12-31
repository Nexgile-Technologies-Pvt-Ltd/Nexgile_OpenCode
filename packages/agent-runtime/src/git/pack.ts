/** Objects on their way to a server: one behind the other, each packed by itself (https://git-scm.com/docs/gitformat-pack). */
import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import type { GitKind, GitObject } from '../contracts/index.ts'

const NUMBER_OF: Readonly<Record<GitKind, number>> = { commit: 1, tree: 2, blob: 3, tag: 4 }

export function packOf(objects: readonly Pick<GitObject, 'kind' | 'content'>[]): Uint8Array {
  const head = Buffer.alloc(12)
  head.write('PACK', 'latin1')
  head.writeUInt32BE(2, 4)
  head.writeUInt32BE(objects.length, 8)
  const parts: Uint8Array[] = [head]
  for (const { kind, content } of objects) parts.push(sizeAs(NUMBER_OF[kind], content.byteLength), deflateSync(content))
  const pack = Buffer.concat(parts)
  return Buffer.concat([pack, createHash('sha1').update(pack).digest()])
}

/** Four bits of the size stand beside the kind, and seven more in each byte that follows. */
function sizeAs(kind: number, size: number): Uint8Array {
  const bytes: number[] = []
  let [byte, rest] = [(kind << 4) | (size & 0x0f), Math.floor(size / 16)]
  while (rest > 0) {
    bytes.push(byte | 0x80)
    byte = rest % 128
    rest = Math.floor(rest / 128)
  }
  return Uint8Array.from([...bytes, byte])
}
