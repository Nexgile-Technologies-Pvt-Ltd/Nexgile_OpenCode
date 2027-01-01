/**
 * Reads one large file from places of the disk, in a program of its own: what other tests of the same program leave in its memory, or take out of it, is no part of the measure.
 * `bun large-file-child.ts <kind> <type> <path>` writes what it found as one line of JSON.
 */
import { MEMORY_OF_READING, type LargeKind } from '../memory.ts'
import { createDocumentReader } from '../reader.ts'
import type { WholeType } from '../whole/kinds.ts'

export interface LargeFileRead {
  kind: string
  parts: number
  last: string
  /** The largest place of the file that was asked for. */
  asked: number
  /** The memory that this program had more at any time while the file was read. */
  most: number
}

if (import.meta.main) {
  const [kind, type, path] = process.argv.slice(2) as [LargeKind, WholeType, string]
  const file = Bun.file(path)
  let asked = 0
  const reader = createDocumentReader({ mostMemory: MEMORY_OF_READING[kind] })
  Bun.gc(true)
  const before = process.memoryUsage.rss()
  let most = 0
  const look = () => (most = Math.max(most, process.memoryUsage.rss() - before))
  const looks = setInterval(look, 50)
  const read = await reader.readWhole(type, {
    size: file.size,
    async read(from, to) {
      asked = Math.max(asked, to - from)
      return new Uint8Array(await file.slice(from, to).arrayBuffer())
    },
  })
  clearInterval(looks)
  look()
  const parts = read.kind === 'text' ? read.parts : []
  process.stdout.write(JSON.stringify({ kind: read.kind, parts: parts.length, last: parts.at(-1)?.place ?? '', asked, most } satisfies LargeFileRead))
}
