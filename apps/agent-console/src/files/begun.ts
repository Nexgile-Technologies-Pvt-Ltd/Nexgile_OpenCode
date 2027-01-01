/**
 * Which of the files on their way the Runtime has a part of already, for the time after the page was closed or loaded again: somebody who chooses the same file once more goes on behind
 * what is there. The tab forgets it when it is closed for good, and the Runtime keeps such a part for a day. It comes with the look into a file (`look-into.ts`).
 */
import { type Answer, ApiError } from '../api/client.ts'
import type { NamedClass } from '../classes/words.ts'

type Chosen = Pick<File, 'name' | 'size' | 'lastModified'>

type OnServer = Answer<'files.begin'>

export interface Begun {
  /** The number of what the Runtime has of it. Only one file takes it: one that is chosen twice in a page (`here`) is two files. */
  take(file: Chosen, here: Iterable<{ id: string | null }>): string | null
  /** What is there of it now. Null: nothing with which it could go on. */
  still(file: Chosen, id: string, get: () => Promise<OnServer>): Promise<OnServer | null>
  keep(file: Chosen, id: string): void
  forget(file: Chosen): void
}

const [PREFIX, MOST] = ['nexgile-console.sending.', 100]

/** `classOf`: a file whose class somebody says in another way is another one. */
export function begunIn(area: string, classOf: () => NamedClass['id'] | undefined, storage: () => Pick<Storage, 'getItem' | 'setItem'> = () => globalThis.sessionStorage): Begun {
  const nameOf = ({ name, size, lastModified }: Chosen): string => [name, size, lastModified, classOf() ?? ''].join('/')
  /** The newest last. */
  const all = (): Array<[string, string]> => {
    try {
      const kept: unknown = JSON.parse(storage().getItem(PREFIX + area) ?? '[]')
      return Array.isArray(kept) ? kept.filter((one) => Array.isArray(one) && one.length === 2 && one.every((part) => typeof part === 'string')) : []
    } catch {
      // forbidden, or nothing of ours
      return []
    }
  }
  const write = (file: Chosen, id: string | null): void => {
    const others = all().filter(([name]) => name !== nameOf(file))
    try {
      storage().setItem(PREFIX + area, JSON.stringify([...others, ...(id === null ? [] : [[nameOf(file), id]])].slice(-MOST)))
    } catch {
      // forbidden, or full: such a file is sent from its beginning
    }
  }
  return {
    keep: write,
    forget: (file) => write(file, null),
    take(file, here) {
      const id = all().find(([name]) => name === nameOf(file))?.[1] ?? null
      if (id === null || [...here].some((other) => other.id === id)) return null
      write(file, null)
      return id
    },
    async still(file, id, get) {
      const there = await get().catch((error: unknown) => {
        // it is gone after a day
        if (error instanceof ApiError && error.status === 404) return null
        // everything else passes, or is said as for every other file
        write(file, id)
        throw error
      })
      if (there === null || there.state === 'refused' || there.size !== file.size) return null
      write(file, id)
      return there
    },
  }
}
