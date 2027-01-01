/** The thread that writes and reads the files of a company map (`thread.ts`). Messages in: `{ id, task, … }`; out: `{ id, ok: true, result }` or `{ id, ok: false, error }` with an error's name only. */
import { archiveOf, type PackageFileKind } from '@nexgile/agent-spec/as-file'
import type { CompanyMapKey } from '@nexgile/platform-client'
import { unpacked } from './archive.ts'
import { filesInPlace, filesOfMap, NoFile, placeIn, readMap, type FiledEntry, type FileMistake, type ReadMap } from './format.ts'

declare const self: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown): void }

export interface FileTasks {
  /** `tooLarge`: this entry does not fit into a file. */
  write: { in: { entries: FiledEntry[]; as: PackageFileKind }; out: { archive: Uint8Array } | { tooLarge: CompanyMapKey } }
  /** Files that stand somewhere already, one by one (`filesInPlace`). */
  place: { in: { files: Parameters<typeof filesInPlace>[0]; head: Parameters<typeof filesInPlace>[1] }; out: { files: Map<string, Uint8Array> } | { tooLarge: CompanyMapKey } }
  /** `why`: nobody can read it as the files of a map. */
  read: { in: { archive: Uint8Array }; out: ReadMap | { why: string } }
  /** Where these fields stand. */
  places: { in: { archive: Uint8Array; mistakes: Array<{ mistake: FileMistake; path: string[] }> }; out: FileMistake[] }
}
export type FileRequest = { [Name in keyof FileTasks]: { task: Name } & FileTasks[Name]['in'] }[keyof FileTasks] & { id: number }
export type FileResult = FileTasks[keyof FileTasks]['out']

function orTooLarge<T>(work: () => T): T | { tooLarge: CompanyMapKey } {
  try { return work() } catch (error) {
    if (error instanceof NoFile) return { tooLarge: error.key }
    throw error
  }
}

function run(request: FileRequest): FileResult {
  switch (request.task) {
    case 'write': return orTooLarge(() => ({ archive: archiveOf(filesOfMap(request.entries), request.as) }))
    case 'place': return orTooLarge(() => ({ files: filesInPlace(request.files, request.head) }))
    case 'read': {
      const read = unpacked(request.archive)
      if ('why' in read) return read
      const { mistakes, others, ...map } = readMap(read.files)
      return { ...map, mistakes: [...read.mistakes, ...mistakes], others: [...read.others, ...others] }
    }
    case 'places': {
      const read = unpacked(request.archive)
      return request.mistakes.map(({ mistake, path }) => { const bytes = 'files' in read ? read.files.get(mistake.file) : undefined; return bytes ? placeIn(bytes, mistake, path) : mistake })
    }
  }
}

self.onmessage = (event: MessageEvent) => {
  const request = event.data as FileRequest
  try {
    self.postMessage({ id: request.id, ok: true, result: run(request) })
  } catch (error) {
    self.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.name : 'Error' })
  }
}
