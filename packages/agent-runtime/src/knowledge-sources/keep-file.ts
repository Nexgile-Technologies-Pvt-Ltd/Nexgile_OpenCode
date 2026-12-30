/** The text of a page or a file on its way into a base: it lies with the other files of the area until the change that brings it is read. */
import type { Files } from '../files/index.ts'
import type { FileGiver } from '../store/index.ts'
import { GivenUp } from './ending.ts'

/** Its number, or why the area does not take such a file. */
export async function keepFile(files: Pick<Files, 'begin' | 'receive' | 'drop'>, areaId: string, by: FileGiver, { name, type, bytes }: { name: string; type: string; bytes: Uint8Array }): Promise<string | { why: string }> {
  const begun = await files.begin({ areaId, by, name, type, size: bytes.length, forBase: 'source' })
  if (begun.kind === 'refused') {
    if (begun.reason === 'too_many_files' || begun.reason === 'area_full' || begun.reason === 'runtime_full') throw new GivenUp('no_room', null)
    return { why: begun.reason === 'file_empty' ? 'empty' : begun.reason === 'file_too_large' ? 'too_large' : 'unreadable' }
  }
  try {
    const received = await files.receive({ areaId, id: begun.file.id, by, from: 0, bytes: once(bytes) })
    if (received.kind === 'refused') throw new Error(`The file of a source was not taken: ${received.reason}`)
    return begun.file.id
  } catch (err) {
    await files.drop(areaId, begun.file.id, by).catch(() => {})
    throw err
  }
}

async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes
}
