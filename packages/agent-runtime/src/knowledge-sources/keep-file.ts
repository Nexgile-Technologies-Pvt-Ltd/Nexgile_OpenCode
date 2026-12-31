/** The text of a page or a file on its way into a base: it lies with the other files of the area until the change that brings it is read. */
import type { FileRefused, Files } from '../files/index.ts'
import type { FileGiver } from '../store/index.ts'
import { GivenUp } from './ending.ts'

/** Its number, or why the area does not take such a file. */
export async function keepFile(files: Pick<Files, 'begin' | 'receive' | 'drop'>, areaId: string, by: FileGiver, { name, type, bytes }: { name: string; type: string; bytes: Uint8Array }): Promise<string | { why: string }> {
  const begun = await files.begin({ areaId, by, name, type, size: bytes.length, forBase: 'source' })
  if (begun.kind === 'refused') return refusedOf(begun.reason)
  try {
    const received = await files.receive({ areaId, id: begun.file.id, by, from: 0, bytes: once(bytes) })
    if (received.kind === 'refused') throw new Error(`The file of a source was not taken: ${received.reason}`)
    return begun.file.id
  } catch (err) {
    await files.drop(areaId, begun.file.id, by).catch(() => {})
    throw err
  }
}

/** One that is larger than what somebody holds in the memory: it goes in as it comes. `most`: with more, it is too large. What `bytes` throws comes out here, and nothing stays. */
export async function keepLarge(files: Pick<Files, 'begin' | 'receive' | 'drop'>, areaId: string, by: FileGiver, { name, type, bytes, most }: { name: string; type: string; bytes: AsyncIterable<Uint8Array>; most: number }): Promise<string | { why: string }> {
  const begun = await files.begin({ areaId, by, name, type, size: most, forBase: 'source' })
  if (begun.kind === 'refused') return refusedOf(begun.reason)
  let isWhole = false
  try {
    const received = await files.receive({ areaId, id: begun.file.id, by, from: 0, bytes, isEnd: true })
    isWhole = received.kind === 'received'
    if (received.kind === 'refused' && received.reason !== 'more_than_said') throw new Error(`The file of a source was not taken: ${received.reason}`)
    return isWhole ? begun.file.id : { why: 'too_large' }
  } finally {
    if (!isWhole) await files.drop(areaId, begun.file.id, by).catch(() => {})
  }
}

function refusedOf(reason: FileRefused['reason']): { why: string } {
  if (reason === 'too_many_files' || reason === 'area_full' || reason === 'runtime_full') throw new GivenUp('no_room', null)
  return { why: reason === 'file_empty' ? 'empty' : reason === 'file_too_large' ? 'too_large' : 'unreadable' }
}

async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes
}
