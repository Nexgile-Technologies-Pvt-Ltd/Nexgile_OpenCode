/**
 * The set of fingerprints of open projects (SCN-7, docs/cloud/public-code-check.md): one file in the object storage, made by
 * `scripts/public-code/build-set.ts` and laid there by `apps/platform-api/scripts/public-code-set.ts`. It holds nothing of a customer, so there is one for all.
 *
 * `current` names the file that counts. Each process reads that name again every few minutes, and loads the file once. While the storage does not
 * answer, what was loaded goes on being used; a set that cannot be read is no set, and the check says so.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { NotASet, type PublicCodeSet, readSet } from '@nexgile/shared/public-code/compare'
import type { Logger } from '../../observability/logger.ts'
import type { ObjectStore } from '../../modules/storage/object-store.ts'

const FOLDER = 'models/public-code'
export const CURRENT_KEY = `${FOLDER}/current`
export const setKey = (sha256: string): string => `${FOLDER}/${sha256}`
/** A set stays in the memory of each process that compares. */
export const MAX_SET_BYTES = 512 * 1024 * 1024
/** How long a new set may go unseen, and a trouble before it is looked at again. */
const LOOK_MS = 5 * 60_000
const TROUBLE_MS = 30_000

export const CurrentSet = z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/), bytes: z.number().int().positive().max(MAX_SET_BYTES), made: z.string().max(40), projects: z.number().int().nonnegative(), files: z.number().int().nonnegative() })
export type CurrentSet = z.infer<typeof CurrentSet>

export type SetProblem = 'no_set' | 'set_unreadable'
export type SetNow = { set: PublicCodeSet; about: CurrentSet; problem: null } | { set: null; about: null; problem: SetProblem }

const NONE: SetNow = { set: null, about: null, problem: 'no_set' }

async function bytesOf(stream: ReadableStream<Uint8Array>, most: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of stream) {
    size += part.length
    if (size > most) throw new NotASet('The file is larger than it should be.')
    parts.push(part)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const part of parts) { all.set(part, at); at += part.length }
  return all
}

export class PublicCodeSets {
  private known: SetNow = NONE
  private lookAt = 0
  private looking: Promise<SetNow> | null = null

  constructor(private readonly o: { store: ObjectStore; logger: Logger; now: () => number }) {}

  /** The set that counts now. Never throws. */
  now(): Promise<SetNow> {
    if (this.o.now() < this.lookAt) return Promise.resolve(this.known)
    this.looking ??= this.look().finally(() => { this.looking = null })
    return this.looking
  }

  private async look(): Promise<SetNow> {
    try {
      const pointer = await this.o.store.get('objects', CURRENT_KEY)
      if (!pointer) this.known = NONE
      else {
        const about = CurrentSet.parse(JSON.parse(new TextDecoder().decode(await bytesOf(pointer, 10_000))))
        if (this.known.about?.sha256 !== about.sha256) this.known = await this.load(about)
      }
      this.lookAt = this.o.now() + (this.known.problem === 'set_unreadable' ? TROUBLE_MS : LOOK_MS)
    } catch (err) {
      this.lookAt = this.o.now() + TROUBLE_MS
      if (!this.known.set) this.known = { set: null, about: null, problem: 'set_unreadable' }
      this.o.logger.warn('The set of fingerprints of public code could not be read', { event: 'public_code.set_trouble', err })
    }
    return this.known
  }

  private async load(about: CurrentSet): Promise<SetNow> {
    const began = performance.now()
    const file = await this.o.store.get('objects', setKey(about.sha256))
    if (!file) throw new NotASet('The file that is named as the set is not there.')
    const bytes = await bytesOf(file, about.bytes)
    if (createHash('sha256').update(bytes).digest('hex') !== about.sha256) throw new NotASet('The file of the set is not the one that was laid there.')
    const set = readSet(bytes)
    this.o.logger.info('Set of fingerprints of public code loaded', { event: 'public_code.set_loaded', made: set.made, projects: set.projects.length, files: set.files.length, fingerprints: set.count, ms: Math.round(performance.now() - began) })
    return { set, about, problem: null }
  }
}
