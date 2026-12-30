/** What is in an archive of a registry: `.tgz` and `.tar.gz`, and `.whl`, `.jar` and `.nupkg`, which are ZIP files. */
import { gunzipSync } from 'node:zlib'
import { unzipSync } from 'fflate'

export type Files = Map<string, Uint8Array>

const TAR_BLOCK = 512
const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const field = (block: Uint8Array, from: number, length: number): string => textOf(block.subarray(from, from + length)).replace(/\0[\s\S]*$/, '')

/** A tar file, with the two ways to write a long name (GNU and pax). A link is refused: no package of ours has one. */
export function untar(bytes: Uint8Array): Files {
  const files: Files = new Map()
  let longName: string | null = null
  for (let at = 0; at + TAR_BLOCK <= bytes.length; ) {
    const head = bytes.subarray(at, at + TAR_BLOCK)
    if (head.every((one) => one === 0)) break
    const size = Number.parseInt(field(head, 124, 12).trim() || '0', 8)
    const kind = String.fromCharCode(head[156]!)
    const body = bytes.subarray(at + TAR_BLOCK, at + TAR_BLOCK + size)
    if (body.length !== size) throw new Error('The archive ends in the middle of a file')
    at += TAR_BLOCK + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK
    const prefix = field(head, 345, 155)
    const name = longName ?? (prefix === '' ? field(head, 0, 100) : `${prefix}/${field(head, 0, 100)}`)
    if (kind === 'L') longName = textOf(body).replace(/\0+$/, '')
    else if (kind === 'x') longName = /^\d+ path=(.*)$/m.exec(textOf(body))?.[1] ?? null
    else {
      longName = null
      if (kind === '0' || kind === '\0') files.set(name, body)
      else if (kind !== '5' && kind !== 'g') throw new Error(`${name} is no plain file`)
    }
  }
  return files
}

export function filesIn(name: string, bytes: Uint8Array): Files {
  if (/\.(tgz|tar\.gz)$/.test(name)) return untar(new Uint8Array(gunzipSync(bytes)))
  if (/\.(whl|jar|nupkg)$/.test(name)) return new Map(Object.entries(unzipSync(bytes)))
  throw new Error(`${name}: nobody knows how to open this`)
}
