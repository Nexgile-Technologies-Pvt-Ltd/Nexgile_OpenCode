/**
 * The second place of a region, where the copies of each hosted Runtime lie (RDY-7): a bucket of their own in another service than the files, or a folder of this computer for development. The machine writes and reads there,
 * and what is in it is `apps/agent-runtime/src/hosted/copies/place.ts`. Only this program deletes there: when the time of a copy is over, and at the end of the contract.
 */
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Access } from '../aws.ts'
import { bucketOf, bucketsOf, type ListedFile } from '../buckets.ts'
import type { HostedRegion } from '../settings.ts'
import type { HostedCopiesAt } from '../spec.ts'

export interface CopiesPlace {
  /** Two keys of it: one that writes and one that only reads. Null: there are none in a folder. */
  make(id: string): Promise<{ writer: Access | null; reader: Access | null }>
  /** Where it is, as a machine with this key hears it. */
  at(id: string, access: Access | null): HostedCopiesAt
  /** In the order of the names. */
  list(id: string, prefix: string): AsyncIterable<ListedFile>
  /** One that is not there any more counts as done. */
  drop(id: string, key: string): Promise<void>
  /** Everything of this Runtime. How many files there were. */
  remove(id: string): Promise<number>
}

/** Null: there are none here. */
export function copiesPlaceOf(copies: HostedRegion['copies'], now: () => number = Date.now, send: typeof fetch = fetch): CopiesPlace | null {
  if (copies === null) return null
  if ('folder' in copies) return inFolder(copies.folder)
  const { buckets: config } = copies
  const buckets = bucketsOf(config, now, send, 'copies')
  return {
    make: async (id) => ({ writer: await buckets.make(id), reader: await buckets.reader(id) }),
    at: (id, access) => ({ bucket: { endpoint: config.address, region: config.region, name: bucketOf(id, 'copies'), ...access! } }),
    list: (id, prefix) => buckets.list(id, prefix),
    drop: (id, key) => buckets.removeFile(id, key),
    remove: (id) => buckets.remove(id),
  }
}

function inFolder(folder: string): CopiesPlace {
  const of = (id: string): string => join(folder, id)
  const ifThere = <T>(fallback: T) => (err: unknown): T => {
    if ((err as { code?: unknown }).code === 'ENOENT') return fallback
    throw err
  }
  async function* below(top: string, at: string): AsyncGenerator<ListedFile> {
    const found = await readdir(join(top, at), { withFileTypes: true }).catch(ifThere([]))
    // as a bucket orders them: `a/b` stands before `a0`
    const names = found.map((one) => ({ one, name: one.isDirectory() ? `${one.name}/` : one.name })).sort((a, b) => (a.name < b.name ? -1 : 1))
    for (const { one, name } of names) {
      const key = `${at}${name}`
      if (one.isDirectory()) yield* below(top, key)
      else {
        const known = await stat(join(top, key)).catch(ifThere(null))
        if (known) yield { key, bytes: known.size, at: known.mtime }
      }
    }
  }
  return {
    make: async () => ({ writer: null, reader: null }),
    at: (id) => ({ folder: of(id) }),
    // a prefix ends with a whole part of the name
    list: (id, prefix) => below(of(id), prefix),
    drop: (id, key) => rm(join(of(id), key), { force: true }),
    async remove(id) {
      let files = 0
      for await (const _ of below(of(id), '')) files++
      await rm(of(id), { recursive: true, force: true })
      return files
    },
  }
}
