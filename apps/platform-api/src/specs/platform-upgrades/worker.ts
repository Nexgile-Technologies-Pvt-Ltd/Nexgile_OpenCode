/**
 * The thread of IMP-9's job (`read.ts`, `compare.ts`): what the text of a file says, the components of a repository, and the names
 * that the vendor's notes speak of. The files are other people's and may be large; a vendor's notes have a thousand pages.
 *
 * Messages in: `{ id, task, … }`; out: `{ id, ok: true, result }` or `{ id, ok: false, error }` with an error's name only.
 */
import { createHash } from 'node:crypto'
import { factsOf, inventoryOf, notedNames, placeOf, type FileFacts, type InventoryFile, type InventoryPlatform, type NotedAt, type NotesPassage, type PlatformObject } from '@nexgile/shared/platform-inventory'

declare const self: { onmessage: ((event: MessageEvent) => void) | null; postMessage(message: unknown): void }

export interface PlatformTasks {
  facts: { in: { path: string; text: string }; out: FileFacts }
  inventory: { in: { files: InventoryFile[] }; out: { objects: PlatformObject[]; files: number; others: number } }
  names: { in: { platform: InventoryPlatform; passages: NotesPassage[] }; out: Map<string, NotedAt[]> }
}
export type PlatformTask = { [K in keyof PlatformTasks]: { task: K } & PlatformTasks[K]['in'] }[keyof PlatformTasks]
export type PlatformRequest = PlatformTask & { id: number }
export type PlatformResult = PlatformTasks[keyof PlatformTasks]['out']

const print = (parts: readonly string[]) => createHash('sha256').update(parts.join('\n\n')).digest('hex').slice(0, 32)

function run(request: PlatformTask): PlatformResult {
  switch (request.task) {
    case 'facts': {
      const place = placeOf(request.path)
      return place ? factsOf(request.path, place, request.text) : {}
    }
    case 'inventory':
      return inventoryOf(request.files, print)
    case 'names':
      return notedNames(request.platform, request.passages)
  }
}

self.onmessage = (event: MessageEvent) => {
  const request = event.data as PlatformRequest
  try {
    self.postMessage({ id: request.id, ok: true, result: run(request) })
  } catch (error) {
    self.postMessage({ id: request.id, ok: false, error: error instanceof Error ? error.name : 'Error' })
  }
}
