/**
 * What this browser keeps of the files that are on their way into a workspace (SHW-8), so that they go on when the page comes back: how far
 * each one is, and, for a file that was added to a folder, the file itself. A page that was closed has no right to read a chosen file any
 * more; a copy in the browser's own storage has it. The copy goes when the file has arrived, when the person takes it off the list, after a
 * day (the platform keeps its parts no longer), and at sign-out (`security/clear-browser-data.ts`). Where the browser has no room for the
 * copy, the person chooses the file again.
 *
 * A record says whose it is: another person in the same browser never sees it.
 */
import { FILE_UPLOAD_GOES_ON_HOURS } from '@nexgile/platform-client'
import { UPLOADS_DATABASE } from '../../security/clear-browser-data'
import type { SendJob } from './send-file'

export interface KeptUpload {
  id: string
  userId: string
  orgId: string
  /** The platform's id of the workspace. */
  workspaceId: string
  /** The folder it is added to; null: it was chosen elsewhere, and goes on when the same file is chosen again. */
  folder: string | null
  name: string
  type: string
  size: number
  lastModified: number
  job: SendJob
  isPaused: boolean
  /** When it was added. */
  at: number
}

export type UploadPlace = Pick<KeptUpload, 'userId' | 'orgId' | 'workspaceId'>

export interface UploadKeeper {
  /** This person's uploads into this workspace, the oldest first. */
  list(): Promise<KeptUpload[]>
  get(id: string): Promise<KeptUpload | null>
  put(upload: Omit<KeptUpload, keyof UploadPlace>): Promise<void>
  /** Puts the file itself beside its record; false when the browser has no room for it. */
  putFile(id: string, file: Blob): Promise<boolean>
  file(id: string): Promise<Blob | null>
  forget(id: string): Promise<void>
  close(): void
}

const RECORDS = 'uploads'
const FILES = 'files'
const HOUR = 60 * 60 * 1000

const answerOf = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

const doneOf = (transaction: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  transaction.oncomplete = () => resolve()
  transaction.onabort = transaction.onerror = () => reject(transaction.error)
})

export function uploadKeeper(place: UploadPlace, { databases = globalThis.indexedDB, now = Date.now }: { databases?: IDBFactory; now?: () => number } = {}): UploadKeeper {
  const isOwn = (upload: KeptUpload) => upload.userId === place.userId && upload.orgId === place.orgId && upload.workspaceId === place.workspaceId
  let connection: Promise<IDBDatabase> | null = null
  const connect = (): Promise<IDBDatabase> => {
    if (connection) return connection
    const opened = (async () => {
      const opening = databases.open(UPLOADS_DATABASE, 1)
      opening.onupgradeneeded = () => {
        opening.result.createObjectStore(RECORDS, { keyPath: 'id' })
        opening.result.createObjectStore(FILES)
      }
      const database = await answerOf(opening)
      const letGo = () => {
        if (connection === opened) connection = null
        database.close()
      }
      // Somebody signs out in another tab: the database goes
      database.onversionchange = letGo
      database.onclose = letGo
      return database
    })()
    connection = opened
    opened.catch(() => { if (connection === opened) connection = null })
    return opened
  }
  const change = async (run: (records: IDBObjectStore, files: IDBObjectStore) => void): Promise<void> => {
    const transaction = (await connect()).transaction([RECORDS, FILES], 'readwrite')
    run(transaction.objectStore(RECORDS), transaction.objectStore(FILES))
    await doneOf(transaction)
  }
  const forget = (ids: readonly string[]) => change((records, files) => {
    for (const id of ids) {
      records.delete(id)
      files.delete(id)
    }
  })
  return {
    async list() {
      const all = await answerOf((await connect()).transaction(RECORDS).objectStore(RECORDS).getAll() as IDBRequest<KeptUpload[]>)
      const oldest = now() - FILE_UPLOAD_GOES_ON_HOURS * HOUR
      // Everybody's: a copy of a file does not stay in a browser that its owner left
      const old = all.filter(({ at }) => at < oldest)
      if (old.length > 0) await forget(old.map(({ id }) => id))
      return all.filter((upload) => upload.at >= oldest && isOwn(upload)).sort((one, other) => one.at - other.at)
    },
    async get(id) {
      const upload = await answerOf((await connect()).transaction(RECORDS).objectStore(RECORDS).get(id) as IDBRequest<KeptUpload | undefined>)
      return upload && isOwn(upload) ? upload : null
    },
    async put(upload) {
      const transaction = (await connect()).transaction(RECORDS, 'readwrite')
      transaction.objectStore(RECORDS).put({ ...upload, ...place })
      await doneOf(transaction)
    },
    async putFile(id, file) {
      try {
        const transaction = (await connect()).transaction([RECORDS, FILES], 'readwrite')
        // Taken off the list meanwhile: no copy stays without its record
        const isThere = await answerOf(transaction.objectStore(RECORDS).getKey(id))
        if (isThere !== undefined) transaction.objectStore(FILES).put(file, id)
        await doneOf(transaction)
        return isThere !== undefined
      } catch {
        return false
      }
    },
    async file(id) {
      return (await answerOf((await connect()).transaction(FILES).objectStore(FILES).get(id) as IDBRequest<Blob | undefined>)) ?? null
    },
    forget: (id) => forget([id]),
    close() {
      void connection?.then((database) => database.close(), () => undefined)
      connection = null
    },
  }
}

/** For a page that may not keep anything (no IndexedDB, or it is refused): as long as the page is open. */
export function memoryKeeper(place: UploadPlace): UploadKeeper {
  const uploads = new Map<string, KeptUpload>()
  return {
    list: async () => [...uploads.values()],
    get: async (id) => uploads.get(id) ?? null,
    put: async (upload) => { uploads.set(upload.id, { ...upload, ...place }) },
    putFile: async () => false,
    file: async () => null,
    forget: async (id) => { uploads.delete(id) },
    close: () => {},
  }
}
