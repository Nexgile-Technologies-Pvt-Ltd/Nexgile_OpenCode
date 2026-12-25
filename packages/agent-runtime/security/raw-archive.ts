/** Archives as a program that means harm writes them: with any path, any kind of entry and a size that is not true. */
import { gzipSync } from 'node:zlib'

export interface RawEntry {
  path: string
  content?: Uint8Array
  /** The size that the header claims. */
  size?: number
  /** `2` is a link to `link`. */
  kind?: string
  link?: string
}

/** With the head of a release: the library writes the system into the tenth byte. */
export function zipped(tar: Uint8Array): Uint8Array {
  const archive = new Uint8Array(gzipSync(tar))
  archive.set([0, 3], 8)
  return archive
}

export function rawTar(entries: readonly RawEntry[]): Uint8Array {
  const parts = entries.flatMap(({ path, content = new Uint8Array(0), size = content.length, kind = '0', link = '' }) => {
    const header = Buffer.alloc(512)
    header.write(path, 0, 100)
    header.write('0000644\0'.concat('0000000\0', '0000000\0'), 100)
    header.write(`${size.toString(8).padStart(11, '0')}\0${'0'.repeat(11)}\0        ${kind}${link}`, 124)
    header.write('ustar\u000000', 257)
    header.write(`${header.reduce((total, byte) => total + byte, 0).toString(8).padStart(6, '0')}\0 `, 148)
    return [header, content, new Uint8Array((512 - (content.length % 512)) % 512)]
  })
  return Buffer.concat([...parts, new Uint8Array(1_024)])
}
